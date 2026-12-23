import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const id = 'prettier-20261223';
export const verdicts = ['regression', 'improvement', 'refused', 'no-change', 'not-judged', 'skipped'] as const;
export type Row = {
  file: string; verdict: typeof verdicts[number]; sample: number; reason?: string;
  effect?: number; noise?: number; low?: number; high?: number; threshold?: number;
};
export type Report = {
  info: Record<string, string>;
  stats: {
    started: string; updated: string; done: boolean; hours: number; completed: number; reused: number;
    inflight: number; armed: number; repeated: number; errors: number; lastHash: string;
    chainVerified: boolean; productiveMs: number;
  };
  rows: Row[];
};
export type Event = { at: string; role: string; stepKey: string; status: string; message: string; prevHash: string };
export type Replay = { issue: string | number; repo: string; human: string; reason: string; verdict: string };
type Pair = { left: number; right: number; order: 'AB' | 'BA' };
export type Reading = { file: string; aa: Pair[]; ab: Pair[]; durationMs: number; error?: string };

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error(`Invalid public evidence: ${label}`);
}
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const date = (v: string) => text(v) && Number.isFinite(Date.parse(v)) && v.endsWith('Z');
const digest = (v: string) => /^[0-9a-f]{64}$/.test(v);
const hash = (v: string) => createHash('sha256').update(v).digest('hex');

export function report(raw: string): Report {
  const data: Report = JSON.parse(raw);
  const { stats: s, info, rows } = data;
  check(info && text(info.Target) && Object.values(info).every(v => typeof v === 'string'), 'report metadata');
  check(s && date(s.started) && date(s.updated) && Date.parse(s.started) <= Date.parse(s.updated), 'time range');
  check(typeof s.done === 'boolean' && typeof s.chainVerified === 'boolean' && digest(s.lastHash), 'report integrity');
  check([s.hours, s.productiveMs].every(n => Number.isFinite(n) && n >= 0), 'elapsed time');
  check([s.armed, s.repeated, s.errors, s.inflight, s.reused, s.completed].every(count), 'report counts');
  check(Array.isArray(rows) && rows.length === s.completed, 'input count');
  const seen = new Set<number>();
  for (const row of rows) {
    check(text(row.file) && count(row.sample) && !seen.has(row.sample), 'sample identifier');
    seen.add(row.sample);
    check(verdicts.includes(row.verdict), 'verdict');
    if (row.verdict === 'skipped') check(text(row.reason), 'skipped reason');
    else {
      check([row.effect, row.noise, row.low, row.high, row.threshold].every(Number.isFinite), 'effect and interval');
      check(row.low! <= row.high! && row.noise! >= 0 && row.threshold! >= 0, 'interval or threshold');
    }
  }
  return data;
}

export function reading(raw: string, row: Row): Reading {
  const data: Reading = JSON.parse(raw);
  check(data.file === row.file && Number.isFinite(data.durationMs) && data.durationMs >= 0, 'sample does not match input');
  check(Array.isArray(data.aa) && Array.isArray(data.ab), 'sample pairs');
  check(row.verdict === 'skipped' || (!data.error && data.aa.length > 0 && data.aa.length === data.ab.length), 'incomplete sample');
  for (const p of [...data.aa, ...data.ab]) {
    check([p.left, p.right].every(n => Number.isFinite(n) && n > 0) && ['AB', 'BA'].includes(p.order), 'paired times');
  }
  return data;
}

export function log(raw: string, summary?: Report) {
  const events: Event[] = [];
  let previous = '0'.repeat(64), longest = 0, broken = 0;
  const lines = raw.split('\n');
  check(lines.pop() === '', 'incomplete event');
  for (const line of lines) {
    const e: Event = JSON.parse(line);
    check(date(e.at) && [e.status, e.role, e.stepKey].every(text) && typeof e.message === 'string', 'log event');
    if (!broken && e.prevHash !== previous) broken = events.length + 1;
    if (events.length) longest = Math.max(longest, Date.parse(e.at) - Date.parse(events.at(-1)!.at));
    previous = hash(line);
    events.push(e);
  }
  const tail = previous === summary?.stats.lastHash;
  return { events, longest, broken, tail, verified: !broken && tail && summary?.stats.chainVerified === true };
}

function replays(raw: string) {
  const list: Replay[] = JSON.parse(raw);
  check(Array.isArray(list), 'replay list');
  for (const entry of list) {
    check([entry.repo, entry.human, entry.verdict].every(text) && typeof entry.reason === 'string', 'replay fields');
    check(text(entry.issue) || (typeof entry.issue === 'number' && count(entry.issue)), 'issue');
  }
  return list;
}

// Only accept allowlisted public files. Never walk a run tree or follow a link into a journal.
function source(root: string, path: string) {
  let file = root;
  for (const name of ['runs', ...path.split('/')]) {
    file = join(file, name);
    if (!existsSync(file)) return;
    check(!lstatSync(file).isSymbolicLink(), `linked source: ${path}`);
  }
  const raw = readFileSync(file, 'utf8');
  // Do not edit a hash-chained log. Reject obvious unredacted credentials instead.
  check(!/(?:github_pat_|\bgh[pousr]_|\bsq[aup]_|\bsk-)[\w-]{20,}|\bBearer\s+[\w.-]{16,}/i.test(raw), `possible credential in ${path}`);
  return raw;
}

export function load(root: string) {
  const files = new Map<string, string>();
  function read(path: string) {
    const raw = source(root, path);
    if (raw !== undefined) files.set(path, raw);
    return raw;
  }
  function run(name: string) {
    const raw = read(`${name}/night.json`);
    const data = raw === undefined ? undefined : report(raw);
    const history = read(`${name}/run.log.jsonl`);
    return { name, data, ...log(history ?? '', data) };
  }
  const night = run(id), plug = run('plug');
  const cases = read('replay.json');
  const replay = cases === undefined ? [] : replays(cases);
  const samples = new Map<number, Reading>();
  for (const row of night.data?.rows ?? []) {
    const raw = read(`${id}/samples-${row.sample}.json`);
    if (raw !== undefined) samples.set(row.sample, reading(raw, row));
  }
  read(`${id}/report.md`);
  read(`${id}/repair.patch`);
  read(`${id}/follow-up.json`);
  return { files, night, plug, replay, samples };
}
export type Evidence = ReturnType<typeof load>;
export type Run = Evidence['night'];
