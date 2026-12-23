import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export async function gate(revision:string):Promise<string> {
  const token = process.env.SONAR_TOKEN ?? (existsSync('.env') ? parseEnv(readFileSync('.env','utf8')).SONAR_TOKEN : undefined);
  if (!token) return 'not checked: no token';
  const key = 'TheWeirdDee_catchpole';
  async function query(path:string) {
    const response = await fetch('https://sonarcloud.io/api/'+path,{
      headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(20000),redirect:'error'
    });
    if (!response.ok) throw new Error('SonarCloud HTTP '+response.status);
    return response.json();
  }
  try {
    const analyses:{analyses:{revision:string;key:string}[]} = await query(`project_analyses/search?project=${key}&ps=50`);
    const match = analyses.analyses.find(a=>a.revision===revision);
    if (!match) return 'not checked: no analysis for '+revision;
    const data:{projectStatus:{status:string}} = await query(`qualitygates/project_status?analysisId=${encodeURIComponent(match.key)}`);
    return `${data.projectStatus.status} for ${revision}`;
  } catch (error) { return 'not checked: '+String(error); }
}
