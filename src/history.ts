import { execFileSync } from 'node:child_process';
import { gitBinary } from './bench.ts';
import { hash } from './ledger.ts';
import type { workflow } from './workflow.ts';

// Local objects only, even for a partial clone. Ignore inherited GIT_DIR, replace
// refs and user aliases. Callers supply a trusted repository, never shell text.
function readGit(repo:string, ...args:string[]) {
  return execFileSync(gitBinary, ['--no-replace-objects','--no-optional-locks',
    '--literal-pathspecs','-c','core.quotePath=false','-c','protocol.allow=never',...args], {
    cwd:repo, encoding:'utf8', timeout:30_000, maxBuffer:16_000_000, windowsHide:true,
    env:{ PATH:process.env.PATH, SystemRoot:process.env.SystemRoot,
      GIT_NO_LAZY_FETCH:'1', GIT_TERMINAL_PROMPT:'0', GIT_CONFIG_NOSYSTEM:'1',
      GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null' },
    stdio:['ignore','pipe','pipe'],
  });
}

export function resolveCommit(repo:string, ref:string) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(ref) || ref.includes('..')) throw new Error('Invalid Git ref');
  return readGit(repo,'rev-parse','--verify','--end-of-options',`${ref}^{commit}`).trim();
}

/** Inclusive, oldest first. Reject side-branch bases rather than claiming a
 * regression was introduced by an arbitrary member of a topological ordering. */
export function firstParentRange(repo:string, from:string, to:string) {
  const start=resolveCommit(repo,from), end=resolveCommit(repo,to);
  if (start===end) return [start];
  const commits=readGit(repo,'rev-list','--first-parent','--reverse',`${start}..${end}`,'--').trim().split('\n');
  if (!commits[0] || readGit(repo,'show','-s','--format=%P',commits[0],'--').trim().split(' ')[0]!==start) {
    throw new Error('Expected a complete first-parent range');
  }
  return [start,...commits];
}

function lines(output:string) { return output.split('\n').filter(Boolean); }

/** Local snapshots only. `possible` is the whole union, including definite. */
export function releases(repo:string, candidates:readonly string[]) {
  if (!candidates.length) throw new Error('No candidates');
  const evidence=candidates.map(ref=>{
    const commit=resolveCommit(repo,ref);
    const tags=lines(readGit(repo,'tag','--contains',commit,'--format=%(refname:strip=2)'));
    const branches=lines(readGit(repo,'branch','-r','--contains',commit,
      '--format=%(if)%(symref)%(then)%(else)%(refname:strip=2)%(end)'));
    return {commit,tags,branches};
  });
  function combine(key:'tags'|'branches') {
    const possible=[...new Set(evidence.flatMap(row=>row[key]))].sort((a,b)=>a<b?-1:1);
    return {possible,definite:possible.filter(ref=>evidence.every(row=>row[key].includes(ref)))};
  }
  return {tags:combine('tags'),branches:combine('branches'),evidence};
}

/** Query only immutable objects, never the working tree. Paths are root-relative. */
export function attributionSource(repo:string, candidate:string, analyzed:string) {
  const commit=resolveCommit(repo,candidate), revision=resolveCommit(repo,analyzed);
  readGit(repo,'merge-base','--is-ancestor',commit,revision);
  const parent=readGit(repo,'show','-s','--format=%P',commit,'--').trim().split(' ')[0];
  if (!parent) throw new Error('No culprit parent');
  return {
    commit,revision,
    diff:(path:string)=>readGit(repo,'diff','--no-ext-diff','--no-textconv','--no-color','-U0',parent,commit,'--',path),
    blame:(path:string)=>readGit(repo,'blame','--line-porcelain','--no-textconv',revision,'--',path),
  };
}

export type Decision = { verdict:'good'|'bad'; reason?:string } | { verdict:'skip'; reason:string };
export type Probe = (baseline:string, candidate:string, phase:'search'|'confirm') => Decision | Promise<Decision>;
export interface Search {
  repo:string; good:string; bad:string;
  /** Unique identity of workload, build recipe, machine and measurement policy. */
  protocol:string;
  step:ReturnType<typeof workflow>;
  /** Build isolated copies, compare them and classify. Return skip for known
   * build failures or noisy samples; throw to abort on infrastructure failure. */
  probe:Probe;
}

/** Assumes a monotone change on the first-parent chain. `good` is the known
 * baseline; even the reportedly bad tip must demonstrate a regression. A
 * candidate list is inclusive and is not an attribution unless confirmed. */
export async function bisect({repo,good,bad,protocol,step,probe}:Search) {
  const chain=firstParentRange(repo,good,bad);
  if (chain.length<2 || !protocol.trim()) throw new Error('Expected distinct endpoints and a protocol');
  const id=hash(JSON.stringify(['first-parent-v1',protocol,chain]));
  const decisions:Array<Decision & {baseline:string; candidate:string; phase:'search'|'confirm'}>=[];
  async function compare(left:number, right:number, phase:'search'|'confirm') {
    const baseline=chain[left], candidate=chain[right];
    const decision=await step('Bisect',`bisect:${id}:${phase}:${baseline}:${candidate}`,async()=>{
      const result=await probe(baseline,candidate,phase);
      if (result.verdict==='skip' ? !result.reason?.trim() : !['good','bad'].includes(result.verdict)) {
        throw new Error('Invalid bisection decision');
      }
      return result;
    });
    decisions.push({...decision,baseline,candidate,phase});
    return decision.verdict;
  }
  let lo=0, hi=chain.length-1;
  if (await compare(lo,hi,'search')!=='bad') {
    return {status:'unconfirmed' as const, candidates:[], decisions};
  }
  const skipped=new Set<number>();
  while (hi-lo>1) {
    const middle=Math.floor((lo+hi)/2);
    let next=middle;
    // Prefer the closest untested neighbour. A skip never moves either bound.
    for (let distance=1; skipped.has(next); distance++) {
      if (middle+distance>=hi && middle-distance<=lo) {
        return {status:'range' as const, candidates:chain.slice(lo+1,hi+1), decisions};
      }
      if (middle+distance<hi && !skipped.has(middle+distance)) next=middle+distance;
      else if (middle-distance>lo) next=middle-distance;
    }
    const verdict=await compare(0,next,'search');
    if (verdict==='bad') hi=next;
    else if (verdict==='good') lo=next;
    else skipped.add(next);
  }
  if (await compare(lo,hi,'confirm')!=='bad') {
    return {status:'unconfirmed' as const, candidates:[], decisions};
  }
  return {status:'confirmed' as const, candidates:[chain[hi]], culprit:chain[hi], parent:chain[lo], decisions};
}
