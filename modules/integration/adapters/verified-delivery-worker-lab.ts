/** Bounded host-only replay of committed M1 delivery outbox evidence.
 * M3 owns idempotent journals; M11 owns persistent notification/analytics leases.
 * No autonomous scan of production, no network payout, no payment execution.
 */
import {connectCompletedStripeTestDelivery} from './completed-delivery-consumers-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
type Config=Parameters<typeof connectCompletedStripeTestDelivery>[0];
type Authority={authenticated?:boolean;canRunDeliveryWorker?:boolean};
export async function runVerifiedDeliveryWorkerTick(config:Config,host:Authority,orderIds:string[]){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true'||process.env.TALA_DELIVERY_WORKER_APPROVAL!=='I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY'||host?.authenticated!==true||host.canRunDeliveryWorker!==true)throw new IntegrationError('M11_DELIVERY_WORKER_DISABLED');
 if(!Array.isArray(orderIds)||orderIds.length<1||orderIds.length>10)throw new IntegrationError('M11_DELIVERY_WORKER_SCOPE_INVALID');
 const ids=orderIds.map(validUuid);
 if(new Set(ids).size!==ids.length)throw new IntegrationError('M11_DELIVERY_WORKER_SCOPE_INVALID');
 for(const [pool,name] of [[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.integrationPool,'tala_integration_v2_test'],[config.paymentsPool,'tala_payments_v2_test'],[config.financePool,'tala_finance_v2_test'],[config.notificationPool,'tala_notifications_v2_test'],[config.analyticsPool,'tala_analytics_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const results:Array<{orderId:string;state:'completed'|'pending'|'busy'|'needs_review'|'retry'}>=[];
 for(const orderId of ids){
  const c=await config.integrationPool.connect();let locked=false;
  try{
   locked=(await c.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,8521)) AS locked',['delivery-worker|'+orderId])).rows[0]?.locked===true;
   if(!locked){results.push({orderId,state:'busy'});continue;}
   const r=await connectCompletedStripeTestDelivery(config,{authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true},orderId);
   const states=(await c.query<{state:string}>(`SELECT state FROM tala_integration_v2.deliveries WHERE event_id=$1::uuid AND consumer IN ('notifications','analytics')`,[r.eventId])).rows;
   results.push({orderId,state:states.some(x=>x.state==='dead')?'needs_review':states.length===2&&states.every(x=>x.state==='delivered')?'completed':'pending'});
  }catch(e){results.push({orderId,state:e instanceof IntegrationError?'needs_review':'retry'});}
  finally{
   if(locked){try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,8521))',['delivery-worker|'+orderId]);}catch{c.release(true);continue;}}
   c.release();
  }
 }
 return {results,testOnly:true as const,commercialReady:false as const,withdrawable:false as const};
}
