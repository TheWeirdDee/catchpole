import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp=vi.hoisted(()=>({home:''}));
vi.mock('node:os',async importOriginal=>({...await importOriginal<typeof import('node:os')>(),homedir:()=>temp.home}));
let bench:typeof import('../src/bench.ts');
beforeEach(async()=>{
  vi.resetModules();
  temp.home=mkdtempSync(join(tmpdir(),'bench-'));
  bench=await import('../src/bench.ts');
  for(const dir of [bench.base,bench.head]) {
    mkdirSync(join(dir,'dist'),{recursive:true});
    writeFileSync(bench.cli(dir),'process.stdin.pipe(process.stdout)');
  }
  writeFileSync(join(bench.base,'sample.js'),'let x = 1;');
});
afterEach(()=>{
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(temp.home,{recursive:true,force:true});
});
test('times fresh processes and alternates identical inputs',()=>{
  const log=vi.fn();
  const result=bench.measure('sample.js',2,log,'sample');
  expect(result.error).toBeUndefined();
  expect(result.aa.map(p=>p.order)).toEqual(['AB','BA']);
  expect(result.ab.map(p=>p.order)).toEqual(['AB','BA']);
  expect(result.ab.map(bench.ratio).every(Number.isFinite)).toBe(true);
  expect(log).toHaveBeenCalledTimes(4);
});
test.each(['process.exit(2)','console.log(123)'])('rejects incompatible formatter output %s',script=>{
  writeFileSync(bench.cli(bench.head),script);
  const result=bench.measure('sample.js',1,vi.fn(),'sample');
  expect(result.error).toBeTruthy();
  expect(result.ab).toHaveLength(0);
});
test('Sonar check matches the requested revision rather than the latest gate',async()=>{
  vi.stubEnv('SONAR_TOKEN','test');
  const get=vi.fn().mockResolvedValueOnce(Response.json({analyses:[{revision:'abc',key:'x'}]}))
    .mockResolvedValueOnce(Response.json({projectStatus:{status:'ERROR'}}))
    .mockResolvedValueOnce(Response.json({analyses:[]}))
    .mockResolvedValueOnce(new Response('',{status:403}));
  vi.stubGlobal('fetch',get);
  const {gate}=await import('../src/sonar.ts');
  expect(await gate('abc')).toBe('ERROR for abc');
  expect(get.mock.calls[1][0]).toContain('analysisId=x');
  expect(await gate('def')).toContain('no analysis');
  expect(await gate('abc')).toContain('403');
});
