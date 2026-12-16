/** Native Food host boundary: plain pickup reservation and durable TEST checkout plan.
 * Caller must be inside registration.withCustomer and supply its own reviewed server cart.
 * No provider calls, no payment URL, no public HTTP or commerce. */
import {createHash} from 'node:crypto';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {normalizedCart,resolveLinkedBuyer,previewLinkedM6M1Pickup,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {createWhatsAppFoodCatalogLab} from './whatsapp-food-catalog-lab.js';
import {createTelegramModifierPreviewLab} from './telegram-modifier-preview-lab.js';
import {reserveHostedStripeTestLabPickup,repairCommittedNativeFoodPickupLab} from './stripe-test-checkout-lab.js';
import {prepareOwnedCheckoutPlanLab,persistOwnedHostedWindowLab,type CheckoutPlanLabConfig} from './owned-checkout-plan-lab.js';
import {assertTelegramPurchasePreflight} from './telegram-purchase-lab.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {hostedWindowEnabled} from './hosted-window-lab.js';

export const NATIVE_PICKUP_PREPARATION_APPROVAL='I_APPROVE_SYNTHETIC_NATIVE_PICKUP_PREPARATION_ONLY';
type Review={id:string;status:'reviewed'|'confirmed';expires:number;totalMinor:string};
type Input={cart:LinkedPickupCart;review:Review;confirmed:true};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function guard(c:CheckoutPlanLabConfig){
 assertTelegramPurchasePreflight(c);
 if(!hostedWindowEnabled()||process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL!==NATIVE_PICKUP_PREPARATION_APPROVAL||process.env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_PICKUP_PREPARATION_DISABLED');
}
export function createNativeFoodPickupPreparationLab(c:CheckoutPlanLabConfig){
 guard(c);
 const modifiers=createTelegramModifierPreviewLab(c.ordersPool,createWhatsAppFoodCatalogLab(c.restaurantsPool));
 async function ownedBuyer(sessionToken:string){
  guard(c);
  for(const [pool,name] of [[c.usersPool,'tala_users_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.integrationPool,'tala_integration_v2_test']] as const){
   const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_PICKUP_DB_ONLY');
  }
  const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
  const db=await c.integrationPool.connect();
  try{return {actorId:actor.userId,buyerId:await resolveLinkedBuyer(c,sessionToken,db)};}finally{db.release();}
 }
 return {
  // Read only. No session issuance, no reservation extension and no new order.
  async recover(sessionToken:string,orderId?:string){
   if(orderId!==undefined&&(typeof orderId!=='string'||!uuid.test(orderId)))throw Error('TELEGRAM_NATIVE_PICKUP_ORDER_INVALID');
   const owner=await ownedBuyer(sessionToken);
   const rows=(await c.integrationPool.query<{intent_id:string;m1_order_id:string|null;m8_payment_id:string|null;state:string;expires_at:Date|null;nonissuance:boolean}>(`
    SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.state,w.expires_at,
    EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id) AS nonissuance
    FROM tala_integration_v2.stripe_test_checkout_intents i
    LEFT JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
    WHERE i.m4_customer_id=$1 AND i.m1_buyer_id=$2
    AND i.idempotency_key LIKE 'native-food-pickup-%'
    AND ($3::uuid IS NULL OR i.m1_order_id=$3::uuid)
    AND i.state IN ('started','reserved','order_created','payment_created','review')
    LIMIT 2`,[owner.actorId,owner.buyerId,orderId??null])).rows;
   if(!rows.length)return null;
   if(rows.length!==1)throw Error('TELEGRAM_NATIVE_PICKUP_MULTIPLE_PENDING');
   const row=rows[0]!;
   if(row.nonissuance||row.state!=='payment_created'||!row.m1_order_id||!row.m8_payment_id||!row.expires_at||row.expires_at.getTime()<=Date.now())throw Error('TELEGRAM_NATIVE_PICKUP_RECONCILIATION_REQUIRED');
   const p={sessionToken,orderId:row.m1_order_id,paymentId:row.m8_payment_id};
   const plan=await prepareOwnedCheckoutPlanLab(c,p);
   if(plan.intentId!==row.intent_id)throw Error('TELEGRAM_NATIVE_PICKUP_PENDING_MISMATCH');
   const window=(await c.integrationPool.query<{request_hash:string;expires_at:Date;provider_created:boolean}>(`
    SELECT w.request_hash,w.expires_at,EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions s WHERE s.intent_id=w.intent_id) AS provider_created
    FROM tala_integration_v2.hosted_checkout_windows w
    JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=w.intent_id AND i.m8_payment_id=w.payment_id
    WHERE i.intent_id=$1 AND i.state='payment_created' AND w.payment_id=$2 AND w.expires_at>clock_timestamp()`,[row.intent_id,p.paymentId])).rows[0];
   if(!window||window.expires_at.getTime()!==row.expires_at.getTime()||Math.floor(Date.parse(plan.holdExpiresAt)/1000)-300!==Math.floor(window.expires_at.getTime()/1000))throw Error('TELEGRAM_NATIVE_PICKUP_WINDOW_CHANGED');
   const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(Math.floor(window.expires_at.getTime()/1000)));
   if(createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex')!==window.request_hash)throw Error('TELEGRAM_NATIVE_PICKUP_WINDOW_CHANGED');
   return {intentId:row.intent_id,orderId:p.orderId,paymentId:p.paymentId,totalMinor:plan.snapshot.totalMinor,currency:'MXN' as const,status:'awaiting_payment' as const,checkoutExpiresAt:window.expires_at.toISOString(),providerSessionCreated:window.provider_created,paymentConfirmed:false as const,executable:false as const,testOnly:true as const,commercialReady:false as const};
  },
  /** Explicit recovery, never invoked by the read-only recover method.
   * Reconstruct from durable local evidence, not a new conversational review. */
  async repairCommitted(sessionToken:string,intentId:string){
   if(typeof intentId!=='string'||!uuid.test(intentId))throw Error('TELEGRAM_NATIVE_PICKUP_ORDER_INVALID');
   await ownedBuyer(sessionToken);
   const pending=await repairCommittedNativeFoodPickupLab(c,{sessionToken,intentId});
   const input={sessionToken,orderId:pending.orderId,paymentId:pending.paymentId};
   const plan=await prepareOwnedCheckoutPlanLab(c,input);
   if(plan.intentId!==pending.intentId||plan.snapshot.totalMinor!==pending.totalMinor)throw Error('TELEGRAM_NATIVE_PICKUP_PENDING_MISMATCH');
   const window=await persistOwnedHostedWindowLab(c,input);
   return {...pending,currency:'MXN' as const,status:'awaiting_payment' as const,checkoutExpiresAt:window.expiresAt,executable:false as const};
  },
  async prepare(sessionToken:string,input:Input){
   guard(c);
   const r=input?.review;
   if(input?.confirmed!==true||!r||r.status!=='confirmed'||typeof r.id!=='string'||!uuid.test(r.id)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()||r.expires>Date.now()+300000||typeof r.totalMinor!=='string'||!/^[1-9][0-9]{0,8}$/.test(r.totalMinor))throw Error('TELEGRAM_NATIVE_PICKUP_REVIEW_REQUIRED');
   const cart=normalizedCart(input.cart);
   if(cart.lines.length>8||cart.lines.some(l=>l.quantity>10))throw Error('TELEGRAM_NATIVE_PICKUP_CART_LIMIT');
   for(const [pool,name] of [[c.usersPool,'tala_users_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.integrationPool,'tala_integration_v2_test']] as const){
    const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
    if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_PICKUP_DB_ONLY');
   }
   const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
   const key='native-food-pickup-'+r.id,db=await c.integrationPool.connect();
   let prior=false;
   try{
    const buyer=await resolveLinkedBuyer(c,sessionToken,db);
    const existing=await db.query<{intent_id:string}>('SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_buyer_id=$1 AND m4_customer_id=$2 AND idempotency_key=$3',[buyer,actor.userId,key]);
    const intentId=existing.rows[0]?.intent_id;
    prior=Boolean(intentId&&await inspectM6StockHold(c.restaurantsPool,intentId));
   }finally{db.release();}
   // First attempt must verify plain variants and exact total before writes.
   // Retries use the existing coordinator's immutable cart hash and held prices.
   if(!prior){
    const mapped=await previewLinkedM6M1Pickup(c,cart);
    if(mapped.quote.totalMinor!==r.totalMinor)throw Error('TELEGRAM_NATIVE_PICKUP_REVIEW_TOTAL_CHANGED');
    for(const l of mapped.lines){
     const m=await modifiers.describe({storeId:cart.storeId,branchId:cart.branchId,variantId:l.variantId});
     if(!m.previewOnly||m.version!==l.expectedVersion||m.baseUnitMinor!==l.unitMinor||m.groups.length)throw Error('TELEGRAM_NATIVE_PICKUP_MODIFIERS_REQUIRED');
    }
   }
   const pending=await reserveHostedStripeTestLabPickup(c,{m4SessionToken:sessionToken,cart,idempotencyKey:key,expectedTotalMinor:r.totalMinor,reviewExpires:r.expires});
   const p={sessionToken,orderId:pending.orderId,paymentId:pending.paymentId};
   const plan=await prepareOwnedCheckoutPlanLab(c,p);
   if(plan.intentId!==pending.intentId||plan.snapshot.totalMinor!==r.totalMinor||pending.orderStatus!=='awaiting_payment'||pending.paymentStatus!=='pending')throw Error('TELEGRAM_NATIVE_PICKUP_PENDING_MISMATCH');
   const window=await persistOwnedHostedWindowLab(c,p);
   return {intentId:pending.intentId,orderId:pending.orderId,paymentId:pending.paymentId,totalMinor:r.totalMinor,currency:'MXN' as const,status:'awaiting_payment' as const,checkoutExpiresAt:window.expiresAt,providerSessionCreated:false as const,paymentConfirmed:false as const,executable:false as const,testOnly:true as const,commercialReady:false as const};
  }
 };
}
