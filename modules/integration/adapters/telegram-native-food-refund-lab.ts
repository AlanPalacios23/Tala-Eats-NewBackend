/** Native Food full-refund reconciliation on the existing signed TEST listener.
 * No refund creation here; only a previously mapped, fenced M8 operation.
 * Unknown payments remain outside this handler (including table orders). */
import {verifyM8TestSignature,ingestM8StripeTestWebhook} from './m8-test-boundary.js';
import {reconcileFullStripeTestCancellation} from './stripe-test-checkout-lab.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import type {Pool} from 'pg';
export const NATIVE_FOOD_REFUND_APPROVAL='I_APPROVE_ISOLATED_NATIVE_FOOD_FULL_REFUND_ONLY';
const nativePattern='^(native-food-pickup-|native-food-delivery-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
export async function receiveNativeFoodRefundIfScopedLab(c:StripeTestLabConfig&{couponFinance?:Pool},host:{authenticated?:boolean;canReconcileStripeTest?:boolean},secret:string,raw:Buffer,signature:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||host?.authenticated!==true||host.canReconcileStripeTest!==true)throw Error('NATIVE_FOOD_REFUND_DISABLED');
 await verifyM8TestSignature(secret,raw,signature);
 const event=JSON.parse(raw.toString('utf8')),obj=event.data?.object;
 if(!['refund.created','refund.updated','refund.failed'].includes(event.type))return null;
 if(event.livemode!==false||obj?.livemode!==false||obj?.object!=='refund'||typeof obj.id!=='string'||!/^re_[A-Za-z0-9_]{8,256}$/.test(obj.id))throw Error('NATIVE_FOOD_REFUND_EVENT_INVALID');
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.paymentsPool,'tala_payments_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('NATIVE_FOOD_REFUND_DB_ONLY');
 }
 const mapped=(await c.paymentsPool.query<{payment_id:string;refund_id:string;refund_amount:string;payment_amount:string;currency:string;provider:string}>(`
  SELECT r.payment_id,r.id AS refund_id,r.amount_cents::text AS refund_amount,p.amount_cents::text AS payment_amount,p.currency,p.provider FROM tala_payments_v2.stripe_test_refunds s
  JOIN tala_payments_v2.refunds r ON r.id=s.refund_id JOIN tala_payments_v2.payments p ON p.id=r.payment_id WHERE s.stripe_refund_id=$1`,[obj.id])).rows;
 if(mapped.length!==1)return null;
 const m=mapped[0]!;
 const rows=(await c.integrationPool.query<{intent_id:string;m1_order_id:string;state:string;claimed:boolean}>(`
  SELECT i.intent_id,i.m1_order_id,i.state,EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_claims q WHERE q.intent_id=i.intent_id) AS claimed
  FROM tala_integration_v2.stripe_test_checkout_intents i WHERE i.m8_payment_id=$1 AND i.idempotency_key ~ $2 LIMIT 2`,[m.payment_id,nativePattern])).rows;
 if(!rows.length)return null;
 if(process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL!==NATIVE_FOOD_REFUND_APPROVAL||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('NATIVE_FOOD_REFUND_DISABLED');
 const row=rows[0]!;
 if(rows.length!==1||!row.claimed||row.state!=='verified'||!row.m1_order_id||obj.metadata?.m8_refund_id!==m.refund_id||m.provider!=='stripe_test'||m.currency!=='MXN'||m.refund_amount!==m.payment_amount||!Number.isSafeInteger(obj.amount)||String(obj.amount)!==m.refund_amount||obj.currency!=='mxn'||!await hasStripeTestRefundFence(c.ordersPool,row.m1_order_id))throw Error('NATIVE_FOOD_REFUND_SCOPE');
 // Acknowledge only after M8 durably ingests the signed event. A retry after
 // M8 commit replays reconciliation rather than sending another refund.
 await ingestM8StripeTestWebhook(c.paymentsPool,secret,raw,signature);
 if(obj.status==='succeeded')await reconcileFullStripeTestCancellation(c,host,row.intent_id);
 return {handled:true as const,commercialReady:false as const};
}
