import { FileOmegaDurableTaskJournalStore, runOmegaDurableTaskEpoch } from '@future-agi/omega-core';
import { join } from 'node:path';
import { hash, type Event, type Log } from './ledger.ts';

// One small file per unit keeps restart cost linear in the corpus size.
export function workflow(dir:string, events:Event[], log:Log) {
  const started = new Set(events.filter(e=>e.status==='started').map(e=>e.stepKey));
  const finished = new Set(events.filter(e=>e.status==='ran'||e.status==='reused').map(e=>e.stepKey));
  return async function step<T>(role:string, key:string, action:()=>T|Promise<T>):Promise<T> {
    const journal = new FileOmegaDurableTaskJournalStore(join(dir,'private',hash(key)+'.json'));
    const receipt = await runOmegaDurableTaskEpoch({taskId:'catchpole',epochId:hash(key),journal,
      claimLeaseMs:role==='Prover'?14_400_000:3_600_000, takeOverStepIds:started.has(key)?[role]:[],
      steps:[{stepId:role,stepKind:'activity',handler:async()=>{
        if (finished.has(key)) throw new Error('Refusing to repeat finished step: '+key);
        if (started.has(key)) {
          log(role,key,'discarded','Interrupted attempt; partial samples excluded');
          log(role,key,'rerun-inflight');
        }
        log(role,key,'started');
        return {result:JSON.stringify(await action())};
      }}]});
    const result = receipt.steps[0];
    if (receipt.status!=='succeeded' || typeof result?.result!=='string') throw new Error(result?.error ?? 'Missing Omega result');
    log(role,key,result.replayed?'reused':'ran');
    finished.add(key);
    return JSON.parse(result.result);
  };
}
