import { hash } from './ledger.ts';

export type Target = 'parent' | 'bad' | 'patched';
export type Stage = 'prepare' | 'rebuild' | 'integration';
export type Outcome = 'passed' | 'failed' | 'timeout' | 'output-limit' | 'spawn-error' | 'signal';
export type Classification = 'passed' | 'historical' | 'environment' | 'test-command' | 'dependency' |
  'patch-introduced' | 'build' | 'timeout' | 'unknown' | 'recovery-unproven';
export interface Invocation {
  target:Target;
  stage:Stage;
  commit:string;
  patchHash?:string;
  packageManager:string;
  command:string;
  args:string[];
  cwd:string;
  env:Record<string,string>;
  timeoutMs:number;
  startedAt:string;
}
export interface Diagnostic extends Invocation {
  node:string;
  endedAt:string;
  outcome:Outcome;
  exitCode:number|null;
  signal:NodeJS.Signals|null;
  stdout:string;
  stderr:string;
  hints:string[];
  failures:{name:string;id:string}[];
}
export const outputLimit = 2 * 1024 * 1024;
const hints = [
  ['missing dependency', /cannot find (?:module|package)|MODULE_NOT_FOUND/i],
  ['permission denied', /EACCES|EPERM|permission denied/i],
  ['missing file', /ENOENT|no such file/i],
  ['out of memory', /heap out of memory|ENOMEM/i],
  ['OpenSSL compatibility', /ERR_OSSL_EVP_UNSUPPORTED|digital envelope routines/i],
  ['snapshot mismatch', /snapshot.{0,100}(?:failed|mismatch)|toMatchSnapshot/i],
  ['assertion failure', /AssertionError|expect\(received\)/i],
  ['syntax error', /SyntaxError/i],
  ['test timeout', /exceeded timeout|timed out/i],
  ['invalid test command', /no tests found|unrecognized (?:option|cli)|unknown option|validation error/i],
] as const;

interface ChildResult {
  status:number|null;
  error?:NodeJS.ErrnoException;
  signal?:NodeJS.Signals|null;
  stdout?:Buffer|null;
  stderr?:Buffer|null;
}
function outcome(result:ChildResult):Outcome {
  if (result.error?.code==='ETIMEDOUT') return 'timeout';
  if (result.error?.code==='ENOBUFS') return 'output-limit';
  if (result.error) return 'spawn-error';
  if (result.signal) return 'signal';
  return result.status===0 ? 'passed' : 'failed';
}

// Never copy arbitrary child output (source, environment, stack traces) to the ledger.
// Keep only Jest headings, fixed vocabulary and numeric summaries, bounded per stream.
function safeName(name:string) {
  if (name.length>160 || /token|secret|password|authorization|bearer|cookie|api.key|private.key|[\w-]{24}|\.env\b/i.test(name)) return '[redacted]';
  if (/^tests\/integration\/[\w./-]+$/.test(name) && !name.includes('..')) return name;
  return /^[\w .(),›-]+$/.test(name) ? name : '[redacted]';
}
export function diagnose(invocation:Invocation,result:ChildResult):Diagnostic {
  const failures = new Map<string,string>();
  const found = new Set<string>();
  function summarize(stream?:Buffer|null) {
    if (!stream?.length) return '';
    const text=stream.subarray(0,outputLimit).toString('utf8').replace(/\x1b\[[0-9;]*m/g,'');
    const lines:string[]=[];
    for (const [label,pattern] of hints) if (pattern.test(text)) {
      found.add(label);
      lines.push(label);
    }
    for (const match of text.matchAll(/^[ \t]*(FAIL|●)[ \t]+([^\r\n]+)/gm)) {
      if (failures.size>=20) break;
      const name=match[2].trim().replaceAll('\\','/').replace(/ \([\d.]+ s\)$/,'');
      const id=hash(name).slice(0,16);
      if (!failures.has(id)) lines.push(`${match[1]} ${safeName(name)}`);
      failures.set(id,safeName(name));
    }
    for (const match of text.matchAll(/^(?:Test Suites|Tests|Snapshots):[ \t]*(?:\d+ (?:failed|passed|skipped|total)(?:, )?)+\r?$/gm)) {
      lines.push(match[0].trim().slice(0,160));
      if (lines.length>=32) break;
    }
    return (lines.join('\n') || '[output withheld]').slice(0,2048);
  }
  const stdout=summarize(result.stdout), stderr=summarize(result.stderr);
  return {...invocation,node:process.version,endedAt:new Date().toISOString(),outcome:outcome(result),
    exitCode:result.status,signal:result.signal??null,stdout,stderr,hints:[...found],
    failures:Array.from(failures,([id,name])=>({id,name}))};
}

export function classify(checks:Diagnostic[]):Classification {
  const failed=checks.filter(check=>check.outcome!=='passed');
  if (!failed.length) return checks.length ? 'passed' : 'unknown';
  if (failed.some(check=>check.outcome==='timeout' || check.hints.includes('test timeout'))) return 'timeout';
  if (failed.some(check=>check.hints.includes('invalid test command'))) return 'test-command';
  if (failed.some(check=>check.hints.includes('missing dependency'))) return 'dependency';
  if (failed.some(check=>check.outcome!=='failed' || check.stage==='prepare' ||
    check.hints.some(hint=>['permission denied','missing file','out of memory','OpenSSL compatibility'].includes(hint)))) return 'environment';
  if (failed.some(check=>check.stage==='rebuild')) return 'build';
  const patched=failed.find(check=>check.target==='patched');
  const bad=failed.find(check=>check.target==='bad');
  if (patched && failed.length===1 && ['parent','bad'].every(target=>checks.some(check=>check.target===target && check.stage==='integration'))) return 'patch-introduced';
  if (bad && (!patched || (patched.failures.length && patched.failures.every(f=>bad.failures.some(b=>b.id===f.id))))) return 'historical';
  return 'unknown';
}
