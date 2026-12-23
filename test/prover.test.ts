import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { classify, diagnose, outputLimit, type Invocation, type Target } from '../src/diagnostics.ts';
import { culprit, gitBinary, head, base, measure } from '../src/bench.ts';
import { hash } from '../src/ledger.ts';
import { copyModules, proveDetailed } from '../src/prover.ts';

const spawn=vi.hoisted(()=>vi.fn());
vi.mock('node:child_process',()=>({spawnSync:spawn,execFileSync:vi.fn()}));
vi.mock('../src/bench.ts',async original=>({...await original<typeof import('../src/bench.ts')>(),measure:vi.fn()}));

function invocation(target:Target):Invocation {
  return {target,stage:'integration',command:'node',args:[],commit:culprit,packageManager:'npm unavailable',
    env:{},cwd:`<${target}>`,startedAt:new Date().toISOString(),timeoutMs:1000};
}
function failed(target:Target,message:string) {
  return diagnose(invocation(target),{status:1,stderr:Buffer.from(message)});
}

test('keeps bounded Jest evidence, not arbitrary output, credentials or host paths',()=>{
  const failures=Array.from({length:100},(_,i)=>`● example ${i}`).join('\n');
  const check=failed('bad',`TOKEN=abc123\nC:\\Users\\private\\config\n\x1b[31mFAIL tests/integration/cli.js\x1b[0m\n`+
    `● cli › prints help\n● password abc123\n${failures}\nTests: 1 failed, 2 passed, 3 total`);
  expect(check.failures).toHaveLength(20);
  expect(check.stderr.length).toBeLessThanOrEqual(2048);
  expect(check.stderr).toContain('tests/integration/cli.js');
  expect(check.stderr).toContain('cli › prints help');
  expect(check.stderr).toContain('Tests: 1 failed');
  expect(JSON.stringify(check)).not.toMatch(/abc123|private|TOKEN|password/);
});

test.each([
  ['Cannot find module foo','dependency'],['No tests found','test-command'],
  ['EPERM','environment'],['timed out','timeout'],['unspecified','unknown'],
])('classifies %s', (text,expected)=>{
  expect(classify([failed('patched',text)])).toBe(expected);
});

test('matches historical failures by identity rather than just exit status',()=>{
  const bad=failed('bad','FAIL tests/integration/cli.js\n● cli › prints help');
  expect(classify([bad,failed('patched','FAIL tests/integration/cli.js\n● cli › prints help')])).toBe('historical');
  expect(classify([bad,failed('patched','FAIL tests/integration/cli.js\n● cli › new failure')])).toBe('unknown');
  expect(classify([{...bad,stage:'rebuild'}])).toBe('build');
});

test('subprocess errors override even a successful exit and never expose error messages',()=>{
  for (const [code,outcome] of [['ETIMEDOUT','timeout'],['ENOBUFS','output-limit'],['ENOENT','spawn-error']]) {
    const error=Object.assign(new Error('sensitive'),{code});
    const check=diagnose(invocation('bad'),{error,status:0});
    expect(check.outcome).toBe(outcome);
    expect(JSON.stringify(check)).not.toContain('sensitive');
  }
  expect(diagnose(invocation('parent'),{status:null,signal:'SIGKILL'})).toMatchObject({outcome:'signal',signal:'SIGKILL'});
});

let work:string;
beforeEach(()=>{
  work=mkdtempSync(join(tmpdir(),'proof-test-'));
  mkdirSync(join(work,'node_modules'));
  spawn.mockImplementation((command:string,args:string[])=>{
    if (command===gitBinary) {
      if (args[0]==='clone') mkdirSync(join(args.at(-1)!,'node_modules'),{recursive:true});
      return {status:0,stdout:Buffer.from(args[0]==='rev-parse'?culprit:'patch')};
    }
    return {status:0};
  });
});
afterEach(()=>{
  rmSync(work,{recursive:true,force:true});
  vi.resetAllMocks();
});

test('dependencies are copied, never linked, and an interrupted copy is discarded',()=>{
  const from=join(work,'source'), to=join(work,'target');
  mkdirSync(join(from,'pkg'),{recursive:true});
  writeFileSync(join(from,'pkg','index.js'),'one');
  mkdirSync(join(to+'.partial','stale'),{recursive:true});
  copyModules(from,to);
  expect(lstatSync(to).isSymbolicLink()).toBe(false);
  expect(existsSync(join(to,'stale'))).toBe(false);
  writeFileSync(join(from,'pkg','index.js'),'two');
  copyModules(from,to);
  expect(readFileSync(join(to,'pkg','index.js'),'utf8')).toBe('one');
});

test('same commands, bounded capture and restricted environment across three independent targets',()=>{
  const pairs=Array.from({length:10},()=>({left:10,right:10,order:'AB'}));
  vi.mocked(measure).mockReturnValue({file:'example.js',aa:pairs,ab:pairs,durationMs:1});
  const result=proveDetailed(work,'example.js',vi.fn());
  expect(result).toMatchObject({classification:'passed',recovered:true,patchHash:hash('patch')});
  expect(result.checks).toHaveLength(6);
  const calls=spawn.mock.calls.filter(([command])=>command===process.execPath);
  expect(calls).toHaveLength(6);
  for (const [,args,options] of calls) {
    expect(args).toEqual(args.includes('tests/integration')?calls[1][1]:calls[0][1]);
    expect(options).toMatchObject({timeout:1800000,maxBuffer:outputLimit,stdio:['ignore','pipe','pipe']});
    expect(Object.keys(options.env).sort()).toEqual(['PATH','SystemRoot','TEMP','TMP','TMPDIR',
      ...(args.includes('tests/integration')?['NODE_ENV','NPM_CLIENT']:[])].sort());
    expect([base,head]).not.toContain(options.cwd);
    if (options.cwd!==work) expect(existsSync(options.cwd)).toBe(false);
  }
  expect(new Set(calls.map(call=>call[2].cwd)).size).toBe(3);
  expect(measure).toHaveBeenCalledWith('example.js',10,expect.any(Function),'after-fix',work);
});

test('patch-only failure parks before measurement and yields a safe actionable summary',()=>{
  const run=spawn.getMockImplementation()!;
  spawn.mockImplementation((command:string,args:string[],options:{cwd:string})=>options.cwd===work && args.includes('tests/integration')?
    {status:1,stderr:Buffer.from('FAIL tests/integration/foo.js\nTOKEN=leak')}:run(command,args,options));
  const log=vi.fn();
  const result=proveDetailed(work,'example.js',log);
  expect(result).toMatchObject({classification:'patch-introduced',recovered:false});
  expect(result.summary).toContain('tests/integration/foo.js');
  expect(JSON.stringify([result,log.mock.calls])).not.toContain('leak');
  expect(measure).not.toHaveBeenCalled();
});

test('a failed recovery reading never includes untrusted CLI output',()=>{
  vi.mocked(measure).mockReturnValue({file:'example.js',aa:[],ab:[],durationMs:1,error:'raw private stderr'});
  const result=proveDetailed(work,'example.js',vi.fn());
  expect(result).toMatchObject({classification:'recovery-unproven',recovered:false});
  expect(JSON.stringify(result)).not.toContain('private');
});
