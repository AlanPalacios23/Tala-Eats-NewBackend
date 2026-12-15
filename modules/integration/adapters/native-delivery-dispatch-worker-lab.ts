/** Host-only automatic offers for native Hosted Food, never auto-accept.
 * Reuses M11 verification and M2's expiry, selection and concurrency rules. */
import {validUuid,IntegrationError} from '../src/events.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
import {runVerifiedDispatchWorkerTick} from './verified-dispatch-worker-lab.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
const pattern='^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
export function nativeDispatchCohort(env:NodeJS.ProcessEnv,available:boolean):string[]|null{
 if(!env.TALA_HOSTED_NATIVE_DELIVERY_DISPATCH_APPROVAL)return null;
 if(env.TALA_HOSTED_NATIVE_DELIVERY_DISPATCH_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_DISPATCH_ONLY'||!available||
 env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
 env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
 env.CORE_V2_WRITES_ENABLED!=='false'||env.CORE_V2_INTEGRATION_WRITES_ENABLED!=='false'||
 env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true'||env.TALA_DISPATCH_WORKER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY'||
 env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY')throw new IntegrationError('M11_NATIVE_DISPATCH_DISABLED');
 const ids=(env.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS??'').split(',').map(x=>validUuid(x.trim()));
 if(ids.length<1||ids.length>20||new Set(ids).size!==ids.length)throw new IntegrationError('M11_NATIVE_DISPATCH_COHORT_INVALID');
 return ids;
}
async function check(c:StripeTestLabConfig){
 const drivers=nativeDispatchCohort(process.env,true);
 if(!drivers)throw new IntegrationError('M11_NATIVE_DISPATCH_DISABLED');
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test']] as const){
 const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 return drivers;
}
export async function tickNativeDeliveryDispatchLab(c:StripeTestLabConfig,after:string|null=null){
 const driverIds=await check(c);if(after!==null)validUuid(after);
 const page=await c.integrationPool.query<{intent_id:string;m1_order_id:string}>(`
 SELECT i.intent_id,i.m1_order_id FROM tala_integration_v2.stripe_test_checkout_intents i
 JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=i.intent_id
 JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
 JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
 WHERE i.state='verified' AND i.m1_order_id IS NOT NULL AND i.idempotency_key ~ $1
 AND ($2::uuid IS NULL OR i.intent_id>$2::uuid)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
 ORDER BY i.intent_id LIMIT 10`,[pattern,after]);
 const result=page.rows.length?await runVerifiedDispatchWorkerTick(c,{authenticated:true,canRunDispatchWorker:true},{orderIds:page.rows.map(x=>x.m1_order_id),driverIds}):{results:[]};
 return {scanned:page.rows.length,results:result.results,next:page.rows.length===10?page.rows[9]!.intent_id:null,testOnly:true as const,commercialReady:false as const};
}
export async function runNativeDeliveryDispatchLab(c:StripeTestLabConfig,options:{signal:AbortSignal;intervalMs:number;onFailure?:()=>void;onCycle?:(r:Awaited<ReturnType<typeof tickNativeDeliveryDispatchLab>>)=>void}){
 await check(c);const lease=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
 locked=(await lease.query<{locked:boolean}>('SELECT pg_try_advisory_lock(852109,5) AS locked')).rows[0]?.locked===true;
 if(!locked)throw new IntegrationError('M11_NATIVE_DISPATCH_ACTIVE');
 let cursor:string|null=null;
 return await runLabTickLoop({signal:options.signal,intervalMs:options.intervalMs,tick:async()=>{
 await lease.query('SELECT 1');const r=await tickNativeDeliveryDispatchLab(c,cursor);cursor=r.next;options.onCycle?.(r);
 },...(options.onFailure?{onFailure:options.onFailure}:{})});
 }finally{if(locked)try{await lease.query('SELECT pg_advisory_unlock(852109,5)');}catch{destroy=true;}lease.release(destroy);}
}
