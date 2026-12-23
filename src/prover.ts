import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { base, head, parent, culprit, gitBinary, measure } from './bench.ts';
import { hash, type Log } from './ledger.ts';
import { assess } from './report.ts';
import { classify, diagnose, outputLimit, type Classification, type Diagnostic, type Invocation, type Target } from './diagnostics.ts';

export interface ProofResult {
  classification:Classification;
  recovered:boolean;
  summary:string;
  checks:Diagnostic[];
  patchHash?:string;
}
const rebuild=['--openssl-legacy-provider','--max-old-space-size=3072','scripts/build/build.mjs'];
const integration=['node_modules/jest/bin/jest.js','tests/integration','--runInBand','--ci'];

// Production tests install the packed build. Prettier defaults to Yarn, which need not be on PATH.
const production={NODE_ENV:'production',NPM_CLIENT:'npm'};

// Read the bundled npm version without running a package manager or fetching anything.
function packageManager() {
  const bin=dirname(process.execPath);
  for (const root of [bin,join(bin,'..','lib')]) {
    try {
      const {version}=JSON.parse(readFileSync(join(root,'node_modules','npm','package.json'),'utf8'));
      if (typeof version==='string' && /^\d+\.\d+\.\d+$/.test(version)) return 'npm '+version;
    } catch { /* Not every Node distribution bundles npm. */ }
  }
  return 'npm unavailable';
}

// Rollup resolves a junction to its real path outside the checkout, which changes the built
// parsers (TypeScript fails to load). Always give a build its own complete copy.
export function copyModules(from:string,to:string) {
  if (existsSync(to)) return;
  const staging=to+'.partial';
  rmSync(staging,{recursive:true,force:true});
  cpSync(from,staging,{recursive:true,verbatimSymlinks:true});
  renameSync(staging,to);
}

function compare(log:Log,work?:string) {
  const checks:Diagnostic[]=[];
  const manager=packageManager();
  let patchHash:string|undefined;
  function run(target:Target,root:string) {
    const patched=target==='patched';
    const source=target==='parent'?base:head;
    const commit=target==='parent'?parent:culprit;
    const cwd=patched?work!:join(root,target);
    const scratch=join(root,`${target}-tmp`);
    const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:scratch,TMP:scratch,TMPDIR:scratch};
    function invocation(stage:Invocation['stage'],command:string,args:string[]):Invocation {
      return {target,commit,patchHash:patched?patchHash:undefined,packageManager:manager,stage,command,args,cwd:`<${target}>`,
        env:{SystemRoot:'<inherited>',PATH:'<inherited>',TEMP:'<scratch>',TMP:'<scratch>',TMPDIR:'<scratch>',
          ...(stage==='integration'?production:{})},
        startedAt:new Date().toISOString(),timeoutMs:stage==='prepare'?60000:1800000};
    }
    function record(check:Diagnostic) {
      checks.push(check);
      log('Prover',`${target}:${check.stage}`,'info',JSON.stringify(check));
      return check.outcome==='passed';
    }
    function prepare(args:string[],display=args) {
      const call=invocation('prepare','git',display);
      if (args[0]==='clone') call.cwd='<scratch-root>';
      const result=spawnSync(gitBinary,args,{cwd:args[0]==='clone'?root:cwd,env,timeout:call.timeoutMs,
        windowsHide:true,maxBuffer:outputLimit,stdio:['ignore','pipe','pipe']});
      // Git stdout can contain the entire patch. Never send it through the test reporter.
      if (result.error || result.status!==0 || result.signal) {
        record(diagnose(call,{...result,stdout:null}));
        return;
      }
      return result.stdout;
    }
    function check(stage:'rebuild'|'integration',args:string[]) {
      const call=invocation(stage,'node',args);
      log('Prover',`${target}:${stage}`,'info','started');
      const result=spawnSync(process.execPath,args,{cwd,env:stage==='integration'?{...env,...production}:env,
        timeout:call.timeoutMs,maxBuffer:outputLimit,stdio:['ignore','pipe','pipe'],windowsHide:true});
      return record(diagnose(call,result));
    }
    try {
      mkdirSync(scratch);
      if (patched) {
        const revision=prepare(['rev-parse','HEAD']);
        if (!revision) return;
        if (revision.toString().trim()!==commit) throw new Error();
        const patch=prepare(['diff','--no-ext-diff','--no-textconv','--binary',commit,'--','src']);
        if (!patch) return;
        if (!patch.length) throw new Error();
        patchHash=hash(patch);
      } else {
        // Do not build, test or create Git worktree metadata in either measured tree.
        const clone=['clone','--local','--no-hardlinks','--no-checkout'];
        if (!prepare([...clone,source,cwd],[...clone,`<${target}-source>`,`<${target}>`])) return;
        if (!prepare(['checkout','--detach',commit])) return;
      }
      copyModules(join(source,'node_modules'),join(cwd,'node_modules'));
      if (check('rebuild',rebuild)) check('integration',integration);
    } catch {
      record(diagnose(invocation('prepare','workspace',[]),{status:null,error:new Error()}));
    }
  }
  const root=mkdtempSync(join(tmpdir(),'catchpole-proof-'));
  try {
    run('parent',root);
    run('bad',root);
    if (work) run('patched',root);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
  return {checks,patchHash};
}

