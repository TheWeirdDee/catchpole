import { fork } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { history, logger } from './ledger.ts';

const [, ,mode,id = `${mode}-${Date.now()}`] = process.argv;
if (!['night','smoke','plug'].includes(mode) || !/^[a-z0-9][a-z0-9-]{0,79}$/i.test(id)) throw new Error('Expected mode and optional safe run ID');
const dir = resolve('runs',id);
for (const folder of [resolve('runs'),dir,join(dir,'private')]) {
  if(!existsSync(folder)) mkdirSync(folder,{mode:0o700});
  if(realpathSync(folder)!==folder) throw new Error('Run directory cannot be a link');
}
const lock = join(tmpdir(),'.catchpole-measure.lock');
function alive(pid:number) {
  try { process.kill(pid,0); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code==='ESRCH') return false; throw e; }
}
if (existsSync(lock)) {
  const pids = readFileSync(lock,'utf8').split(',').map(Number);
  if (pids.some(alive)) throw new Error('Another keeper or worker is running');
  unlinkSync(lock);
}
writeFileSync(lock,String(process.pid),{flag:'wx'});
async function supervise() {
  const prior = history(dir);
  const count = mode==='night'?3:1;
  let plugs = prior.filter(e=>e.status==='restart' && e.message.startsWith('Armed')).length;
  let failures = 0;
  while (true) {
    const allowed=['PATH','SystemRoot','USERPROFILE','APPDATA','LOCALAPPDATA','HOME','TEMP','TMP','TMPDIR','WINDIR','ComSpec'];
    const env=Object.fromEntries(allowed.filter(name=>process.env[name]).map(name=>[name,process.env[name]]));
    const child = fork(new URL('./crew.ts',import.meta.url),[mode,dir],{env,execArgv:[],stdio:['ignore','inherit','inherit','ipc']});
    writeFileSync(lock,`${process.pid},${child.pid}`);
    let remaining = mode==='night'?randomInt(5,25):mode==='plug'?5:2;
    let armed = '';
    child.on('message',(msg:{checkpoint:string})=>{
      if (plugs<count && msg.checkpoint && --remaining===0 && child.kill('SIGKILL')) armed=msg.checkpoint;
    });
    const code = await new Promise<number|null>((resolve,reject)=>{
      child.once('error',reject);
      child.once('close',resolve);
    });
    if (code===0 && !armed) break;
    if (armed) plugs++;
    else if (++failures>2) throw new Error(`Worker failed repeatedly (${code})`);
    logger(dir,history(dir))('Keeper',armed || 'worker','restart',armed?`Armed SIGKILL ${plugs}/${count} worker PID ${child.pid}`:`Unexpected exit ${code}`);
  }
  if (mode==='plug') {
    const events = history(dir).filter(e=>e.role==='Bench');
    const attempts = events.filter(e=>e.status==='started');
    const reused = events.filter(e=>e.status==='reused');
    const rerun = events.filter(e=>e.status==='rerun-inflight');
    if (reused.length!==4 || rerun.length!==1 || attempts.length!==7 || new Set(attempts.map(e=>e.stepKey)).size!==6) throw new Error('Recovery counts failed');
    console.log('4 measurements reused, 1 rerun in flight, 0 finished measurements repeated. PASS');
  }
}
console.log('Run:',id);
try { await supervise(); } finally { unlinkSync(lock); }
