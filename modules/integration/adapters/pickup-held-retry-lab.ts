/** Private one-tester recovery from committed M1 outbox; no new queue/DDL.
 * Bounded cyclic keyset scan within the approved DEMO merchant, not global.
 * M3 journal is the durable completion marker. Crash/restart rescans safely.
 */
import {validUuid,IntegrationError} from '../src/events.js';
import {APPROVED_POLICY_V4} from '../src/policy-v3.js';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
import {digitalPickupHeldEnabled,recordCompletedDigitalPickupHeldLab} from './completed-digital-pickup-finance-lab.js';
type Config=Parameters<typeof recordCompletedDigitalPickupHeldLab>[0];
const host={authenticated:true,canRecordHeldFinance:true};
export function pickupHeldRetryEnabled(){
 return digitalPickupHeldEnabled()&&process.env.TALA_TELEGRAM_DEMO_OPERATOR_APPROVAL==='I_APPROVE_SINGLE_TESTER_OPERATOR_FIXTURES_ONLY'&&process.env.TALA_TELEGRAM_PICKUP_RETRY_APPROVAL==='I_APPROVE_PRIVATE_DEMO_PICKUP_RETRY_ONLY'&&process.env.TALA_WORKER_LOOP_APPROVAL==='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY';
}
async function checked(c:Config,merchantId:string){
 if(!pickupHeldRetryEnabled())throw new IntegrationError('M11_PICKUP_RETRY_DISABLED');
 const id=validUuid(merchantId);
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const actor=await c.ordersPool.query("SELECT 1 FROM tala_core_v2.accounts WHERE id=$1 AND email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active",[id]);
 if(actor.rowCount!==1)throw new IntegrationError('M11_PICKUP_RETRY_SCOPE_INVALID');
 return id;
}
export async function runPickupHeldRetryTick(c:Config,merchantId:string,after:string|null=null){
 const actor=await checked(c,merchantId);
 if(after!==null)validUuid(after);
 const page=await c.ordersPool.query<{id:string}>(`
 SELECT o.id FROM tala_core_v2.orders o
 WHERE o.fulfillment='pickup' AND o.payment_method='stripe' AND o.payment_status='paid'
 AND o.status='delivered' AND o.price_snapshot->>'policyVersion'=$3
 AND ($2::uuid IS NULL OR o.id>$2::uuid)
 AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$1 AND m.is_active)
 AND EXISTS(SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.aggregate_id=e.order_id AND b.event_key=e.event_key
 WHERE e.order_id=o.id AND e.actor_id=$1 AND e.actor_role='merchant' AND e.new_status='delivered' AND b.event_type='order.digital_pickup.delivered.test')
 ORDER BY o.id LIMIT 10`,[actor,after,APPROVED_POLICY_V4]);
 let posted=0,present=0,retry=0;
 for(const row of page.rows){
  try{
   // Existing journals are not re-posted by this scanner. Their integrity is
   // audited separately; this count does not certify them.
   const existing=await c.financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[row.id]);
   if(existing.rowCount){present++;continue;}
   const result=await recordCompletedDigitalPickupHeldLab(c,host,row.id);
   if(result.replayed)present++;else posted++;
  }catch{retry++;}
 }
 return {next:page.rows.length===10?page.rows[9]!.id:null,scanned:page.rows.length,posted,present,retry,testOnly:true as const,commercialReady:false as const};
}
export async function runPickupHeldRetryLab(c:Config,merchantId:string,options:{signal:AbortSignal;intervalMs:number;onCycle?:(r:{scanned:number;posted:number;present:number;retry:number})=>void;onFailure?:()=>void}){
 const actor=await checked(c,merchantId);
 const lease=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await lease.query<{locked:boolean}>('SELECT pg_try_advisory_lock(852109,2) AS locked')).rows[0]?.locked===true;
  if(!locked)throw new IntegrationError('M11_PICKUP_RETRY_ALREADY_ACTIVE');
  let cursor:string|null=null;
  return await runLabTickLoop({signal:options.signal,intervalMs:options.intervalMs,tick:async()=>{
   await lease.query('SELECT 1');
   const r=await runPickupHeldRetryTick(c,actor,cursor);cursor=r.next;
   options.onCycle?.({scanned:r.scanned,posted:r.posted,present:r.present,retry:r.retry});
  },...(options.onFailure?{onFailure:options.onFailure}:{})});
 }finally{
  if(locked)try{await lease.query('SELECT pg_advisory_unlock(852109,2)');}catch{destroy=true;}
  lease.release(destroy);
 }
}
