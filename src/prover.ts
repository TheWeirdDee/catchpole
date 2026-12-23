import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { head, measure } from './bench.ts';
import { type Log } from './ledger.ts';
import { assess } from './report.ts';

// Reuse the exact same frozen dependencies without touching either measured revision.
export function prove(work:string,file:string,log:Log) {
  const modules = join(work,'node_modules');
  if (!existsSync(modules)) symlinkSync(join(head,'node_modules'),modules,'junction');
  const scratch=mkdtempSync(join(work,'.proof-'));
  const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:scratch,TMP:scratch,TMPDIR:scratch};
  function check(name:string,args:string[],production:boolean) {
    const start=Date.now();
    log('Prover',name,'info','started');
    const r=spawnSync(process.execPath,args,{cwd:work,env:production?{...env,NODE_ENV:'production'}:env,
      timeout:1800000,stdio:'ignore',windowsHide:true});
    log('Prover',name,'info',`exit ${r.status}, ${Date.now()-start} ms`);
    return r.status===0;
  }
  if (!check('rebuild',['--openssl-legacy-provider','--max-old-space-size=3072','scripts/build/build.mjs'],false)) return 'Parked: rebuild failed or timed out';
  if (!check('integration',['node_modules/jest/bin/jest.js','tests/integration','--runInBand','--ci'],true)) return 'Parked: integration tests failed or timed out';
  const sample=measure(file,10,log,'after-fix',work);
  const row=assess(sample,1);
  if (!('effect' in row) || row.verdict==='not-judged' || row.high>row.threshold) return 'Parked: recovery not proven. '+JSON.stringify(row);
  return 'Integration tests passed and measured recovery: '+JSON.stringify(row)+'. Not merged; separate target gate required.';
}
