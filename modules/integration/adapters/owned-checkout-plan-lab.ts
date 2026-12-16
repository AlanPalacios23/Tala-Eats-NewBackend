import {createHash} from 'node:crypto';
import {hostedWindowEnabled,hostedExpiryFromHold} from './hosted-window-lab.js';
/** Read-only bridge to existing M1/M4/M8. This is not a payment executor.
 * Do not issue a Checkout Session until M8 has a shared durable method lock,
 * reservation expiry handling and verified Checkout webhook reconciliation. */
import type {Pool,PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {normalizeDeliveryPricing,type DeliveryPricingEvidence} from './delivery-tariff-lab.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import {resolveLinkedBuyer,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {requireApprovedV4Snapshot,requireApprovedDineInSnapshot} from '../src/policy-v3.js';
import {requireConfiguredHostedGate,verifyBoundConfiguredOrderLab} from './configured-order-evidence-lab.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {verifyBoundNativeCustomDeliveryLab} from './native-custom-delivery-evidence-lab.js';
import {verifyBoundCustomPickupLab} from './telegram-custom-checkout-evidence-lab.js';
import {checkCouponApplicationLab,couponSettlementGuard,deliveryCouponSettlementGuard} from './crece-coupon-consumption-lab.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
import {reserveHostedCustomizedStripeTestLabPickup,repairCommittedCustomHostedPickupLab,repairCommittedNativeFoodDeliveryLab} from './stripe-test-checkout-lab.js';
import {hostedCheckoutLabRequest,type CheckoutSnapshot} from '../../../src/modules/whatsapp/stripe-checkout-contract.ts';
export type CheckoutPlanLabConfig=CatalogLabConfig&{paymentsPool:Pool,returnOrigin:string,financePool?:Pool};
async function check(pool:Pool,name:string){
 const r=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('M13_LAB_DB_ONLY');
}
/** Internal shared M1/M4/M8 read contract. Channel wrapper must verify its own binding before calling. */
type OwnedInput={sessionToken:string,orderId:string,paymentId:string,fulfillment?:'dine_in'|'delivery'};
export async function prepareOwnedCheckoutPlanLab(config:CheckoutPlanLabConfig,input:OwnedInput){
 return preparePlan(config,input,false);
}
/** Separate read-only plan for an existing durable provider claim. */
export async function prepareRecoveredDineInPlanLab(config:CheckoutPlanLabConfig,input:OwnedInput&{fulfillment:'dine_in'}){
 return preparePlan(config,input,true);
}
/** Read-only host rehearsal for the discounted request. The normal window,
 * claim, executor and recovery entrypoints do not use this opt-in. */
export async function previewOwnedDeliveryCouponHostedPlanLab(config:CheckoutPlanLabConfig,input:OwnedInput&{fulfillment:'delivery'}){
 if(process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PLAN_ONLY')throw Error('M13_NATIVE_DELIVERY_COUPON_PLAN_DISABLED');
 return preparePlan(config,input,false,true);
}
async function preparePlan(config:CheckoutPlanLabConfig,input:OwnedInput,recovering:boolean,couponPreviewOnly=false){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
 const mode=input.fulfillment??'pickup';
 if(mode==='delivery'&&(!hostedWindowEnabled()||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'))throw Error('M13_NATIVE_DELIVERY_PLAN_DISABLED');
 if(mode==='dine_in'&&(!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'))throw Error('DINE_IN_HOSTED_DISABLED');
 await Promise.all([check(config.ordersPool,'tala_core_v2_test'),check(config.usersPool,'tala_users_v2_test'),check(config.integrationPool,'tala_integration_v2_test'),check(config.paymentsPool,'tala_payments_v2_test'),check(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const found=await config.ordersPool.query<{id:string,buyer_id:string,restaurant_id:string,fulfillment:'pickup'|'delivery'|'dine_in',status:string,payment_status:string,payment_method:string,total_minor:string,price_snapshot:Record<string,unknown>;delivery_address:string|null}>('SELECT id,buyer_id,restaurant_id,fulfillment,status,payment_status,payment_method,total_minor::text,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1::uuid AND buyer_id=$2::uuid',[input.orderId,buyer]);
 const row=found.rows[0];
 if(!row||row.payment_method!=='stripe'||row.fulfillment!==mode||row.status!=='awaiting_payment'||row.payment_status!=='pending')throw Error('M13_ORDER_NOT_ELIGIBLE');
 const p=await readM8TestPayment(config.paymentsPool,{actorId:actor.userId,canReadPayments:true},input.paymentId);
 if(p.orderRef!==row.id||p.customerRef!==actor.userId||p.provider!=='simulated_lab'||p.state!=='pending'||p.currency!=='MXN'||String(p.amountCents)!==row.total_minor||p.stripeTestFacts.length)throw Error('M13_PAYMENT_MISMATCH');
 const existing=await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1::uuid',[p.id]);
 if(existing.rowCount)throw Error('M13_EXISTING_PAYMENT_INTENT');
 const method=await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1::uuid AND method=\'hosted_checkout\'',[p.id]);
 if(method.rowCount!==1)throw Error('M13_HOSTED_METHOD_REQUIRED');
 const intent=(await config.integrationPool.query<{intent_id:string;store_id:string;branch_id:string;m1_buyer_id:string;m4_customer_id:string;idempotency_key:string;request_hash:string}>("SELECT intent_id,store_id,branch_id,m1_buyer_id,m4_customer_id,idempotency_key,request_hash FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1::uuid AND m8_payment_id=$2::uuid AND m4_customer_id=$3::uuid AND m1_buyer_id=$4::uuid AND state='payment_created'",[row.id,p.id,actor.userId,buyer])).rows[0];
 if(!intent)throw Error('M13_HOSTED_INTENT_REQUIRED');
 if(mode==='dine_in'){
  if((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance WHERE intent_id=$1',[intent.intent_id])).rowCount)throw Error('DINE_IN_NONISSUANCE_CONFLICT');
  const binding=(await config.integrationPool.query<{session_id:string;table_id:string;expected_total_minor:string;review_valid:boolean}>(`SELECT b.session_id,s.table_id,b.expected_total_minor::text,b.review_expires_at>clock_timestamp() AS review_valid FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id AND p.customer_id=b.customer_id WHERE b.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4 AND s.closed_at IS NULL AND t.enabled`,[intent.intent_id,actor.userId,intent.store_id,intent.branch_id])).rows[0];
  if(!binding||(!recovering&&!binding.review_valid)||binding.expected_total_minor!==row.total_minor)throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
  if(recovering){
   const issued=await config.integrationPool.query(`SELECT 1 FROM tala_integration_v2.hosted_checkout_windows w
    JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id)
    WHERE w.intent_id=$1 AND w.payment_id=$2 AND w.expires_at>clock_timestamp()`,[intent.intent_id,p.id]);
   if(issued.rowCount!==1)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  }
  const match=await config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5',[row.id,intent.store_id,intent.branch_id,binding.table_id,binding.session_id]);
  if(match.rowCount!==1)throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
 }
 const deliveryCoupon=mode==='delivery'&&row.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
 if(couponPreviewOnly&&!deliveryCoupon)throw Error('M13_NATIVE_DELIVERY_COUPON_PLAN_DISABLED');
 if(deliveryCoupon&&!couponPreviewOnly){
  if(process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_ISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_ISSUANCE_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PLAN_ONLY'||process.env.TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_TERMINAL_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||!config.financePool)throw Error('M13_NATIVE_DELIVERY_COUPON_PLAN_DISABLED');
  deliveryCouponSettlementGuard();
  await check(config.financePool,'tala_finance_v2_test');
 }
 const deliveryCouponMoney=deliveryCoupon?requireCouponOrderSnapshot(row.price_snapshot,row.total_minor,'delivery'):null;
 const hold=await inspectM6StockHold(config.restaurantsPool,intent.intent_id);
 if(!hold||hold.state!=='reserved'||Date.parse(hold.expiresAt)<=Date.now())throw Error('M13_HOSTED_HOLD_EXPIRED_OR_INVALID');
 if(mode==='dine_in'&&!recovering)hostedExpiryFromHold(hold.expiresAt);
 if(mode==='delivery'){
  if(!/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(intent.idempotency_key)||hold.orderId!==null||typeof row.delivery_address!=='string'||!row.delivery_address.startsWith('Destino ficticio ')||p.refunds.length||await hasStripeTestRefundFence(config.ordersPool,row.id))throw Error('M13_NATIVE_DELIVERY_BINDING_REQUIRED');
  const pricing=normalizeDeliveryPricing(row.price_snapshot.deliveryPricing as DeliveryPricingEvidence|undefined,'delivery');
  if(!pricing||row.price_snapshot.tipMinor!==(pricing.tipMinor??'0'))throw Error('M13_NATIVE_DELIVERY_BINDING_REQUIRED');
  const binding=await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs r WHERE r.intent_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=r.intent_id)",[intent.intent_id]);
  if(binding.rowCount!==1||(await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[intent.intent_id,intent.store_id,intent.branch_id])).rowCount!==1)throw Error('M13_NATIVE_DELIVERY_BINDING_REQUIRED');
  if(row.price_snapshot.customizationEvidenceId!==undefined){
   const evidence=await verifyBoundNativeCustomDeliveryLab(config.integrationPool,config.restaurantsPool,intent,row,hold,deliveryCoupon);
   if(deliveryCoupon&&!evidence.custom.coupon)throw Error('M13_HOSTED_COUPON_INVALID');
  }else{
  const links=(await config.integrationPool.query<{m6_variant_id:string;m1_product_id:string;m1_restaurant_id:string}>('SELECT m6_variant_id,m1_product_id,m1_restaurant_id FROM tala_integration_v2.variant_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2 AND m6_variant_id=ANY($3::uuid[])',[intent.store_id,intent.branch_id,hold.lines.map(l=>l.variantId)])).rows;
  const frozen=row.price_snapshot.lines as {productId:string;quantity:number;unitMinor:string;name?:string}[];
  if(!Array.isArray(frozen)||frozen.length!==hold.lines.length||links.length!==hold.lines.length||links.some(l=>{
   const h=hold.lines.find(x=>x.variantId===l.m6_variant_id),f=frozen.find(x=>x.productId===l.m1_product_id);
   return l.m1_restaurant_id!==row.restaurant_id||!h||!f||h.quantity!==f.quantity||h.priceMinor!==f.unitMinor||h.name!==f.name;
  }))throw Error('M13_NATIVE_DELIVERY_BINDING_REQUIRED');
  const cartLines=hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion})).sort((a,b)=>a.variantId.localeCompare(b.variantId));
  const hash=createHash('sha256').update(JSON.stringify({storeId:intent.store_id,branchId:intent.branch_id,lines:cartLines,paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:row.delivery_address,deliveryPricing:pricing})).digest('hex');
  if(hash!==intent.request_hash)throw Error('M13_NATIVE_DELIVERY_BINDING_REQUIRED');
  }
 }
 const configured=mode==='dine_in'&&intent.idempotency_key.startsWith('configured-review-');
 const custom=mode==='pickup'&&(intent.idempotency_key.startsWith('custom-review-')||row.price_snapshot.customizationEvidenceId!==undefined);
 const discount=row.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
 if(discount&&!custom&&!deliveryCoupon)throw Error('M13_HOSTED_COUPON_INVALID');
 if(deliveryCoupon&&row.price_snapshot.customizationEvidenceId===undefined)throw Error('M13_HOSTED_COUPON_INVALID');
 const customEvidence=custom?await (async()=>{
  if(process.env.TALA_HOSTED_CUSTOM_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M13_HOSTED_CUSTOM_PLAN_DISABLED');
  const db=await config.integrationPool.connect();
  try{
   if((await db.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1',[intent.intent_id])).rowCount)throw Error('M11_CUSTOM_HOSTED_NONISSUANCE_CONFLICT');
   const bound={...intent,m1_order_id:row.id,m8_payment_id:p.id};
   const evidence=await verifyBoundCustomPickupLab(db,config.restaurantsPool,bound,row,hold);
   if(discount){
    couponSettlementGuard();
    const q=await checkCouponApplicationLab(db,bound,row);
    const terminal=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[q.application.holdId]);
    if(terminal.rowCount||!evidence.coupon)throw Error('M13_HOSTED_COUPON_INVALID');
   }
   return evidence;
  }finally{db.release();}
 })():null;
 const verified=deliveryCouponMoney?.base??customEvidence?.money??(configured?await (async()=>{
  requireConfiguredHostedGate();
  const evidenceDb=await config.integrationPool.connect();
  try{return (await verifyBoundConfiguredOrderLab(evidenceDb,intent,row,hold)).money;}finally{evidenceDb.release();}
 })():mode==='dine_in'?requireApprovedDineInSnapshot(row.price_snapshot,row.total_minor):requireApprovedV4Snapshot(row.price_snapshot,mode,row.total_minor));
 await assertStoredM1OrderLines(config.ordersPool,row.id,row.price_snapshot);
 const lines=(row.price_snapshot.lines as {unitMinor:string,quantity:number}[]).map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity}));
 const coupon=deliveryCouponMoney?.application??customEvidence?.coupon?.application;
 const snapshot:CheckoutSnapshot={orderId:row.id,paymentId:p.id,policyVersion:coupon?COUPON_ORDER_POLICY:verified.policyVersion,totalMinor:coupon?coupon.customerTotalMinor:verified.totalMinor,quote:{lines,fulfillment:mode,deliveryFeeMinor:BigInt(verified.deliveryFeeMinor),driverBaseMinor:BigInt(verified.driverPayableMinor)-BigInt(verified.tipMinor),tipMinor:BigInt(verified.tipMinor)},...(coupon?{coupon:{percentBps:coupon.percentBps,originalTotalMinor:coupon.originalTotalMinor,discountMinor:coupon.discountMinor,platformNetMinor:coupon.platformNetMinor}}:{})};
 const request=hostedCheckoutLabRequest(snapshot,config.returnOrigin);
 return {snapshot,request,holdExpiresAt:hold.expiresAt,intentId:intent.intent_id,...(custom?{customPickup:true as const}:{}),...(mode==='delivery'&&row.price_snapshot.customizationEvidenceId!==undefined?{customDelivery:true as const}:{}),executable:false as const,commercialReady:false as const};
}
/** Durable preflight only: never sends a request or creates a provider session.
 * Persist a fingerprint and a fixed deadline so later host retries cannot
 * silently change the request or extend the inventory reservation.
 */
export async function persistOwnedHostedWindowLab(config:CheckoutPlanLabConfig,input:{sessionToken:string;orderId:string;paymentId:string;fulfillment?:'dine_in'|'delivery'}){
 if(!hostedWindowEnabled())throw Error('M13_HOSTED_WINDOW_DISABLED');
 if(input.fulfillment==='dine_in'&&process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY')throw Error('DINE_IN_HOSTED_WINDOW_PERSISTENCE_DISABLED');
 if(input.fulfillment==='delivery'&&process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_ONLY')throw Error('M13_NATIVE_DELIVERY_WINDOW_DISABLED');
 const initial=await prepareOwnedCheckoutPlanLab(config,input);
 if(input.fulfillment!=='dine_in'&&input.fulfillment!=='delivery'&&!initial.customPickup)return persistWindow(config.integrationPool,input,initial);
 // Initial authorized read identifies the lock; a second read under the
 // checkout lock is authoritative. Never persist a window after cancellation.
 const c=await config.integrationPool.connect();let lock:string|undefined,destroy=false;
 try{
  const row=(await c.query<{m1_buyer_id:string;idempotency_key:string}>('SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[initial.intentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_INTENT_REQUIRED');
  lock=row.m1_buyer_id+'|'+row.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const plan=await prepareOwnedCheckoutPlanLab(config,input);
  if(plan.intentId!==initial.intentId)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return await persistWindow(c,input,plan);
 }finally{if(lock)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}c.release(destroy);}
}
async function persistWindow(db:Pool|PoolClient,input:{orderId:string;paymentId:string},plan:Awaited<ReturnType<typeof prepareOwnedCheckoutPlanLab>>){
 const expiry=hostedExpiryFromHold(plan.holdExpiresAt);
 const params=new URLSearchParams(plan.request.body);params.set('expires_at',String(expiry));
 const fingerprint=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,params.toString()])).digest('hex');
 await db.query("INSERT INTO tala_integration_v2.hosted_checkout_windows(intent_id,payment_id,request_hash,expires_at) VALUES($1::uuid,$2::uuid,$3,to_timestamp($4)) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,input.paymentId,fingerprint,expiry]);
 const row=(await db.query<{payment_id:string;request_hash:string;expires:number}>("SELECT payment_id,request_hash,extract(epoch from expires_at)::int AS expires FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1::uuid",[plan.intentId])).rows[0];
 if(!row||row.payment_id!==input.paymentId||row.request_hash!==fingerprint||row.expires!==expiry)throw Error('M13_HOSTED_WINDOW_CONFLICT');
 return {orderId:input.orderId,paymentId:input.paymentId,expiresAt:new Date(expiry*1000).toISOString(),requestHash:fingerprint,providerSessionCreated:false as const,executable:false as const,commercialReady:false as const,testOnly:true as const};
}

/** Compose local method reservation with the frozen window, without contacting Stripe.
 * Call only from a host that has already verified native customer consent. */
export async function prepareOwnedCustomHostedPickupLab(config:CheckoutPlanLabConfig&{reviewKey:Buffer;financePool?:Pool},input:{sessionToken:string;evidenceId:string}){
 let origin:URL;try{origin=new URL(config.returnOrigin);}catch{throw Error('M13_CHECKOUT_ORIGIN_INVALID');}
 if(origin.protocol!=='https:'||origin.origin!==config.returnOrigin||origin.username||origin.password)throw Error('M13_CHECKOUT_ORIGIN_INVALID');
 const pending=await reserveHostedCustomizedStripeTestLabPickup(config,{m4SessionToken:input.sessionToken,evidenceId:input.evidenceId});
 const p={sessionToken:input.sessionToken,orderId:pending.orderId,paymentId:pending.paymentId};
 const plan=await prepareOwnedCheckoutPlanLab(config,p);
 if(plan.intentId!==pending.intentId||!plan.customPickup||plan.snapshot.totalMinor!==pending.totalMinor||pending.orderStatus!=='awaiting_payment'||pending.paymentStatus!=='pending')throw Error('M11_CUSTOM_HOSTED_PLAN_MISMATCH');
 const window=await persistOwnedHostedWindowLab(config,p);
 return {...pending,totalMinor:plan.snapshot.totalMinor,checkoutExpiresAt:window.expiresAt,executable:false as const,paymentConfirmed:false as const,commercialReady:false as const};
}

type CustomPending={intentId:string;orderId:string;paymentId:string;totalMinor:string;checkoutExpiresAt:string;status:'awaiting_payment';customPickup:true;testOnly:true;commercialReady:false;paymentConfirmed:false};
/** Recover only a buyer's existing local custom reservation. No write,
 * new deadline or inference that missing provider evidence means unpaid. */
export async function recoverOwnedCustomHostedPickupLab(config:CheckoutPlanLabConfig,sessionToken:string,repairMissingWindow=false):Promise<CustomPending|null>{
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_CUSTOM_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M11_CUSTOM_HOSTED_PLAN_DISABLED');
 await Promise.all([check(config.usersPool,'tala_users_v2_test'),check(config.integrationPool,'tala_integration_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const db=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,sessionToken,db);}finally{db.release();}
 const rows=(await config.integrationPool.query<{intent_id:string;m1_order_id:string|null;m8_payment_id:string|null;state:string;expires_at:Date|null;request_hash:string|null;nonissuance:boolean}>(`
  SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.state,w.expires_at,w.request_hash,
   EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id) AS nonissuance
  FROM tala_integration_v2.stripe_test_checkout_intents i LEFT JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
  WHERE i.m1_buyer_id=$1 AND i.m4_customer_id=$2 AND i.idempotency_key ~ '^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   AND i.state IN ('started','reserved','order_created','payment_created','review') LIMIT 2`,[buyer,actor.userId])).rows;
 if(!rows.length)return null;
 if(rows.length!==1)throw Error('M11_CUSTOM_HOSTED_MULTIPLE_PENDING');
 const r=rows[0]!;
 if(r.nonissuance)throw Error('M11_CUSTOM_HOSTED_RECONCILIATION_REQUIRED');
 if(r.state!=='payment_created'||!r.m1_order_id||!r.m8_payment_id){
  if(!repairMissingWindow||r.expires_at||r.request_hash||process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_COMMITTED_RECOVERY_ONLY'||process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_WINDOW_RECOVERY_ONLY')throw Error('M11_CUSTOM_HOSTED_RECONCILIATION_REQUIRED');
  const pending=await repairCommittedCustomHostedPickupLab(config,{sessionToken,intentId:r.intent_id});
  await repairOwnedCustomHostedWindow(config,{sessionToken,orderId:pending.orderId,paymentId:pending.paymentId},r.intent_id);
  return recoverOwnedCustomHostedPickupLab(config,sessionToken);
 }
 if(!r.expires_at&&!r.request_hash&&repairMissingWindow){
  if(process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_WINDOW_RECOVERY_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY')throw Error('M11_CUSTOM_HOSTED_WINDOW_RECOVERY_DISABLED');
  await repairOwnedCustomHostedWindow(config,{sessionToken,orderId:r.m1_order_id,paymentId:r.m8_payment_id},r.intent_id);
  return recoverOwnedCustomHostedPickupLab(config,sessionToken);
 }
 if(!r.expires_at||!r.request_hash||r.expires_at.getTime()<=Date.now())throw Error('M11_CUSTOM_HOSTED_RECONCILIATION_REQUIRED');
 const plan=await prepareOwnedCheckoutPlanLab(config,{sessionToken,orderId:r.m1_order_id,paymentId:r.m8_payment_id});
 const expires=Math.floor(r.expires_at.getTime()/1000),body=new URLSearchParams(plan.request.body);body.set('expires_at',String(expires));
 if(!plan.customPickup||plan.intentId!==r.intent_id||expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000)||createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex')!==r.request_hash)throw Error('M11_CUSTOM_HOSTED_PLAN_MISMATCH');
 return {intentId:r.intent_id,orderId:r.m1_order_id,paymentId:r.m8_payment_id,totalMinor:plan.snapshot.totalMinor,checkoutExpiresAt:r.expires_at.toISOString(),status:'awaiting_payment' as const,customPickup:true as const,testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
}

/** A committed M1/M8 purchase with an active original M6 hold may have lost
 * only the window write. Reconstruct it under the existing buyer/key lock.
 * Never recreate a hold, payment, order, claim or provider session. */
async function repairOwnedCustomHostedWindow(config:CheckoutPlanLabConfig,input:OwnedInput,intentId:string){
 const initial=await prepareOwnedCheckoutPlanLab(config,input);
 if(!initial.customPickup||initial.intentId!==intentId)throw Error('M11_CUSTOM_HOSTED_PLAN_MISMATCH');
 const db=await config.integrationPool.connect();let lock:string|undefined,locked=false,destroy=false;
 try{
  const row=(await db.query<{m1_buyer_id:string;idempotency_key:string}>('SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[intentId])).rows[0];
  if(!row)throw Error('M11_CUSTOM_HOSTED_RECONCILIATION_REQUIRED');
  lock=row.m1_buyer_id+'|'+row.idempotency_key;
  await db.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);locked=true;
  const plan=await prepareOwnedCheckoutPlanLab(config,input);
  if(!plan.customPickup||plan.intentId!==intentId||plan.holdExpiresAt!==initial.holdExpiresAt||plan.request.body!==initial.request.body)throw Error('M11_CUSTOM_HOSTED_PLAN_MISMATCH');
  const conflicts=await db.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1',[intentId]);
  if(conflicts.rowCount)throw Error('M11_CUSTOM_HOSTED_RECONCILIATION_REQUIRED');
  return await persistWindow(db,input,plan);
 }finally{if(locked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}db.release(destroy);}
}

/** Recover an existing owned delivery only; repair is explicit and uses the
 * original M6 expiry and M8 operation. Never renew or issue provider sessions. */
type NativeDeliveryPending={intentId:string;orderId:string;paymentId:string;totalMinor:string;checkoutExpiresAt:string;status:'awaiting_payment';delivery:true;customDelivery?:true;couponDelivery?:true;testOnly:true;commercialReady:false;paymentConfirmed:false};
export async function recoverOwnedNativeDeliveryLab(config:CheckoutPlanLabConfig,sessionToken:string,repair=false):Promise<NativeDeliveryPending|null>{
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M13_NATIVE_DELIVERY_PLAN_DISABLED');
 await Promise.all([check(config.usersPool,'tala_users_v2_test'),check(config.integrationPool,'tala_integration_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const db=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,sessionToken,db);}finally{db.release();}
 const rows=(await config.integrationPool.query<{intent_id:string;m1_order_id:string|null;m8_payment_id:string|null;state:string;expires_at:Date|null;request_hash:string|null;window_payment_id:string|null}>(`
 SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.state,w.expires_at,w.request_hash,w.payment_id AS window_payment_id
 FROM tala_integration_v2.stripe_test_checkout_intents i LEFT JOIN tala_integration_v2.hosted_checkout_windows w USING(intent_id)
 WHERE i.m1_buyer_id=$1 AND i.m4_customer_id=$2 AND i.idempotency_key ~ '^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND i.state IN ('started','reserved','order_created','payment_created','review') LIMIT 2`,[buyer,actor.userId])).rows;
 if(!rows.length)return null;
 if(rows.length!==1)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
 const row=rows[0]!;
 if(row.state==='review')throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
 if(!row.expires_at&&!row.request_hash&&!row.window_payment_id){
  if(!repair||process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_RECOVERY_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_ONLY')throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
  let orderId=row.m1_order_id,paymentId=row.m8_payment_id;
  if(row.state!=='payment_created'||!orderId||!paymentId){
   const recovered=await repairCommittedNativeFoodDeliveryLab(config,{sessionToken,intentId:row.intent_id});
   orderId=recovered.orderId;paymentId=recovered.paymentId;
  }
  const input={sessionToken,orderId,paymentId,fulfillment:'delivery' as const};
  const initial=await prepareOwnedCheckoutPlanLab(config,input);
  if(initial.intentId!==row.intent_id)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
  const c=await config.integrationPool.connect();let lock:string|undefined,locked=false,destroy=false;
  try{
   const current=(await c.query<{idempotency_key:string}>('SELECT idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND m1_buyer_id=$2 AND m4_customer_id=$3',[row.intent_id,buyer,actor.userId])).rows[0];
   if(!current)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
   lock=buyer+'|'+current.idempotency_key;
   await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);locked=true;
   const conflicts=await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1',[row.intent_id]);
   if(conflicts.rowCount)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
   const plan=await prepareOwnedCheckoutPlanLab(config,input);
   if(plan.intentId!==row.intent_id||plan.request.body!==initial.request.body||plan.holdExpiresAt!==initial.holdExpiresAt)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
   await persistWindow(c,input,plan);
  }finally{if(locked)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}c.release(destroy);}
  return recoverOwnedNativeDeliveryLab(config,sessionToken,false);
 }
 if(row.state!=='payment_created'||!row.m1_order_id||!row.m8_payment_id||row.window_payment_id!==row.m8_payment_id||!row.expires_at||!row.request_hash||row.expires_at.getTime()<=Date.now())throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
 const plan=await prepareOwnedCheckoutPlanLab(config,{sessionToken,orderId:row.m1_order_id,paymentId:row.m8_payment_id,fulfillment:'delivery'});
 const expiry=Math.floor(row.expires_at.getTime()/1000),body=new URLSearchParams(plan.request.body);body.set('expires_at',String(expiry));
 if(plan.intentId!==row.intent_id||expiry+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000)||createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex')!==row.request_hash)throw Error('M13_NATIVE_DELIVERY_RECONCILIATION_REQUIRED');
 return {intentId:row.intent_id,orderId:row.m1_order_id,paymentId:row.m8_payment_id,totalMinor:plan.snapshot.totalMinor,checkoutExpiresAt:row.expires_at.toISOString(),status:'awaiting_payment' as const,delivery:true as const,...(plan.customDelivery?{customDelivery:true as const}:{}),...(plan.snapshot.coupon?{couponDelivery:true as const}:{}),testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
}
