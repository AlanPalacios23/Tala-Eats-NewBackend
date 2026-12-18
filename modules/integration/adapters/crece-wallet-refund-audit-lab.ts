/** Read-only proof for existing full coupon refunds with M3 held reversals.
 * No provider API, repair, reconciliation writer, stock update or coupon release. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validUuid} from '../src/events.js';
import {requireNativeHostedAuditLab,type NativeHostedAuditConfig} from './native-food-hosted-audit-lab.js';
import {readCouponRefundAuditProofLab} from './crece-coupon-consumption-lab.js';
import {requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {inspectM6StockHoldReadOnlyLab} from '../m6-extension/reservations.js';
import {verifyBoundCustomPickupLab} from './telegram-custom-checkout-evidence-lab.js';
import {verifyBoundNativeCustomDeliveryLab} from './native-custom-delivery-evidence-lab.js';
import {m1OutboxEventUuid} from './pickup-lifecycle-lab.js';
import {readM8TestPayment} from './m8-test-boundary.js';
// @ts-expect-error M3 native ESM contract.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
const deny=():never=>{throw Error('CRECE_WALLET_REFUND_AUDIT_DENIED');};
function one<T>(rows:T[]):T{if(rows.length!==1)return deny();return rows[0]!;}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
type Order={id:string;restaurant_id:string;buyer_id:string;total_minor:string;price_snapshot:Record<string,unknown>;fulfillment:'pickup'|'delivery';version:string;status:string;delivery_address:string|null;idempotency_key:string};
type Intent={intent_id:string;m4_customer_id:string;m1_buyer_id:string;m1_order_id:string;m8_payment_id:string;store_id:string;branch_id:string;idempotency_key:string;request_hash:string};
export async function auditCompletedCouponRefundWalletLab(c:NativeHostedAuditConfig,input:{orderId:string;restaurantId:string;storeId:string;branchId:string}){
 await requireNativeHostedAuditLab(c);
 if(process.env.CORE_V2_WRITES_ENABLED==='true'||process.env.CORE_V2_INTEGRATION_WRITES_ENABLED==='true')return deny();
 const id=validUuid(input.orderId),merchant=validUuid(input.restaurantId),store=validUuid(input.storeId),branch=validUuid(input.branchId);
 // Only M3-posted, fully cancelled coupon orders are admitted. Orders without
 // an allocation are not present in the wallet sample and not certified here.
 const read=async()=>{
  const o=one((await c.ordersPool.query<Order>("SELECT id,restaurant_id,buyer_id,total_minor::text,price_snapshot,fulfillment,version::text,status,delivery_address,idempotency_key FROM tala_core_v2.orders WHERE id=$1 AND restaurant_id=$2 AND status='cancelled' AND payment_status='refunded' AND payment_method='stripe' AND fulfillment IN ('pickup','delivery')",[id,merchant])).rows);
  const q=requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,o.fulfillment);
  await assertStoredM1OrderLines(c.ordersPool,id,o.price_snapshot);
  const db=await c.integrationPool.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await db.query("SET LOCAL statement_timeout='10000ms'");
   const i=one((await db.query<Intent>(`SELECT i.intent_id,i.m4_customer_id,i.m1_buyer_id,i.m1_order_id,i.m8_payment_id,i.store_id,i.branch_id,i.idempotency_key,i.request_hash
    FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id
    WHERE i.m1_order_id=$1 AND b.m1_restaurant_id=$2 AND i.store_id=$3 AND i.branch_id=$4 AND i.m1_buyer_id=$5 AND i.state='verified'`,[id,merchant,store,branch,o.buyer_id])).rows);
   if(i.idempotency_key!==o.idempotency_key||!i.idempotency_key.startsWith(o.fulfillment==='pickup'?'custom-review-':'native-food-delivery-'))return deny();
   const p=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
   if(p.id!==i.m8_payment_id||p.orderRef!==id||p.customerRef!==i.m4_customer_id||p.provider!=='stripe_test'||p.state!=='succeeded'||p.currency!=='MXN'||String(p.amountCents)!==o.total_minor)return deny();
   const refund=one(p.refunds.filter(x=>x.state==='requested'||x.state==='succeeded'));
   if(refund.state!=='succeeded'||refund.amountCents!==p.amountCents||p.stripeTestFacts.length!==2)return deny();
   const funds=one(p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents));
   const returned=one(p.stripeTestFacts.filter(x=>x.type==='ProviderRefundConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===refund.id&&x.amountCents===p.amountCents));
   const operation=m1OutboxEventUuid(hash('full-stripe-test-cancel|'+i.intent_id));
   const mapped=one((await c.paymentsPool.query<{provider_ref:string}>(`SELECT p.provider_ref FROM tala_payments_v2.payments p JOIN tala_payments_v2.stripe_test_intents t ON t.payment_id=p.id AND t.stripe_intent_id=p.provider_ref
    JOIN tala_payments_v2.refunds r ON r.payment_id=p.id JOIN tala_payments_v2.stripe_test_refunds sr ON sr.refund_id=r.id AND sr.stripe_refund_id=r.provider_ref
    JOIN tala_payments_v2.idempotency_receipts rc ON rc.result_id=r.id
    WHERE p.id=$1 AND r.id=$2 AND r.state='succeeded' AND sr.idempotency_key=$3 AND rc.actor_id=$4 AND rc.operation_id=$5 AND rc.action='refund.request'`,[p.id,refund.id,'m8-re-'+refund.id,i.m4_customer_id,operation])).rows);
   const paid=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id
    WHERE e.order_id=$1 AND e.actor_role='system' AND e.previous_status='awaiting_payment' AND e.new_status='received' AND e.data->>'paymentId'=$2 AND e.data->>'amountCents'=$3 AND e.data->>'verifiedIn'='m8_lab'
    AND b.event_type='order.payment.verified.test' AND b.payload @> '{"provider":"stripe_test","testOnly":true}'::jsonb`,[id,p.id,o.total_minor]);
   const fence=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id
    WHERE e.order_id=$1 AND e.event_key=$2 AND e.actor_role='system' AND e.previous_status='received' AND e.new_status='received' AND e.data->>'paymentId'=$3 AND e.data->>'operationId'=$4 AND e.data->>'amountCents'=$5 AND e.data->>'provider'='stripe_test' AND b.event_type='order.refund.requested.test'
    AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'operationId'=$4 AND b.payload->>'paymentId'=$3 AND b.payload->>'amountCents'=$5 AND b.payload->>'testOnly'='true'
    AND NOT EXISTS(SELECT 1 FROM tala_core_v2.outbox x WHERE x.aggregate_id=e.order_id AND x.event_type='order.dine_in.refund.failed.reviewed.test' AND x.payload->>'operationId'=$4)`,[id,hash('order.refund.fence.test|'+id),p.id,operation,o.total_minor]);
   const cancelled=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id
    WHERE e.order_id=$1 AND e.event_key=$2 AND e.actor_role='customer' AND e.actor_id=$3 AND e.previous_status='received' AND e.new_status='cancelled'
    AND e.data->>'paymentId'=$4 AND e.data->>'refundId'=$5 AND e.data->>'amountCents'=$6 AND e.data @> '{"restocked":true,"provider":"stripe_test","refundVerified":true}'::jsonb
    AND b.event_type='order.cancelled' AND b.payload->>'orderId'=$1::uuid::text AND b.payload->>'to'='cancelled' AND b.payload->>'version'=$7`,[id,hash(['order.cancel.stripe-test.v1',id,'customer',o.buyer_id,'refund-'+refund.id].join('|')),o.buyer_id,p.id,refund.id,o.total_minor,o.version]);
   if(paid.rowCount!==1||fence.rowCount!==1||cancelled.rowCount!==1)return deny();
   const hold=await inspectM6StockHoldReadOnlyLab(c.restaurantsPool,i.intent_id);
   if(!hold||hold.state!=='released'||hold.orderId!==null)return deny();
   const stock=await c.restaurantsPool.query(`SELECT 1 FROM tala_restaurants_v2.order_stock_holds h
    JOIN tala_restaurants_v2.order_stock_hold_events a ON a.hold_id=h.hold_id AND a.event_type='inventory.confirmed' AND a.order_id=$4
    JOIN tala_restaurants_v2.order_stock_hold_events z ON z.hold_id=h.hold_id AND z.event_type='inventory.released' AND z.order_id IS NULL AND z.created_at>=a.created_at
    WHERE h.hold_id=$1 AND h.store_id=$2 AND h.branch_id=$3 AND h.state='released' AND h.m1_order_id IS NULL`,[i.intent_id,store,branch,id]);
   if(stock.rowCount!==1)return deny();
   if(o.fulfillment==='pickup'){if(!(await verifyBoundCustomPickupLab(db,c.restaurantsPool,i,o,hold)).coupon)return deny();}
   else await verifyBoundNativeCustomDeliveryLab(db,c.restaurantsPool,i,o,hold,'refund',refund.id);
   const hosted=(await db.query<{session_id:string}>("SELECT s.session_id FROM tala_integration_v2.hosted_checkout_sessions s JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=s.intent_id AND w.payment_id=$2 JOIN tala_integration_v2.hosted_checkout_claims a ON a.intent_id=s.intent_id WHERE s.intent_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=s.intent_id)",[i.intent_id,p.id])).rows;
   let source:'hosted_test'|'synthetic_offline_test';
   if(hosted.length===1){
    const terminal=await c.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e JOIN tala_payments_v2.stripe_test_methods m ON m.payment_id=e.payment_id AND m.method='hosted_checkout' WHERE e.payment_id=$1 AND e.session_id=$2 AND e.stripe_intent_id=$3 AND e.terminal_state='paid'`,[p.id,hosted[0]!.session_id,mapped.provider_ref]);
    if(terminal.rowCount!==1)return deny();source='hosted_test';
   }else{
    if(hosted.length!==0||o.fulfillment!=='pickup'||mapped.provider_ref!=='pi_TalaOffline'+p.id.replace(/-/g,'')||funds.eventId!=='evt_TalaOffline'+p.id.replace(/-/g,''))return deny();
    // Missing hosted proof is never allowed to fall back to a synthetic lane.
    const partial=await db.query("SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1",[i.intent_id]);
    if(partial.rowCount!==0)return deny();source='synthetic_offline_test';
   }
   const proof=await readCouponRefundAuditProofLab(db,c.financePool,i,o,p,o.fulfillment);
   const a=q.application;
   const released=await db.query("SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases r JOIN tala_integration_v2.crece_coupon_lab_consumptions z USING(hold_id) WHERE r.hold_id=$1 AND r.operation_id=$2 AND z.order_id=$3 AND z.payment_id=$4 AND z.journal_id=$5 AND z.event_id=$6",[a.holdId,refund.id,id,p.id,proof.journalId,funds.eventId]);
   if(released.rowCount!==1)return deny();
   const snapshot={...q.base,policyVersion:'pilot-2026-12-v4-crece-platform-coupon-lab',totalMinor:a.customerTotalMinor,platformGrossMinor:a.platformNetMinor,originalTotalMinor:a.originalTotalMinor,discountMinor:a.discountMinor,couponPercentBps:String(a.percentBps)};
   const reversal=one((await c.financePool.query<{id:string;event_key:string;matches:boolean}>("SELECT r.id,r.event_key,j.snapshot=$4::jsonb AS matches FROM tala_finance_v2.journals j JOIN tala_finance_v2.held_reversals r ON r.original_journal_id=j.id AND r.order_id=j.order_id AND r.restaurant_id=j.restaurant_id WHERE j.id=$1 AND j.order_id=$2 AND j.restaurant_id=$3 AND j.kind='allocation_held'",[proof.journalId,id,merchant,JSON.stringify(snapshot)])).rows);
   if(reversal.matches!==true||reversal.event_key!==hash('finance.full-held-reversal.v1|'+proof.journalId+'|m11-coupon-refund-'+refund.id))return deny();
   // Cancellation before service cannot leave a driver-held claim.
   if((await c.financePool.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1',[id])).rowCount!==0)return deny();
   const audit=await auditInternalLedger(c.financePool,{orderIds:[id],limit:2});
   if(audit.examined!==1||audit.consistent!==1||audit.reversed!==1||audit.needsReview!==0||audit.withdrawalsAuthorized!==false||audit.entries[0]?.state!=='fully_reversed'||audit.entries[0]?.journalId!==proof.journalId||audit.entries[0]?.availableMinor!=='0')return deny();
   await db.query('COMMIT');
   return {orderVersion:o.version,payment:p,hold,source,journalId:proof.journalId,reversalId:reversal.id,refundEvent:returned.eventId};
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
 };
 const first=await read();
 if(!isDeepStrictEqual(await read(),first))return deny();
 return Object.freeze({status:'FULL_COUPON_REFUND_INTERNAL_AUDIT_PASS' as const,source:first.source,availableMinor:'0' as const,remoteStripeTestCertified:false as const,testOnly:true as const,commercialReady:false as const});
}
