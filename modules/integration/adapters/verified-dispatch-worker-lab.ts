/** Host-only dispatch automation for an explicit synthetic cohort.
 * No independent dispatch engine. M1/M2 own assignment and offer locking;
 * M6/M8 proof must pass before each ready order is offered.
 */
import {dispatchVerifiedStripeTestOrder} from './stripe-test-dispatch-lab.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
type Host={authenticated?:boolean;canRunDispatchWorker?:boolean};
type Scope={orderIds:string[];driverIds:string[]};
function cohort(ids:string[],max:number){
 if(!Array.isArray(ids)||ids.length<1||ids.length>max)throw new IntegrationError('M11_DISPATCH_WORKER_SCOPE_INVALID');
 const normalized=ids.map(validUuid);
 if(new Set(normalized).size!==normalized.length)throw new IntegrationError('M11_DISPATCH_WORKER_SCOPE_INVALID');
 return normalized;
}
export async function runVerifiedDispatchWorkerTick(config:StripeTestLabConfig,host:Host,scope:Scope){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true'||process.env.TALA_DISPATCH_WORKER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY'||host?.authenticated!==true||host.canRunDispatchWorker!==true)throw new IntegrationError('M11_DISPATCH_WORKER_DISABLED');
 const orders=cohort(scope?.orderIds,10),drivers=cohort(scope?.driverIds,20);
 for(const [pool,name] of [[config.ordersPool,'tala_core_v2_test'],[config.integrationPool,'tala_integration_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']] as const){
  const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!==name||db.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 // Read only the explicit cohort; preserve FIFO and do not scan arbitrary customers.
 const rows=(await config.ordersPool.query<{id:string;status:string;payment_status:string;fulfillment:string;payment_method:string}>(
 "SELECT id,status,payment_status,fulfillment,payment_method FROM tala_core_v2.orders WHERE id=ANY($1::uuid[]) ORDER BY created_at,id",[orders])).rows;
 const results:Array<{orderId:string;state:'offered'|'idle'|'no_driver'|'needs_review'|'not_ready'|'retry';offerId?:string}>=[];
 for(const orderId of orders.filter(id=>!rows.some(r=>r.id===id)))results.push({orderId,state:'needs_review'});
 for(const row of rows){
  if(row.fulfillment!=='delivery'||row.payment_method!=='stripe'){results.push({orderId:row.id,state:'needs_review'});continue;}
  if(row.status!=='ready'||row.payment_status!=='paid'){results.push({orderId:row.id,state:'not_ready'});continue;}
  try{
   const result=await dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},row.id,drivers);
   results.push(result.state==='offered'?{orderId:row.id,state:result.state,offerId:result.offerId}:{orderId:row.id,state:result.state});
  }catch(e){results.push({orderId:row.id,state:e instanceof IntegrationError?'needs_review':'retry'});}
 }
 return {results,testOnly:true as const,commercialReady:false as const,automaticAssignment:false as const};
}
