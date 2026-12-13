/** Host-only recovery coordinator. Existing signed reconciliation owns all
 * writes. The evidence source must supply original signed webhook envelopes;
 * no fabricated events, new Checkout POST, or inference from missing data.
 */
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {listDineInHostedRecoveryLab} from './hosted-recovery-queue-lab.js';
import {reconcileHostedPaidLab,reconcileHostedExpiredLab} from './hosted-paid-reconcile-lab.js';
import {expireUncommittedDineInCheckoutLab,cancelExpiredUnissuedDineInCheckoutLab,reconcileFullStripeTestCancellation,type StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {recordCompletedDineInHeldLab} from './completed-digital-pickup-finance-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
import type {Pool} from 'pg';
import {runLabTickLoop} from '../src/lab-tick-loop.js';

type Host={authenticated?:boolean;canReconcileHostedTest?:boolean};
type Signed={raw:Buffer;signature:string};
type Evidence={kind:'paid';sessionEvent:Signed;intentEvent:Signed}|{kind:'expired';sessionEvent:Signed};
type Candidate=Awaited<ReturnType<typeof listDineInHostedRecoveryLab>>['items'][number];
type Options={
 config:StripeTestLabConfig;client:ReturnType<typeof createHostedTestClient>;host:Host;
 webhookSecret:string;readEvidence:(candidate:Candidate)=>Promise<Evidence|null>;
 limit?:number;signal?:AbortSignal;
 maintenance?:{financePool:Pool};
 refundInbox?:{replayRefunds:(afterEventId?:string,limit?:number)=>Promise<{failed:number;nextCursor:string|null}>};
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
/** Process expired local attempts and served orders using the same
 * compensation and ledger ports. No provider claim is interpreted as unpaid
 * only after the compensation port rechecks its durable fences under lock.
 * Each cursor rotates independently; a failed item cannot starve later rows. */
export async function tickDineInMaintenanceLab(o:{config:StripeTestLabConfig&{financePool:Pool};host:Host;limit?:number;signal?:AbortSignal;afterIntentId?:string;afterOrderId?:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_MAINTENANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_MAINTENANCE_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('DINE_IN_MAINTENANCE_DISABLED');
 const limit=o.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('DINE_IN_MAINTENANCE_LIMIT');
 const c=o.config,afterIntentId=o.afterIntentId?validUuid(o.afterIntentId):null,afterOrderId=o.afterOrderId?validUuid(o.afterOrderId):null;
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('M11_LAB_ONLY');
 }
 const result={expired:0,accounted:0,alreadyAccounted:0,refundReconciled:0,refundWaiting:0,refundReplayed:0,failed:0,nextIntentCursor:afterIntentId,nextOrderCursor:afterOrderId};
 if(o.signal?.aborted)return result;
 const pending=(await c.integrationPool.query<{intent_id:string;state:string}>(`SELECT i.intent_id,i.state FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
  WHERE i.state IN ('started','reserved','order_created','payment_created') AND b.review_expires_at<=clock_timestamp()
  AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_claims q WHERE q.intent_id=i.intent_id)
  AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions s WHERE s.intent_id=i.intent_id)
  AND ($1::uuid IS NULL OR i.intent_id>$1::uuid) ORDER BY i.intent_id LIMIT $2`,[afterIntentId,limit+1])).rows;
 const expiryHost={authenticated:true,canExpireDineIn:true};
 for(const item of pending.slice(0,limit)){
  if(o.signal?.aborted)return result;
  try{
   if(item.state==='started'||item.state==='reserved'){
    try{await expireUncommittedDineInCheckoutLab(c,expiryHost,item.intent_id);}
    catch(e){if(!(e instanceof IntegrationError)||e.code!=='DINE_IN_PENDING_RECONCILIATION_REQUIRED')throw e;
     await cancelExpiredUnissuedDineInCheckoutLab(c,expiryHost,item.intent_id);}
   }else await cancelExpiredUnissuedDineInCheckoutLab(c,expiryHost,item.intent_id);
   result.expired++;
  }catch{result.failed++;}
  result.nextIntentCursor=item.intent_id;
 }
 result.nextIntentCursor=pending.length>limit?result.nextIntentCursor:null;
 if(o.signal?.aborted)return result;
 const served=(await c.ordersPool.query<{id:string;status:string}>(`SELECT o.id,o.status FROM tala_core_v2.orders o WHERE o.fulfillment='dine_in' AND o.payment_method='stripe' AND
  ((o.status='delivered' AND o.payment_status='paid') OR
   (((o.status='received' AND o.payment_status='paid') OR (o.status='cancelled' AND o.payment_status='refunded'))
    AND EXISTS(SELECT 1 FROM tala_core_v2.outbox b WHERE b.aggregate_id=o.id AND b.event_type='order.refund.requested.test')))
  AND ($1::uuid IS NULL OR o.id>$1::uuid) ORDER BY o.id LIMIT $2`,[afterOrderId,limit+1])).rows;
 for(const item of served.slice(0,limit)){
  if(o.signal?.aborted)return result;
  try{
   if(item.status!=='delivered'){
    const intents=await c.integrationPool.query<{intent_id:string}>(`SELECT i.intent_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id WHERE i.m1_order_id=$1 AND i.state='verified'`,[item.id]);
    if(intents.rowCount!==1||!intents.rows[0])throw new IntegrationError('M11_STRIPE_PAYMENT_NOT_LINKED');
    try{
     const refund=await reconcileFullStripeTestCancellation(c,{authenticated:true,canReconcileStripeTest:true},intents.rows[0].intent_id);
     if(refund.replayed&&refund.m6Replayed)result.refundReplayed++;else result.refundReconciled++;
    }catch(e){
     if(e instanceof IntegrationError&&e.code==='M11_STRIPE_FULL_REFUND_PROOF_REQUIRED')result.refundWaiting++;
     else throw e;
    }
   }else{
   const prior=await c.financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1 AND kind=\'allocation_held\'',[item.id]);
   if(prior.rowCount)result.alreadyAccounted++;
   else{
    const posted=await recordCompletedDineInHeldLab(c,{authenticated:true,canRecordHeldFinance:true},item.id);
    if(posted.replayed)result.alreadyAccounted++;else result.accounted++;
   }
   }
  }catch{result.failed++;}
  result.nextOrderCursor=item.id;
 }
 result.nextOrderCursor=served.length>limit?result.nextOrderCursor:null;
 return result;
}
/** Reuse the approved nonoverlapping scheduler. Cursor rotates through
 * unresolved claims even when some have no evidence yet. Restart is safe:
 * durable claims remain in M11 and reconciliation is idempotent.
 */
export async function runDineInHostedRecoveryWorkerLab(o:Options&{intervalMs:number;signal:AbortSignal;onFailure?:()=>void}){
 assertWorker(o);
 let cursor:string|undefined,localCursor:string|undefined,orderCursor:string|undefined,refundCursor:string|undefined;
 return runLabTickLoop({intervalMs:o.intervalMs,signal:o.signal,...(o.onFailure?{onFailure:o.onFailure}:{}),tick:async()=>{
  const result=await tickDineInHostedRecoveryLab(o,cursor);
  cursor=result.nextCursor??undefined;
  let failures=result.failed;
  if(o.refundInbox&&!o.signal.aborted){const refunds=await o.refundInbox.replayRefunds(refundCursor,o.limit);refundCursor=refunds.nextCursor??undefined;failures+=refunds.failed;}
  if(o.maintenance&&!o.signal.aborted){
   const local=await tickDineInMaintenanceLab({config:{...o.config,financePool:o.maintenance.financePool},host:o.host,signal:o.signal,...(o.limit?{limit:o.limit}:{}),...(localCursor?{afterIntentId:localCursor}:{}),...(orderCursor?{afterOrderId:orderCursor}:{})});
   localCursor=local.nextIntentCursor??undefined;orderCursor=local.nextOrderCursor??undefined;failures+=local.failed;
  }
  if(failures)try{o.onFailure?.();}catch{/* no private data in logs */}
 }});
}
