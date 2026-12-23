import { afterEach, beforeEach, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitBinary } from '../src/bench.ts';
import { bisect, firstParentRange, type Probe } from '../src/history.ts';
import { history, logger } from '../src/ledger.ts';
import { replay } from '../src/replay.ts';
import { workflow } from '../src/workflow.ts';

let repo:string, dir:string, chain:string[];
function git(...args:string[]) {
  return execFileSync(gitBinary,['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd:repo,encoding:'utf8',env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'},
  }).trim();
}
function commit(cost:string) {
  writeFileSync(join(repo,'cost'),cost);
  git('add','cost');
  git('commit','-qm','change');
  return git('rev-parse','HEAD');
}
beforeEach(()=>{
  repo=mkdtempSync(join(tmpdir(),'history-'));
  dir=join(repo,'run');
  mkdirSync(join(dir,'private'),{recursive:true});
  git('init','--template=','-q');
  chain=['10','11','broken','12','50','51'].map(commit);
  git('tag','v1',chain[1]);
  git('tag','v2',chain[2]);
  git('tag','v3',chain[5]);
  git('update-ref','refs/remotes/origin/release/2',chain[2]);
  git('update-ref','refs/remotes/origin/release/3',chain[5]);
});
afterEach(()=>rmSync(repo,{recursive:true,force:true}));
function input(probe:Probe) {
  const events=history(dir);
  return {repo,good:chain[0],bad:chain[5],protocol:'cost-v1',step:workflow(dir,events,logger(dir,events)),probe};
}
// Deterministic build and measurement stand-in, reading the pinned blob only.
const measure:Probe=(left,right)=>{
  const cost=(sha:string)=>Number(git('show',`${sha}:cost`));
  if (!Number.isFinite(cost(right))) return {verdict:'skip',reason:'build failed'};
  return {verdict:cost(right)>2*cost(left)?'bad':'good'};
};

test('skips a nonbuild, finds planted slowdown, confirms with parent and replays Omega decisions',async()=>{
  const before=git('status','--porcelain','--untracked-files=no');
  const result=await replay(input(measure));
  expect(result.search).toMatchObject({status:'confirmed',culprit:chain[4],parent:chain[3]});
  expect(result.search.decisions).toContainEqual(expect.objectContaining({candidate:chain[2],verdict:'skip'}));
  expect(result.search.decisions.at(-1)).toMatchObject({phase:'confirm',baseline:chain[3],candidate:chain[4]});
  expect(result.release?.tags.definite).toEqual(['v3']);
  expect(await replay(input(()=>{throw new Error('must not rebuild');}))).toEqual(result);
  expect(history(dir).filter(e=>e.status==='reused')).toHaveLength(result.search.decisions.length);
  expect(git('status','--porcelain','--untracked-files=no')).toBe(before);
  expect(git('rev-parse','HEAD')).toBe(chain[5]);
});

test('adjacent skips remain possible; branches and tags distinguish union from intersection',async()=>{
  const result=await replay(input((left,right,phase)=>right===chain[3]
    ? {verdict:'skip',reason:'noisy'} : measure(left,right,phase)));
  expect(result.search).toMatchObject({status:'range',candidates:chain.slice(2,5)});
  expect(result.search).not.toHaveProperty('culprit');
  expect(result.release?.tags).toEqual({possible:['v2','v3'],definite:['v3']});
  expect(result.release?.branches).toEqual({possible:['origin/release/2','origin/release/3'],definite:['origin/release/3']});
  expect(result.attribution.status).toBe('not checked');
});

test('tip or parent measurement can veto a result',async()=>{
  expect((await bisect(input(()=>({verdict:'good'})))).status).toBe('unconfirmed');
  const different=input((left,right,phase)=>phase==='confirm'?{verdict:'good'}:measure(left,right,phase));
  const result=await replay({...different,protocol:'v2'});
  expect(result.search.status).toBe('unconfirmed');
  expect(result.release).toBeUndefined();
});

test('rejects reversed intervals and option-like revisions',()=>{
  expect(()=>firstParentRange(repo,chain[4],chain[0])).toThrow('first-parent');
  expect(()=>firstParentRange(repo,'--all','HEAD')).toThrow('Invalid Git ref');
});
