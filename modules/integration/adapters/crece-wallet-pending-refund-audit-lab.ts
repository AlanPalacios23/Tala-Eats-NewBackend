/** Observe the durable M1 full-refund fence without issuing or compensating a
 * payment. A pending request is never a reconciled or commercial PASS. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validUuid} from '../src/events.js';
import {requireNativeHostedAuditLab,type NativeHostedAuditConfig} from './native-food-hosted-audit-lab.js';
import {m1OutboxEventUuid} from './pickup-lifecycle-lab.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {inspectM6StockHoldReadOnlyLab} from '../m6-extension/reservations.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
const deny=():never=>{throw Error('CRECE_WALLET_PENDING_REFUND_AUDIT_DENIED');};
function one<T>(rows:T[]):T{if(rows.length!==1)return deny();return rows[0]!;}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
type Scope={orderId:string;restaurantId:string;storeId:string;branchId:string};
type State='fence_only'|'awaiting_provider'|'confirmed_waiting_compensation'|'failed_or_conflicting';
export async function inspectPendingCreceRefundWalletLab(c:NativeHostedAuditConfig,input:Scope){
 await requireNativeHostedAuditLab(c);
 if(process.env.CORE_V2_WRITES_ENABLED==='true'||process.env.CORE_V2_INTEGRATION_WRITES_ENABLED==='true')return deny();
 const id=validUuid(input.orderId),merchant=validUuid(input.restaurantId),store=validUuid(input.storeId),branch=validUuid(input.branchId);
 const read=async()=>{
  const o=one((await c.ordersPool.query<{buyer_id:string;version:string;total_minor:string;price_snapshot:Record<string,unknown>;fulfillment:string;dine_in_store_id:string|null;dine_in_branch_id:string|null}>("SELECT buyer_id,version::text,total_minor::text,price_snapshot,fulfillment,dine_in_store_id,dine_in_branch_id FROM tala_core_v2.orders WHERE id=$1 AND restaurant_id=$2 AND status='received' AND payment_status='paid' AND payment_method='stripe'",[id,merchant])).rows);
  if(!['pickup','delivery','dine_in'].includes(o.fulfillment)||(o.fulfillment==='dine_in'&&(o.dine_in_store_id!==store||o.dine_in_branch_id!==branch)))return deny();
  await assertStoredM1OrderLines(c.ordersPool,id,o.price_snapshot);
  const i=one((await c.integrationPool.query<{intent_id:string;m4_customer_id:string;m8_payment_id:string}>(`SELECT i.intent_id,i.m4_customer_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i
   JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id
   WHERE i.m1_order_id=$1 AND b.m1_restaurant_id=$2 AND i.store_id=$3 AND i.branch_id=$4 AND i.m1_buyer_id=$5 AND i.state='verified'`,[id,merchant,store,branch,o.buyer_id])).rows);
  const operation=m1OutboxEventUuid(hash('full-stripe-test-cancel|'+i.intent_id));
  const fence=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id
   WHERE e.order_id=$1 AND e.event_key=$2 AND e.actor_role='system' AND e.previous_status='received' AND e.new_status='received'
   AND e.data->>'paymentId'=$3 AND e.data->>'operationId'=$4 AND e.data->>'amountCents'=$5 AND e.data->>'resultVersion'=$6 AND e.data->>'provider'='stripe_test'
   AND b.event_type='order.refund.requested.test' AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'operationId'=$4 AND b.payload->>'paymentId'=$3 AND b.payload->>'amountCents'=$5 AND b.payload->>'resultVersion'=$6 AND b.payload->>'testOnly'='true'
   AND NOT EXISTS(SELECT 1 FROM tala_core_v2.outbox x WHERE x.aggregate_id=e.order_id AND x.event_type='order.dine_in.refund.failed.reviewed.test' AND x.payload->>'operationId'=$4)`,[id,hash('order.refund.fence.test|'+id),i.m8_payment_id,operation,o.total_minor,o.version]);
  const paid=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id
   WHERE e.order_id=$1 AND e.actor_role='system' AND e.previous_status='awaiting_payment' AND e.new_status='received'
   AND e.data->>'paymentId'=$2 AND e.data->>'amountCents'=$3 AND e.data->>'verifiedIn'='m8_lab'
   AND b.event_type='order.payment.verified.test' AND b.payload @> '{"provider":"stripe_test","testOnly":true}'::jsonb`,[id,i.m8_payment_id,o.total_minor]);
  if(fence.rowCount!==1||paid.rowCount!==1)return deny();
  const hold=await inspectM6StockHoldReadOnlyLab(c.restaurantsPool,i.intent_id);
  const scoped=await c.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3 AND state='confirmed' AND m1_order_id=$4",[i.intent_id,store,branch,id]);
  if(!hold||hold.state!=='confirmed'||hold.orderId!==id||scoped.rowCount!==1)return deny();
  const p=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
  if(p.id!==i.m8_payment_id||p.orderRef!==id||p.customerRef!==i.m4_customer_id||p.provider!=='stripe_test'||p.state!=='succeeded'||p.currency!=='MXN'||String(p.amountCents)!==o.total_minor)return deny();
  const funds=p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents);
  if(funds.length!==1)return deny();
  const receipts=(await c.paymentsPool.query<{result_id:string|null}>("SELECT result_id FROM tala_payments_v2.idempotency_receipts WHERE actor_id=$1 AND operation_id=$2 AND action='refund.request'",[i.m4_customer_id,operation])).rows;
  let state:State='failed_or_conflicting';
  // A crash after the M1 fence but before M8 request is recoverable, not paid out.
  if(receipts.length===0&&p.refunds.length===0&&p.stripeTestFacts.length===1)state='fence_only';
  else if(receipts.length===1&&p.refunds.length===1){
   const refund=p.refunds[0]!;
   if(receipts[0]?.result_id===refund.id&&refund.amountCents===p.amountCents){
    if(refund.state==='requested'&&p.stripeTestFacts.length===1)state='awaiting_provider';
    else if(refund.state==='succeeded'&&p.stripeTestFacts.length===2&&p.stripeTestFacts.filter(x=>x.type==='ProviderRefundConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===refund.id&&x.amountCents===p.amountCents).length===1){
     const mapping=await c.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.stripe_test_refunds s JOIN tala_payments_v2.refunds r ON r.id=s.refund_id AND r.provider_ref=s.stripe_refund_id
      WHERE r.id=$1 AND r.payment_id=$2 AND s.idempotency_key=$3 AND r.state='succeeded'`,[refund.id,p.id,'m8-re-'+refund.id]);
     if(mapping.rowCount===1)state='confirmed_waiting_compensation';
    }
   }
  }
  return {version:o.version,hold,p,receipts,state};
 };
 const first=await read();
 if(!isDeepStrictEqual(await read(),first))return deny();
 return Object.freeze({state:first.state,completeReconciliation:false as const,remoteStripeTestCertified:false as const,financialWrites:false as const,availableMinor:'0' as const,commercialReady:false as const});
}
