/** Host-only recovery coordinator. Existing signed reconciliation owns all
 * writes. The evidence source must supply original signed webhook envelopes;
 * no fabricated events, new Checkout POST, or inference from missing data.
 */
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {listDineInHostedRecoveryLab} from './hosted-recovery-queue-lab.js';
import {reconcileHostedPaidLab,reconcileHostedExpiredLab} from './hosted-paid-reconcile-lab.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';

type Host={authenticated?:boolean;canReconcileHostedTest?:boolean};
type Signed={raw:Buffer;signature:string};
type Evidence={kind:'paid';sessionEvent:Signed;intentEvent:Signed}|{kind:'expired';sessionEvent:Signed};
type Candidate=Awaited<ReturnType<typeof listDineInHostedRecoveryLab>>['items'][number];
type Options={
 config:StripeTestLabConfig;client:ReturnType<typeof createHostedTestClient>;host:Host;
 webhookSecret:string;readEvidence:(candidate:Candidate)=>Promise<Evidence|null>;
 limit?:number;signal?:AbortSignal;
};
function assertWorker(o:Options){
 assertHostedExecutor();
 if(process.env.TALA_DINE_IN_HOSTED_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECOVERY_ONLY'||process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('DINE_IN_HOSTED_RECOVERY_WORKER_DISABLED');
 if(typeof o.readEvidence!=='function'||typeof o.webhookSecret!=='string'||!o.webhookSecret.startsWith('whsec_')||o.webhookSecret.length<16)throw Error('DINE_IN_HOSTED_RECOVERY_WORKER_CONFIG');
}
export async function tickDineInHostedRecoveryLab(o:Options,afterIntentId?:string){
 assertWorker(o);
 const result={scanned:0,reconciled:0,waiting:0,failed:0,nextCursor:afterIntentId??null as string|null};
 if(o.signal?.aborted)return result;
 const page=await listDineInHostedRecoveryLab(o.config.integrationPool,o.host,{limit:o.limit??25,...(afterIntentId?{afterIntentId}:{})});
 for(const candidate of page.items){
  if(o.signal?.aborted)return result;
  assertWorker(o);
  result.scanned++;
  try{
   const evidence=await o.readEvidence(candidate);
   if(o.signal?.aborted)return result;
   assertWorker(o);
   if(!evidence){result.waiting++;}
   else if(evidence.kind==='paid'){
    await reconcileHostedPaidLab(o.config,o.client,o.host,{intentId:candidate.intentId,secret:o.webhookSecret,fulfillment:'dine_in',sessionEvent:evidence.sessionEvent,intentEvent:evidence.intentEvent});
    result.reconciled++;
   }else if(evidence.kind==='expired'){
    await reconcileHostedExpiredLab(o.config,o.client,o.host,{intentId:candidate.intentId,secret:o.webhookSecret,fulfillment:'dine_in',sessionEvent:evidence.sessionEvent});
    result.reconciled++;
   }else{result.failed++;}
  }catch{result.failed++;}
  result.nextCursor=candidate.intentId;
 }
 result.nextCursor=page.nextCursor;
 return result;
}
/** Reuse the approved nonoverlapping scheduler. Cursor rotates through
 * unresolved claims even when some have no evidence yet. Restart is safe:
 * durable claims remain in M11 and reconciliation is idempotent.
 */
export async function runDineInHostedRecoveryWorkerLab(o:Options&{intervalMs:number;signal:AbortSignal;onFailure?:()=>void}){
 assertWorker(o);
 let cursor:string|undefined;
 return runLabTickLoop({intervalMs:o.intervalMs,signal:o.signal,...(o.onFailure?{onFailure:o.onFailure}:{}),tick:async()=>{
  const result=await tickDineInHostedRecoveryLab(o,cursor);
  cursor=result.nextCursor??undefined;
  if(result.failed)try{o.onFailure?.();}catch{/* no private data in logs */}
 }});
}
