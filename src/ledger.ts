import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Select an existing direct child, never open a caller-supplied path or symlink.
export function runDirectory(requested:string) {
  const root = resolve('runs');
  const entry = readdirSync(root,{withFileTypes:true}).find(item =>
    item.isDirectory() && /^[a-z0-9][a-z0-9-]{0,79}$/i.test(item.name) &&
    join(root,item.name) === resolve(requested));
  if (!entry) throw new Error('Expected an existing run under runs/');
  return join(root,entry.name);
}

export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export function save(path: string, contents: string) {
  writeFileSync(path + '.tmp', contents, {flush:true});
  renameSync(path + '.tmp', path);
}

export interface Event {
  at:string; role:string; stepKey:string; status:string; message:string; prevHash:string;
}
export function history(dir:string): Event[] {
  const file = join(dir, 'run.log.jsonl');
  if (!existsSync(file)) return [];
  const lines = readFileSync(file,'utf8').split('\n');
  if (lines.pop() !== '') throw new Error('Incomplete log line');
  let prev = '0'.repeat(64);
  const events = lines.map((line, i) => {
    const event:Event = JSON.parse(line);
    if (event.prevHash !== prev) throw new Error(`Hash chain broken at line ${i+1}`);
    prev = hash(line);
    return event;
  });
  return events;
}
export function logger(dir:string, events:Event[]) {
  const last = events.at(-1);
  let prevHash = last ? hash(JSON.stringify(last)) : '0'.repeat(64);
  return (role:string, stepKey:string, status:string, message='') => {
    const row = {at:new Date().toISOString(),role,stepKey,status,message,prevHash};
    const line = JSON.stringify(row);
    appendFileSync(join(dir,'run.log.jsonl'),line+'\n',{flush:true});
    prevHash = hash(line);
    events.push(row);
    if (status !== 'reused' && status !== 'round') console.log(row.at,role,status,stepKey.slice(-40),message.slice(0,100));
  };
}
export type Log = ReturnType<typeof logger>;
