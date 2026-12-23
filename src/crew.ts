import { existsSync, readFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { base, head, parent, culprit, pool, git, measure, workload, type Reading } from './bench.ts';
import { history, logger, hash, save, runDirectory } from './ledger.ts';
import { workflow } from './workflow.ts';
import { assess, report, type Row } from './report.ts';
import { repair } from './repair.ts';
import { gate } from './sonar.ts';
import { proveDetailed } from './prover.ts';

const mode = process.argv[2];
const dir = runDirectory(process.argv[3]);
const events = history(dir);
const log = logger(dir,events);
const step = workflow(dir,events,log);
const drill = mode==='plug';
const live = mode==='night';
const rounds = live?10:3;
const revision = drill?'fixture':git(process.cwd(),'rev-parse','HEAD');
const protocol = {version:2,repo:drill?'fixture':'prettier/prettier',mode,rounds:drill?12:rounds,revision,node:process.version,bootstrap:10000,seed:143221,unit:'ms',warmup:0,order:'AB/BA',floor:0.03,timeoutMs:30000};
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

// Reuse a final verdict; ask again while SonarQube has no answer for this revision.
async function readGate() {
  const checks=events.filter(e=>e.role==='Gatekeeper'&&e.stepKey==='catchpole');
  const previous=checks.at(-1)?.message;
  const verdict=previous?.startsWith('OK for ')||previous?.startsWith('ERROR for ')
    ? previous : await step('Gatekeeper',`gate:main:${revision}:${checks.length}`,()=>gate(revision,
      observation=>log('Gatekeeper','observation','info',JSON.stringify(observation)),live?8:1));
  info['Catchpole gate']=verdict;
  log('Gatekeeper','catchpole','info',verdict);
  return verdict;
}

// Fix may call Tirion only when SonarQube has passed the exact Catchpole revision that is running.
async function repairAllowed() {
  const known=info['Catchpole gate'];
  const verdict=known.startsWith('OK for ')||known.startsWith('ERROR for ') ? known : await readGate();
  const allowed=verdict===`OK for ${revision}`;
  log('Gatekeeper','repair-permission','info',`${allowed?'allowed':'parked'}: ${verdict}`);
  if(!allowed) info.Repair=`Parked by Gatekeeper before calling Tirion. SonarQube: ${verdict}`;
  return allowed;
}

async function propose(row:Row) {
  const runDir=join(dir,'private');
  const key=`${fingerprint}:${culprit}:${row.file}`;
  let evidence=await step('Inspector',`inspect:${key}`,()=>[
    `Cold CLI startup. Suspect parser loading, not proven. Changed source: ${git(head,'diff','--name-only',parent,culprit,'--','src').slice(0,1500)}`,
    `Preserve all parser modes and output. Check tests/integration. No input-specific shortcuts. Target Sonar not checked. ${JSON.stringify(row)}`,
    'The bundler only leaves requires matching ./parser- lazy; other parser requires are hoisted into startup.'
  ].join('\n'));
  for(let attempt=1;attempt<=3;attempt++) {
    const kind=attempt===3?'revert':'repair';
    const id=`${key}:${kind}:${attempt}`;
    const work=join(pool,`repair-${hash(dir+id).slice(0,16)}`);
    const result=await step('Fix',id,()=>repair({base,head,work,runDir,evidence,attempt,kind,priorSessions:1}));
    info.Repair=`${kind} ${attempt}: ${result.status}: ${result.detail}`;
    log('Fix','proposal','info',info.Repair);
    if (!result.patch) return;
    const proof=await step('Prover','prove:'+id,()=>proveDetailed(work,row.file,log));
    save(join(runDir,`proof-${attempt}.json`),JSON.stringify(proof,null,2));
    info.Proof=proof.summary;
    log('Prover','decision','info',info.Proof);
    if(proof.recovered) {
      info['Patch gate']='Parked: separate authorised target and revision-bound gate required';
      log('Gatekeeper','target','info',info['Patch gate']);
      return;
    }
    if(!['patch-introduced','recovery-unproven','build'].includes(proof.classification) ||
      proof.checks.some(check=>check.target!=='patched' && check.outcome!=='passed')) return;
    evidence+=`\nPrevious ${kind} rejected: ${proof.summary}\n${JSON.stringify(proof.checks.filter(c=>c.outcome!=='passed')).slice(0,4000)}\nPrevious diff: ${readFileSync(result.patch,'utf8').slice(0,6000)}`;
  }
}

async function run() {
  const manifest=join(dir,'manifest.json');
  if (!existsSync(manifest)) {
    const files = drill ? Array.from({length:6},(_,i)=>`fixture-${i}`) : workload();
    if (!files.length) throw new Error('No benchmark inputs');
    save(manifest,JSON.stringify({protocol,files:mode==='smoke'?['index.js','src/main/core.js','src/cli/format.js']:files}));
  }
  const data:{files:string[];protocol:unknown}=JSON.parse(readFileSync(manifest,'utf8'));
  const {files}=data;
  if (hash(JSON.stringify(data.protocol))!==fingerprint || files.length!==new Set(files).size) throw new Error('Invalid manifest');
  const identity=hash(JSON.stringify(files));
  const original=events.find(e=>e.role==='Discovery');
  if(original && original.stepKey!==identity) throw new Error('Corpus changed');
  if(!original) log('Discovery',identity,'info',`${files.length} inputs, PID ${process.pid}`);
  log('Keeper','worker','info',`worker PID ${process.pid}, parent ${process.ppid}`);
  if (drill) console.log(info.Target);
  if (!drill) await readGate();
  let elapsed=0;
  let proposed=false;
  for (const [i,file] of files.entries()) {
    const key=`measure:${protocol.repo}:${fingerprint}:${drill?'fixture':parent+':'+culprit}:${file}`;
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
      if (await repairAllowed()) await propose(row);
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
