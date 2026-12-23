import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

// Create an explicitly derived publication from a verified prefix, not a replacement for the original.
const root=resolve(process.argv[2]);
const receipts=resolve('.gate-zero/audits');
const revision='f7b4ed049288970c5a2d1babe1f18b21ef3043bc';
const stamp=new Date().toISOString();
const gate={project:'TheWeirdDee_catchpole',branch:'main',revision,original:'not checked: no analysis for '+revision,
  observed:'2026-12-23T14:55:16.725Z',analysis:'6e91b693-c5bb-4fbb-b962-b721ab6eb9b0',status:'OK',coverage:84.9,open:0,
  ci:'https://github.com/TheWeirdDee/catchpole/actions/runs/51352167179',scope:'Catchpole only; not a repair gate'};
const sha=data=>createHash('sha256').update(data).digest('hex');
const pct=n=>(n*100).toFixed(2)+'%';
const forbidden=/(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{15}|(?:squ|sqp|sqa)_[a-f0-9]{20}|bearer\s+\S+|-----BEGIN .*PRIVATE KEY|\b[A-Z]:[\\/]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}|PRD-catchpole|\.env\b)/i;
function publish(id,name) {
  const source=join(root,id), dest=resolve('runs',name);
  if (source===dest||existsSync(join(dest,'private'))) throw Error('Never write inside original evidence');
  const latest=readdirSync(receipts).filter(n=>n.startsWith(id+'-')).sort().at(-1);
  const {result:r,samples}=JSON.parse(readFileSync(join(receipts,latest),'utf8'));
  const fixture=r.revision==='fixture';
  if (!fixture) assert.equal(r.revision,revision);
  assert.ok(!r.incomplete && !r.repeats && !r.missing);
  const lines=readFileSync(join(source,'run.log.jsonl'),'utf8').split('\n').slice(0,r.entries);
  let prev='0'.repeat(64), derived=prev;
  const redactions=[],rows=[],outputs=new Map();
  const log=lines.map((line,i)=>{
    const e=JSON.parse(line);
    assert.equal(e.prevHash,prev);
    prev=sha(line);
    if (e.status==='error'&&e.message.includes('EPERM')&&e.message.includes('rename')) {
      redactions.push(i+1);
      e.message='EPERM: rename failed (local paths redacted)';
    }
    if(e.role==='Alert'&&e.status==='info') rows.push({...JSON.parse(e.message),sample:rows.length});
    const text=JSON.stringify({...e,prevHash:derived});
    derived=sha(text);
    return text;
  });
  assert.equal(prev,r.tail);
  assert.equal(rows.length,samples.length);
  for (const [index,[file,digest]] of samples.entries()) {
    assert.equal(file,`samples-${index}.json`);
    const text=readFileSync(join(source,file),'utf8');
    assert.equal(sha(text),digest);
    assert.equal(JSON.parse(text).file,rows[index].file);
    outputs.set(file,text);
  }
  outputs.set('run.log.jsonl',log.join('\n')+'\n');
  if(!fixture) {
    const patch=readFileSync(join(source,'private','repair.patch'),'utf8');
    assert.equal(sha(patch),r.patchHash);
    assert.equal(r.patchHash,'9f091ed74e06e46881af6db57e061d62a0dc95fd49156a92873484c16eb5f37f');
    outputs.set('repair.patch',patch);
    outputs.set('reconciliation.json',JSON.stringify(gate,null,2));
  }
  const info=fixture?{Target:'Fixture data, planted slowdown',Method:'CPU sorting. Tirion and Sonar are stand-ins.',Machine:'Windows 11',Repair:'Not applicable',Proof:'Recovery test only'}:{
    Target:'prettier/prettier #12261 · historical replay, c2599d4 → 14a952a',Method:'Cold CLI, 10 A/A and 10 A/B pairs per input. Supplied revision pair; not a blind discovery.',Machine:'Intel Core i7-10510U, 7.85 GiB RAM, Windows 11, Node 24.13.1',
    Repair:'One local Tirion proposal, parked during the run. No PR or merge.',Proof:'Rebuild passed (580.670 s). Integration exited 1 (14.298 s). Performance not reached during the run.','Follow-up':'Outside the run: the proof setup was at fault. Correctly built, the patch matches the parent on integration tests and measured -1.4% [-4.2%, +1.9%] over 40 pairs. See follow-up.json.',
    'Catchpole gate':gate.original,Reconciliation:`${gate.observed} • main f7b4ed0 passed, 84.9% new coverage, 0 open issues.`,
    'Patch gate':'Not checked. No verified target analysis.',Limitations:'One historical case. No blind bisection, verified releases or backports in this run. Power reported discharging at 14:46 UTC. Six hours before the cutoff impossible.'};
  const stats={started:r.start,updated:r.last,hours:r.elapsedMs/3600000,done:!!r.finalVerified,completed:rows.length,reused:r.reuses,inflight:r.inflight,lastHash:derived,armed:r.restarts.filter(([,msg])=>msg.startsWith('Armed')).length,repeated:r.repeats,errors:r.errors,chainVerified:true,productiveMs:r.successfulSampleMs};
  const evidence={id,derivedAt:stamp,observed:r.observed,originalTail:r.tail,redactions,entries:r.entries,originalRevision:r.revision,scope:'Verified prefix, derived hash chain. Not an independent timestamp signature.',windowMs:r.windowMs,activityMs:r.timings,restarts:r.restarts,untracked:'Orphan duration, provider wait, idle, operator and CPU times not separately instrumented.'};
  outputs.set('night.json',JSON.stringify({info,stats,rows,evidence},null,2));
  const md=[`# ${stats.done?'Finished':'In progress'} · ${id}`,'',`${stats.started} → ${stats.updated} · ${stats.hours.toFixed(3)} h elapsed · ${(stats.productiveMs/3600000).toFixed(3)} h successful sample batches`,
    '',`${rows.length} inputs: ${Object.entries(r.outcomes).map(([k,v])=>`${v} ${k}`).join(', ')}.`,
    `${stats.armed} armed kills · ${r.restarts.length} restarts · ${stats.reused} measurement reuses · ${stats.inflight} interrupted retries · ${stats.repeated} finished repeats.`,
    '',...Object.entries(info).map(([k,v])=>`- **${k}**: ${v}`),'','## Evidence','',`[Derived log](run.log.jsonl) · [Data](night.json) · ${redactions.length} local path redactions; original chain verified through entry ${r.entries}.`,
    ...fixture?[]:['[Tirion proposal](repair.patch) · [Manual follow-up](follow-up.json) · [Later gate check](reconciliation.json) · [Issue](https://github.com/prettier/prettier/issues/12261)'],
    '','## Interruptions','',...r.restarts.map(([at,msg])=>`- ${at} — ${msg}`),'','## Inputs','',...rows.map(row=>`- [${row.file}](samples-${row.sample}.json) — ${row.verdict}: ${row.reason??`${pct(row.effect)} [${pct(row.low)}, ${pct(row.high)}], noise ${pct(row.noise)}, threshold ${pct(row.threshold)}`}`)];
  outputs.set('report.md',md.join('\n')+'\n');
  for (const [file,text] of outputs) {
    const scan=file==='repair.patch'?text.replace('process.env.PRETTIER_TARGET','PRETTIER_TARGET'):text;
    assert.ok(!forbidden.test(scan),'Privacy review needed: '+file);
  }
  mkdirSync(dest,{recursive:true});
  for (const [file,text] of outputs) writeFileSync(join(dest,file),text);
  console.log(name,stats,redactions);
}
publish('prettier-20261223','prettier-20261223');
publish('plug-1798015643556','plug');
writeFileSync('runs/replay.json',JSON.stringify([{repo:'prettier/prettier',issue:'https://github.com/prettier/prettier/issues/12261',human:'14a952aafbe26c43d0d3855f492debf99c1abe20',verdict:'not scored',reason:'The supplied parent and culprit were compared directly. No blind replay result.'}],null,2));
