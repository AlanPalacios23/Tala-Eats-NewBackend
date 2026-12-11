/** Host-only held accounting for ordinary, synthetic offline digital pickup.
 * Reuses committed M1 evidence, M6/M8 and the M3 journal. No payout or network.
 * The committed M1 outbox remains the retry source; never redo the handoff.
 */
import type {Pool} from 'pg';
import {validUuid,IntegrationError} from '../src/events.js';
import {requireApprovedV4Snapshot,APPROVED_POLICY_V4} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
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
 if(!digitalPickupHeldEnabled()||host?.authenticated!==true||host.canRecordHeldFinance!==true)throw new IntegrationError('M11_PICKUP_HELD_DISABLED');
 const id=validUuid(orderId);
 for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const lock=await c.integrationPool.connect();
 let locked=false;
 try{
  await lock.query("SET lock_timeout='3000ms'");
  await lock.query('SELECT pg_advisory_lock(hashtextextended($1,8522))',['pickup-held|'+id]);
  locked=true;
  const orders=await c.ordersPool.query<{id:string;buyer_id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>}>(
   "SELECT id,buyer_id,restaurant_id,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1 AND status='delivered' AND fulfillment='pickup' AND payment_method='stripe' AND payment_status='paid'",[id]);
  const o=orders.rows[0];
  if(orders.rowCount!==1||!o)return deny();
  // Coupons have their own already-posted settlement contract; never double-post.
  if(o.price_snapshot.policyVersion!==APPROVED_POLICY_V4)throw new IntegrationError('M11_PICKUP_HELD_POLICY_OUT_OF_SCOPE');
  const snapshot=requireApprovedV4Snapshot(o.price_snapshot,'pickup',o.total_minor);
  await assertStoredM1OrderLines(c.ordersPool,id,o.price_snapshot);
  const handoff=await c.ordersPool.query(
   "SELECT e.event_key FROM tala_core_v2.digital_pickup_pins p JOIN tala_core_v2.order_events e ON e.order_id=p.order_id JOIN tala_core_v2.outbox b ON b.aggregate_id=p.order_id AND b.event_key=e.event_key WHERE p.order_id=$1 AND p.consumed_at IS NOT NULL AND e.actor_role='merchant' AND e.previous_status='ready' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"testOnly\":true,\"paymentMethod\":\"stripe\",\"settlementPerformed\":false}'::jsonb AND b.event_type='order.digital_pickup.delivered.test' AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'to'='delivered'",[id]);
  if(handoff.rowCount!==1||await hasStripeTestRefundFence(c.ordersPool,id))return deny();
  const intents=await lock.query<{intent_id:string;m8_payment_id:string;m4_customer_id:string}>(
   "SELECT i.intent_id,i.m8_payment_id,i.m4_customer_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1 AND i.m1_buyer_id=$2 AND b.m1_restaurant_id=$3 AND i.state='verified'",[id,o.buyer_id,o.restaurant_id]);
  const i=intents.rows[0];
  if(intents.rowCount!==1||!i)return deny();
  const hold=await inspectM6StockHold(c.restaurantsPool,i.intent_id);
  if(hold?.state!=='confirmed'||hold.orderId!==id)return deny();
  const p=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
  const local=await c.paymentsPool.query<{provider_ref:string}>('SELECT provider_ref FROM tala_payments_v2.payments WHERE id=$1',[i.m8_payment_id]);
  const ref='TalaOffline'+i.m8_payment_id.replace(/-/g,'');
  const facts=p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1');
  if(local.rowCount!==1||local.rows[0]?.provider_ref!=='pi_'+ref||p.provider!=='stripe_test'||p.state!=='succeeded'||p.orderRef!==id||p.customerRef!==i.m4_customer_id||p.currency!=='MXN'||String(p.amountCents)!==o.total_minor||facts.length!==1||facts[0]?.source!=='stripe_test'||facts[0]?.currency!=='MXN'||facts[0]?.amountCents!==p.amountCents||facts[0]?.eventId!=='evt_'+ref||p.stripeTestFacts.some(x=>x.refundId!==null)||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))return deny();
  if((await c.financePool.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[id])).rowCount||await hasStripeTestRefundFence(c.ordersPool,id))return deny();
  const j=await recordLabHeldAllocation(c.financePool,{orderId:id,restaurantId:o.restaurant_id,snapshot,commandKey:'m11-digital-pickup-held-v1-'+id});
  return {status:'held' as const,replayed:j.replayed===true,testOnly:true as const,withdrawable:false as const,commercialReady:false as const};
 }finally{
  let discard=false;
  try{
   if(locked)await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,8522))',['pickup-held|'+id]);
   await lock.query('RESET lock_timeout');
  }catch{discard=true;}
  lock.release(discard||!locked);
 }
}
