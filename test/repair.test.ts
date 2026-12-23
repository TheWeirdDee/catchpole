import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { gitBinary } from '../src/bench.ts';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { repair } from '../src/repair.ts';

const { launch, git } = vi.hoisted(() => ({ launch: vi.fn(), git: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: launch, execFile: git }));

let input: Parameters<typeof repair>[0];
let diff: string;
beforeEach(async () => {
  const runDir = await mkdtemp(join(tmpdir(), 'repair-'));
  input = { base: join(runDir, 'base'), head: join(runDir, 'head'), work: join(runDir, 'work'),
    evidence: 'public reproduction', runDir };
  diff = 'diff --git a/src/x.js b/src/x.js\n';
  git.mockImplementation((_cmd, args, { cwd }, callback) => {
    let stdout = cwd === input.base ? 'abc' : 'def';
    if (args.includes('--abbrev-ref')) stdout = 'HEAD';
    if (args.includes('--show-toplevel')) stdout = cwd;
    if (args[0] === 'worktree') mkdirSync(args[3], { recursive: true });
    if (args[0] === 'status') stdout = ' M src/x.js\0';
    if (args[0] === 'diff') stdout = args.includes('--raw') ? ':100644 100644 abc 000 M\tsrc/x.js\n' : diff;
    callback(null, { stdout });
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  await rm(input.runDir, { recursive: true, force: true });
});

function exits(...codes: (number | null)[]) {
  for (const code of codes) launch.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough() });
    queueMicrotask(() => child.emit('close', code));
    return child;
  });
}

it('isolates the subscription session, retries transport loss and reuses the saved proposal', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'not-for-the-child');
  exits(75, 0);
  const result = await repair(input);
  expect(result.status).toBe('proposed');
  expect(await readFile(result.patch!, 'utf8')).toBe(diff);
  const { session, attempts } = JSON.parse(await readFile(join(input.runDir, 'repair.json'), 'utf8'));
  expect(attempts).toBe(2);
  expect(git).toHaveBeenCalledWith(gitBinary, ['worktree', 'add', '--detach', input.work, 'def'],
    expect.objectContaining({ cwd: input.head }), expect.any(Function));
  expect(await repair(input)).toEqual(result);
  expect(launch).toHaveBeenCalledTimes(2);
  for (const [command, args, options] of launch.mock.calls) {
    expect(isAbsolute(command)).toBe(true);
    expect(command).toMatch(/tirion(?:\.exe)?$/);
    expect(options.cwd).toBe(input.work);
    expect(options.timeout).toBeGreaterThan(0);
    expect(options.env.OPENAI_API_KEY).toBeUndefined();
    expect(args[args.indexOf('--build-provider-profile') + 1]).toBe('chatgpt');
    expect(args[args.indexOf('--session-id') + 1]).toBe(session);
    expect(args).not.toContain(input.evidence);
  }
});

it.each([[75, 75], [1], [143]])('bounds failures across repeated calls (first exit %i)', async (...codes) => {
  exits(...codes);
  expect((await repair(input)).status).toBe('failed');
  expect((await repair(input)).status).toBe('failed');
  expect(launch).toHaveBeenCalledTimes(codes.length);
});

it('never claims an empty patch or exposes subprocess errors', async () => {
  diff = '';
  exits(0);
  expect(await repair(input)).toMatchObject({ status: 'failed', detail: 'No source patch produced.' });
  git.mockImplementationOnce(() => { throw new Error('sensitive'); });
  expect(JSON.stringify(await repair(input))).not.toContain('sensitive');
});

it('resumes an interrupted request with the same identity, but rejects changed evidence', async () => {
  exits(null, 0);
  expect((await repair(input)).status).toBe('failed');
  expect((await repair({ ...input, evidence: 'other' })).status).toBe('failed');
  expect((await repair(input)).status).toBe('proposed');
  const sessions = launch.mock.calls.map(([, args]) => args[args.indexOf('--session-id') + 1]);
  expect(sessions).toEqual([sessions[0], sessions[0]]);
});

it('persists quota across cases without saving diagnostics or retrying transport', async () => {
  launch.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stderr: new PassThrough() });
    queueMicrotask(() => {
      child.stderr.write('sensitive usage limit reached; reset: 2099-01-01T00:00:00Z');
      child.emit('close', 75);
    });
    return child;
  });
  expect((await repair(input)).status).toBe('parked');
  const other = { ...input, budgetDir: input.runDir, runDir: join(input.runDir, 'another') };
  expect((await repair(other)).status).toBe('parked');
  expect(JSON.parse(await readFile(join(input.runDir, 'quota.json'), 'utf8'))).toEqual({ reset: '2099-01-01T00:00:00.000Z' });
  expect(launch).toHaveBeenCalledTimes(1);
});

it('charges prior and revert sessions once, separately caps backports and enforces a nightly limit', async () => {
  exits(...Array(20).fill(1));
  for (const attempt of [1, 2, 3, 4]) {
    const result = await repair({ ...input, attempt, priorSessions: 1, kind: attempt > 2 ? 'revert' : 'repair',
      work: join(input.runDir, `main-${attempt}`) });
    expect(result.status).toBe(attempt === 4 ? 'parked' : 'failed');
  }
  for (const attempt of [1, 2, 3]) {
    const result = await repair({ ...input, attempt, kind: 'backport', work: join(input.runDir, `back-${attempt}`) });
    expect(result.status).toBe(attempt === 3 ? 'parked' : 'failed');
  }
  for (let i = 0; i < 15; i++) {
    const result = await repair({ ...input, budgetDir: input.runDir, runDir: join(input.runDir, `case-${i}`),
      work: join(input.runDir, `work-${i}`) });
    expect(result.status).toBe(i === 14 ? 'parked' : 'failed');
  }
  expect(launch).toHaveBeenCalledTimes(19);
});

it.each(['?? .github/workflows/run.yml\0', ' M package.json\0', '!! .env\0', '?? src/.env\0'])('rejects unrelated edits: %s', async row => {
  const original = git.getMockImplementation()!;
  git.mockImplementation((cmd, args, opts, cb) => args[0] === 'status' && launch.mock.calls.length
    ? cb(null, { stdout: row }) : original(cmd, args, opts, cb));
  exits(0);
  expect(await repair(input)).toMatchObject({ status: 'failed' });
});
