/** Host-only held accounting for ordinary, synthetic offline digital pickup.
 * Reuses committed M1 evidence, M6/M8 and the M3 journal. No payout or network.
 * The committed M1 outbox remains the retry source; never redo the handoff.
 */
import type {Pool,PoolClient} from 'pg';
import {validUuid,IntegrationError} from '../src/events.js';
import {requireApprovedDineInSnapshot,requireApprovedV4Snapshot,APPROVED_POLICY_V4} from '../src/policy-v3.js';
import {verifyBoundConfiguredOrderLab} from './configured-order-evidence-lab.js';
import {verifyBoundCustomPickupLab} from './telegram-custom-checkout-evidence-lab.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {inspectM6StockHold,inspectM6StockHoldReadOnlyLab} from '../m6-extension/reservations.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
// @ts-expect-error M3 native ESM contract.
import {recordLabHeldAllocation} from '../../finance/src/store.mjs';
type Config={ordersPool:Pool;integrationPool:Pool;restaurantsPool:Pool;paymentsPool:Pool;financePool:Pool};
type Host={authenticated?:boolean;canRecordHeldFinance?:boolean};
const deny=()=>{throw new IntegrationError('M11_PICKUP_HELD_PROOF_REQUIRED');};
export function digitalPickupHeldEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'&&process.env.TALA_TELEGRAM_PICKUP_HELD_APPROVAL==='I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY'&&!['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>process.env[k]==='true')&&!process.env.STRIPE_SECRET_KEY&&!process.env.STRIPE_WEBHOOK_SECRET&&!process.env.DATABASE_URL;
}
export async function recordCompletedDigitalPickupHeldLab(c:Config,host:Host,orderId:string){
 return recordCompletedHeldLab(c,host,orderId,'pickup');
}
export async function recordCompletedDineInHeldLab(c:Config,host:Host,orderId:string){
 return recordCompletedHeldLab(c,host,orderId,'dine_in');
}
async function recordCompletedHeldLab(c:Config,host:Host,orderId:string,mode:'pickup'|'dine_in'){
 const enabled=mode==='pickup'?digitalPickupHeldEnabled():process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.TALA_DINE_IN_HELD_APPROVAL==='I_APPROVE_ISOLATED_DINE_IN_HELD_ONLY'&&process.env.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'&&!['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>process.env[k]==='true')&&!process.env.STRIPE_SECRET_KEY&&!process.env.STRIPE_WEBHOOK_SECRET&&!process.env.DATABASE_URL;
 if(!enabled||host?.authenticated!==true||host.canRecordHeldFinance!==true)throw new IntegrationError('M11_PICKUP_HELD_DISABLED');
 const id=validUuid(orderId);
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const lock=await c.integrationPool.connect();
 let locked=false;
 try{
  await lock.query("SET lock_timeout='3000ms'");
  await lock.query('SELECT pg_advisory_lock(hashtextextended($1,8522))',[mode+'-held|'+id]);
  locked=true;
  const {o,snapshot}=await readCompletedHeldProofLab(c,lock,id,mode,false);
  const j=await recordLabHeldAllocation(c.financePool,{orderId:id,restaurantId:o.restaurant_id,snapshot,commandKey:(mode==='pickup'?'m11-digital-pickup-held-v1-':'m11-dine-in-held-v1-')+id});
  return {status:'held' as const,replayed:j.replayed===true,testOnly:true as const,withdrawable:false as const,commercialReady:false as const};
 }finally{
  let discard=false;
  try{
   if(locked)await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,8522))',[mode+'-held|'+id]);
   await lock.query('RESET lock_timeout');
  }catch{discard=true;}
  lock.release(discard||!locked);
 }
}

/** Internal reusable proof, with no journal creation. Caller supplies the
 * already admitted TEST connection. Read-only audits must not lock stock. */