function diagnosticSummary(checks:Diagnostic[],classification:Classification) {
  const failed=checks.filter(check=>check.outcome!=='passed');
  if (!failed.length) return 'Parent and bad rebuild and integration tests passed.';
  const details=failed.map(check=>{
    const stage=check.stage==='integration'?'integration tests':check.stage;
    const reason=check.hints[0]??check.failures[0]?.name??`exit ${check.exitCode??check.outcome}`;
    return `${check.target} ${stage} failed (${check.outcome}: ${reason})`;
  });
  return `Parked: ${classification}. ${details.join('; ')}`;
}

export function proveDetailed(work:string,file:string,log:Log):ProofResult {
  let evidence:Pick<ProofResult,'checks'|'patchHash'>={checks:[]};
  try {
    if (!work) throw new Error();
    evidence=compare(log,work);
    const classification=classify(evidence.checks);
    if (classification!=='passed') return {...evidence,classification,recovered:false,
      summary:diagnosticSummary(evidence.checks,classification)};
    if (!evidence.patchHash || evidence.checks.length!==6) throw new Error();
    const sample=measure(file,10,log,'after-fix',work);
    const row=assess(sample,1);
    // A skipped reading may contain raw CLI stderr. Report only numerical evidence.
    if (!('effect' in row)) return {...evidence,classification:'recovery-unproven',recovered:false,
      summary:'Parked: recovery measurement failed or formatted output differed.'};
    const {effect,low,high,threshold,verdict}=row;
    const metrics=JSON.stringify({effect,low,high,threshold,verdict});
    if (verdict==='not-judged' || ![effect,low,high,threshold].every(Number.isFinite) || high>threshold) {
      return {...evidence,classification:'recovery-unproven',recovered:false,summary:'Parked: recovery not proven. '+metrics};
    }
    return {...evidence,classification:'passed',recovered:true,
      summary:'Integration tests passed and measured recovery: '+metrics+'. Not merged; separate target gate required.'};
  } catch {
    return {...evidence,classification:'unknown',recovered:false,summary:'Parked: isolated proof could not run.'};
  }
}

export function prove(work:string,file:string,log:Log):string {
  return proveDetailed(work,file,log).summary;
}

// Deliberately opt-in: importing the prover never launches a baseline job.
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length!==3 || process.argv[2]!=='--baselines') throw new Error('Usage: node src/prover.ts --baselines');
  try {
    const {checks}=compare(()=>{});
    const classification=classify(checks);
    console.log(JSON.stringify({classification,summary:diagnosticSummary(checks,classification),checks},null,2));
    if (classification!=='passed') process.exitCode=1;
  } catch {
    console.error('Baseline workspace unavailable.');
    process.exitCode=1;
  }
}
