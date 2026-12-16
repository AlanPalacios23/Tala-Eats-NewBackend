/** Native Food read-only status and receipt. No table orders, no provider writes.
 * Caller enters through native registration.withCustomer; resolve M4 and M1
 * again here, using only persisted checkout bindings. */
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {readBuyerReceipt} from '../../../src/modules/orders/orders-read.ts';
import {requireVerifiedOrder} from './telegram-operator-lab.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {requireCommittedNativeCustomDeliveryLab} from './native-custom-delivery-evidence-lab.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {issueLabDigitalPickupPin} from '../m1-extension/digital-pickup.js';
import {issueLinkedStripeTestDeliveryPin} from './stripe-test-dispatch-lab.js';
import {telegramDigitalDeliveryEnabled} from './telegram-operator-lab.js';
import type {CheckoutPlanLabConfig} from './owned-checkout-plan-lab.js';
export const NATIVE_FOOD_ORDER_READ_APPROVAL='I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY';
async function resolveNativeFoodOrder(c:CheckoutPlanLabConfig,sessionToken:string,mode:'pickup'|'delivery',reference?:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL!==NATIVE_FOOD_ORDER_READ_APPROVAL)throw Error('TELEGRAM_NATIVE_FOOD_ORDER_READ_DISABLED');
 if(!['pickup','delivery'].includes(mode)||(reference!==undefined&&(typeof reference!=='string'||!/^[a-f0-9]{8}$/.test(reference))))throw Error('TELEGRAM_NATIVE_FOOD_ORDER_REFERENCE_INVALID');
 for(const [pool,name] of [[c.usersPool,'tala_users_v2_test'],[c.integrationPool,'tala_integration_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_FOOD_ORDER_DB_ONLY');
 }
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 const db=await c.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(c,sessionToken,db);}finally{db.release();}
 const pattern=(mode==='delivery'?'^native-food-delivery-':'^(native-food-pickup-|custom-review-)')+'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
 const rows=(await c.integrationPool.query<{intent_id:string;m1_order_id:string;m8_payment_id:string|null;state:string}>(`
  SELECT intent_id,m1_order_id,m8_payment_id,state FROM tala_integration_v2.stripe_test_checkout_intents
  WHERE m4_customer_id=$1 AND m1_buyer_id=$2 AND idempotency_key ~ $3
  AND m1_order_id IS NOT NULL AND ($4::text IS NULL OR left(m1_order_id::text,8)=$4)
  ORDER BY created_at DESC,intent_id DESC LIMIT 2`,[actor.userId,buyer,pattern,reference??null])).rows;
 if(!rows.length||(reference&&rows.length!==1))return null;
 return {actorId:actor.userId,buyer,row:rows[0]!};
}
export async function readNativeFoodOrderLab(c:CheckoutPlanLabConfig,sessionToken:string,mode:'pickup'|'delivery',reference?:string){
 const owned=await resolveNativeFoodOrder(c,sessionToken,mode,reference);
 return owned?readBoundNativeFoodOrderLab(c,owned.actorId,owned.buyer,owned.row,mode):null;
}
/** Issue only for an explicitly identified, paid and ready own Food order.
 * Native registration holds current Telegram consent; no raw PIN persistence here. */
export async function issueNativeFoodHandoffPinLab(c:CheckoutPlanLabConfig,sessionToken:string,mode:'pickup'|'delivery',reference:string){
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HANDOFF_ONLY'||process.env.TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY'||(mode==='delivery'&&!telegramDigitalDeliveryEnabled()))throw Error('TELEGRAM_NATIVE_FOOD_HANDOFF_DISABLED');
 if(typeof reference!=='string'||!/^[a-f0-9]{8}$/.test(reference))throw Error('TELEGRAM_NATIVE_FOOD_ORDER_REFERENCE_INVALID');
 const owned=await resolveNativeFoodOrder(c,sessionToken,mode,reference);
 if(!owned)return null;
 const receipt=await readBoundNativeFoodOrderLab(c,owned.actorId,owned.buyer,owned.row,mode);
 if(receipt.paymentStatus!=='paid'||receipt.status!==(mode==='pickup'?'ready':'on_the_way'))throw Error('TELEGRAM_NATIVE_FOOD_HANDOFF_NOT_READY');
 const result=mode==='pickup'?await issueLabDigitalPickupPin(c.ordersPool,owned.buyer,receipt.orderId):await issueLinkedStripeTestDeliveryPin(c,{sessionToken,orderId:receipt.orderId});
 return {...result,fulfillment:mode,testOnly:true as const,commercialReady:false as const};
}
/** Internal read port: caller must already have authenticated both owner
 * bindings (native registration or the M4 session). No public entry. */
export async function readBoundNativeFoodOrderLab(c:Pick<CheckoutPlanLabConfig,'ordersPool'|'restaurantsPool'|'paymentsPool'|'integrationPool'>,actorId:string,buyer:string,row:{intent_id:string;m1_order_id:string;m8_payment_id:string|null;state:string},mode:'pickup'|'delivery'){
 const receipt=await readBuyerReceipt(c.ordersPool,buyer,row.m1_order_id);
 if(receipt.fulfillment!==mode||receipt.paymentMethod!=='stripe'||receipt.currency!=='MXN')throw Error('TELEGRAM_NATIVE_FOOD_ORDER_SCOPE');
 // Never present a paid receipt based on the return URL or a pending intent.
 if(receipt.paymentStatus==='paid'){
  if(row.state!=='verified')throw Error('TELEGRAM_NATIVE_FOOD_ORDER_UNVERIFIED');
  await requireVerifiedOrder(c,receipt.orderId);
 }else if(receipt.paymentStatus==='refunded'){
  // A cancelled M1 row alone cannot prove a refund. Require the exact
  // M8 terminal fact, the original charge and completed M6 compensation.
  if(row.state!=='verified'||receipt.status!=='cancelled'||!row.m8_payment_id)throw Error('TELEGRAM_NATIVE_FOOD_ORDER_UNVERIFIED');
  const payment=await readM8TestPayment(c.paymentsPool,{actorId,canReadPayments:true},row.m8_payment_id);
  const active=payment.refunds.filter(r=>r.state==='requested'||r.state==='succeeded'),refund=active[0];
  const hold=await inspectM6StockHold(c.restaurantsPool,row.intent_id);
  if(payment.provider!=='stripe_test'||payment.state!=='succeeded'||payment.orderRef!==receipt.orderId||payment.customerRef!==actorId||payment.currency!=='MXN'||String(payment.amountCents)!==receipt.totalMinor||
    active.length!==1||!refund||refund.state!=='succeeded'||refund.amountCents!==payment.amountCents||
    payment.stripeTestFacts.filter(f=>f.type==='FundsConfirmed.v1'&&f.source==='stripe_test'&&f.currency==='MXN'&&f.refundId===null&&f.amountCents===payment.amountCents).length!==1||
    payment.stripeTestFacts.filter(f=>f.type==='ProviderRefundConfirmed.v1'&&f.source==='stripe_test'&&f.currency==='MXN'&&f.refundId===refund.id&&f.amountCents===payment.amountCents).length!==1||
    hold?.state!=='released')throw Error('TELEGRAM_NATIVE_FOOD_ORDER_UNVERIFIED');
  if(mode==='delivery')await requireCommittedNativeCustomDeliveryLab(c,receipt.orderId,row.intent_id);
 }
 return {...receipt,testOnly:true as const,commercialReady:false as const};
}
