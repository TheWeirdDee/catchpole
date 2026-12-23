import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';

export type Scope = {project:string; revision:string} & ({branch:string; pr?:never}|{pr:number; branch?:never});
export type State = 'not-requested'|'pending'|'completed'|'passed'|'failed'|'unavailable'|'not-checked'|'superseded';
export type Observation = {scope:Scope; state:State; at:string; analysis?:string; reason?:string};
export const project='TheWeirdDee_catchpole';
function credential() {
  return process.env.SONAR_TOKEN ?? (existsSync('.env') ? parseEnv(readFileSync('.env','utf8')).SONAR_TOKEN : undefined);
}
async function query(path:string,params:Record<string,string>,token:string) {
  const response=await fetch('https://sonarcloud.io/api/'+path+'?'+new URLSearchParams(params),{
    headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(20000),redirect:'error'
  });
  if (!response.ok) throw new Error('SonarCloud HTTP '+response.status);
  return response.json();
}
export async function observe(scope:Scope,persist:(o:Observation)=>void,requested=true):Promise<Observation> {
  const token=credential();
  const record=(state:State,analysis?:string,reason?:string):Observation=>{
    const event={scope,state,at:new Date().toISOString(),analysis,reason};
    persist(event);
    return event;
  };
  if (!requested) return record('not-requested');
  if (!token) return record('not-checked',undefined,'no token');
  if (!scope.project || !scope.revision || !(scope.branch || Number.isSafeInteger(scope.pr))) return record('not-checked',undefined,'invalid scope');
  const params:Record<string,string>={project:scope.project,ps:'50'};
  if (scope.pr!==undefined) params.pullRequest=String(scope.pr);
  else params.branch=scope.branch;
  try {
    const result:{analyses:{revision:string;key:string}[]}=await query('project_analyses/search',params,token);
    const match=result.analyses.find(a=>a.revision===scope.revision);
    if (!match) return record('pending',undefined,'no analysis for '+scope.revision);
    if (result.analyses[0]!==match) return record('superseded',match.key);
    // project_analyses/search may ignore a PR parameter. Require an explicit PR binding.
    if (scope.pr!==undefined) {
      const pulls:{pullRequests:{key:string;commit:string;analysisDate:string}[]}=await query('project_pull_requests/list',{project:scope.project},token);
      const pr=pulls.pullRequests.find(p=>p.key===String(scope.pr));
      if (!pr?.analysisDate || pr.commit!==scope.revision) return record('pending',undefined,'PR revision not verified');
    }
    record('completed',match.key);
    const data:{projectStatus:{status:string}}=await query('qualitygates/project_status',{analysisId:match.key},token);
    const status=data.projectStatus.status;
    if (status==='OK') return record('passed',match.key);
    if (status==='ERROR') return record('failed',match.key);
    return record('unavailable',match.key,'no gate verdict');
  } catch (error) {
    const message=String(error);
    return record('unavailable',undefined,message.match(/SonarCloud HTTP \d{3}/)?.[0]??'request failed');
  }
}
export async function poll(scope:Scope,record:(o:Observation)=>void,limit=8,delay=15000) {
  if (!Number.isInteger(limit)||limit<1||limit>20) throw new Error('Invalid polling budget');
  for(let i=1;;i++) {
    const result=await observe(scope,record);
    if(result.state!=='pending'||i>=limit) return result;
    await pause(delay);
  }
}
export async function gate(revision:string,record:(o:Observation)=>void=()=>undefined,limit=1) {
  const result=await poll({project,branch:'main',revision},record,limit);
  if(result.state==='passed') return 'OK for '+revision;
  if(result.state==='failed') return 'ERROR for '+revision;
  return `${result.state}: ${result.reason??revision}`;
}
