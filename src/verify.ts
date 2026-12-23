import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hash, history } from './ledger.ts';

const dir = process.argv[2];
if (!dir) throw new Error('Usage: npm run verify-log -- runs/<id>');
const events = history(dir);
const summary = JSON.parse(readFileSync(join(dir,'night.json'),'utf8'));
if (!events.length || hash(JSON.stringify(events.at(-1)))!==summary.stats.lastHash) throw new Error('Log tail differs from report');
const finished = new Set<string>();
let started=0;
for(const event of events) {
  if(event.role!=='Bench') continue;
  if(event.status==='started') {
    if(finished.has(event.stepKey)) throw new Error('Repeated finished measurement: '+event.stepKey);
    started++;
  }
  if(event.status==='ran'||event.status==='reused') finished.add(event.stepKey);
}
if (finished.size!==summary.stats.completed) throw new Error('Measurement count mismatch');
console.log('Chain valid:',events.length,'events,',finished.size,'finished,',started,'attempts,',summary.stats.hours,'hours. Complete:',summary.stats.done);
