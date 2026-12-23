import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { history } from '../src/ledger.ts';

const {fix,proof,sonar}=vi.hoisted(()=>({fix:vi.fn(),proof:vi.fn(),sonar:vi.fn()}));
vi.mock('../src/repair.ts',()=>({repair:fix}));
vi.mock('../src/prover.ts',()=>({proveDetailed:proof}));
vi.mock('../src/sonar.ts',()=>({gate:sonar}));
vi.mock('../src/bench.ts',async importOriginal=>({
  ...await importOriginal<typeof import('../src/bench.ts')>(),
  git:()=> 'test', workload:()=>['one.js','two.js','three.js'],
  measure:(file:string)=>({file,durationMs:500,aa:[{left:1,right:1}],ab:[{left:1,right:2}]})
}));
const argv=process.argv;
const root=mkdtempSync(join(tmpdir(),'crew-'));
const dir=join(root,'runs','night');
beforeEach(()=>{
  vi.resetModules();
  for(const mock of [fix,proof,sonar]) mock.mockReset();
  sonar.mockResolvedValue('OK for test');
  fix.mockResolvedValue({status:'proposed',detail:'fixture',patch:'mock.patch'});
  proof.mockReturnValue({summary:'not merged',classification:'historical',checks:[],recovered:false});
});
afterEach(()=>{
  process.argv=argv;
  vi.restoreAllMocks();
  rmSync(root,{recursive:true,force:true});
});
test('a night groups regressions into one repair and reuses the proposal on restart',async()=>{
  vi.spyOn(process,'cwd').mockReturnValue(root);
  mkdirSync(join(dir,'private'),{recursive:true});
  process.argv=['node','crew','night',dir];
  for(let i=0;i<2;i++) {
    vi.resetModules();
    await import('../src/crew.ts');
  }
  expect(fix).toHaveBeenCalledTimes(1);
  expect(proof).toHaveBeenCalledTimes(1);
  const events=history(dir);
  expect(events.filter(e=>e.role==='Bench' && e.status==='started')).toHaveLength(3);
  expect(events.filter(e=>e.role==='Bench' && e.status==='reused')).toHaveLength(3);
  const report=JSON.parse(readFileSync(join(dir,'night.json'),'utf8'));
  expect(report.stats.completed).toBe(3);
  expect(report.info.Proof).toBe('not merged');
  expect(report.info['Catchpole gate']).toBe('OK for test');
},60000);

async function night() {
  vi.spyOn(process,'cwd').mockReturnValue(root);
  mkdirSync(join(dir,'private'),{recursive:true});
  process.argv=['node','crew','night',dir];
  await import('../src/crew.ts');
  const permission=history(dir).filter(e=>e.stepKey==='repair-permission').map(e=>e.message);
  return {permission,info:JSON.parse(readFileSync(join(dir,'night.json'),'utf8')).info};
}
test.each(['ERROR for test','pending: no analysis for test','OK for another-revision'])('Gatekeeper parks the repair without calling Tirion: %s',async verdict=>{
  sonar.mockResolvedValue(verdict);
  const {permission,info}=await night();
  expect(fix).not.toHaveBeenCalled();
  expect(permission).toEqual(['parked: '+verdict]);
  expect(info.Repair).toContain('Parked by Gatekeeper');
  expect(info['Catchpole gate']).toBe(verdict);
},60000);
test('Gatekeeper asks again when SonarQube had no answer, then allows the repair',async()=>{
  sonar.mockResolvedValueOnce('pending: no analysis for test');
  const {permission}=await night();
  expect(sonar).toHaveBeenCalledTimes(2);
  expect(permission).toEqual(['allowed: OK for test']);
  expect(fix).toHaveBeenCalledTimes(1);
},60000);
