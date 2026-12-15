/** Retry only committed native hosted pickup handoffs, with a bounded cyclic
 * cursor and a single process lease. No provider calls, no new journal engine. */
import {validUuid,IntegrationError} from '../src/events.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
import {digitalPickupHeldEnabled,recordCompletedDigitalPickupHeldLab} from './completed-digital-pickup-finance-lab.js';
type Config=Parameters<typeof recordCompletedDigitalPickupHeldLab>[0];
const prefix='^(native-food-pickup-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
const authority={authenticated:true,canRecordHeldFinance:true};
export function nativePickupHeldWorkerRequested(env:NodeJS.ProcessEnv,settlementAvailable:boolean){
 if(!env.TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL)return false;
 if(env.TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_WORKER_ONLY'||!settlementAvailable||
    env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
    env.CORE_V2_WRITES_ENABLED!=='false'||env.CORE_V2_INTEGRATION_WRITES_ENABLED!=='false'||
    env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'||
    env.TALA_TELEGRAM_PICKUP_HELD_APPROVAL!=='I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY'||
    env.TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_ONLY'||
    env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY')throw new IntegrationError('M11_NATIVE_PICKUP_HELD_WORKER_DISABLED');
 return true;
}
async function check(c:Config){
 if(!nativePickupHeldWorkerRequested(process.env,true)||!digitalPickupHeldEnabled())throw new IntegrationError('M11_NATIVE_PICKUP_HELD_WORKER_DISABLED');
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
}
export async function tickNativePickupHeldWorkerLab(c:Config,after:string|null=null){
 await check(c);if(after!==null)validUuid(after);
 const page=await c.integrationPool.query<{intent_id:string;m1_order_id:string}>(`
 SELECT i.intent_id,i.m1_order_id FROM tala_integration_v2.stripe_test_checkout_intents i
 JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=i.intent_id
 JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
 JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
 WHERE i.state='verified' AND i.m1_order_id IS NOT NULL AND i.idempotency_key ~ $1
 AND ($2::uuid IS NULL OR i.intent_id>$2::uuid)
 AND (i.idempotency_key LIKE 'native-food-pickup-%' OR ($3::boolean AND i.idempotency_key LIKE 'custom-review-%' AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications a WHERE a.intent_id=i.intent_id)))
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
 ORDER BY i.intent_id LIMIT 10`,[prefix,after,process.env.TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL==='I_APPROVE_ISOLATED_CUSTOM_PICKUP_HELD_ONLY']);
 let posted=0,present=0,waiting=0,retry=0;
 for(const row of page.rows){
  try{
   const order=await c.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='pickup' AND status='delivered' AND payment_method='stripe' AND payment_status='paid'",[row.m1_order_id]);
   if(order.rowCount!==1){waiting++;continue;}
   // Reuse the complete proof even on replay; a journal's existence alone
   // does not certify its integrity or ownership.
   const result=await recordCompletedDigitalPickupHeldLab(c,authority,row.m1_order_id);
   if(result.replayed)present++;else posted++;
  }catch{retry++;}
 }
 return {scanned:page.rows.length,posted,present,waiting,retry,next:page.rows.length===10?page.rows[9]!.intent_id:null,testOnly:true as const,commercialReady:false as const};
}
export async function runNativePickupHeldWorkerLab(c:Config,options:{signal:AbortSignal;intervalMs:number;onCycle?:(r:Awaited<ReturnType<typeof tickNativePickupHeldWorkerLab>>)=>void;onFailure?:()=>void}){
 await check(c);const lease=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await lease.query<{locked:boolean}>('SELECT pg_try_advisory_lock(852109,3) AS locked')).rows[0]?.locked===true;
  if(!locked)throw new IntegrationError('M11_NATIVE_PICKUP_HELD_WORKER_ACTIVE');
  let cursor:string|null=null;
  return await runLabTickLoop({signal:options.signal,intervalMs:options.intervalMs,tick:async()=>{
   await lease.query('SELECT 1');const r=await tickNativePickupHeldWorkerLab(c,cursor);cursor=r.next;
   options.onCycle?.(r);
  },...(options.onFailure?{onFailure:options.onFailure}:{})});
 }finally{
  if(locked)try{await lease.query('SELECT pg_advisory_unlock(852109,3)');}catch{destroy=true;}
  lease.release(destroy);
 }
}