export async function readCompletedDineInHeldProofLab(c:Config,db:PoolClient,orderId:string){
 const target=(await db.query<{db:string;local:boolean;ro:string}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('transaction_read_only') AS ro")).rows[0];
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||target?.db!=='tala_integration_v2_test'||target.local!==true||target.ro!=='on')return deny();
 return readCompletedHeldProofLab(c,db,validUuid(orderId),'dine_in',true);
}
async function readCompletedHeldProofLab(c:Config,lock:PoolClient,id:string,mode:'pickup'|'dine_in',readOnly:boolean){
  const orders=await c.ordersPool.query<{id:string;buyer_id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>}>(
   "SELECT id,buyer_id,restaurant_id,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1 AND status='delivered' AND fulfillment=$2 AND payment_method='stripe' AND payment_status='paid'",[id,mode]);
  const o=orders.rows[0];
  if(orders.rowCount!==1||!o)return deny();
  // Coupons have their own already-posted settlement contract; never double-post.
  if(mode==='pickup'&&o.price_snapshot.policyVersion!==APPROVED_POLICY_V4)throw new IntegrationError('M11_PICKUP_HELD_POLICY_OUT_OF_SCOPE');
  let snapshot:ReturnType<typeof requireApprovedV4Snapshot>|ReturnType<typeof requireApprovedDineInSnapshot>|null=mode==='pickup'?requireApprovedV4Snapshot(o.price_snapshot,'pickup',o.total_minor):null;
  await assertStoredM1OrderLines(c.ordersPool,id,o.price_snapshot);
  const handoff=mode==='dine_in'?await c.ordersPool.query(`SELECT e.event_key FROM tala_core_v2.orders o JOIN tala_core_v2.order_events e ON e.order_id=o.id JOIN tala_core_v2.outbox b ON b.aggregate_id=o.id AND b.event_key=e.event_key WHERE o.id=$1 AND e.actor_role='merchant' AND e.previous_status='ready' AND e.new_status='delivered' AND e.data->>'serviceProof'='staff_confirmed_at_table' AND e.data->'dineInContext'=jsonb_build_object('storeId',o.dine_in_store_id,'branchId',o.dine_in_branch_id,'tableId',o.dine_in_table_id,'sessionId',o.dine_in_session_id) AND b.event_type='order.status.changed' AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'to'='delivered'`,[id]):await c.ordersPool.query(
   "SELECT e.event_key FROM tala_core_v2.digital_pickup_pins p JOIN tala_core_v2.order_events e ON e.order_id=p.order_id JOIN tala_core_v2.outbox b ON b.aggregate_id=p.order_id AND b.event_key=e.event_key WHERE p.order_id=$1 AND p.consumed_at IS NOT NULL AND e.actor_role='merchant' AND e.previous_status='ready' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"testOnly\":true,\"paymentMethod\":\"stripe\",\"settlementPerformed\":false}'::jsonb AND b.event_type='order.digital_pickup.delivered.test' AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'to'='delivered'",[id]);
  if(handoff.rowCount!==1||await hasStripeTestRefundFence(c.ordersPool,id))return deny();
  const intents=await lock.query<{intent_id:string;m1_order_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string;idempotency_key:string;request_hash:string;store_id:string;branch_id:string}>(
   "SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.m4_customer_id,i.m1_buyer_id,i.idempotency_key,i.request_hash,i.store_id,i.branch_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1 AND i.m1_buyer_id=$2 AND b.m1_restaurant_id=$3 AND i.state='verified'",[id,o.buyer_id,o.restaurant_id]);
  const i=intents.rows[0];
  if(intents.rowCount!==1||!i)return deny();
  const hold=await (readOnly?inspectM6StockHoldReadOnlyLab:inspectM6StockHold)(c.restaurantsPool,i.intent_id);
  if(hold?.state!=='confirmed'||hold.orderId!==id)return deny();
  if(mode==='dine_in'){
   const binding=await lock.query('SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id JOIN tala_integration_v2.hosted_checkout_sessions h ON h.intent_id=b.intent_id JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=b.intent_id AND w.payment_id=$2 WHERE b.intent_id=$1 AND b.customer_id=$3 AND b.store_id=$4 AND b.branch_id=$5 AND b.expected_total_minor=$6 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance n WHERE n.intent_id=b.intent_id)',[i.intent_id,i.m8_payment_id,i.m4_customer_id,i.store_id,i.branch_id,o.total_minor]);
   if(binding.rowCount!==1)return deny();
   snapshot=i.idempotency_key.startsWith('configured-review-')?(await verifyBoundConfiguredOrderLab(lock,i,o,hold)).money:requireApprovedDineInSnapshot(o.price_snapshot,o.total_minor);
  }
  const p=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
  const local=await c.paymentsPool.query<{provider_ref:string}>('SELECT provider_ref FROM tala_payments_v2.payments WHERE id=$1',[i.m8_payment_id]);
  const ref='TalaOffline'+i.m8_payment_id.replace(/-/g,'');
  const nativeHosted=mode==='pickup'&&/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(i.idempotency_key);
  const customHosted=mode==='pickup'&&/^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(i.idempotency_key)&&Boolean((await lock.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[i.intent_id])).rowCount);
  if(customHosted){
   if(process.env.TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL!=='I_APPROVE_ISOLATED_CUSTOM_PICKUP_HELD_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw new IntegrationError('M11_CUSTOM_PICKUP_HELD_DISABLED');
   const evidence=await verifyBoundCustomPickupLab(lock,c.restaurantsPool,i,o,hold);
   if(evidence.coupon)return deny();
   snapshot=evidence.money;
  }
  if(nativeHosted||customHosted){
   if((nativeHosted&&process.env.TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_ONLY')||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw new IntegrationError('M11_NATIVE_PICKUP_HELD_DISABLED');
   const binding=await lock.query(`SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions s JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=s.intent_id AND w.payment_id=$2 JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=s.intent_id WHERE s.intent_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=s.intent_id)`,[i.intent_id,i.m8_payment_id]);
   if(binding.rowCount!==1)return deny();
  }
  const hosted=mode==='dine_in'||nativeHosted||customHosted?(await lock.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[i.intent_id])).rows[0]:null;
  const hostedProof=hosted?await c.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e JOIN tala_payments_v2.payments p ON p.id=e.payment_id JOIN tala_payments_v2.stripe_test_methods m ON m.payment_id=p.id AND m.method='hosted_checkout' JOIN tala_payments_v2.stripe_test_intents t ON t.payment_id=p.id AND t.stripe_intent_id=p.provider_ref WHERE e.payment_id=$1 AND e.session_id=$2 AND e.terminal_state='paid' AND e.stripe_intent_id=p.provider_ref`,[i.m8_payment_id,hosted.session_id]):null;
  const facts=p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1');
  if(local.rowCount!==1||(mode==='pickup'&&!nativeHosted&&!customHosted?local.rows[0]?.provider_ref!=='pi_'+ref:hostedProof?.rowCount!==1)||p.provider!=='stripe_test'||p.state!=='succeeded'||p.orderRef!==id||p.customerRef!==i.m4_customer_id||p.currency!=='MXN'||String(p.amountCents)!==o.total_minor||facts.length!==1||facts[0]?.source!=='stripe_test'||facts[0]?.currency!=='MXN'||facts[0]?.amountCents!==p.amountCents||(mode==='pickup'&&!nativeHosted&&!customHosted&&facts[0]?.eventId!=='evt_'+ref)||p.stripeTestFacts.some(x=>x.refundId!==null)||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))return deny();
  if((await c.financePool.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[id])).rowCount||await hasStripeTestRefundFence(c.ordersPool,id))return deny();
  if(!snapshot)return deny();
  return {o,i,snapshot,hold};
}
