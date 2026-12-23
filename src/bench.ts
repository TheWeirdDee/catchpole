import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { hash, type Log } from './ledger.ts';

export const pool = join(homedir(),'catchpole-work');
export const base = join(pool,'prettier-parent');
export const head = join(pool,'prettier-bad');
export const cli = (dir:string) => join(dir,'dist','bin-prettier.js');
export const gitBinary = process.platform==='win32' ? 'C:\\Program Files\\Git\\cmd\\git.exe' : '/usr/bin/git';
export const git = (cwd:string,...args:string[]) => execFileSync(gitBinary,args,{cwd,encoding:'utf8',maxBuffer:8_000_000}).trim();
export const parent = 'c2599d47145f7b4bd310f66edd69d9ca14b2c60d';
export const culprit = '14a952aafbe26c43d0d3855f492debf99c1abe20';
function inputBytes(file:string) {
  const name=resolve(base,file);
  if (!name.startsWith(resolve(base)+sep) || realpathSync(name)!==name) throw new Error('Input outside corpus');
  return readFileSync(name);
}
export function workload() {
  if (git(base,'rev-parse','HEAD') !== parent || git(head,'rev-parse','HEAD') !== culprit) throw new Error('Wrong revision pair');
  for (const dir of [base,head]) if (!existsSync(cli(dir))) throw new Error('Build both CLI distributions first');
  const tracked = git(base,'ls-files','-z','--','src','tests','scripts').split('\0');
  const seen = new Set<string>();
  const files = tracked.filter(file => {
    if (!/\.(js|ts|tsx|jsx|json|css|html|md|yaml|scss|vue|graphql)$/.test(file) || /invalid|errors?|__snapshots__|\.spec\./i.test(file)) return false;
    const bytes = inputBytes(file);
    const key = hash(bytes);
    if (!bytes.length || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return files.sort((a,b) => hash(a).localeCompare(hash(b)));
}

function format(dir:string, file:string, input:Buffer) {
  const start = performance.now();
  const result = spawnSync(process.execPath,[cli(dir),'--no-config','--no-editorconfig','--stdin-filepath',file],{
    cwd:dir,input,timeout:30000,maxBuffer:8_000_000,windowsHide:true,
    env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,NODE_ENV:'production'}
  });
  const ms = performance.now()-start;
  if (result.error || result.status !== 0) throw new Error(`CLI ${result.error?.name ?? result.status}: ${result.stderr?.toString().split('\n')[0]?.slice(0,120)}`);
  if (!result.stdout.length && input.toString().trim()) throw new Error('Missing formatter output');
  return {ms, digest:hash(result.stdout)};
}

export interface Pair {left:number; right:number; order:string}
export interface Reading {file:string; aa:Pair[]; ab:Pair[]; durationMs:number; error?:string}
export function ratio(p:Pair) {
  if (![p.left,p.right].every(value=>Number.isFinite(value)&&value>0)) throw new Error('Invalid duration in ms');
  return Math.log(p.right)-Math.log(p.left);
}
export function measure(file:string, rounds:number, log:Log, key:string, candidate=head):Reading {
  if (!Number.isSafeInteger(rounds)||rounds<1||rounds>100) throw new Error('Invalid rounds');
  const start = performance.now();
  const input = inputBytes(file);
  const aa:Pair[] = [], ab:Pair[] = [];
  function sample(control:boolean, round:number) {
    const rightDir = control ? base : candidate;
    const reverse = round%2===1;
    const first = format(reverse ? rightDir : base,file,input);
    const second = format(reverse ? base : rightDir,file,input);
    if (first.digest !== second.digest) throw new Error('Formatted output differs');
    const pair = {left:reverse?second.ms:first.ms,right:reverse?first.ms:second.ms,order:reverse?'BA':'AB'};
    (control?aa:ab).push(pair);
    log('Bench',key,'round',JSON.stringify({control,round,...pair}));
    if (round===0 && control && key!=='after-fix') process.send?.({checkpoint:key});
  }
  try {
    for (let i=0;i<rounds;i++) sample(true,i);
    for (let i=0;i<rounds;i++) sample(false,i);
    return {file,aa,ab,durationMs:performance.now()-start};
  } catch (error) {
    return {file,aa,ab,durationMs:performance.now()-start,error:String(error).replaceAll(pool,'<pool>')};
  }
}
