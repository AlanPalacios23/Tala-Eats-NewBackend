/** Host-only recovery coordinator. Existing signed reconciliation owns all
 * writes. The evidence source must supply original signed webhook envelopes;
 * no fabricated events, new Checkout POST, or inference from missing data.
 */
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {listDineInHostedRecoveryLab,listNativeFoodHostedRecoveryLab,listCustomHostedRecoveryLab,listNativeDeliveryHostedRecoveryLab} from './hosted-recovery-queue-lab.js';
import {reconcileHostedPaidLab,reconcileHostedExpiredLab,reconcileCustomHostedInboxLab,reconcileNativeDeliveryInboxLab} from './hosted-paid-reconcile-lab.js';
import {expireUncommittedNativeFoodDeliveryLab,cancelUnissuedNativeFoodDeliveryLab,expireUncommittedCustomHostedPickupLab,cancelUnissuedHostedCustomCheckoutLab,expireUncommittedNativeFoodPickupLab,cancelUnissuedNativeFoodPickupLab,expireUncommittedDineInCheckoutLab,cancelExpiredUnissuedDineInCheckoutLab,reconcileFullStripeTestCancellation,type StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {recordCompletedDineInHeldLab} from './completed-digital-pickup-finance-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
import type {Pool} from 'pg';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
import {reconcileNativeFoodPickupInboxLab} from './telegram-native-food-pickup-reconcile-lab.js';
import {createNativeFoodSignedInboxLab,createCustomHostedSignedInboxLab,createNativeDeliverySignedInboxLab} from './telegram-native-food-signed-inbox-lab.js';

type Host={authenticated?:boolean;canReconcileHostedTest?:boolean};
type Signed={raw:Buffer;signature:string;receivedAt?:number};
type Evidence={kind:'paid';sessionEvent:Signed;intentEvent:Signed}|{kind:'expired';sessionEvent:Signed};
type Candidate=Awaited<ReturnType<typeof listDineInHostedRecoveryLab>>['items'][number];
type Options={
 config:StripeTestLabConfig;client:ReturnType<typeof createHostedTestClient>;host:Host;
 webhookSecret:string;readEvidence:(candidate:Candidate)=>Promise<Evidence|null>;
 limit?:number;signal?:AbortSignal;
 maintenance?:{financePool:Pool};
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
 const result={expired:0,accounted:0,alreadyAccounted:0,failed:0,nextIntentCursor:afterIntentId,nextOrderCursor:afterOrderId};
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
 const served=(await c.ordersPool.query<{id:string}>(`SELECT o.id FROM tala_core_v2.orders o WHERE o.fulfillment='dine_in' AND o.status='delivered' AND o.payment_method='stripe' AND o.payment_status='paid' AND ($1::uuid IS NULL OR o.id>$1::uuid) ORDER BY o.id LIMIT $2`,[afterOrderId,limit+1])).rows;
 for(const item of served.slice(0,limit)){
  if(o.signal?.aborted)return result;
  try{
   const prior=await c.financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1 AND kind=\'allocation_held\'',[item.id]);
   if(prior.rowCount)result.alreadyAccounted++;
   else{
    const posted=await recordCompletedDineInHeldLab(c,{authenticated:true,canRecordHeldFinance:true},item.id);
    if(posted.replayed)result.alreadyAccounted++;else result.accounted++;
   }
  }catch{result.failed++;}
  result.nextOrderCursor=item.id;
 }
 result.nextOrderCursor=served.length>limit?result.nextOrderCursor:null;
 return result;
}
/** Recover locally verified full refunds; never issue a new refund or infer
 * success from a missing response. Rotate over fenced orders and let the
 * existing reconciliation port verify M8 facts and restore M1/M6. */
