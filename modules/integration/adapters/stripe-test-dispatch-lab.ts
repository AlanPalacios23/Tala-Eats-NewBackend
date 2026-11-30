/** Host-only Stripe TEST dispatch gate: no new dispatcher. M2 retains offer
 * selection/locking/expiry/idempotency and M1 transitions. M8 and M6 are
 * checked before the explicit cohort is sent to M2, not a cross-DB transaction.
 */
import {dispatchNext} from '../../../src/modules/logistics/tala-dispatch-engine.ts';
import {readM8TestPayment} from './m8-test-boundary.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {IntegrationError,validUuid} from '../src/events.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
export async function dispatchVerifiedStripeTestOrder(config:StripeTestLabConfig,
 host:{authenticated?:boolean;canDispatchStripeTest?:boolean},orderId:string,driverIds:string[]){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true'||
    host?.authenticated!==true||host.canDispatchStripeTest!==true)
  throw new IntegrationError('M11_STRIPE_DISPATCH_FORBIDDEN');
 const order=validUuid(orderId);
 if(!Array.isArray(driverIds)||driverIds.length<1||driverIds.length>100)
  throw new IntegrationError('M11_STRIPE_DISPATCH_FORBIDDEN');
 const cohort=driverIds.map(validUuid);
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']] as const){
  if((await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!==name)throw new IntegrationError('M11_LAB_ONLY');
 }
 const i=(await config.integrationPool.query<{intent_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string}>(
  "SELECT intent_id,m8_payment_id,m4_customer_id,m1_buyer_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 AND state='verified'",[order])).rows[0];
 if(!i)throw new IntegrationError('M11_STRIPE_DISPATCH_NOT_VERIFIED');
 const p=await readM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true,canReadAllPayments:true},i.m8_payment_id);
 const o=(await config.ordersPool.query<{buyer_id:string;total_minor:string}>("SELECT buyer_id,total_minor::text FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery' AND status='ready' AND payment_method='stripe' AND payment_status='paid'",[order])).rows[0];
 const hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
 if(!o||o.buyer_id!==i.m1_buyer_id||hold?.state!=='confirmed'||hold.orderId!==order||
    p.provider!=='stripe_test'||p.state!=='succeeded'||p.orderRef!==order||p.customerRef!==i.m4_customer_id||
    String(p.amountCents)!==o.total_minor||p.currency!=='MXN'||
    !p.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===p.amountCents)||
    p.stripeTestFacts.some(x=>x.refundId!==null))
  throw new IntegrationError('M11_STRIPE_DISPATCH_NOT_VERIFIED');
 return dispatchNext(config.ordersPool,{orderIds:[order],driverIds:cohort});
}
