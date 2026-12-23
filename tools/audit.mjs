import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { strict as assert } from 'node:assert';

// Read the append-only stream once; never open the active report or its staging files.
const root=resolve(process.argv[2]??'runs');
const out=resolve(process.argv[3]??'.gate-zero/audits');
const sha=value=>createHash('sha256').update(value).digest('hex');
const stamp=new Date().toISOString();
const deadline=Date.parse('2026-12-23T18:29:00Z');
const secrets=/(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{15}|(?:squ|sqp|sqa)_[a-f0-9]{20}|bearer\s+\S+|-----BEGIN .*PRIVATE KEY|[A-Z]:[\\/]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,})/i;
function audit(dir) {
  const read=name=>readFileSync(join(dir,name),'utf8');
  const raw=read('run.log.jsonl');
  const lines=raw.split('\n');
  const incomplete=Boolean(lines.pop());
  let prev='0'.repeat(64), prior=0, repeats=0, reuses=0, inflight=0, total=0, errors=0;
  const finished=new Set(), inProgress=new Map(), timings={}, outcomes={}, pending=new Map();
  const restarts=[], sensitive=[], samples=[], measurements=new Set();
  let lastDone, last, start, summary=false, missing=0;
  for(const [index,line] of lines.entries()) {
    const e=JSON.parse(line);
    assert.equal(e.prevHash,prev,`chain ${index+1}`);
    prev=sha(line);
    const time=Date.parse(e.at);
    assert.ok(Number.isFinite(time)&&time>=prior,'invalid or reversed clock');
    prior=time;
    start??=e.at;
    last=e.at;
    if(secrets.test(line)) sensitive.push(index+1);
    if(e.status==='restart') restarts.push([e.at,e.message]);
    if(e.status==='error') errors++;
    if(e.status==='started') {
      if(finished.has(e.stepKey)) repeats++;
      inProgress.set(e.stepKey,time);
    }
    if(e.status==='rerun-inflight') inflight++;
    if(e.status==='ran'||e.status==='reused') {
      if(e.status==='ran'&&inProgress.has(e.stepKey)) timings[e.role]=(timings[e.role]??0)+time-inProgress.get(e.stepKey);
      finished.add(e.stepKey);
      inProgress.delete(e.stepKey);
      lastDone=[e.at,e.role,e.stepKey];
      if(e.role==='Bench') {
        if(e.status==='reused') reuses++;
        measurements.add(e.stepKey);
      }
    }
    if(e.role==='Alert'&&e.status==='info') {
      const result=JSON.parse(e.message);
      assert.ok(!pending.has(result.file),'duplicate verdict');
      pending.set(result.file,result.verdict);
      outcomes[result.verdict]=(outcomes[result.verdict]??0)+1;
    }
    if(e.role==='Reporter'&&e.stepKey==='summary') summary=true;
  }
  const manifest=JSON.parse(read('manifest.json'));
  for(const [i,file] of manifest.files.entries()) {
    if(!pending.has(file)) continue;
    const name=`samples-${i}.json`;
    if(!existsSync(join(dir,name))) {missing++;continue;}
    const data=read(name), sample=JSON.parse(data);
    assert.equal(sample.file,file);
    if(secrets.test(data)) sensitive.push(name);
    if(!sample.error) {
      assert.ok(sample.durationMs>0);
      total+=sample.durationMs;
      for(const pair of [...sample.aa,...sample.ab]) assert.ok([pair.left,pair.right].every(v=>Number.isFinite(v)&&v>0));
    }
    samples.push([name,sha(data)]);
  }
  const revision=manifest.protocol.revision;
  const result={observed:stamp,revision,start,last,lastDone,entries:lines.length,tail:prev,incomplete,summary,
    elapsedMs:prior-Date.parse(start),windowMs:Math.max(0,Math.min(deadline,prior)-Date.parse(start)),successfulSampleMs:total,
    timings,distinctMeasured:measurements.size,reuses,inflight,repeats,errors,restarts,outcomes,missing,sensitive};
  if(existsSync(join(dir,'private','repair.patch'))) result.patchHash=sha(read('private/repair.patch'));
  if(summary && !incomplete) {
    const night=JSON.parse(read('night.json'));
    assert.equal(night.stats.lastHash,prev);
    assert.equal(night.stats.completed,measurements.size);
    assert.equal(night.stats.done,true);
    assert.equal(repeats,0);
    assert.equal(missing,0);
    assert.equal(night.rows.length,pending.size);
    for(const row of night.rows) assert.equal(row.verdict,pending.get(row.file));
    result.finalVerified=true;
  }
  return {result,samples};
}
mkdirSync(out,{recursive:true});
for(const entry of readdirSync(root,{withFileTypes:true})) {
  if(!entry.isDirectory()||!existsSync(join(root,entry.name,'run.log.jsonl'))) continue;
  const record=audit(join(root,entry.name));
  writeFileSync(join(out,`${entry.name}-${stamp.replaceAll(':','-')}.json`),JSON.stringify(record,null,2),{flag:'wx'});
  console.log(entry.name,JSON.stringify(record.result));
}