export async function tickDineInRefundRecoveryLab(o:Options,afterOrderId?:string){
 assertWorker(o);
 const c=o.config,limit=o.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('DINE_IN_REFUND_RECOVERY_LIMIT');
 if(o.signal?.aborted)return {failed:0,nextCursor:afterOrderId??null};
 const rows=(await c.ordersPool.query<{id:string}>(`SELECT o.id FROM tala_core_v2.orders o WHERE o.fulfillment='dine_in' AND o.payment_method='stripe'
  AND ((o.status='received' AND o.payment_status='paid') OR (o.status='cancelled' AND o.payment_status='refunded'))
  AND EXISTS(SELECT 1 FROM tala_core_v2.outbox f WHERE f.aggregate_id=o.id AND f.event_type='order.refund.requested.test'
    AND NOT EXISTS(SELECT 1 FROM tala_core_v2.outbox r WHERE r.aggregate_id=f.aggregate_id AND r.event_type='order.dine_in.refund.failed.reviewed.test' AND r.payload->>'operationId'=f.payload->>'operationId'))
  AND ($1::uuid IS NULL OR o.id>$1::uuid) ORDER BY o.id LIMIT $2`,[afterOrderId??null,limit+1])).rows;
 let failed=0,nextCursor:string|null=afterOrderId??null;
 for(const item of rows.slice(0,limit)){
  if(o.signal?.aborted)return {failed,nextCursor};
  try{
   const binding=(await c.integrationPool.query<{intent_id:string;m8_payment_id:string}>(`SELECT i.intent_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id) WHERE i.m1_order_id=$1 AND i.state='verified'`,[item.id])).rows;
   if(binding.length!==1)throw Error('DINE_IN_REFUND_BINDING_REQUIRED');
   const intent=binding[0]!;
   const evidence=await c.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.refunds r JOIN tala_payments_v2.stripe_test_facts f ON f.refund_id=r.id AND f.payment_id=r.payment_id AND f.fact_type='ProviderRefundConfirmed.v1' WHERE r.payment_id=$1 AND r.state='succeeded'`,[intent.m8_payment_id]);
   if(evidence.rowCount===1){
    const restored=await c.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.order_stock_hold_events WHERE hold_id=$1 AND event_type='inventory.released'",[intent.intent_id]);
    if(!restored.rowCount)await reconcileFullStripeTestCancellation(c,{authenticated:true,canReconcileStripeTest:true},intent.intent_id);
   }else if(evidence.rowCount!==0)throw Error('DINE_IN_REFUND_EVIDENCE_CONFLICT');
  }catch{failed++;}
  nextCursor=item.id;
 }
 return {failed,nextCursor:rows.length>limit?nextCursor:null};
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
  if(o.maintenance&&!o.signal.aborted){
   const local=await tickDineInMaintenanceLab({config:{...o.config,financePool:o.maintenance.financePool},host:o.host,signal:o.signal,...(o.limit?{limit:o.limit}:{}),...(localCursor?{afterIntentId:localCursor}:{}),...(orderCursor?{afterOrderId:orderCursor}:{})});
   localCursor=local.nextIntentCursor??undefined;orderCursor=local.nextOrderCursor??undefined;failures+=local.failed;
   const refunds=await tickDineInRefundRecoveryLab(o,refundCursor);
   refundCursor=refunds.nextCursor??undefined;failures+=refunds.failed;
  }
  if(failures)try{o.onFailure?.();}catch{/* no private data in logs */}
 }});
}

type NativeOptions=Omit<Options,'readEvidence'|'maintenance'|'config'>&{config:StripeTestLabConfig&{financePool?:Pool}};
function assertNativeWorker(o:NativeOptions,custom=false,delivery=false){
 assertHostedExecutor();
 if(delivery){
  if(process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('NATIVE_DELIVERY_RECOVERY_WORKER_DISABLED');
  createNativeDeliverySignedInboxLab(o.config.integrationPool,o.host,o.webhookSecret);return;
 }
 if(custom){
  if(process.env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('M11_CUSTOM_HOSTED_RECOVERY_WORKER_DISABLED');
  createCustomHostedSignedInboxLab(o.config.integrationPool,o.host,o.webhookSecret);return;
 }
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECOVERY_ONLY'||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('NATIVE_FOOD_RECOVERY_WORKER_DISABLED');
 // Validate the same receipt and scope gates even if the queue is empty.
 createNativeFoodSignedInboxLab(o.config.integrationPool,o.host,o.webhookSecret);
}
/** Reconcile only persisted, authenticated evidence. No caller-supplied
 * receipt timestamps, no Checkout POST and no cancellation on missing data. */
export async function tickNativeFoodHostedRecoveryLab(o:NativeOptions,afterIntentId?:string){return tickPickupRecovery(o,afterIntentId,false);}
export async function tickCustomHostedRecoveryLab(o:NativeOptions,afterIntentId?:string){return tickPickupRecovery(o,afterIntentId,true);}
export async function tickNativeDeliveryHostedRecoveryLab(o:NativeOptions,afterIntentId?:string){return tickPickupRecovery(o,afterIntentId,false,true);}
async function tickPickupRecovery(o:NativeOptions,afterIntentId:string|undefined,custom:boolean,delivery=false){
 assertNativeWorker(o,custom,delivery);
 const result={scanned:0,reconciled:0,waiting:0,failed:0,nextCursor:afterIntentId??null as string|null};
 if(o.signal?.aborted)return result;
 const page=await (delivery?listNativeDeliveryHostedRecoveryLab:custom?listCustomHostedRecoveryLab:listNativeFoodHostedRecoveryLab)(o.config.integrationPool,o.host,{limit:o.limit??25,...(afterIntentId?{afterIntentId}:{})});
 for(const item of page.items){
  if(o.signal?.aborted)return result;
  assertNativeWorker(o,custom,delivery);
  result.scanned++;
  try{
   const recovered=await (delivery?reconcileNativeDeliveryInboxLab:custom?reconcileCustomHostedInboxLab:reconcileNativeFoodPickupInboxLab)(o.config,o.client,o.host,{intentId:item.intentId,secret:o.webhookSecret});
   if(recovered===null)result.waiting++;else result.reconciled++;
  }catch{result.failed++;}
  result.nextCursor=item.intentId;
 }
 result.nextCursor=page.nextCursor;
 return result;
}
/** Opt-in maintenance for local, unissued pickup attempts only.
 * Claim/session rows are never eligible. Existing compensation ports recheck
 * all durable evidence under their own locks; this scan is not authorization. */
type LocalMaintenanceOptions={config:StripeTestLabConfig;host:Host;limit?:number;signal?:AbortSignal;afterIntentId?:string};
export async function tickFoodPickupLocalMaintenanceLab(o:LocalMaintenanceOptions&{custom:boolean}){return tickFoodLocalMaintenance(o,o.custom?'custom':'pickup');}
export async function tickFoodDeliveryLocalMaintenanceLab(o:LocalMaintenanceOptions){return tickFoodLocalMaintenance(o,'delivery');}
async function tickFoodLocalMaintenance(o:LocalMaintenanceOptions,mode:'custom'|'pickup'|'delivery'){
 const c=o.config,custom=mode==='custom',delivery=mode==='delivery';
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||(delivery?process.env.TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL!=='I_APPROVE_ISOLATED_FOOD_DELIVERY_LOCAL_MAINTENANCE_ONLY':process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL!=='I_APPROVE_ISOLATED_FOOD_PICKUP_LOCAL_MAINTENANCE_ONLY')||o.host?.authenticated!==true||o.host.canReconcileHostedTest!==true)throw Error('FOOD_PICKUP_LOCAL_MAINTENANCE_DISABLED');
 if(delivery?(process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY'):custom?(process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL!=='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'):process.env.TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY')throw Error('FOOD_PICKUP_LOCAL_MAINTENANCE_DISABLED');
 const limit=o.limit??25,after=o.afterIntentId?validUuid(o.afterIntentId):null;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('FOOD_PICKUP_LOCAL_MAINTENANCE_LIMIT');
 const result={scanned:0,expired:0,waiting:0,failed:0,nextCursor:after};
 if(o.signal?.aborted)return result;
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('M11_LAB_ONLY');
 }
 const rows=(await c.integrationPool.query<{intent_id:string;m1_buyer_id:string;idempotency_key:string;window_expired:boolean|null}>(`
 SELECT i.intent_id,i.m1_buyer_id,i.idempotency_key,w.expires_at<=clock_timestamp() AS window_expired
 FROM tala_integration_v2.stripe_test_checkout_intents i LEFT JOIN tala_integration_v2.hosted_checkout_windows w USING(intent_id)
 WHERE i.state IN ('started','reserved','order_created','payment_created') AND i.idempotency_key ~ $3
 AND greatest(i.created_at,i.updated_at)<=clock_timestamp()-interval '5 minutes'
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_claims q WHERE q.intent_id=i.intent_id)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions q WHERE q.intent_id=i.intent_id)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings q WHERE q.intent_id=i.intent_id)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.table_signed_inbox q WHERE q.intent_id=i.intent_id)
 AND (w.intent_id IS NULL OR w.expires_at<=clock_timestamp())
 AND ($1::uuid IS NULL OR i.intent_id>$1::uuid) ORDER BY i.intent_id LIMIT $2`,[after,limit+1,'^'+(delivery?'native-food-delivery-':custom?'custom-review-':'native-food-pickup-')+'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'])).rows;
 const nativeHost={authenticated:true,canCancelNativeFoodUnissued:true},customHost={authenticated:true,canCancelUnissuedCustom:true},deliveryHost={authenticated:true,canCancelNativeDeliveryUnissued:true};
 for(const item of rows.slice(0,limit)){
  if(o.signal?.aborted)return result;
  result.scanned++;
  try{
   const committed=(await c.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE buyer_id=$1 AND idempotency_key=$2',[item.m1_buyer_id,item.idempotency_key])).rowCount;
   if(!committed&&item.window_expired===null){
    await (delivery?expireUncommittedNativeFoodDeliveryLab(c,deliveryHost,item.intent_id):custom?expireUncommittedCustomHostedPickupLab(c,customHost,item.intent_id):expireUncommittedNativeFoodPickupLab(c,nativeHost,item.intent_id));result.expired++;
   }else{
    const hold=item.window_expired===null?await inspectM6StockHold(c.restaurantsPool,item.intent_id):null;
    if(item.window_expired===null&&(!hold||Date.parse(hold.expiresAt)>Date.now()))result.waiting++;
    else{
     await (delivery?cancelUnissuedNativeFoodDeliveryLab(c,deliveryHost,item.intent_id,'expired'):custom?cancelUnissuedHostedCustomCheckoutLab(c,customHost,item.intent_id,'expired'):cancelUnissuedNativeFoodPickupLab(c,nativeHost,item.intent_id,'expired'));result.expired++;
    }
   }
  }catch{result.failed++;}
  result.nextCursor=item.intent_id;
 }
 result.nextCursor=rows.length>limit?result.nextCursor:null;
 return result;
}

/** Use the common nonoverlapping scheduler. Durable evidence, not the
 * in-memory cursor, is authoritative after restart. */
type PickupLoop=NativeOptions&{intervalMs:number;signal:AbortSignal;onFailure?:()=>void};
export async function runNativeFoodHostedRecoveryWorkerLab(o:PickupLoop){return runPickupRecovery(o,false);}
export async function runCustomHostedRecoveryWorkerLab(o:PickupLoop){return runPickupRecovery(o,true);}
async function runPickupRecovery(o:PickupLoop,custom:boolean){
 assertNativeWorker(o,custom);
 let cursor:string|undefined,localCursor:string|undefined;
 return runLabTickLoop({intervalMs:o.intervalMs,signal:o.signal,...(o.onFailure?{onFailure:o.onFailure}:{}),tick:async()=>{
  const result=await tickPickupRecovery(o,cursor,custom);
  cursor=result.nextCursor??undefined;
  let failures=result.failed;
  if(process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL==='I_APPROVE_ISOLATED_FOOD_PICKUP_LOCAL_MAINTENANCE_ONLY'&&!o.signal.aborted){
   const local=await tickFoodPickupLocalMaintenanceLab({config:o.config,host:o.host,custom,signal:o.signal,...(o.limit?{limit:o.limit}:{}),...(localCursor?{afterIntentId:localCursor}:{})});
   localCursor=local.nextCursor??undefined;failures+=local.failed;
  }
  if(failures)try{o.onFailure?.();}catch{/* no private evidence in logs */}
 }});
}

/** Host-only local delivery maintenance. This scheduler never calls Stripe. */
export async function runFoodDeliveryLocalMaintenanceLab(o:LocalMaintenanceOptions&{intervalMs:number;signal:AbortSignal;onFailure?:()=>void}){
 let cursor:string|undefined;
 return runLabTickLoop({intervalMs:o.intervalMs,signal:o.signal,...(o.onFailure?{onFailure:o.onFailure}:{}),tick:async()=>{
  const result=await tickFoodDeliveryLocalMaintenanceLab({config:o.config,host:o.host,signal:o.signal,...(o.limit?{limit:o.limit}:{}),...(cursor?{afterIntentId:cursor}:{})});
  cursor=result.nextCursor??undefined;
  if(result.failed)try{o.onFailure?.();}catch{/* no private evidence in logs */}
 }});
}

/** Signed delivery recovery uses the same nonoverlapping host scheduler.
 * No new provider sessions or inferred cancellation; partial evidence waits. */
export async function runNativeDeliveryHostedRecoveryWorkerLab(o:PickupLoop){
 assertNativeWorker(o,false,true);
 let cursor:string|undefined;
 return runLabTickLoop({intervalMs:o.intervalMs,signal:o.signal,...(o.onFailure?{onFailure:o.onFailure}:{}),tick:async()=>{
  const result=await tickNativeDeliveryHostedRecoveryLab(o,cursor);
  cursor=result.nextCursor??undefined;
  if(result.failed)try{o.onFailure?.();}catch{/* no private evidence in logs */}
 }});
}
