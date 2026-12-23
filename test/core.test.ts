import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { judge, median } from '../src/stats.ts';
import { history, logger, type Event } from '../src/ledger.ts';
import { workflow } from '../src/workflow.ts';
import { assess,report } from '../src/report.ts';

let dir:string;
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'ledger-'));
  mkdirSync(join(dir,'private'));
});
afterEach(()=>rmSync(dir,{recursive:true,force:true}));
const ratios=(effect:number)=>Array(10).fill(Math.log1p(effect));
test('noise floor and symmetric results',()=>{
  expect(judge(ratios(0),ratios(0)).verdict).toBe('no-change');
  expect(judge(ratios(.02),ratios(.1)).verdict).toBe('regression');
  expect(judge(ratios(.03),ratios(.04)).verdict).toBe('refused');
  expect(judge(ratios(.01),ratios(-.08)).verdict).toBe('improvement');
  expect(judge(ratios(.15),ratios(.4)).verdict).toBe('not-judged');
  const mixed=[.12,.08,.04,.01,.05,.1,.07];
  expect(judge(ratios(0),mixed)).toEqual(judge(ratios(0),mixed));
  expect(()=>median([])).toThrow();
});
test('Omega replays completed results from a new driver',async()=>{
  let calls=0;
  for(let i=0;i<2;i++) {
    const events=history(dir);
    const step=workflow(dir,events,logger(dir,events));
    expect(await step('Bench','paired',()=>++calls)).toBe(1);
  }
  expect(calls).toBe(1);
  expect(history(dir).map(e=>e.status)).toEqual(['started','ran','reused']);
});
test('interrupted measurements log a discard and rerun',async()=>{
  const events:Event[]=[];
  const log=logger(dir,events);
  log('Bench','key','started');
  await workflow(dir,events,log)('Bench','key',()=>42);
  expect(history(dir).map(e=>e.status)).toContain('rerun-inflight');
});
test('invalid history fails before reuse',()=>{
  const log=logger(dir,[]);
  log('Bench','one','ran');
  log('Bench','two','ran');
  const file=join(dir,'run.log.jsonl');
  writeFileSync(file,readFileSync(file,'utf8').replace('one','changed'));
  expect(()=>history(dir)).toThrow('Hash chain broken');
  writeFileSync(file,'{');
  expect(()=>history(dir)).toThrow('Incomplete');
});
test('report distinguishes skipped inputs from genuine regressions',()=>{
  const events:Event[]=[];
  const log=logger(dir,events);
  log('Bench','case','ran');
  log('Keeper','case','restart','test interruption');
  const aa=Array(10).fill({left:1,right:1,order:'AB'});
  const sample={file:'test.js',aa,ab:aa.map(()=>({left:1,right:2,order:'AB'})),durationMs:20};
  const rows=[assess(sample,2),assess({...sample,error:'parse failed'},2)];
  report(dir,events,rows,{Target:'fixture'},true);
  const markdown=readFileSync(join(dir,'report.md'),'utf8');
  expect(markdown).toContain('100.00%');
  expect(markdown).toContain('parse failed');
  expect(markdown).toContain('test interruption');
});
