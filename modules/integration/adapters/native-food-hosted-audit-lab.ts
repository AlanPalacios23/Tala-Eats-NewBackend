/** Read-only reconciliation of one delivered native Hosted Food order.
 * No provider calls, repair, PIN issuance, financial writes or remote certification. */
import type {Pool} from 'pg';
import {validUuid} from '../src/events.js';
import {requireVerifiedOrder} from './telegram-operator-lab.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
// @ts-expect-error M3 native ESM contract.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
export type NativeHostedAuditConfig={ordersPool:Pool;integrationPool:Pool;restaurantsPool:Pool;paymentsPool:Pool;financePool:Pool};
type Config=NativeHostedAuditConfig;
const deny=()=>{throw Error('NATIVE_FOOD_HOSTED_AUDIT_DENIED');};
function one<T>(rows:T[]):T{if(rows.length!==1)return deny();return rows[0]!;}
/** Shared admission for read-only native hosted and Wallet audits. */
export async function requireNativeHostedAuditLab(c:Config){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')return deny();
 for(const [p,name] of [[c.ordersPool,'tala_core_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.financePool,'tala_finance_v2_test']] as const){
  const d=one((await p.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows);if(d.db!==name||d.local!==true)return deny();
 }
}
/** Preserve the existing eight-character operator CLI contract. */
export async function auditCompletedNativeHostedFoodLab(c:Config,reference:string){
 if(!/^[a-f0-9]{8}$/.test(reference))return deny();
 return auditNativeHostedOrder(c,reference,null);
}
/** Trusted branch audit may use exact IDs, never ambiguous prefixes. */
export async function auditCompletedNativeHostedFoodOrderLab(c:Config,orderId:string,restaurantId:string){
 return auditNativeHostedOrder(c,validUuid(orderId),validUuid(restaurantId));
}
async function auditNativeHostedOrder(c:Config,reference:string,restaurantId:string|null){
 await requireNativeHostedAuditLab(c);
 const o=one((await c.ordersPool.query<{id:string;buyer_id:string;restaurant_id:string;status:string;payment_status:string;payment_method:string;fulfillment:'pickup'|'delivery';total_minor:string;price_snapshot:Record<string,unknown>;version:string}>("SELECT id,buyer_id,restaurant_id,status,payment_status,payment_method,fulfillment,total_minor::text,price_snapshot,version::text FROM tala_core_v2.orders WHERE "+(restaurantId===null?"left(id::text,8)=$1":"id=$1::uuid AND restaurant_id=$2::uuid")+" LIMIT 2",restaurantId===null?[reference]:[reference,restaurantId])).rows);
 if(o.status!=='delivered'||o.payment_status!=='paid'||o.payment_method!=='stripe'||!['pickup','delivery'].includes(o.fulfillment)||await hasStripeTestRefundFence(c.ordersPool,o.id))return deny();
 await requireVerifiedOrder(c,o.id,'audit_read_only');await assertStoredM1OrderLines(c.ordersPool,o.id,o.price_snapshot);
 const i=one((await c.integrationPool.query<{intent_id:string;m8_payment_id:string;m4_customer_id:string;session_id:string}>(`SELECT i.intent_id,i.m8_payment_id,i.m4_customer_id,s.session_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1 AND i.state='verified' AND i.m1_buyer_id=$2 AND b.m1_restaurant_id=$3 AND i.idempotency_key ~ $4 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings d WHERE d.intent_id=i.intent_id)`,[o.id,o.buyer_id,o.restaurant_id,(o.fulfillment==='delivery'?'^native-food-delivery-':'^(native-food-pickup-|custom-review-)')+'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'])).rows);
 const hosted=await c.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e JOIN tala_payments_v2.payments p ON p.id=e.payment_id JOIN tala_payments_v2.stripe_test_methods m ON m.payment_id=p.id AND m.method='hosted_checkout' JOIN tala_payments_v2.stripe_test_intents t ON t.payment_id=p.id AND t.stripe_intent_id=p.provider_ref WHERE e.payment_id=$1 AND e.session_id=$2 AND e.terminal_state='paid' AND e.stripe_intent_id=p.provider_ref`,[i.m8_payment_id,i.session_id]);
 const funds=await c.paymentsPool.query("SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1' AND source='stripe_test' AND currency='MXN' AND refund_id IS NULL AND amount_cents=$2",[i.m8_payment_id,o.total_minor]);
 if(hosted.rowCount!==1||funds.rowCount!==1)return deny();
 const handoff=o.fulfillment==='pickup'?await c.ordersPool.query("SELECT 1 FROM tala_core_v2.digital_pickup_pins p JOIN tala_core_v2.order_events e ON e.order_id=p.order_id JOIN tala_core_v2.outbox b ON b.aggregate_id=p.order_id AND b.event_key=e.event_key WHERE p.order_id=$1 AND p.consumed_at IS NOT NULL AND e.actor_role='merchant' AND e.previous_status='ready' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"testOnly\":true,\"paymentMethod\":\"stripe\",\"settlementPerformed\":false}'::jsonb AND b.event_type='order.digital_pickup.delivered.test'",[o.id]):await c.ordersPool.query("SELECT 1 FROM tala_core_v2.order_handoffs h JOIN tala_core_v2.order_events e ON e.order_id=h.order_id JOIN tala_core_v2.order_driver_assignments a ON a.order_id=e.order_id AND a.driver_id=e.actor_id JOIN tala_core_v2.outbox b ON b.aggregate_id=h.order_id AND b.event_key=e.event_key WHERE h.order_id=$1 AND h.pin_consumed_at IS NOT NULL AND e.actor_role='driver' AND e.previous_status='on_the_way' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"paymentVerified\":true,\"paymentProvider\":\"stripe_test\",\"cashCollected\":false}'::jsonb AND b.event_type='order.delivered'",[o.id]);
 if(handoff.rowCount!==1)return deny();
 const coupon=o.price_snapshot.policyVersion===COUPON_ORDER_POLICY?requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,o.fulfillment):null;
 const money=coupon?{...coupon.base,policyVersion:'pilot-2026-12-v4-crece-platform-coupon-lab',totalMinor:coupon.customerTotalMinor,platformGrossMinor:coupon.platformNetMinor,originalTotalMinor:coupon.application.originalTotalMinor,discountMinor:coupon.discountMinor,couponPercentBps:String(coupon.application.percentBps)}:requireApprovedV4Snapshot(o.price_snapshot,o.fulfillment,o.total_minor);
 const j=one((await c.financePool.query<{id:string;matches:boolean}>("SELECT id,snapshot=$2::jsonb AS matches FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' AND restaurant_id=$3",[o.id,JSON.stringify(money),o.restaurant_id])).rows);
 if(j.matches!==true)return deny();
 const charge=(await c.financePool.query<{payment_id:string;gross_minor:string}>("SELECT payment_id,gross_minor::text FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$1",[j.id])).rows;
 if(charge.length>1||charge.some(x=>x.payment_id!==i.m8_payment_id||x.gross_minor!==o.total_minor))return deny();
 if(coupon){
  const consumed=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions z WHERE z.hold_id=$1 AND z.order_id=$2 AND z.payment_id=$3 AND z.journal_id=$4 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases x WHERE x.hold_id=z.hold_id)",[coupon.application.holdId,o.id,i.m8_payment_id,j.id]);if(consumed.rowCount!==1)return deny();
 }
 const claims=(await c.financePool.query<{original_journal_id:string;driver_id:string;amount_minor:string}>("SELECT original_journal_id,driver_id,amount_minor::text FROM tala_finance_v2.driver_held_claims WHERE order_id=$1",[o.id])).rows;
 if(o.fulfillment==='delivery'){
  const d=one((await c.ordersPool.query<{driver_id:string}>("SELECT driver_id FROM tala_core_v2.order_driver_assignments WHERE order_id=$1",[o.id])).rows),claim=one(claims);
  if(claim.original_journal_id!==j.id||claim.driver_id!==d.driver_id||claim.amount_minor!==money.driverPayableMinor)return deny();
 }else if(claims.length!==0)return deny();
 const audit=await auditInternalLedger(c.financePool,{orderIds:[o.id],limit:2});
 if(audit.examined!==1||audit.consistent!==1||audit.reversed!==0||audit.needsReview!==0||audit.withdrawalsAuthorized!==false||audit.entries[0]?.state!=='held_internally_consistent'||audit.entries[0]?.availableMinor!=='0')return deny();
 // Cross-database reads are not atomic; reject obvious concurrent changes.
 const unchanged=await c.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND version=$2 AND status='delivered' AND payment_status='paid'",[o.id,o.version]);if(unchanged.rowCount!==1||await hasStripeTestRefundFence(c.ordersPool,o.id))return deny();
 // Recheck local M8 state, refund fences and stock proof after reading finance.
 await requireVerifiedOrder(c,o.id,'audit_read_only');
 return {status:'HOSTED_FOOD_INTERNAL_AUDIT_PASS',fulfillment:o.fulfillment,couponApplied:Boolean(coupon),totalMinor:money.totalMinor,merchantMinor:money.merchantPayableMinor,driverMinor:money.driverPayableMinor,platformMinor:money.platformGrossMinor,availableMinor:'0',remoteStripeTestCertified:false,testOnly:true,commercialReady:false};
}
