/** One host process composes the existing dispatch and completion workers.
 * The operator must approve an explicit disposable cohort; no global scans,
 * Stripe requests, cash collection, or transfers.
 */
import {validUuid,IntegrationError} from '../src/events.js';
import {runVerifiedDispatchWorkerTick} from './verified-dispatch-worker-lab.js';
import {runVerifiedDeliveryWorkerTick} from './verified-delivery-worker-lab.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
type Config=Parameters<typeof runVerifiedDispatchWorkerTick>[0]&Parameters<typeof runVerifiedDeliveryWorkerTick>[0];
type Scope={orderIds:string[];driverIds:string[]};
export function assertLogisticsRuntime(env=process.env){
 const required={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_DISPATCH_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY',TALA_DELIVERY_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TALA_LOGISTICS_RUNTIME_APPROVAL:'I_APPROVE_ISOLATED_LOGISTICS_RUNTIME_ONLY'};
 if(Object.entries(required).some(([k,v])=>env[k]!==v))throw new IntegrationError('M11_LOGISTICS_RUNTIME_DISABLED');
}
export function checkedLogisticsScope(scope:Scope):Scope{
 const checked=(ids:string[],max:number)=>{
  if(!Array.isArray(ids)||ids.length<1||ids.length>max)throw new IntegrationError('M11_LOGISTICS_SCOPE_INVALID');
  const list=ids.map(validUuid);if(new Set(list).size!==list.length)throw new IntegrationError('M11_LOGISTICS_SCOPE_INVALID');return list;
 };
 return {orderIds:checked(scope?.orderIds,10),driverIds:checked(scope?.driverIds,20)};
}
async function checkPools(c:Config){
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.usersPool,'tala_users_v2_test'],[c.financePool,'tala_finance_v2_test'],[c.notificationPool,'tala_notifications_v2_test'],[c.analyticsPool,'tala_analytics_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
}
export async function runLogisticsCycleLab(c:Config,scope:Scope){
 assertLogisticsRuntime();const checked=checkedLogisticsScope(scope);await checkPools(c);
 const states=(await c.ordersPool.query<{id:string;status:string}>("SELECT id,status FROM tala_core_v2.orders WHERE id=ANY($1::uuid[]) AND fulfillment='delivery' AND payment_method='stripe' ORDER BY created_at,id",[checked.orderIds])).rows;
 const dispatch=await runVerifiedDispatchWorkerTick(c,{authenticated:true,canRunDispatchWorker:true},checked);
 const completed=states.filter(r=>r.status==='delivered').map(r=>r.id);
 const delivery=completed.length?await runVerifiedDeliveryWorkerTick(c,{authenticated:true,canRunDeliveryWorker:true},completed):{results:[]};
 return {dispatch:dispatch.results,delivery:delivery.results,testOnly:true as const,commercialReady:false as const,withdrawable:false as const};
}
export async function runLogisticsRuntimeLab(c:Config,scope:Scope,options:{intervalMs:number;signal:AbortSignal;onCycle?:(result:Awaited<ReturnType<typeof runLogisticsCycleLab>>)=>void;onFailure?:()=>void}){
 assertLogisticsRuntime();const checked=checkedLogisticsScope(scope);await checkPools(c);
 const connection=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await connection.query<{locked:boolean}>("SELECT pg_try_advisory_lock(852109,1) AS locked")).rows[0]?.locked===true;
  if(!locked)throw new IntegrationError('M11_LOGISTICS_RUNTIME_ALREADY_ACTIVE');
  return await runLabTickLoop({intervalMs:options.intervalMs,signal:options.signal,tick:async()=>{
   // A disconnected lease holder must not continue as an independent host.
   await connection.query('SELECT 1');
   const result=await runLogisticsCycleLab(c,checked);options.onCycle?.(result);
  },...(options.onFailure?{onFailure:options.onFailure}:{})});
 }finally{
  if(locked)try{await connection.query("SELECT pg_advisory_unlock(852109,1)");}catch{destroy=true;}
  connection.release(destroy);
 }
}
