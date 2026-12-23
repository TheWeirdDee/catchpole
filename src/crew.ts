import { existsSync, readFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { base, head, parent, culprit, pool, git, measure, workload, type Reading } from './bench.ts';
import { history, logger, hash, save, runDirectory } from './ledger.ts';
import { workflow } from './workflow.ts';
import { assess, report, type Row } from './report.ts';
import { repair } from './repair.ts';
import { gate } from './sonar.ts';
import { prove } from './prover.ts';

const mode = process.argv[2];
const dir = runDirectory(process.argv[3]);
const events = history(dir);
const log = logger(dir,events);
const step = workflow(dir,events,log);
const drill = mode==='plug';
const live = mode==='night';
const rounds = live?10:3;
const revision = drill?'fixture':git(process.cwd(),'rev-parse','HEAD');
const protocol = {mode,rounds,revision,node:process.version,bootstrap:10000,seed:143221};
const fingerprint = hash(JSON.stringify(protocol));
if (events.length && events[0].stepKey !== fingerprint) throw new Error('Run mode, revision or protocol changed; choose a new ID');
if (!events.length) log('Keeper',fingerprint,'info',JSON.stringify(protocol));
const rows:Row[] = [];
const info:Record<string,string> = {
  Target:drill?'CPU fixture, planted extra sorting; Tirion and SonarQube are stand-ins':`Replay of history: prettier/prettier ${parent}..${culprit} (issue #12261)`,
  Method:drill?'Fixture timing':'Cold CLI, identical stdin, alternating A/A and A/B, output equality required',
  Machine:`${cpus()[0].model}, ${totalmem()} bytes RAM`,
  Protocol:fingerprint, 'Catchpole gate':drill?'stand-in':'not checked',
  Repair:drill?'stand-in':'No confirmed case yet', 'Patch gate':'not checked; no automatic merge'
};
function fixture(index:number,key:string):Reading {
  const start=Date.now();
  const input=Array.from({length:20000},(_,i)=>(i*12347+index)%20011);
  function time(repeats:number) {
    const t=performance.now();
    for(let i=0;i<repeats;i++) input.toSorted((a,b)=>a-b);
    return performance.now()-t;
  }
  process.send?.({checkpoint:key});
  const pairs=(n:number)=>Array.from({length:12},()=>({left:time(1),right:time(n),order:'AB'}));
  const aa=pairs(1),ab=pairs(5);
  return {file:`fixture-${index}`,aa,ab,durationMs:Date.now()-start};
}

async function propose(row:Row) {
  const work=join(pool,`repair-${hash(dir).slice(0,12)}`);
  const result=await step('Fix','repair:'+culprit,()=>repair({base,head,work,runDir:join(dir,'private'),
    evidence:`Cold built CLI startup; see src/language-js/parse/parsers.js. Avoid eager loading unrelated parsers. ${JSON.stringify(row)}`}));
  info.Repair = result.status+': '+result.detail;
  log('Fix','proposal','info',info.Repair);
  if (result.patch) {
    info.Proof = await step('Prover','prove:'+culprit,()=>{
      try { return prove(work,row.file,log); }
      catch { return 'Parked: isolated proof could not run'; }
    });
    log('Prover','decision','info',info.Proof);
  }
}

async function run() {
  const manifest=join(dir,'manifest.json');
  if (!existsSync(manifest)) {
    const files = drill ? Array.from({length:6},(_,i)=>`fixture-${i}`) : workload();
    if (!files.length) throw new Error('No benchmark inputs');
    save(manifest,JSON.stringify({protocol,files:mode==='smoke'?['index.js','src/main/core.js','src/cli/format.js']:files}));
  }
  const {files}:{files:string[]}=JSON.parse(readFileSync(manifest,'utf8'));
  if (drill) console.log(info.Target);
  if (!drill) {
    info['Catchpole gate']=await step('Gatekeeper','gate:'+revision,()=>gate(revision));
    log('Gatekeeper','catchpole','info',info['Catchpole gate']);
  }
  let elapsed=0;
  let proposed=false;
  for (const [i,file] of files.entries()) {
    const key=`measure:${fingerprint}:${drill?'fixture':parent+':'+culprit}:${file}`;
    const reading = await step('Bench',key,()=>drill?fixture(i,key):measure(file,rounds,log,key));
    if (!reading.error) elapsed+=reading.durationMs;
    const row = await step('Alert','judge:'+key,()=>assess(reading,files.length));
    rows.push(row);
    if (!existsSync(join(dir,`samples-${i}.json`))) {
      save(join(dir,`samples-${i}.json`),JSON.stringify(reading));
      log('Alert',key,'info',JSON.stringify(row));
    }
    if (live && row.verdict==='regression' && !proposed) {
      proposed=true;
      await propose(row);
    }
    if (i===0 || rows.length%10===0 || proposed && rows.length<10) report(dir,events,rows,info);
    if (live && elapsed>=6*3600000) break;
  }
  if (!rows.some(r=>r.verdict!=='skipped')) throw new Error('No successful benchmarks');
  log('Reporter','summary','info',`${rows.length} inputs, ${elapsed} ms benchmark time`);
  report(dir,events,rows,info,true);
  if (drill && !rows.some(r=>r.verdict==='regression')) throw new Error('Planted slowdown not detected');
}
try { await run(); } catch (error) {
  log('Keeper','failure','error',String(error).replaceAll(pool,'<pool>'));
  report(dir,events,rows,info);
  process.exitCode=1;
}
