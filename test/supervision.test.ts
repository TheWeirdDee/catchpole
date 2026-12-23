import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { logger } from '../src/ledger.ts';
import { report } from '../src/report.ts';
import type { Event } from '../src/ledger.ts';

const mocks=vi.hoisted(()=>({fork:vi.fn(),spawnSync:vi.fn(),temp:''}));
vi.mock('node:child_process',()=>({fork:mocks.fork,spawnSync:mocks.spawnSync,execFileSync:vi.fn()}));
vi.mock('node:os',async original=>{
  const os=await original<typeof import('node:os')>();
  return {...os,tmpdir:()=>mocks.temp||os.tmpdir()};
});
const originalArgs=process.argv;
const originalCwd=process.cwd();
beforeEach(()=>{
  vi.resetModules();
  mocks.temp=mkdtempSync(join(tmpdir(),'supervise-'));
  vi.spyOn(process,'cwd').mockReturnValue(mocks.temp);
});
afterEach(()=>{
  process.argv=originalArgs;
  vi.restoreAllMocks();
  vi.resetAllMocks();
  rmSync(mocks.temp,{recursive:true,force:true});
  mocks.temp='';
  expect(process.cwd()).toBe(originalCwd);
});
test('keeper records an armed kill before starting a replacement',async()=>{
  process.argv=['node','keeper','smoke','test-run'];
  const kill=vi.fn(()=>true);
  let attempt=0;
  mocks.fork.mockImplementation(()=>{
    const child=Object.assign(new EventEmitter(),{pid:process.pid,kill});
    queueMicrotask(()=>{
      if (++attempt===1) {
        child.emit('message',{checkpoint:'first'});
        child.emit('message',{checkpoint:'second'});
        child.emit('close',null);
      } else child.emit('close',0);
    });
    return child;
  });
  await import('../src/keeper.ts');
  expect(kill).toHaveBeenCalledWith('SIGKILL');
  expect(attempt).toBe(2);
});
test('a live lock blocks concurrent keepers',async()=>{
  process.argv=['node','keeper','night','locked'];
  writeFileSync(join(mocks.temp,'.catchpole-measure.lock'),String(process.pid));
  await expect(import('../src/keeper.ts')).rejects.toThrow('Another keeper');
});
test('drill rejects a worker that exits without any recovery evidence',async()=>{
  process.argv=['node','keeper','plug','empty'];
  mocks.fork.mockImplementation(()=>{
    const child=Object.assign(new EventEmitter(),{pid:process.pid});
    queueMicrotask(()=>child.emit('close',0));
    return child;
  });
  await expect(import('../src/keeper.ts')).rejects.toThrow('Recovery counts failed');
});
test('invalid IDs cannot escape the evidence directory',async()=>{
  process.argv=['node','keeper','night','../private'];
  await expect(import('../src/keeper.ts')).rejects.toThrow('safe run ID');
});
test('verifier checks the final line against the report',async()=>{
  const events:Event[]=[];
  const dir=join(mocks.temp,'runs','example');
  mkdirSync(dir,{recursive:true});
  logger(dir,events)('Bench','sample','ran');
  report(dir,events,[{file:'x',verdict:'skipped',reason:'test'}],{},true);
  process.argv=['node','verify',dir];
  await import('../src/verify.ts');
  vi.resetModules();
  writeFileSync(join(dir,'run.log.jsonl'),'');
  await expect(import('../src/verify.ts')).rejects.toThrow('tail');
});
test('untrusted arguments cannot select an external evidence directory',async()=>{
  mkdirSync(join(mocks.temp,'runs','example'),{recursive:true});
  process.argv=['node','verify','../example'];
  await expect(import('../src/verify.ts')).rejects.toThrow('existing run');
});
test('proof refuses failed rebuilds or integration failures',async()=>{
  const {prove}=await import('../src/prover.ts');
  mkdirSync(join(mocks.temp,'node_modules'));
  const {culprit,gitBinary}=await import('../src/bench.ts');
  let failBuild=true;
  mocks.spawnSync.mockImplementation((command:string,args:string[])=>{
    if (command===gitBinary) {
      if (args[0]==='clone') mkdirSync(join(args.at(-1)!,'node_modules'),{recursive:true});
      return {status:0,stdout:Buffer.from(args[0]==='rev-parse'?culprit:'fixture patch')};
    }
    return {status:failBuild || args.includes('tests/integration')?1:0};
  });
  expect(prove(mocks.temp,'test.js',vi.fn())).toContain('rebuild failed');
  failBuild=false;
  expect(prove(mocks.temp,'test.js',vi.fn())).toContain('integration tests failed');
});
