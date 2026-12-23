import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const gitOutput=vi.hoisted(()=>vi.fn());
vi.mock('node:child_process',async original=>({...await original<typeof import('node:child_process')>(),execFileSync:gitOutput}));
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
test('corpus rejects wrong revisions and deduplicates compatible source inputs',()=>{
  gitOutput.mockReturnValueOnce('wrong');
  expect(()=>bench.workload()).toThrow('Wrong revision');
  gitOutput.mockReturnValueOnce(bench.parent).mockReturnValueOnce(bench.culprit)
    .mockReturnValueOnce('sample.js\0copy.js\0second.ts\0invalid.js\0empty.js\0file.exe\0');
  writeFileSync(join(bench.base,'copy.js'),'let x = 1;');
  writeFileSync(join(bench.base,'second.ts'),'const n:number=2;');
  writeFileSync(join(bench.base,'empty.js'),'');
  expect(bench.workload().sort()).toEqual(['sample.js','second.ts']);
  gitOutput.mockReturnValueOnce(bench.parent).mockReturnValueOnce(bench.culprit);
  rmSync(bench.cli(bench.head));
  expect(()=>bench.workload()).toThrow('Build both');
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
test('invalid inputs never launch formatting',()=>{
  expect(()=>bench.measure('../outside',1,vi.fn(),'test')).toThrow('outside corpus');
  expect(()=>bench.measure('sample.js',0,vi.fn(),'test')).toThrow('rounds');
  for(const left of [0,-1,Infinity,NaN]) expect(()=>bench.ratio({left,right:1,order:'AB'})).toThrow('duration');
});
test('pending polling records the completed analysis and refuses superseded results',async()=>{
  vi.stubEnv('SONAR_TOKEN','test');
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({analyses:[]}))
    .mockResolvedValueOnce(Response.json({analyses:[{revision:'abc',key:'x'}]}))
    .mockResolvedValueOnce(Response.json({projectStatus:{status:'OK'}}))
    .mockResolvedValueOnce(Response.json({analyses:[{revision:'new',key:'y'},{revision:'abc',key:'x'}]}));
  vi.stubGlobal('fetch',fetch);
  const {poll}=await import('../src/sonar.ts');
  const scope={project:'test',branch:'main',revision:'abc'};
  const states:string[]=[];
  await poll(scope,o=>states.push(o.state),2,0);
  expect(states).toEqual(['pending','completed','passed']);
  expect((await poll(scope,vi.fn())).state).toBe('superseded');
  expect(fetch).toHaveBeenCalledTimes(4);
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
