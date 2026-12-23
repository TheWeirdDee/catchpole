import { EventEmitter } from 'node:events';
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
    if (args[0] === 'diff') stdout = diff;
    callback(null, { stdout });
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  await rm(input.runDir, { recursive: true, force: true });
});

function exits(...codes: number[]) {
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
