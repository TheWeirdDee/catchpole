import { createHash, randomUUID } from 'node:crypto';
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
  const staging = `${path}.${randomUUID()}.tmp`;
  writeFileSync(staging, contents, {flush:true,flag:'wx',mode:0o600});
  // Windows readers can briefly deny replacement. Never delete the previous good copy.
  for (let attempt=0;;attempt++) {
    try { renameSync(staging,path); return; }
    catch (error) {
      const code=(error as NodeJS.ErrnoException).code;
      if (attempt>=6 || !['EBUSY','EPERM','EACCES'].includes(code??'')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25*2**attempt);
    }
  }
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
    const safe=message.replaceAll(/(?:[A-Za-z]:[\\/]|\/)(?:Users|home)[\\/][^\s'"<>]+/gi,'<local-path>')
      .replaceAll(/(?:github_pat_|gh[pousr]_|sk-|sq[aup]_)[\w-]+|Bearer\s+\S+/gi,'<redacted>');
    const row = {at:new Date().toISOString(),role,stepKey,status,message:safe,prevHash};
    const line = JSON.stringify(row);
    appendFileSync(join(dir,'run.log.jsonl'),line+'\n',{flush:true});
    prevHash = hash(line);
    events.push(row);
    if (status !== 'reused' && status !== 'round') console.log(row.at,role,status,stepKey.slice(-40),safe.slice(0,100));
  };
}
export type Log = ReturnType<typeof logger>;
