/** Isolated native Hosted delivery completion worker. Only previously
 * committed orders; M3/M5/M10 own their existing idempotent consumers. */
import {validUuid,IntegrationError} from '../src/events.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
import {connectCompletedStripeTestDelivery} from './completed-delivery-consumers-lab.js';
type Config=Parameters<typeof connectCompletedStripeTestDelivery>[0];
const prefix='^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
const host={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true};
export function nativeDeliveryHeldWorkerRequested(env:NodeJS.ProcessEnv,available:boolean){
 if(!env.TALA_HOSTED_NATIVE_DELIVERY_HELD_WORKER_APPROVAL)return false;
 if(env.TALA_HOSTED_NATIVE_DELIVERY_HELD_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_HELD_WORKER_ONLY'||!available||
    env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
    env.CORE_V2_WRITES_ENABLED!=='false'||env.CORE_V2_INTEGRATION_WRITES_ENABLED!=='false'||
    env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'||
    env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY')throw new IntegrationError('M11_NATIVE_DELIVERY_HELD_WORKER_DISABLED');
 return true;
}
async function check(c:Config){
 if(!nativeDeliveryHeldWorkerRequested(process.env,true))throw new IntegrationError('M11_NATIVE_DELIVERY_HELD_WORKER_DISABLED');
 if(!/^[a-z][a-z0-9_-]{2,31}$/.test(c.kid)||!(['orders','logistics','payments'] as const).every(issuer=>Buffer.isBuffer(c.keys?.[issuer]?.[c.kid])&&c.keys[issuer][c.kid]!.length===32))throw new IntegrationError('M11_NATIVE_DELIVERY_HELD_KEYS');
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test'],[c.notificationPool,'tala_notifications_v2_test'],[c.analyticsPool,'tala_analytics_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
}
export async function tickNativeDeliveryHeldWorkerLab(c:Config,after:string|null=null){
 await check(c);if(after!==null)validUuid(after);
 const page=await c.integrationPool.query<{intent_id:string;m1_order_id:string}>(`
 SELECT i.intent_id,i.m1_order_id FROM tala_integration_v2.stripe_test_checkout_intents i
 JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=i.intent_id
 JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
 JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
 WHERE i.state='verified' AND i.m1_order_id IS NOT NULL AND i.idempotency_key ~ $1
 AND ($2::uuid IS NULL OR i.intent_id>$2::uuid)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
 ORDER BY i.intent_id LIMIT 10`,[prefix,after]);
 let posted=0,present=0,waiting=0,retry=0;
 for(const row of page.rows){
  try{
   const order=await c.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery' AND status='delivered' AND payment_method='stripe' AND payment_status='paid'",[row.m1_order_id]);
   if(order.rowCount!==1){waiting++;continue;}
   const result=await connectCompletedStripeTestDelivery(c,host,row.m1_order_id);
   const states=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.deliveries WHERE event_id=$1 AND consumer IN ('analytics','notifications') AND state='delivered'",[result.eventId]);
   if(states.rowCount!==2){retry++;continue;}
   if(result.journalReplayed&&result.driverClaimReplayed&&result.duplicateEvent)present++;else posted++;
  }catch{retry++;}
 }
 return {scanned:page.rows.length,posted,present,waiting,retry,next:page.rows.length===10?page.rows[9]!.intent_id:null,testOnly:true as const,commercialReady:false as const};
}
export async function runNativeDeliveryHeldWorkerLab(c:Config,options:{signal:AbortSignal;intervalMs:number;onCycle?:(r:Awaited<ReturnType<typeof tickNativeDeliveryHeldWorkerLab>>)=>void;onFailure?:()=>void}){
 await check(c);const lease=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await lease.query<{locked:boolean}>('SELECT pg_try_advisory_lock(852109,4) AS locked')).rows[0]?.locked===true;
  if(!locked)throw new IntegrationError('M11_NATIVE_DELIVERY_HELD_WORKER_ACTIVE');
  let cursor:string|null=null;
  return await runLabTickLoop({signal:options.signal,intervalMs:options.intervalMs,tick:async()=>{
   await lease.query('SELECT 1');const r=await tickNativeDeliveryHeldWorkerLab(c,cursor);cursor=r.next;
   options.onCycle?.(r);
  },...(options.onFailure?{onFailure:options.onFailure}:{})});
 }finally{
  if(locked)try{await lease.query('SELECT pg_advisory_unlock(852109,4)');}catch{destroy=true;}
  lease.release(destroy);
 }
}
