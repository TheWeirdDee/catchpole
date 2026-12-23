import { join } from 'node:path';
import { save, hash, type Event } from './ledger.ts';
import { ratio, type Reading } from './bench.ts';
import { judge } from './stats.ts';

export function assess(reading: Reading, cases:number) {
  if (reading.error) return {file:reading.file, verdict:'skipped', reason:reading.error};
  return {file:reading.file,...judge(reading.aa.map(ratio),reading.ab.map(ratio),cases)};
}
export type Row = ReturnType<typeof assess>;
const pct = (value:number) => (value*100).toFixed(2)+'%';
export function report(dir:string, events:Event[], rows:Row[], info:Record<string,string>, done=false) {
  const started = events[0].at;
  const last = events.at(-1)!;
  const hours = (Date.parse(last.at)-Date.parse(started))/3600000;
  const count = (s:string) => events.filter(e=>e.role==='Bench' && e.status===s).length;
  const stats = {started,updated:last.at,hours,done,completed:rows.length,reused:count('reused'),inflight:count('rerun-inflight'),lastHash:hash(JSON.stringify(last))};
  const groups = ['regression','improvement','refused','no-change','not-judged','skipped'];
  const text = [`# Catchpole triage log, ${started.slice(0,10)}`, '', ...Object.entries(info).map(([key,value])=>`- ${key}: ${value}`),
    `- ${done?'Finished':'In progress'}: ${hours.toFixed(3)} h elapsed, ${rows.length} inputs processed.`,
    `- ${stats.reused} measurement reuses, ${stats.inflight} interrupted attempts restarted.`,
    '', '## Summary', '', '| Outcome | Count |','|---|---:|'];
  for (const group of groups) text.push(`| ${group} | ${rows.filter(r=>r.verdict===group).length} |`);
  for (const group of groups) {
    const items=rows.filter(r=>r.verdict===group);
    if (!items.length) continue;
    text.push('',`## ${group}`, '');
    for (const r of items) text.push(`- \`${r.file}\`: ` + (!('effect' in r) ? r.reason : `${pct(r.effect)} [${pct(r.low)}, ${pct(r.high)}], threshold ${pct(r.threshold)}`));
  }
  text.push('', '## What went wrong', ...events.filter(e=>['error','discarded','restart'].includes(e.status)).map(e=>`- ${e.at} ${e.status} ${e.message}`));
  save(join(dir,'night.json'),JSON.stringify({info,stats,rows},null,2));
  save(join(dir,'report.md'),text.join('\n')+'\n');
}
