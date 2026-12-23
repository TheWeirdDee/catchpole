import { afterEach, expect, test, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { history } from '../src/ledger.ts';

const {fix,proof}=vi.hoisted(()=>({fix:vi.fn(),proof:vi.fn()}));
vi.mock('../src/repair.ts',()=>({repair:fix}));
vi.mock('../src/prover.ts',()=>({proveDetailed:proof}));
vi.mock('../src/sonar.ts',()=>({gate:async()=> 'OK for test'}));
vi.mock('../src/bench.ts',async importOriginal=>({
  ...await importOriginal<typeof import('../src/bench.ts')>(),
  git:()=> 'test', workload:()=>['one.js','two.js','three.js'],
  measure:(file:string)=>({file,durationMs:500,aa:[{left:1,right:1}],ab:[{left:1,right:2}]})
}));
const argv=process.argv;
const root=mkdtempSync(join(tmpdir(),'crew-'));
const dir=join(root,'runs','night');
afterEach(()=>{
  process.argv=argv;
  vi.restoreAllMocks();
  rmSync(root,{recursive:true,force:true});
});
test('a night groups regressions into one repair and reuses the proposal on restart',async()=>{
  vi.spyOn(process,'cwd').mockReturnValue(root);
  mkdirSync(join(dir,'private'),{recursive:true});
  fix.mockResolvedValue({status:'proposed',detail:'fixture',patch:'mock.patch'});
  proof.mockReturnValue({summary:'not merged',classification:'historical',checks:[],recovered:false});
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
