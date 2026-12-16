import {createNativeCustomDeliveryEvidenceLab,verifyBoundNativeCustomDeliveryLab,requireCommittedNativeCustomDeliveryLab,releaseNativeDeliveryPreorderCouponLab,bindNativeDeliveryCouponInTransactionLab} from './native-custom-delivery-evidence-lab.js';
import {createNativeFoodDeliveryPreviewLab} from './telegram-native-food-delivery-preview-lab.js';
import {hostedWindowEnabled,HOSTED_HOLD_SECONDS,hostedExpiryFromHold} from './hosted-window-lab.js';
import {reserveHostedCheckoutMethodLab} from '../m8-extension/hosted-method-lab.js';
import {quoteWithDeliveryPricing,resolveDistanceTariff,normalizeDeliveryPricing,type DistanceTariffConfig,type DeliveryPricingEvidence} from './delivery-tariff-lab.js';
/** M11 LAB8 Stripe TEST checkout coordinator. Separate from CASH LAB7.
 * Only test DBs, no REAL money, no payout and no public HTTP endpoint.
 * M1's createStripeOrder port is temporarily in m1-extension; must move
 * into domain-owned M1 before production. M6 hold is provisional until
 * signed Stripe TEST evidence is persisted in M8 and applied to M1.
 */
import {createHash} from 'node:crypto';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {createTelegramCustomCheckoutEvidenceLab,verifyBoundCustomPickupLab} from './telegram-custom-checkout-evidence-lab.js';
import {reserveCustomizedCouponLab,bindCustomizedCouponApplicationLab} from './telegram-custom-coupon-reservation-lab.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot,type CouponApplication} from '../src/crece-coupon-order-policy.js';
import {checkCouponApplicationLab,recordCouponConsumptionLab,couponSettlementGuard,deliveryCouponSettlementGuard,checkCouponRefundLab,compensateCouponRefundLab} from './crece-coupon-consumption-lab.js';
import type {CustomOrderEvidence} from '../m1-extension/stripe-test-orders.js';
import type {Pool,PoolClient} from 'pg';
import {readAuthenticatedProfile,requireLabAccountRole} from '../../users/src/auth.js';
import {requestM8TestRefund,sendM8TestRefund,createM8TestPayment,readM8TestPayment,issueM8TestIntent,
 type M8TestClient} from './m8-test-boundary.js';
import {createLabM1StripeAwaitingPayment,
 commitVerifiedLabStripePayment,cancelUnissuedCustomLabOrder,cancelUnissuedDineInLabOrder,cancelUnissuedNativeFoodPickupLabOrder,cancelUnissuedNativeFoodDeliveryLabOrder,type FrozenOfferLine}
 from '../m1-extension/stripe-test-orders.js';
import {m1OutboxEventUuid} from './pickup-lifecycle-lab.js';
import {cancelFullyRefundedStripeTestOrder,reserveStripeTestRefundFence,hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import {reserveM6BranchStock,inspectM6StockHold,releaseCancelledStripeTestHold,releaseM6BranchStock,
 confirmM6BranchStock,type ReserveLine}
 from '../m6-extension/reservations.js';
import {normalizedCart,resolveLinkedBuyer,previewLinkedM6M1Checkout,normalizeLinkedDeliveryAddress,previewLinkedDineInQuote,dineInQuoteDigest,
 type CatalogLabConfig,type LinkedPickupCart,type LinkedFulfillment} from './catalog-checkout-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {resolveCoveredDeliveryAddress,type CoveredLocationConfig} from './inventory-checkout-lab.js';
import {requireApprovedV4Snapshot,requireApprovedDineInSnapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {requireConfiguredHostedGate,verifyBoundConfiguredOrderLab} from './configured-order-evidence-lab.js';
import {groupCheckoutGate,verifyGroupCheckoutClaimLab,consumeGroupCheckoutClaimLab} from './dine-in-group-cart-lab.js';

export type StripeTestLabConfig=CatalogLabConfig&{paymentsPool:Pool};
type Intent={intent_id:string,m4_customer_id:string,m1_buyer_id:string,
 idempotency_key:string,request_hash:string,store_id:string,
 branch_id:string,m1_order_id:string|null,m8_payment_id:string|null,
 state:string};
const assertLab=()=>{
 if(process.env.NODE_ENV==='production')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
};
const validKey=(s:unknown):s is string=>
 typeof s==='string'&&/^[a-zA-Z0-9_.:-]{16,128}$/.test(s);
type DineInIntentMode={fulfillment:'dine_in';sessionId:string;sessionVersion:number;reviewDigest:string;reviewExpires:number;hosted?:true};
type IntentMode=LinkedFulfillment|DineInIntentMode;
type DineInReviewInput=PickupInput&{sessionId:string;sessionVersion:number;reviewDigest:string;reviewExpires:number;expectedTotalMinor:string;hosted?:true};
const cartDigest=(c:LinkedPickupCart,mode:IntentMode,pricing?:DeliveryPricingEvidence,custom?:CustomOrderEvidence,customHosted=false)=>createHash('sha256')
 .update(JSON.stringify({
  storeId:c.storeId,branchId:c.branchId,
  lines:[...c.lines].sort((a,b)=>a.variantId.localeCompare(b.variantId)),
  paymentMethod:'stripe_test',fulfillment:mode.fulfillment,...(mode.fulfillment==='delivery'?{deliveryAddress:mode.deliveryAddress}:{}) ,...(pricing?{deliveryPricing:pricing}:{}),...(custom?{customization:custom}:{}),...(customHosted?{customHosted:true}:{}),...(mode.fulfillment==='dine_in'?{dineIn:mode}:{})
 })).digest('hex');
async function db(pool:Pool,dbname:string){
 assertLab();
 const d=await pool.query<{name:string}>('SELECT current_database() AS name');
 if(d.rows[0]?.name!==dbname)throw new IntegrationError('M11_LAB_ONLY');
}
async function dbClient(c:PoolClient,dbname:string){
 const d=await c.query<{name:string}>('SELECT current_database() AS name');
 if(d.rows[0]?.name!==dbname)throw new IntegrationError('M11_LAB_ONLY');
}
async function holdLock<T>(config:StripeTestLabConfig,token:string,key:string,
 work:(c:PoolClient,buyerId:string,m4Id:string)=>Promise<T>):Promise<T>{
 assertLab();
 const c=await config.integrationPool.connect();
 let lockName:string|null=null,destroy=false;
 try{
  await dbClient(c,'tala_integration_v2_test');
  const buyerId=await resolveLinkedBuyer(config,token,c);
  const user=await readAuthenticatedProfile(config.usersPool,{
   sessionToken:token,secret:config.usersPasswordPepper
  }).catch(()=>null);
  if(!user)throw new IntegrationError('M11_IDENTITY_NOT_AUTHENTICATED');
  const m4Id=validUuid(user.id);
  lockName=buyerId+'|'+key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',
   [lockName]);
  return await work(c,buyerId,m4Id);
 }finally{
  if(lockName!==null)try{
   await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',
    [lockName]);
  }catch{destroy=true;}
  c.release(destroy);
 }
}
/** Serialize pickup admission before coupon capacity or stock is reserved.
 * Existing buyer/key locks remain authoritative for each intent; no reverse
 * acquisition of this admission lock from compensation or reconciliation. */
async function withPickupAdmission<T>(config:StripeTestLabConfig,token:string,key:string,work:()=>Promise<T>):Promise<T>{
 assertLab();
 const c=await config.integrationPool.connect();let buyer:string|undefined,locked=false,destroy=false;
 try{
  await dbClient(c,'tala_integration_v2_test');
  buyer=await resolveLinkedBuyer(config,token,c);
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,965117))',[buyer]);locked=true;
  const pending=await c.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_buyer_id=$1 AND idempotency_key<>$2 AND (idempotency_key LIKE 'native-food-pickup-%' OR idempotency_key LIKE 'custom-review-%' OR idempotency_key LIKE 'native-food-delivery-%') AND state IN ('started','reserved','order_created','payment_created','review') LIMIT 1",[buyer,key]);
  if(pending.rowCount)throw new IntegrationError('NATIVE_FOOD_PENDING_CHECKOUT_EXISTS');
  return await work();
 }finally{
  if(locked)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,965117))',[buyer]);}catch{destroy=true;}
  c.release(destroy);
 }
}
async function byKey(c:PoolClient,buyerId:string,key:string){
 const q=await c.query<Intent>(
  'SELECT * FROM tala_integration_v2.stripe_test_checkout_intents '+
  'WHERE m1_buyer_id=$1::uuid AND idempotency_key=$2',[buyerId,key]);
 return q.rows[0]??null;
}
async function byId(c:PoolClient,id:string){
 const q=await c.query<Intent>(
  'SELECT * FROM tala_integration_v2.stripe_test_checkout_intents '+
  'WHERE intent_id=$1::uuid',[id]);
 return q.rows[0]??null;
}
async function event(c:PoolClient,intentId:string,state:string){
 const type='stripe.'+state;
 if(!['stripe.started','stripe.reserved','stripe.order_created',
  'stripe.payment_created','stripe.verified','stripe.review'].includes(type))
  throw new IntegrationError('M11_STRIPE_INTENT_STATE_INVALID');
 await c.query('INSERT INTO tala_integration_v2.stripe_test_intent_events '+
  '(intent_id,event_type) VALUES($1::uuid,$2) '+
  'ON CONFLICT(intent_id,event_type) DO NOTHING',[intentId,type]);
}
async function update(c:PoolClient,intentId:string,state:string,
 orderId?:string,paymentId?:string){
 await c.query('UPDATE tala_integration_v2.stripe_test_checkout_intents '+
  'SET state=$2,m1_order_id=COALESCE($3::uuid,m1_order_id),'+
  'm8_payment_id=COALESCE($4::uuid,m8_payment_id),'+
  'updated_at=clock_timestamp() WHERE intent_id=$1::uuid',
  [intentId,state,orderId??null,paymentId??null]);
 await event(c,intentId,state);
}
async function ensure(c:PoolClient,cart:LinkedPickupCart,
 buyerId:string,m4Id:string,key:string,mode:IntentMode,pricing?:DeliveryPricingEvidence,custom?:CustomOrderEvidence,customHosted=false){
 const cash=await c.query('SELECT 1 FROM tala_integration_v2.inventory_checkout_intents WHERE buyer_m1_id=$1 AND idempotency_key=$2',[buyerId,key]);
 if(cash.rowCount)throw new IntegrationError('M11_CHECKOUT_PAYMENT_METHOD_CONFLICT');
 const digest=cartDigest(cart,mode,pricing,custom,customHosted);
 if(key.startsWith('native-food-pickup-')||key.startsWith('custom-review-')||key.startsWith('native-food-delivery-')){
  if(mode.fulfillment!==(key.startsWith('native-food-delivery-')?'delivery':'pickup')||!/^(?:native-food-pickup-|custom-review-|native-food-delivery-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(key)||key.startsWith('custom-review-')&&(!custom||key!=='custom-review-'+custom.evidenceId))throw new IntegrationError('NATIVE_FOOD_CHECKOUT_KEY_INVALID');
  const active=await c.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_buyer_id=$1 AND idempotency_key<>$2 AND (idempotency_key LIKE 'native-food-pickup-%' OR idempotency_key LIKE 'custom-review-%' OR idempotency_key LIKE 'native-food-delivery-%') AND state IN ('started','reserved','order_created','payment_created','review') LIMIT 1",[buyerId,key]);
  if(active.rowCount)throw new IntegrationError('NATIVE_FOOD_PENDING_CHECKOUT_EXISTS');
 }
 try{await c.query(
  'INSERT INTO tala_integration_v2.stripe_test_checkout_intents '+
  '(m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id) '+
  'VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid,$6::uuid) '+
  'ON CONFLICT(m1_buyer_id,idempotency_key) DO NOTHING',
  [m4Id,buyerId,key,digest,cart.storeId,cart.branchId]);
 }catch(e){
  const failure=e as {code?:string;constraint?:string};
  if(failure?.code==='23505'&&['ux_native_food_buyer_pending','ux_food_pickup_buyer_pending'].includes(failure.constraint??''))throw new IntegrationError('NATIVE_FOOD_PENDING_CHECKOUT_EXISTS');
  throw e;
 }
 const found=await byKey(c,buyerId,key);
 if(!found||found.request_hash!==digest||
    found.m4_customer_id!==m4Id||
    found.store_id!==cart.storeId||
    found.branch_id!==cart.branchId)
  throw new IntegrationError('M11_STRIPE_IDEMPOTENCY_CONFLICT');
 if(found.state==='expired')throw new IntegrationError('M11_HOSTED_CHECKOUT_EXPIRED');
 if(found.state==='review')
  throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
 await event(c,found.intent_id,'started');
 return found;
}
async function mapping(c:PoolClient,cart:LinkedPickupCart){
 const q=await c.query<{m6_variant_id:string,m1_product_id:string,
  m1_restaurant_id:string}>(
  'SELECT m6_variant_id,m1_product_id,m1_restaurant_id FROM '+
  'tala_integration_v2.variant_catalog_links '+
  'WHERE m6_store_id=$1::uuid AND m6_branch_id=$2::uuid '+
  'AND m6_variant_id=ANY($3::uuid[])',
  [cart.storeId,cart.branchId,cart.lines.map(x=>x.variantId)]);
 if(q.rows.length!==cart.lines.length)
  throw new IntegrationError('M11_VARIANT_NOT_MAPPED');
 const restaurantId=q.rows[0]!.m1_restaurant_id;
 if(q.rows.some(x=>x.m1_restaurant_id!==restaurantId))
  throw new IntegrationError('M11_MERCHANT_MAPPING_CONFLICT');
 const m=new Map(q.rows.map(x=>[x.m6_variant_id,x.m1_product_id]));
 return {restaurantId,links:cart.lines.map(x=>{
  const productId=m.get(x.variantId);
  if(!productId)throw new IntegrationError('M11_VARIANT_NOT_MAPPED');
  return {variantId:x.variantId,productId,quantity:x.quantity,
   expectedVersion:x.expectedVariantVersion};
 })};
}
async function m1ByKey(pool:Pool,buyerId:string,key:string){
 await db(pool,'tala_core_v2_test');
 const q=await pool.query<{id:string,total_minor:string,
  payment_method:string,status:string}>(
  'SELECT id,total_minor::text,payment_method,status FROM '+
  'tala_core_v2.orders WHERE buyer_id=$1::uuid AND idempotency_key=$2',
  [buyerId,key]);
 return q.rows[0]??null;
}
/** Produce an internal pending Stripe TEST PaymentIntent, no card charged.
 * On ambiguous network outcomes, M8's lease/operation ID remains durable;
 * do not release M6 inventory or create a second provider payment.
 */
type PickupInput={m4SessionToken:string;cart:LinkedPickupCart;idempotencyKey:string;expectedTotalMinor?:string;reviewExpires?:number};
export async function startStripeTestLabPickup(config:StripeTestLabConfig,client:M8TestClient,input:PickupInput){
 return prepareStripeTestCheckout(config,input,{fulfillment:'pickup'},async(paymentId,m4Id,orderId,totalMinor)=>issueM8TestIntent(config.paymentsPool,client,{actorId:m4Id,canCreatePayments:true},paymentId)).then(result=>{
  const provider=result.providerResult;
  if(provider.livemode!==false||provider.provider!=='stripe_test')throw new IntegrationError('M11_LIVE_PAYMENT_FORBIDDEN');
  return Object.freeze({...result.summary,intentIdStripe:provider.intentId,clientSecret:provider.clientSecret,provider:'stripe_test' as const});
 });
}
export async function startStripeTestLabDelivery(config:StripeTestLabConfig,client:M8TestClient,input:PickupInput&{deliveryAddress:string}){
 return prepareStripeTestCheckout(config,input,{fulfillment:'delivery',deliveryAddress:normalizeLinkedDeliveryAddress(input.deliveryAddress)},(paymentId,m4Id)=>issueM8TestIntent(config.paymentsPool,client,{actorId:m4Id,canCreatePayments:true},paymentId)).then(result=>{
  const provider=result.providerResult;
  if(provider.livemode!==false||provider.provider!=='stripe_test')throw new IntegrationError('M11_LIVE_PAYMENT_FORBIDDEN');
  return Object.freeze({...result.summary,intentIdStripe:provider.intentId,clientSecret:provider.clientSecret,provider:'stripe_test' as const});
 });
}
export async function startCoveredStripeTestLabDelivery(config:StripeTestLabConfig&CoveredLocationConfig&DistanceTariffConfig,client:M8TestClient,input:PickupInput&{placeId:string;expectedPlaceVersion:number;expectedDistance?:{tariffVersion:string;distanceMeters:number}}){
 const place=await resolveCoveredDeliveryAddress(config,{...input,sessionToken:input.m4SessionToken});
 const pricing=await resolveDistanceTariff(config,{storeId:place.cart.storeId,branchId:place.cart.branchId,destination:place.destination});
 if(input.expectedDistance&&(pricing?.tariffVersion!==input.expectedDistance.tariffVersion||pricing?.distanceMeters!==input.expectedDistance.distanceMeters))throw new IntegrationError('M11_DISTANCE_REVIEW_CHANGED');
 const result=await prepareStripeTestCheckout(config,{...input,cart:place.cart},{fulfillment:'delivery',deliveryAddress:normalizeLinkedDeliveryAddress(place.deliveryAddress)},(paymentId,m4Id)=>issueM8TestIntent(config.paymentsPool,client,{actorId:m4Id,canCreatePayments:true},paymentId),false,pricing,{placeId:validUuid(input.placeId),version:input.expectedPlaceVersion});
 const provider=result.providerResult;
 if(provider.livemode!==false||provider.provider!=='stripe_test')throw new IntegrationError('M11_LIVE_PAYMENT_FORBIDDEN');
 return Object.freeze({...result.summary,intentIdStripe:provider.intentId,clientSecret:provider.clientSecret,provider:'stripe_test' as const});
}
/** Prepare the same M6/M1/M8 records, but reserve hosted method instead of
 * making a PI. No request to Stripe; expired holds require manual review. */
export async function reserveHostedStripeTestLabPickup(config:StripeTestLabConfig,input:PickupInput){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL!=='I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY')throw Error('M8_HOSTED_METHOD_DISABLED');
 const work=()=>prepareStripeTestCheckout(config,input,{fulfillment:'pickup'},(paymentId,m4Id,orderId,totalMinor)=>reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId,customerId:m4Id,orderId,totalMinor}),true);
 const result=input.idempotencyKey.startsWith('native-food-pickup-')?await withPickupAdmission(config,input.m4SessionToken,input.idempotencyKey,work):await work();
 return Object.freeze({...result.summary,method:result.providerResult.method,executable:false as const,methodReserved:true as const});
}
/** Native delivery reservation: require the original signed quote and an
 * explicit host confirmation, never accept caller-supplied address or fees.
 * Isolated TEST only; does not create a Stripe session or expose a payment link. */
type NativeDeliveryConfig=StripeTestLabConfig&Parameters<typeof createNativeFoodDeliveryPreviewLab>[0];
type NativeDeliveryPlanInput=Parameters<ReturnType<typeof createNativeFoodDeliveryPreviewLab>['prepareCheckout']>[1];
type NativeDeliveryProof=Parameters<ReturnType<typeof createNativeFoodDeliveryPreviewLab>['prepareCheckout']>[2];
export async function reserveHostedNativeFoodDeliveryLab(config:NativeDeliveryConfig,host:{authenticated?:boolean;canReserveNativeDelivery?:boolean},input:{sessionToken:string;delivery:NativeDeliveryPlanInput;review:NativeDeliveryProof;expectedTotalMinor:string;confirmed:true}){
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||host?.authenticated!==true||host.canReserveNativeDelivery!==true||input.confirmed!==true)throw Error('NATIVE_FOOD_DELIVERY_RESERVATION_DISABLED');
 const target=(await config.paymentsPool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(target?.name!=='tala_payments_v2_test'||target.local!==true)throw Error('M11_LAB_ONLY');
 const preview=createNativeFoodDeliveryPreviewLab(config);
 const discounted=input.delivery.couponCode!==undefined;
 if(discounted&&process.env.TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_ONLY')throw Error('NATIVE_DELIVERY_COUPON_LOCAL_ORDER_DISABLED');
 const configured=Boolean(input.delivery.choices?.length)||discounted;
 if(configured&&process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY')throw Error('NATIVE_CUSTOM_DELIVERY_RESERVATION_DISABLED');
 const prepare=()=>discounted?preview.prepareCouponCheckout(input.sessionToken,input.delivery,input.review,input.expectedTotalMinor):configured?preview.prepareCustomizedCheckout(input.sessionToken,input.delivery,input.review,input.expectedTotalMinor):preview.prepareCheckout(input.sessionToken,input.delivery,input.review,input.expectedTotalMinor);
 const operationId=preview.identifySignedReview(input.review);
 const key='native-food-delivery-'+operationId;
 return withPickupAdmission(config,input.sessionToken,key,async()=>{
  if(discounted){
   // A committed order must be recovered, not priced against inventory already debited by itself.
   const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
   const found=(await config.integrationPool.query<Intent>('SELECT * FROM tala_integration_v2.stripe_test_checkout_intents WHERE m4_customer_id=$1 AND idempotency_key=$2',[actor.userId,key])).rows[0];
   if(found&&await m1ByKey(config.ordersPool,found.m1_buyer_id,key)){
    const saved=await createNativeCustomDeliveryEvidenceLab(config).read(input.sessionToken,operationId);
    const p=saved?.snapshot;
    const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v!==null&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
    const equal=(a:unknown,b:unknown)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
    if(!p||!('coupon' in p)||p.expectedTotalMinor!==input.expectedTotalMinor||p.coupon.code!==input.delivery.couponCode?.trim().toUpperCase()||p.placeId!==input.delivery.placeId||p.placeVersion!==input.delivery.placeVersion||(p.pricing.tipMinor??'0')!==(input.delivery.tipMinor??'0')||!equal(p.cart,normalizedCart(input.delivery.cart)))throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_CHANGED');
    const choices=input.delivery.choices??[];
    if(!Array.isArray(choices)||new Set(choices.map(x=>x.variantId)).size!==choices.length||choices.some(x=>!p.customization.lines.some(l=>l.variantId===x.variantId&&l.schemaDigest===x.schemaDigest&&equal(l.selections,x.selections)))||p.customization.lines.some(l=>l.selections.length&&!choices.some(x=>x.variantId===l.variantId)))throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_CHANGED');
    const recovered=await repairCommittedNativeFoodDeliveryLab(config,{sessionToken:input.sessionToken,intentId:found.intent_id});
    if(recovered.totalMinor!==p.expectedTotalMinor)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
    return Object.freeze({...recovered,paymentStatus:'pending' as const,orderStatus:'awaiting_payment' as const,m6HoldConfirmed:false,policyApproved:false as const,method:'hosted_checkout' as const,methodReserved:true as const,executable:false as const});
   }
  }
  const initial=await prepare();
  const couponPlan=discounted?await preview.prepareCouponCheckout(input.sessionToken,input.delivery,input.review,input.expectedTotalMinor):undefined;
  const plan=couponPlan??await prepare();
  if(plan.operationId!==initial.operationId)throw Error('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
  const place=await resolveCoveredDeliveryAddress(config,{sessionToken:input.sessionToken,cart:plan.cart,placeId:plan.placeId,expectedPlaceVersion:plan.placeVersion});
  const routePricing=await resolveDistanceTariff(config,{storeId:place.cart.storeId,branchId:place.cart.branchId,destination:place.destination});
  const reviewedPricing='customization' in plan?plan.pricing:plan.expectedDistance;
  const tip='customization' in plan?plan.pricing.tipMinor:plan.tipMinor;
  const pricing=routePricing?normalizeDeliveryPricing({...routePricing,...(tip?{tipMinor:tip}:{})},'delivery'):undefined;
  if(!pricing||pricing.tariffVersion!==reviewedPricing.tariffVersion||pricing.distanceMeters!==reviewedPricing.distanceMeters)throw Error('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
  let customization:CustomOrderEvidence|undefined;
  if('customization' in plan){
   if(JSON.stringify(pricing)!==JSON.stringify(plan.pricing))throw Error('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
   const evidence=createNativeCustomDeliveryEvidenceLab(config);
   const saved=await evidence.record(input.sessionToken,input.delivery,input.review,input.expectedTotalMinor);
   if(saved.operationId!==plan.operationId)throw Error('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
   customization=plan.customization;
   if(couponPlan){
    const r=couponPlan.coupon,h=await evidence.reserveCoupon(input.sessionToken,plan.operationId);
    customization={...plan.customization,coupon:{holdId:h.holdId,ruleId:r.ruleId,revision:r.revision,code:r.code,percentBps:r.percentBps,discountMinor:r.discountMinor,originalTotalMinor:r.originalTotalMinor,customerTotalMinor:r.customerTotalMinor,platformNetMinor:r.platformNetMinor}};
   }
  }
  const result=await prepareStripeTestCheckout(config,{m4SessionToken:input.sessionToken,cart:plan.cart,idempotencyKey:key,expectedTotalMinor:plan.expectedTotalMinor,reviewExpires:plan.reviewExpires},{fulfillment:'delivery',deliveryAddress:normalizeLinkedDeliveryAddress(place.deliveryAddress)},(paymentId,m4Id,orderId,totalMinor)=>reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId,customerId:m4Id,orderId,totalMinor}),true,pricing,{placeId:plan.placeId,version:plan.placeVersion},customization,true);
  return Object.freeze({...result.summary,totalMinor:plan.expectedTotalMinor,method:result.providerResult.method,methodReserved:true as const,providerSessionCreated:false as const,paymentConfirmed:false as const,executable:false as const});
 });
}
/** Internal TEST pending order for a confirmed, persisted custom review.
 * Coupon-bearing reviews are denied until the settlement policy supports them.
 * No external Stripe API, payment confirmation, or public Telegram route. */
type CustomPickupConfig=StripeTestLabConfig&{reviewKey:Buffer;financePool?:Pool};
type CustomPickupInput={m4SessionToken:string;evidenceId:string};
export async function prepareCustomizedStripeTestLabPickup(config:CustomPickupConfig,input:CustomPickupInput){
 return prepareCustomPickup(config,input,false);
}
/** Host-only reservation: no provider session or payment confirmation.
 * Method is part of the immutable coordinator request hash, so an offline
 * PI retry cannot change a previously committed hosted purchase. */
export async function reserveHostedCustomizedStripeTestLabPickup(config:CustomPickupConfig,input:CustomPickupInput){
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||process.env.TALA_HOSTED_CUSTOM_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY'||process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL!=='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M11_CUSTOM_HOSTED_RESERVATION_DISABLED');
 for(const [pool,name] of [[config.usersPool,'tala_users_v2_test'],[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']] as const){
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('M11_CUSTOM_HOSTED_DB_ONLY');
 }
 await requireLabAccountRole(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 return prepareCustomPickup(config,input,true);
}
async function prepareCustomPickup(config:CustomPickupConfig,input:CustomPickupInput,hosted:boolean){
 return withPickupAdmission(config,input.m4SessionToken,'custom-review-'+validUuid(input.evidenceId),()=>prepareCustomPickupUnderAdmission(config,input,hosted));
}
async function prepareCustomPickupUnderAdmission(config:CustomPickupConfig,input:CustomPickupInput,hosted:boolean){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY')throw Error('M11_CUSTOM_ORDER_DISABLED');
 const user=await readAuthenticatedProfile(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper});
 if(!user)throw Error('M11_CUSTOM_ORDER_IDENTITY_REQUIRED');
 const receipt=await createTelegramCustomCheckoutEvidenceLab(config).read(user.id,input.evidenceId);
 if(!receipt||receipt.expired||Date.parse(receipt.expiresAt)<=Date.now()||receipt.executable!==false)throw Error('M11_CUSTOM_ORDER_EVIDENCE_REQUIRED');
 const s=receipt.snapshot;
 let coupon:CouponApplication|undefined;
 if(s.coupon){
  if(hosted){
   couponSettlementGuard();
   if(process.env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'||!config.financePool)throw Error('M11_CUSTOM_HOSTED_COUPON_DISABLED');
   const d=(await config.financePool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(d?.name!=='tala_finance_v2_test'||d.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
  }
  if(process.env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY'||s.additionalPlatformFundingMinor!=='0')throw Error('M11_CUSTOM_ORDER_COUPON_NOT_SUPPORTED');
  const h=await reserveCustomizedCouponLab(config,input);
  coupon={holdId:h.holdId,ruleId:s.coupon.ruleId,revision:s.coupon.revision,code:s.coupon.code,percentBps:s.coupon.percentBps,discountMinor:s.coupon.discountMinor,originalTotalMinor:s.totals.totalMinor,customerTotalMinor:s.finalTotalMinor,platformNetMinor:s.platformNetMinor};
 }else if(s.finalTotalMinor!==s.totals.totalMinor)throw Error('M11_CUSTOM_ORDER_COUPON_NOT_SUPPORTED');
 const cart={storeId:s.storeId,branchId:s.branchId,lines:s.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.version}))};
 const custom:CustomOrderEvidence={evidenceId:receipt.evidenceId,storeId:s.storeId,branchId:s.branchId,lines:s.lines.map(l=>({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,schemaDigest:l.schemaDigest,selections:l.selections,labels:l.labels})),...(coupon?{coupon}:{})};
 const result=await prepareStripeTestCheckout(config,{m4SessionToken:input.m4SessionToken,cart,idempotencyKey:'custom-review-'+receipt.evidenceId,expectedTotalMinor:s.finalTotalMinor,reviewExpires:Date.parse(receipt.expiresAt)},{fulfillment:'pickup'},async(paymentId,m4Id,orderId,totalMinor)=>{
  if(hosted)await reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId,customerId:m4Id,orderId,totalMinor});
  return {providerSessionCreated:false as const};
 },hosted,undefined,undefined,custom);
 return {...result.summary,providerSessionCreated:false as const,paymentConfirmed:false as const,customizationEvidenceId:receipt.evidenceId,...(hosted?{methodReserved:true as const,method:'hosted_checkout' as const,totalMinor:s.finalTotalMinor}:{})};
}
/** Internal preparation only: atomically bind the EXISTING checkout intent
 * to an active table participant and exact reviewed quote, before any stock
 * or payment operation. The host must obtain explicit customer confirmation.
 * No provider call, order creation, stock hold, or authorization to charge.
 */
export async function bindDineInCheckoutIntentLab(config:StripeTestLabConfig,input:{
 m4SessionToken:string;cart:LinkedPickupCart;idempotencyKey:string;sessionId:string;
 sessionVersion:number;reviewDigest:string;reviewExpires:number;expectedTotalMinor:string;hosted?:true;groupReviewId?:string
}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_INTENT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_INTENT_ONLY')throw new IntegrationError('DINE_IN_INTENT_DISABLED');
 if(input.hosted!==undefined&&(input.hosted!==true||!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'))throw new IntegrationError('DINE_IN_HOSTED_DISABLED');
 const cart=normalizedCart(input.cart),sessionId=validUuid(input.sessionId);
 const groupReviewId=input.groupReviewId===undefined?null:validUuid(input.groupReviewId);
 if(groupReviewId){groupCheckoutGate();if(input.hosted!==true||input.idempotencyKey!=='group-review-'+groupReviewId)throw new IntegrationError('DINE_IN_GROUP_REVIEW_INVALID');}
 else if(typeof input.idempotencyKey==='string'&&input.idempotencyKey.startsWith('group-review-'))throw new IntegrationError('DINE_IN_GROUP_REVIEW_INVALID');
 if(typeof input.idempotencyKey==='string'&&input.idempotencyKey.startsWith('configured-review-'))throw new IntegrationError('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
 if(!validKey(input.idempotencyKey)||!Number.isSafeInteger(input.sessionVersion)||input.sessionVersion<1||
  !/^[a-f0-9]{64}$/.test(input.reviewDigest)||!Number.isSafeInteger(input.reviewExpires)||input.reviewExpires<=Date.now()||
  input.reviewExpires>Date.now()+300000||!/^[1-9][0-9]{0,8}$/.test(input.expectedTotalMinor)||BigInt(input.expectedTotalMinor)>100000000n)
  throw new IntegrationError('DINE_IN_REVIEW_INVALID');
 const targets:[[Pool,string],[Pool,string],[Pool,string],[Pool,string]]=[
  [config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],
  [config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']];
 await Promise.all(targets.map(async([pool,name])=>{
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }));
 return holdLock(config,input.m4SessionToken,input.idempotencyKey,async(c,buyerId,m4Id)=>{
  await c.query('BEGIN');
  try{
   await c.query("SET LOCAL lock_timeout='3000ms'");
   await c.query("SET LOCAL statement_timeout='12000ms'");
   // Common table lock: future close operations must acquire this lock
   // before checking the nonterminal intents for the visit.
   const table=(await c.query<{id:string}>('SELECT t.id FROM tala_integration_v2.dine_in_tables t JOIN tala_integration_v2.dine_in_sessions s ON s.table_id=t.id WHERE s.id=$1 AND t.store_id=$2 AND t.branch_id=$3 FOR UPDATE OF t',[sessionId,cart.storeId,cart.branchId])).rows[0];
   if(!table)throw new IntegrationError('DINE_IN_SESSION_UNAVAILABLE');
   const membership=(await c.query<{version:number}>('SELECT s.version FROM tala_integration_v2.dine_in_sessions s JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id WHERE s.id=$1 AND s.store_id=$2 AND s.branch_id=$3 AND p.customer_id=$4 AND s.closed_at IS NULL AND t.enabled',[sessionId,cart.storeId,cart.branchId,m4Id])).rows[0];
   if(!membership||membership.version!==input.sessionVersion)throw new IntegrationError('DINE_IN_SESSION_UNAVAILABLE');
   if(await resolveLinkedBuyer(config,input.m4SessionToken,c)!==buyerId)throw new IntegrationError('M11_IDENTITY_LINK_REQUIRED');
   const quote=await previewLinkedDineInQuote(config,cart);
   if(quote.totalMinor!==input.expectedTotalMinor||dineInQuoteDigest({sessionId,sessionVersion:membership.version},quote)!==input.reviewDigest||input.reviewExpires<=Date.now())throw new IntegrationError('DINE_IN_REVIEW_CHANGED');
   const mode:IntentMode={fulfillment:'dine_in',sessionId,sessionVersion:membership.version,reviewDigest:input.reviewDigest,reviewExpires:input.reviewExpires,...(input.hosted===true?{hosted:true as const}:{})};
   const groupClaim=groupReviewId?await verifyGroupCheckoutClaimLab(c,{reviewId:groupReviewId,sessionId,payerId:m4Id,scope:{storeId:cart.storeId,branchId:cart.branchId},sessionVersion:membership.version,cartLines:cart.lines,quote,reviewExpires:input.reviewExpires,idempotencyKey:input.idempotencyKey}):null;
   const intent=await ensure(c,cart,buyerId,m4Id,input.idempotencyKey,mode);
   if(groupClaim?.intentId&&groupClaim.intentId!==intent.intent_id)throw new IntegrationError('DINE_IN_GROUP_CLAIM_CONFLICT');
   if(intent.state!=='started'||intent.m1_order_id||intent.m8_payment_id)throw new IntegrationError('DINE_IN_INTENT_NOT_PREPARABLE');
   await c.query('INSERT INTO tala_integration_v2.dine_in_checkout_bindings(intent_id,session_id,customer_id,store_id,branch_id,review_digest,expected_total_minor,review_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(intent_id) DO NOTHING',[intent.intent_id,sessionId,m4Id,cart.storeId,cart.branchId,input.reviewDigest,input.expectedTotalMinor,new Date(input.reviewExpires)]);
   const bound=(await c.query<{ok:boolean}>('SELECT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1 AND session_id=$2 AND customer_id=$3 AND store_id=$4 AND branch_id=$5 AND review_digest=$6 AND expected_total_minor=$7 AND review_expires_at=$8) AS ok',[intent.intent_id,sessionId,m4Id,cart.storeId,cart.branchId,input.reviewDigest,input.expectedTotalMinor,new Date(input.reviewExpires)])).rows[0];
   if(bound?.ok!==true)throw new IntegrationError('DINE_IN_INTENT_BINDING_CONFLICT');
   if(groupReviewId&&groupClaim&&!groupClaim.intentId)await consumeGroupCheckoutClaimLab(c,{reviewId:groupReviewId,intentId:intent.intent_id,sessionId,required:groupClaim.required});
   await c.query('COMMIT');
   return {intentId:intent.intent_id,sessionId,totalMinor:quote.totalMinor,checkoutAuthorized:false as const,stockReserved:false as const,paymentCreated:false as const};
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 });
}
/** Host-only explicit group checkout. Derive all financial inputs from the
 * immutable review and existing quote engine; never trust chat totals.
 * Binding and contribution consumption commit together before stock/payment.
 */
export async function bindReviewedGroupCheckoutLab(config:StripeTestLabConfig,input:{m4SessionToken:string;sessionId:string;reviewId:string;confirmed:true}){
 groupCheckoutGate();
 if(input.confirmed!==true)throw new IntegrationError('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED');
 const reviewId=validUuid(input.reviewId),sessionId=validUuid(input.sessionId);
 const targets:[Pool,string][]=[[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']];
 await Promise.all(targets.map(async([pool,name])=>{
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }));
 const profile=await readAuthenticatedProfile(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper}).catch(()=>null);
 if(!profile)throw new IntegrationError('M11_IDENTITY_NOT_AUTHENTICATED');
 const payer=validUuid(profile.id);
 const row=(await config.integrationPool.query<{store_id:string;branch_id:string;version:number;expires_at:Date;snapshot:{kind?:string;lines:LinkedPickupCart['lines'];quote:{totalMinor:string}}}>(`SELECT s.store_id,s.branch_id,s.version,r.expires_at,r.snapshot FROM tala_integration_v2.dine_in_group_reviews r
 JOIN tala_integration_v2.dine_in_sessions s ON s.id=r.session_id
 WHERE r.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND r.expires_at>clock_timestamp() AND s.closed_at IS NULL`,[reviewId,sessionId,payer])).rows[0];
 if(!row)throw new IntegrationError('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
 if(row.snapshot.kind==='configured_preview_v1')throw new IntegrationError('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
 const cart=normalizedCart({storeId:row.store_id,branchId:row.branch_id,lines:row.snapshot.lines});
 const quote=await previewLinkedDineInQuote(config,cart);
 if(quote.totalMinor!==row.snapshot.quote.totalMinor)throw new IntegrationError('DINE_IN_GROUP_REVIEW_CHANGED');
 const plan={cart,idempotencyKey:'group-review-'+reviewId,sessionId,sessionVersion:row.version,reviewDigest:dineInQuoteDigest({sessionId,sessionVersion:row.version},quote),reviewExpires:new Date(row.expires_at).getTime(),expectedTotalMinor:quote.totalMinor,hosted:true as const};
 const bound=await bindDineInCheckoutIntentLab(config,{...plan,m4SessionToken:input.m4SessionToken,groupReviewId:reviewId});
 return {...bound,reviewId,plan,commercialReady:false as const,testOnly:true as const};
}
/** Recover the original bound plan without re-quoting already reserved stock.
 * Only its authenticated payer can read it; never extends the review window.
 * Terminal or expired plans cannot be used for fresh preparation. */
export async function readBoundGroupCheckoutLab(config:StripeTestLabConfig,input:{m4SessionToken:string;sessionId:string;reviewId:string}){
 groupCheckoutGate();
 const reviewId=validUuid(input.reviewId),sessionId=validUuid(input.sessionId),key='group-review-'+reviewId;
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 return holdLock(config,input.m4SessionToken,key,async(c,buyerId,m4Id)=>{
  const row=(await c.query<{intent_id:string;state:string;m1_order_id:string|null;m8_payment_id:string|null;request_hash:string;store_id:string;branch_id:string;version:number;review_digest:string;review_expires_at:Date;expected_total_minor:string;snapshot:{kind?:string;lines:LinkedPickupCart['lines']}}>(`SELECT i.intent_id,i.state,i.m1_order_id,i.m8_payment_id,i.request_hash,b.store_id,b.branch_id,s.version,b.review_digest,b.review_expires_at,b.expected_total_minor::text,r.snapshot
   FROM tala_integration_v2.dine_in_group_reviews r JOIN tala_integration_v2.dine_in_group_checkout_claims g ON g.review_id=r.review_id
   JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=g.intent_id
   JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id AND b.session_id=r.session_id AND b.customer_id=r.payer_id
   JOIN tala_integration_v2.dine_in_sessions s ON s.id=r.session_id JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id
   WHERE r.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND i.m1_buyer_id=$4 AND i.idempotency_key=$5 AND s.closed_at IS NULL AND t.enabled`,[reviewId,sessionId,m4Id,buyerId,key])).rows[0];
  if(!row||await resolveLinkedBuyer(config,input.m4SessionToken,c)!==buyerId)throw new IntegrationError('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
  if(row.snapshot.kind==='configured_preview_v1')throw new IntegrationError('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
  const cart=normalizedCart({storeId:row.store_id,branchId:row.branch_id,lines:row.snapshot.lines});
  const mode:DineInIntentMode={fulfillment:'dine_in',sessionId,sessionVersion:row.version,reviewDigest:row.review_digest,reviewExpires:new Date(row.review_expires_at).getTime(),hosted:true};
  if(cartDigest(cart,mode)!==row.request_hash)throw new IntegrationError('DINE_IN_GROUP_CLAIM_CONFLICT');
  const canPrepare=['started','reserved','order_created','payment_created'].includes(row.state)&&mode.reviewExpires>Date.now();
  const plan=canPrepare?{cart,idempotencyKey:key,sessionId,sessionVersion:mode.sessionVersion,reviewDigest:mode.reviewDigest,reviewExpires:mode.reviewExpires,expectedTotalMinor:row.expected_total_minor,hosted:true as const}:null;
  return {reviewId,intentId:row.intent_id,state:row.state,orderId:row.m1_order_id,paymentId:row.m8_payment_id,plan,canPrepare,commercialReady:false as const,testOnly:true as const};
 });
}
/** Complete local preparation of a previously bound intent. No provider
 * request or client secret: hosted checkout and verified settlement are separate gates.
 * Retry with the exact reviewed request while it remains valid; expired or
 * ambiguous operations stay reserved for explicit reconciliation.
 */
export async function prepareDineInPendingCheckoutLab(config:StripeTestLabConfig,input:DineInReviewInput){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_INTENT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_INTENT_ONLY'||process.env.TALA_DINE_IN_STOCK_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY'||process.env.TALA_DINE_IN_M1_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY'||process.env.TALA_DINE_IN_PENDING_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_PENDING_CHECKOUT_ONLY')throw new IntegrationError('DINE_IN_PENDING_CHECKOUT_DISABLED');
 if(!Number.isSafeInteger(input.sessionVersion)||input.sessionVersion<1||!(/^[a-f0-9]{64}$/.test(input.reviewDigest))||!Number.isSafeInteger(input.reviewExpires)||input.reviewExpires<=Date.now()||input.reviewExpires>Date.now()+300000||!(/^[1-9][0-9]{0,8}$/.test(input.expectedTotalMinor))||BigInt(input.expectedTotalMinor)>100000000n)throw new IntegrationError('DINE_IN_REVIEW_INVALID');
 const targets:[Pool,string][]=[[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']];
 await Promise.all(targets.map(async([pool,name])=>{
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }));
 if(input.hosted!==undefined&&(input.hosted!==true||!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'))throw new IntegrationError('DINE_IN_HOSTED_DISABLED');
 const mode:DineInIntentMode={fulfillment:'dine_in',sessionId:validUuid(input.sessionId),sessionVersion:input.sessionVersion,reviewDigest:input.reviewDigest,reviewExpires:input.reviewExpires,...(input.hosted===true?{hosted:true as const}:{})};
 const result=await prepareStripeTestCheckout(config,input,mode,async(paymentId,m4Id,orderId,totalMinor)=>input.hosted===true?reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId,customerId:m4Id,orderId,totalMinor}):null,input.hosted===true);
 return {...result.summary,methodReserved:result.providerResult!==null,providerIssued:false as const,paymentConfirmed:false as const,checkoutAuthorized:false as const};
}
/** Expire only a bound review that provably never committed an M1 order.
 * A missing M11 reference alone is NOT proof: M1 may have committed before
 * the coordinator was interrupted. Keep the common checkout lock until all
 * compensation is durable. No remote provider calls or payment cancellation.
 */
export async function expireUncommittedDineInCheckoutLab(config:StripeTestLabConfig,host:{authenticated:boolean;canExpireDineIn:boolean},intentId:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_UNCOMMITTED_DINE_IN_EXPIRY_ONLY'||host?.authenticated!==true||host.canExpireDineIn!==true)throw new IntegrationError('DINE_IN_EXPIRY_DISABLED');
 const id=validUuid(intentId);
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const c=await config.integrationPool.connect();let lock:string|undefined,destroy=false;
 try{
  const first=await byId(c,id);
  if(!first)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
  lock=first.m1_buyer_id+'|'+first.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const i=await byId(c,id);
  const binding=(await c.query<{customer_id:string;store_id:string;branch_id:string;expired:boolean}>('SELECT customer_id,store_id,branch_id,review_expires_at<=clock_timestamp() AS expired FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id])).rows[0];
  if(!i||!binding||binding.customer_id!==i.m4_customer_id||binding.store_id!==i.store_id||binding.branch_id!==i.branch_id)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
  if(!binding.expired)throw new IntegrationError('DINE_IN_REVIEW_STILL_ACTIVE');
  if(!['started','reserved','expired'].includes(i.state)||i.m1_order_id||i.m8_payment_id||await m1ByKey(config.ordersPool,i.m1_buyer_id,i.idempotency_key))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[id])).rowCount)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  const hold=await inspectM6StockHold(config.restaurantsPool,id);
  if(hold?.state==='confirmed'||hold?.orderId||(!hold&&i.state==='reserved'))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  if(hold){
   const scoped=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,i.store_id,i.branch_id]);
   if(scoped.rowCount!==1)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  }
  if(hold?.state==='reserved')await releaseM6BranchStock(config.restaurantsPool,id);
  await c.query('BEGIN');
  try{
   const changed=await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='expired',updated_at=clock_timestamp() WHERE intent_id=$1 AND state IN ('started','reserved','expired') AND m1_order_id IS NULL AND m8_payment_id IS NULL",[id]);
   if(changed.rowCount!==1)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.expired') ON CONFLICT DO NOTHING",[id]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
  return {intentId:id,state:'expired' as const,replayed:i.state==='expired',reservationReleased:hold!==null,paymentConfirmed:false as const,commercialReady:false as const};
 }finally{if(lock)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}c.release(destroy);}
}
async function prepareStripeTestCheckout<T>(config:StripeTestLabConfig,input:PickupInput,mode:IntentMode,
 finish:(paymentId:string,m4Id:string,orderId:string,totalMinor:string)=>Promise<T>,hosted=false,pricing?:DeliveryPricingEvidence,placeRef?:{placeId:string;version:number},custom?:CustomOrderEvidence,authorizedDelivery=false){
 assertLab();
 if(typeof input.idempotencyKey==='string'&&input.idempotencyKey.startsWith('configured-review-'))throw new IntegrationError('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
 if(!validKey(input.idempotencyKey))
  throw new IntegrationError('M11_STRIPE_KEY_INVALID');
 if(pricing?.tipMinor!==undefined&&(!authorizedDelivery||!hosted||!input.idempotencyKey.startsWith('native-food-delivery-')))throw new IntegrationError('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
 const cart=normalizedCart(input.cart);
 if(input.expectedTotalMinor!==undefined&&!/^[1-9]\d{0,8}$/.test(input.expectedTotalMinor))throw new IntegrationError('M11_STRIPE_REVIEW_INVALID');
 if(input.reviewExpires!==undefined&&(!Number.isSafeInteger(input.reviewExpires)||input.reviewExpires<=Date.now()))throw new IntegrationError('M11_STRIPE_REVIEW_EXPIRED');
 if(input.idempotencyKey.startsWith('native-food-pickup-')&&(!hosted||mode.fulfillment!=='pickup'||input.reviewExpires===undefined||input.reviewExpires>Date.now()+300000||input.expectedTotalMinor===undefined||custom||pricing||placeRef))throw new IntegrationError('NATIVE_FOOD_REVIEW_REQUIRED');
 if(input.idempotencyKey.startsWith('native-food-delivery-')&&(!authorizedDelivery||!hosted||mode.fulfillment!=='delivery'||!pricing||!placeRef||(custom&&(process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY'||(custom.coupon&&process.env.TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_ONLY')||input.idempotencyKey!=='native-food-delivery-'+custom.evidenceId))||input.expectedTotalMinor===undefined||input.reviewExpires===undefined||input.reviewExpires>Date.now()+300000))throw new IntegrationError('NATIVE_FOOD_DELIVERY_REVIEW_REQUIRED');
 await Promise.all([
  db(config.paymentsPool,'tala_payments_v2_test'),
  db(config.restaurantsPool,'tala_restaurants_v2_test'),
  db(config.ordersPool,'tala_core_v2_test')
 ]);
 return holdLock(config,input.m4SessionToken,input.idempotencyKey,
  async(c,buyerId,m4Id)=>{
   let tableContext:{storeId:string;branchId:string;tableId:string;sessionId:string}|undefined;
   if(mode.fulfillment==='dine_in'){
    if(hosted!==(mode.hosted===true)||pricing||placeRef||custom||input.expectedTotalMinor===undefined)throw new IntegrationError('DINE_IN_PENDING_CHECKOUT_INVALID');
    const existing=await byKey(c,buyerId,input.idempotencyKey);
    if(!existing||existing.request_hash!==cartDigest(cart,mode)||existing.m4_customer_id!==m4Id)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
    if(!['started','reserved','order_created','payment_created'].includes(existing.state))throw new IntegrationError('DINE_IN_INTENT_NOT_PREPARABLE');
    const bound=(await c.query<{table_id:string}>('SELECT s.table_id FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id AND p.customer_id=b.customer_id WHERE b.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4 AND b.session_id=$5 AND b.review_digest=$6 AND b.expected_total_minor=$7 AND b.review_expires_at=$8 AND b.review_expires_at>clock_timestamp() AND s.closed_at IS NULL AND s.version=$9 AND t.enabled',[existing.intent_id,m4Id,cart.storeId,cart.branchId,mode.sessionId,mode.reviewDigest,input.expectedTotalMinor,new Date(mode.reviewExpires),mode.sessionVersion])).rows[0];
    if(!bound||await resolveLinkedBuyer(config,input.m4SessionToken,c)!==buyerId)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
    tableContext={storeId:cart.storeId,branchId:cart.branchId,tableId:bound.table_id,sessionId:mode.sessionId};
   }
   if(mode.fulfillment==='delivery'&&custom){
    const evidence=await c.query('SELECT 1 FROM tala_integration_v2.native_food_custom_delivery_evidence WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[custom.evidenceId,m4Id,buyerId]);
    if(evidence.rowCount!==1)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
   }
   const i=await ensure(c,cart,buyerId,m4Id,input.idempotencyKey,mode,pricing,custom,Boolean(hosted&&custom));
   if(hosted&&custom&&(!['started','reserved','order_created','payment_created'].includes(i.state)||(await c.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1',[i.intent_id])).rowCount))throw Error('M11_CUSTOM_HOSTED_NONISSUANCE_CONFLICT');
   if(i.idempotency_key.startsWith('native-food-pickup-')&&(!hosted||mode.fulfillment!=='pickup'||(await c.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1',[i.intent_id])).rowCount))throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   if(custom?.coupon&&mode.fulfillment==='pickup')await bindCustomizedCouponApplicationLab(c,{actorId:m4Id,evidenceId:custom.evidenceId,intentId:i.intent_id,storeId:cart.storeId,application:custom.coupon});
   if(placeRef){
    await c.query("INSERT INTO tala_integration_v2.covered_delivery_place_refs(intent_id,place_id,place_version) VALUES($1::uuid,$2::uuid,$3) ON CONFLICT(intent_id) DO NOTHING",[i.intent_id,placeRef.placeId,placeRef.version]);
    const ref=(await c.query<{place_id:string;place_version:number}>("SELECT place_id,place_version FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1::uuid",[i.intent_id])).rows[0];
    if(!ref||ref.place_id!==placeRef.placeId||ref.place_version!==placeRef.version)throw new IntegrationError('M11_PLACE_VERSION_CONFLICT');
   }else if((await c.query("SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1::uuid",[i.intent_id])).rowCount)throw new IntegrationError('M11_PLACE_VERSION_CONFLICT');
   if(mode.fulfillment==='delivery'&&custom?.coupon){
    await c.query('BEGIN');
    try{
     const bound=await bindNativeDeliveryCouponInTransactionLab(c,{intentId:i.intent_id,operationId:custom.evidenceId,actorId:m4Id,buyerId,holdId:custom.coupon.holdId,deliveryAddress:mode.deliveryAddress});
     if(JSON.stringify(bound.application)!==JSON.stringify(custom.coupon))throw Error('NATIVE_DELIVERY_COUPON_BIND_CONFLICT');
     await c.query('COMMIT');
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
   }
   if(i.state==='verified'&&hosted)throw new IntegrationError('M11_STRIPE_ALREADY_VERIFIED');
   const mapped=await mapping(c,cart);
   const pricedUnit=(productId:string,baseMinor:string)=>{
    if(!custom)return baseMinor;
    const l=custom.lines.find(x=>x.productId===productId);
    if(!l||l.baseUnitMinor!==baseMinor)throw Error('M11_CUSTOM_ORDER_BASE_CHANGED');
    return l.unitMinor;
   };
   let hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
   if(!hold){
    const dineIn=mode.fulfillment==='dine_in'?await previewLinkedDineInQuote(config,cart):null;
    if(dineIn&&mode.fulfillment==='dine_in'&&dineInQuoteDigest(mode,dineIn)!==mode.reviewDigest)throw new IntegrationError('DINE_IN_REVIEW_CHANGED');
    const before=mode.fulfillment==='dine_in'?null:await previewLinkedM6M1Checkout(config,cart,mode);
    const original=dineIn?dineIn.totalMinor:before&&mode.fulfillment!=='dine_in'?(pricing||custom?String(quoteWithDeliveryPricing(before.lines.map(x=>({unitMinor:BigInt(pricedUnit(x.productId,x.unitMinor)),quantity:x.quantity})),mode.fulfillment,pricing).totalMinor):before.quote.totalMinor):null;
    if(original===null)throw new IntegrationError('DINE_IN_REVIEW_INVALID');
    if(custom?.coupon&&original!==custom.coupon.originalTotalMinor)throw Error('M11_CUSTOM_ORDER_COUPON_TOTAL_CHANGED');
    const reviewed=custom?.coupon?.customerTotalMinor??original;
    if(input.expectedTotalMinor!==undefined&&reviewed!==input.expectedTotalMinor)throw new IntegrationError('M11_STRIPE_REVIEW_TOTAL_CHANGED');
    if(input.reviewExpires!==undefined&&input.reviewExpires<=Date.now())throw new IntegrationError('M11_STRIPE_REVIEW_EXPIRED');
    const lines:ReserveLine[]=dineIn?dineIn.lines.map(x=>({variantId:x.variantId,quantity:x.quantity,expectedVersion:x.expectedVariantVersion,expectedPriceMinor:x.unitMinor,expectedName:x.name})):before!.lines.map(x=>({
     variantId:x.variantId,quantity:x.quantity,
     expectedVersion:x.expectedVersion,expectedPriceMinor:x.unitMinor,
     expectedName:x.name
    }));
    await reserveM6BranchStock(config.restaurantsPool,{
     holdId:i.intent_id,storeId:cart.storeId,branchId:cart.branchId,
     lines,ttlSeconds:hosted&&hostedWindowEnabled()?HOSTED_HOLD_SECONDS:300,fulfillment:mode.fulfillment,...(hosted&&hostedWindowEnabled()?{hostedWindow:true as const}:{})});
    await update(c,i.intent_id,'reserved');
    hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
   }
   if(hosted&&(!hold||hold.state!=='reserved'||Date.parse(hold.expiresAt)<=Date.now()))throw new IntegrationError('M11_HOSTED_HOLD_EXPIRED_OR_INVALID');
   if(hosted&&hostedWindowEnabled())hostedExpiryFromHold(hold!.expiresAt);
   if(!hold||hold.state==='released')
    throw new IntegrationError('M11_STRIPE_HOLD_UNAVAILABLE');
   if(hold.lines.length!==mapped.links.length||
      mapped.links.some(x=>{
       const row=hold!.lines.find(y=>y.variantId===x.variantId);
       return !row||row.quantity!==x.quantity||
        row.variantVersion!==x.expectedVersion;
      }))throw new IntegrationError('M11_STRIPE_HOLD_MISMATCH');
   const frozen:FrozenOfferLine[]=mapped.links.map(x=>{
    const line=hold!.lines.find(y=>y.variantId===x.variantId)!;
    return {productId:x.productId,quantity:x.quantity,
     name:line.name,unitMinor:line.priceMinor};
   });
   const quoteLines=frozen.map(x=>({unitMinor:BigInt(pricedUnit(x.productId,x.unitMinor)),quantity:x.quantity}));
   const frozenQuote=mode.fulfillment==='dine_in'?quoteOrder({lines:quoteLines,fulfillment:'dine_in',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}):quoteWithDeliveryPricing(quoteLines,mode.fulfillment,pricing);
   if(mode.fulfillment==='dine_in'){
    const frozenReview={policyVersion:frozenQuote.policyVersion,itemsMinor:String(frozenQuote.itemsMinor),serviceFeeMinor:String(frozenQuote.serviceFeeMinor),totalMinor:String(frozenQuote.totalMinor),deliveryFeeMinor:'0',tipMinor:'0',lines:hold.lines.map(x=>({variantId:x.variantId,name:x.name,quantity:x.quantity,unitMinor:x.priceMinor,expectedVariantVersion:x.variantVersion})),stockReserved:false as const,paymentAuthorized:false as const,commercialReady:false as const};
    if(dineInQuoteDigest(mode,frozenReview)!==mode.reviewDigest)throw new IntegrationError('DINE_IN_REVIEW_CHANGED');
    if(hold.state!=='reserved'||Date.parse(hold.expiresAt)<=Date.now()||mode.reviewExpires<=Date.now())throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   }
   if(custom?.coupon&&String(frozenQuote.totalMinor)!==custom.coupon.originalTotalMinor)throw Error('M11_CUSTOM_ORDER_COUPON_TOTAL_CHANGED');
   const payable=custom?.coupon?.customerTotalMinor??String(frozenQuote.totalMinor);
   if(input.expectedTotalMinor!==undefined&&payable!==input.expectedTotalMinor)throw new IntegrationError('M11_STRIPE_REVIEW_TOTAL_CHANGED');
   const order=await createLabM1StripeAwaitingPayment(
    config.ordersPool,buyerId,{restaurantId:mapped.restaurantId,
     lines:frozen,idempotencyKey:input.idempotencyKey,...(mode.fulfillment==='dine_in'?{fulfillment:'dine_in' as const,dineInContext:tableContext!,dineInVariantRefs:mapped.links.map(x=>({productId:x.productId,variantId:x.variantId}))}:mode),...(pricing?{deliveryPricing:pricing}:{}),...(custom?{customization:custom}:{})});
   if(order.totalMinor!==payable)throw new IntegrationError('M11_STRIPE_REVIEW_TOTAL_CHANGED');
   if(order.status==='cancelled')throw new IntegrationError('M11_STRIPE_ORDER_CANCELLED');
   if(await hasStripeTestRefundFence(config.ordersPool,order.orderId))throw new IntegrationError('M11_STRIPE_REFUND_RECONCILIATION_REQUIRED');
   if(i.m1_order_id!==null&&i.m1_order_id!==order.orderId)
    throw new IntegrationError('M11_STRIPE_M1_ORDER_CONFLICT');
   if(!i.m8_payment_id&&i.state!=='verified')await update(c,i.intent_id,'order_created',order.orderId);
   const money=Number(order.totalMinor);
   const payment=await createM8TestPayment(config.paymentsPool,{
    actorId:m4Id,canCreatePayments:true},{
    operationId:i.intent_id,orderRef:order.orderId,
    customerRef:m4Id,amountCents:money,currency:'MXN'});
   if(i.m8_payment_id!==null&&i.m8_payment_id!==payment.id)
    throw new IntegrationError('M11_STRIPE_M8_PAYMENT_CONFLICT');
   if(!i.m8_payment_id&&i.state!=='verified')await update(c,i.intent_id,'payment_created',order.orderId,payment.id);
   const providerResult=await finish(payment.id,m4Id,order.orderId,String(order.totalMinor));
   const summary=Object.freeze({intentId:i.intent_id,orderId:order.orderId,paymentId:payment.id,paymentStatus:payment.state,orderStatus:order.status,testOnly:true as const,m6HoldConfirmed:hold.state==='confirmed',commercialReady:false as const,policyApproved:false as const});
   return {summary,providerResult};
  });
}
/** Reads only VERIFIED Stripe TEST facts inside M8. Never accept a
 * browser-reported 'paid', a simulated_lab provider fact or a secret.
 */
type ReconcileAuthority={authenticated?:boolean;canReconcileStripeTest?:boolean};
export async function reconcileStripeTestLabPickup(config:StripeTestLabConfig,trusted:ReconcileAuthority,intentId:string){
 return reconcileStripeTestLabCheckout(config,trusted,intentId,'pickup');
}
export async function reconcileStripeTestLabDelivery(config:StripeTestLabConfig,trusted:ReconcileAuthority,intentId:string){
 return reconcileStripeTestLabCheckout(config,trusted,intentId,'delivery');
}
export async function reconcileCouponStripeTestLabPickup(config:StripeTestLabConfig&{financePool:Pool},trusted:ReconcileAuthority,intentId:string){
 couponSettlementGuard();return reconcileStripeTestLabCheckout(config,trusted,intentId,'pickup',config.financePool);
}
/** Internal verified delivery settlement; never issues a session or a PI. */
export async function reconcileCouponStripeTestLabDelivery(config:StripeTestLabConfig&{financePool:Pool},trusted:ReconcileAuthority,intentId:string){
 deliveryCouponSettlementGuard();return reconcileStripeTestLabCheckout(config,trusted,intentId,'delivery',config.financePool);
}
/** Only a persisted hosted terminal proof and M8 FundsConfirmed can advance dine-in. */
export async function reconcileStripeTestLabDineIn(config:StripeTestLabConfig,trusted:ReconcileAuthority,intentId:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw new IntegrationError('DINE_IN_HOSTED_RECONCILIATION_DISABLED');
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];if(d?.db!==name||d.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 return reconcileStripeTestLabCheckout(config,trusted,intentId,'dine_in');
}
async function reconcileStripeTestLabCheckout(config:StripeTestLabConfig,trusted:ReconcileAuthority,intentId:string,fulfillment:'pickup'|'delivery'|'dine_in',couponFinance?:Pool){
 assertLab();
 if(trusted?.authenticated!==true||trusted.canReconcileStripeTest!==true)
  throw new IntegrationError('M11_STRIPE_RECONCILIATION_FORBIDDEN');
 const id=validUuid(intentId);
 await Promise.all([db(config.integrationPool,'tala_integration_v2_test'),
  db(config.ordersPool,'tala_core_v2_test'),
  db(config.paymentsPool,'tala_payments_v2_test')]);
 const c=await config.integrationPool.connect();let destroy=false;
 try{
  const i=await byId(c,id);
  if(!i||!i.m1_order_id||!i.m8_payment_id)
   throw new IntegrationError('M11_STRIPE_PAYMENT_NOT_LINKED');
  const lock=i.m1_buyer_id+'|'+i.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',
   [lock]);
  try{
   const p=await readM8TestPayment(config.paymentsPool,{
    actorId:i.m4_customer_id,
    canReadPayments:true,canReadAllPayments:true},i.m8_payment_id);
   const order=await config.ordersPool.query<{id:string,
    buyer_id:string,restaurant_id:string,total_minor:string,
    payment_method:string,status:string,fulfillment:string,price_snapshot:Record<string,unknown>;delivery_address:string|null}>(
    'SELECT id,buyer_id,restaurant_id,total_minor::text,delivery_address,'+
    'payment_method,status,fulfillment,price_snapshot FROM tala_core_v2.orders '+
    'WHERE id=$1::uuid',[i.m1_order_id]);
   const row=order.rows[0];
   if(!row||row.buyer_id!==i.m1_buyer_id||
      row.fulfillment!==fulfillment||row.payment_method!=='stripe'||p.provider!=='stripe_test'||
      p.orderRef!==row.id||p.customerRef!==i.m4_customer_id||
      p.currency!=='MXN'||String(p.amountCents)!==row.total_minor)
    throw new IntegrationError('M11_STRIPE_PAYMENT_ORDER_MISMATCH');
   // M1's 17/7 immutable snapshot must agree with the verified M8 amount.
   const configured=fulfillment==='dine_in'&&i.idempotency_key.startsWith('configured-review-');
   if(configured)requireConfiguredHostedGate();
   const coupon=row.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
   if(coupon){if(!couponFinance||fulfillment==='dine_in')throw Error('M11_CRECE_COUPON_SETTLEMENT_DISABLED');couponSettlementGuard();if(fulfillment==='delivery'){deliveryCouponSettlementGuard();if(!i.idempotency_key.startsWith('native-food-delivery-')||row.price_snapshot.customizationEvidenceId===undefined)throw Error('M11_CRECE_COUPON_SETTLEMENT_DISABLED');}await checkCouponApplicationLab(c,i,row,fulfillment);}
   else{if(couponFinance)throw Error('M11_CRECE_COUPON_ORDER_REQUIRED');if(fulfillment==='dine_in'){if(!configured)requireApprovedDineInSnapshot(row.price_snapshot,row.total_minor);}else requireApprovedV4Snapshot(row.price_snapshot,fulfillment,row.total_minor);}
   await assertStoredM1OrderLines(config.ordersPool,row.id,row.price_snapshot);
   if(await hasStripeTestRefundFence(config.ordersPool,row.id)||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))throw new IntegrationError('M11_STRIPE_REFUND_RECONCILIATION_REQUIRED');
   const proof=p.stripeTestFacts.some(x=>
    x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&
    x.refundId===null&&x.amountCents===p.amountCents);
   if(p.state!=='succeeded'||!proof)
    return Object.freeze({status:'awaiting_verified_test_webhook' as const,
     commercialReady:false as const,paymentConfirmed:false as const});
   const current=await byId(c,id);
   if(current?.m1_order_id!==row.id||
      current?.m8_payment_id!==p.id)
    throw new IntegrationError('M11_STRIPE_INTENT_CONFLICT');
   const hold=await inspectM6StockHold(config.restaurantsPool,id);
   if(!hold||hold.state==='released'||(hold.state==='confirmed'&&hold.orderId!==row.id))throw new IntegrationError('M11_STRIPE_HOLD_UNAVAILABLE');
   if(i.idempotency_key.startsWith('custom-review-')||row.price_snapshot.customizationEvidenceId!==undefined){
    if(fulfillment==='delivery'&&i.idempotency_key.startsWith('native-food-delivery-'))await verifyBoundNativeCustomDeliveryLab(c,config.restaurantsPool,current,row,hold,coupon?'paid':false);
    else {if(fulfillment!=='pickup')throw new IntegrationError('M11_CUSTOM_EVIDENCE_BOUND_MISMATCH');await verifyBoundCustomPickupLab(c,config.restaurantsPool,current,row,hold);}
   }
   // Native hosted delivery cannot use the older direct-PaymentIntent
   // delivery reconciliation path to bypass the durable Checkout proof.
   if(i.idempotency_key.startsWith('native-food-delivery-')){
    if(fulfillment!=='delivery'||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||!['payment_created','verified'].includes(current.state))throw new IntegrationError('M11_NATIVE_DELIVERY_HOSTED_PROOF_REQUIRED');
    const binding=(await c.query<{session_id:string}>("SELECT s.session_id FROM tala_integration_v2.hosted_checkout_sessions s JOIN tala_integration_v2.hosted_checkout_windows w USING(intent_id) JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id) JOIN tala_integration_v2.covered_delivery_place_refs r USING(intent_id) WHERE s.intent_id=$1 AND w.payment_id=$2 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=s.intent_id)",[id,p.id])).rows[0];
    if(!binding||(await config.paymentsPool.query("SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e JOIN tala_payments_v2.payments p ON p.id=e.payment_id JOIN tala_payments_v2.stripe_test_intents pi ON pi.payment_id=p.id AND pi.stripe_intent_id=p.provider_ref JOIN tala_payments_v2.stripe_test_methods m ON m.payment_id=p.id AND m.method='hosted_checkout' WHERE e.payment_id=$1 AND e.session_id=$2 AND e.terminal_state='paid' AND e.stripe_intent_id=p.provider_ref AND p.state='succeeded' AND NOT EXISTS(SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance n WHERE n.payment_id=p.id)",[p.id,binding.session_id])).rowCount!==1)throw new IntegrationError('M11_NATIVE_DELIVERY_HOSTED_PROOF_REQUIRED');
   }
   let configuredReview:{reviewId:string;draftDigest:string;expectedTotalMinor:string}|undefined;
   let configuredTx=false;
   try{
   let dineInContext:{storeId:string;branchId:string;tableId:string;sessionId:string}|undefined;
   if(fulfillment==='dine_in'){
    if(!['payment_created','verified'].includes(current.state))throw new IntegrationError('M11_STRIPE_INTENT_CONFLICT');
    const bound=(await c.query<{session_id:string;table_id:string;expected_total_minor:string;session_id_remote:string}>(`SELECT b.session_id,t.table_id,b.expected_total_minor::text,s.session_id AS session_id_remote FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions t ON t.id=b.session_id JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=b.intent_id JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=b.intent_id AND w.payment_id=$5 WHERE b.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance n WHERE n.intent_id=b.intent_id)`,[id,i.m4_customer_id,i.store_id,i.branch_id,p.id])).rows[0];
    if(!bound||bound.expected_total_minor!==row.total_minor)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
    const context=await config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5 AND idempotency_key=$6',[row.id,i.store_id,i.branch_id,bound.table_id,bound.session_id,i.idempotency_key]);
    const scoped=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,i.store_id,i.branch_id]);
    const terminal=await config.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e JOIN tala_payments_v2.payments p ON p.id=e.payment_id JOIN tala_payments_v2.stripe_test_intents pi ON pi.payment_id=p.id AND pi.stripe_intent_id=p.provider_ref JOIN tala_payments_v2.stripe_test_methods m ON m.payment_id=p.id AND m.method='hosted_checkout' WHERE e.payment_id=$1 AND e.session_id=$2 AND e.terminal_state='paid' AND e.stripe_intent_id=p.provider_ref AND p.state='succeeded' AND NOT EXISTS(SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance n WHERE n.payment_id=p.id)`,[p.id,bound.session_id_remote]);
    if(context.rowCount!==1||scoped.rowCount!==1||terminal.rowCount!==1)throw new IntegrationError('DINE_IN_HOSTED_PAID_EVIDENCE_REQUIRED');
    const mapped=await mapping(c,{storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))});
    const evidence=configured?await verifyBoundConfiguredOrderLab(c,i,row,hold):null;
    const frozen=evidence?.plan.baseLines??row.price_snapshot.lines as FrozenOfferLine[];
    if(mapped.restaurantId!==row.restaurant_id||frozen.length!==hold.lines.length||mapped.links.some(link=>{const h=hold.lines.find(l=>l.variantId===link.variantId),f=frozen.find(l=>l.productId===link.productId);return !h||!f||h.quantity!==f.quantity||h.priceMinor!==f.unitMinor||h.name!==f.name||Boolean(evidence&&!evidence.plan.variantRefs.some(r=>r.variantId===link.variantId&&r.productId===link.productId));}))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    dineInContext={storeId:i.store_id,branchId:i.branch_id,tableId:bound.table_id,sessionId:bound.session_id};
    if(evidence){
     const {reviewId,draftDigest,expectedTotalMinor}=evidence.plan.evidence;
     configuredReview={reviewId,draftDigest,expectedTotalMinor};
     // Until verified, group edits are fenced by the existing intent.
     // Clear precisely the approved contributors and atomically mark verified.
     // On recovery after M1 commits, the M11 transaction can safely replay.
     await c.query('BEGIN');configuredTx=true;
     const table=await c.query('SELECT t.id FROM tala_integration_v2.dine_in_tables t JOIN tala_integration_v2.dine_in_sessions s ON s.table_id=t.id WHERE s.id=$1 FOR UPDATE OF t',[bound.session_id]);
     if(table.rowCount!==1)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
     if(current.state!=='verified'){
      const review=(await c.query<{snapshot:{kind:string;required:string[];contributions:{customer_id:string;version:number;lines:unknown[];custom_lines:unknown[]}[]}}> ('SELECT snapshot FROM tala_integration_v2.dine_in_group_reviews WHERE review_id=$1 AND session_id=$2 AND payer_id=$3',[reviewId,bound.session_id,i.m4_customer_id])).rows[0]?.snapshot;
      if(!review||review.kind!=='configured_preview_v1'||!Array.isArray(review.required)||!review.required.length||!Array.isArray(review.contributions))throw new IntegrationError('DINE_IN_GROUP_REVIEW_CHANGED');
      const selected=review.contributions.filter(x=>x.lines.length||x.custom_lines.length);
      if(selected.length!==review.required.length||!review.required.every(x=>selected.some(r=>r.customer_id===x)))throw new IntegrationError('DINE_IN_GROUP_REVIEW_CHANGED');
      for(const r of selected){
       const changed=await c.query("UPDATE tala_integration_v2.dine_in_group_cart_contributions SET lines='[]'::jsonb,custom_lines='[]'::jsonb,version=version+1,updated_at=clock_timestamp() WHERE session_id=$1 AND customer_id=$2 AND version=$3 AND lines=$4::jsonb AND custom_lines=$5::jsonb AND version<2147483646",[bound.session_id,r.customer_id,r.version,JSON.stringify(r.lines),JSON.stringify(r.custom_lines)]);
       if(changed.rowCount!==1)throw new IntegrationError('DINE_IN_GROUP_REVIEW_CHANGED');
      }
     }
    }
    await confirmM6BranchStock(config.restaurantsPool,id,row.id);
   }
   const accounting=coupon&&couponFinance&&fulfillment!=='dine_in'?await recordCouponConsumptionLab(c,couponFinance,i,row,p,fulfillment):undefined;
   const saved=await commitVerifiedLabStripePayment(config.ordersPool,{
    orderId:row.id,paymentId:p.id,amountCents:p.amountCents,
    source:'stripe_test_verified_in_m8_lab',...(dineInContext?{dineInContext}:{}),...(configuredReview?{configuredReview}:{})
   });
   if(fulfillment!=='dine_in')await confirmM6BranchStock(config.restaurantsPool,id,row.id);
   await update(c,id,'verified',row.id,p.id);
   if(configuredTx){await c.query('COMMIT');configuredTx=false;}
   return Object.freeze({status:'received' as const,
    orderId:row.id,paymentId:p.id,verified:true as const,
    replayed:saved.replayed,...(accounting?{couponAccounting:accounting}:{}),
    inventoryHeld:true as const,livePayment:false as const,
    commercialReady:false as const,policyApproved:false as const});
   }catch(e){if(configuredTx)await c.query('ROLLBACK').catch(()=>{destroy=true;});throw e;}
  }finally{
   try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}
  }
 }finally{c.release(destroy);}
}

async function tableFinancialProof(config:StripeTestLabConfig,c:PoolClient,i:Intent,
 o:{id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>;status?:string}){
 requireConfiguredHostedGate();
 if(process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
 const hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
 if(!hold||!((hold.state==='confirmed'&&hold.orderId===o.id)||(o.status==='cancelled'&&hold.state==='released')))
  throw new IntegrationError('M11_CONFIRMED_HOLD_REQUIRED');
 const configured=i.idempotency_key.startsWith('configured-review-');
 const evidence=configured?await verifyBoundConfiguredOrderLab(c,i,o,hold):null;
 const money=evidence?.money??requireApprovedDineInSnapshot(o.price_snapshot,o.total_minor);
 const session=await c.query<{session_id:string;visit:string;table_id:string}>(`
  SELECT h.session_id,b.session_id AS visit,s.table_id FROM tala_integration_v2.hosted_checkout_sessions h
  JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=h.intent_id
  JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id
  JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=h.intent_id
  WHERE h.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4
  AND b.expected_total_minor=$5 AND w.payment_id=$6`,[i.intent_id,i.m4_customer_id,i.store_id,i.branch_id,o.total_minor,i.m8_payment_id]);
 const bound=session.rows[0];
 if(!bound||session.rowCount!==1)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
 const mapped=await mapping(c,{storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))});
 const lines=evidence?.plan.baseLines??o.price_snapshot.lines as FrozenOfferLine[];
 if(mapped.restaurantId!==o.restaurant_id||lines.length!==hold.lines.length||mapped.links.some(link=>{
  const h=hold.lines.find(l=>l.variantId===link.variantId),line=lines.find(l=>l.productId===link.productId);
  return !h||!line||h.quantity!==line.quantity||h.priceMinor!==line.unitMinor||h.name!==line.name;
 }))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
 const paid=await config.paymentsPool.query(`SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e
  JOIN tala_payments_v2.payments p ON p.id=e.payment_id AND p.provider_ref=e.stripe_intent_id
  WHERE e.payment_id=$1 AND e.session_id=$2 AND e.terminal_state='paid'`,[i.m8_payment_id,bound.session_id]);
 const scope=await config.ordersPool.query(`SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_session_id=$2
  AND dine_in_table_id=$3 AND dine_in_store_id=$4 AND dine_in_branch_id=$5 AND idempotency_key=$6`,[o.id,bound.visit,bound.table_id,i.store_id,i.branch_id,i.idempotency_key]);
 if(paid.rowCount!==1||scope.rowCount!==1)throw new IntegrationError('M11_STRIPE_PAYMENT_ORDER_MISMATCH');
 return money;
}

/** Reconcile an already-confirmed, SINGLE full TEST refund before preparation.
 * No refund initiation here: M8 owns provider operations and leases.
 * Partial/multiple refunds and advanced orders require separate review.
 * Use the checkout coordinator lock and original M1/M6 records on replay.
 */
export async function reconcileFullStripeTestCancellation(config:StripeTestLabConfig&{couponFinance?:Pool},host:{
 authenticated?:boolean;canReconcileStripeTest?:boolean
},intentId:string){
 assertLab();
 if(process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||
    host?.authenticated!==true||host.canReconcileStripeTest!==true)
  throw new IntegrationError('M11_STRIPE_RECONCILIATION_FORBIDDEN');
 const id=validUuid(intentId);
 await Promise.all([db(config.integrationPool,'tala_integration_v2_test'),db(config.ordersPool,'tala_core_v2_test'),
  db(config.paymentsPool,'tala_payments_v2_test'),db(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const c=await config.integrationPool.connect();
 let lock:string|null=null;
 try{
  const i=await byId(c,id);
  if(!i||i.state!=='verified'||!i.m1_order_id||!i.m8_payment_id)throw new IntegrationError('M11_STRIPE_PAYMENT_NOT_LINKED');
  lock=i.m1_buyer_id+'|'+i.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const p=await readM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true,canReadAllPayments:true},i.m8_payment_id);
  const o=(await config.ordersPool.query<{id:string;restaurant_id:string;buyer_id:string;status:string;payment_status:string;payment_method:string;fulfillment:'pickup'|'delivery'|'dine_in';total_minor:string;price_snapshot:Record<string,unknown>;version:string;delivery_address:string|null}>(
   'SELECT id,restaurant_id,buyer_id,status,payment_status,payment_method,fulfillment,total_minor::text,price_snapshot,version::text,delivery_address FROM tala_core_v2.orders WHERE id=$1',[i.m1_order_id])).rows[0];
  if(!o||o.buyer_id!==i.m1_buyer_id||o.payment_method!=='stripe'||p.provider!=='stripe_test'||p.state!=='succeeded'||
     p.orderRef!==o.id||p.customerRef!==i.m4_customer_id||p.currency!=='MXN'||String(p.amountCents)!==o.total_minor)
   throw new IntegrationError('M11_STRIPE_PAYMENT_ORDER_MISMATCH');
  const active=p.refunds.filter(x=>x.state==='requested'||x.state==='succeeded');
  const refund=active[0];
  if(active.length!==1||!refund||refund.state!=='succeeded'||refund.amountCents!==p.amountCents||
     !p.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents)||
     p.stripeTestFacts.filter(x=>x.type==='ProviderRefundConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===refund.id&&x.amountCents===p.amountCents).length!==1)
   throw new IntegrationError('M11_STRIPE_FULL_REFUND_PROOF_REQUIRED');
  if(!((o.status==='received'&&o.payment_status==='paid')||(o.status==='cancelled'&&o.payment_status==='refunded')))
   throw new IntegrationError('M11_STRIPE_REFUND_MANUAL_REVIEW');
  const coupon=o.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
  if(coupon){if(!config.couponFinance||o.fulfillment==='dine_in')throw Error('M11_CRECE_COUPON_REFUND_DISABLED');await checkCouponRefundLab(c,config.couponFinance,i,o,p,o.status==='cancelled',o.fulfillment);}
  else if(o.fulfillment==='dine_in'){
   await tableFinancialProof(config,c,i,o);
  }else requireApprovedV4Snapshot(o.price_snapshot,o.fulfillment,o.total_minor);
  await assertStoredM1OrderLines(config.ordersPool,o.id,o.price_snapshot);
  if(o.fulfillment==='delivery'){
   if(coupon){
    const hold=await inspectM6StockHold(config.restaurantsPool,id);
    if(!hold||!i.idempotency_key.startsWith('native-food-delivery-'))throw Error('M11_CRECE_COUPON_REFUND_DISABLED');
    await verifyBoundNativeCustomDeliveryLab(c,config.restaurantsPool,i,o,hold,'refund',refund.id);
   }else await requireCommittedNativeCustomDeliveryLab(config,o.id,id);
  }
  const confirmation=await config.restaurantsPool.query<{order_id:string}>("SELECT order_id FROM tala_restaurants_v2.order_stock_hold_events WHERE hold_id=$1 AND event_type='inventory.confirmed'",[id]);
  if(confirmation.rows.length!==1||confirmation.rows[0]?.order_id!==o.id)throw new IntegrationError('M11_CONFIRMED_HOLD_REQUIRED');
  const version=BigInt(o.version)-(o.status==='cancelled'?1n:0n);
  const result=await cancelFullyRefundedStripeTestOrder(config.ordersPool,{orderId:o.id,actorId:o.buyer_id,commandKey:'refund-'+refund.id,expectedVersion:version},
   {paymentId:p.id,refundId:refund.id,amountCents:p.amountCents});
  const stock=await releaseCancelledStripeTestHold(config.restaurantsPool,config.ordersPool,id,o.id);
  const couponCompensation=coupon&&config.couponFinance&&o.fulfillment!=='dine_in'?await compensateCouponRefundLab(c,config.couponFinance,i,o,p,refund.id,o.fulfillment):undefined;
  return {orderId:o.id,refundId:refund.id,...(couponCompensation?{couponCompensation}:{}),status:result.status,version:String(result.version),replayed:result.replayed,
   paymentStatus:'refunded' as const,m6Restored:true as const,m6Replayed:stock.replayed,
   commercialReady:false as const,livePayment:false as const};
 }finally{
  if(lock!==null)await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]).catch(()=>{});
  c.release();
 }
}

/** Trusted host only. Fence M1 BEFORE invoking M8; no network while holding
 * an M1 transaction. Fixed refund operation ID makes retries recoverable.
 * Existing direct M8 admin operations remain outside this coordinated port.
 */
export async function requestFullStripeTestCancellation(config:StripeTestLabConfig&{couponFinance?:Pool},client:M8TestClient,host:{
 authenticated?:boolean;canRequestFullStripeTestCancellation?:boolean
},intentId:string){
 assertLab();
 if(process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||
    host?.authenticated!==true||host.canRequestFullStripeTestCancellation!==true)
  throw new IntegrationError('M11_STRIPE_REFUND_REQUEST_FORBIDDEN');
 const id=validUuid(intentId);
 await Promise.all([db(config.integrationPool,'tala_integration_v2_test'),db(config.ordersPool,'tala_core_v2_test'),
  db(config.paymentsPool,'tala_payments_v2_test'),db(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const c=await config.integrationPool.connect();let lock:string|null=null;
 try{
  const i=await byId(c,id);
  if(!i||i.state!=='verified'||!i.m1_order_id||!i.m8_payment_id)throw new IntegrationError('M11_STRIPE_PAYMENT_NOT_LINKED');
  lock=i.m1_buyer_id+'|'+i.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const actor={actorId:i.m4_customer_id,canReadPayments:true,canRefundPayments:true};
  const p=await readM8TestPayment(config.paymentsPool,actor,i.m8_payment_id);
  const o=(await config.ordersPool.query<{id:string;restaurant_id:string;buyer_id:string;total_minor:string;fulfillment:'pickup'|'delivery'|'dine_in';price_snapshot:Record<string,unknown>}>(
   'SELECT id,restaurant_id,buyer_id,total_minor::text,fulfillment,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[i.m1_order_id])).rows[0];
  if(!o||o.buyer_id!==i.m1_buyer_id||p.provider!=='stripe_test'||p.state!=='succeeded'||p.currency!=='MXN'||
     p.customerRef!==i.m4_customer_id||p.orderRef!==i.m1_order_id||String(p.amountCents)!==o.total_minor||
     !p.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===p.amountCents))
   throw new IntegrationError('M11_STRIPE_PAYMENT_ORDER_MISMATCH');
  if(o.price_snapshot.policyVersion===COUPON_ORDER_POLICY){if(!config.couponFinance||o.fulfillment==='dine_in')throw Error('M11_CRECE_COUPON_REFUND_DISABLED');await checkCouponRefundLab(c,config.couponFinance,i,o,p,false,o.fulfillment);}
  else if(o.fulfillment==='dine_in'){
   await tableFinancialProof(config,c,i,o);
  }else requireApprovedV4Snapshot(o.price_snapshot,o.fulfillment,o.total_minor);
  await assertStoredM1OrderLines(config.ordersPool,i.m1_order_id,o.price_snapshot);
  const hold=await inspectM6StockHold(config.restaurantsPool,id);
  if(hold?.state!=='confirmed'||hold.orderId!==i.m1_order_id)throw new IntegrationError('M11_CONFIRMED_HOLD_REQUIRED');
  if(o.fulfillment==='delivery')await requireCommittedNativeCustomDeliveryLab(config,o.id,id);
  const existingFence=await hasStripeTestRefundFence(config.ordersPool,i.m1_order_id);
  if(!existingFence&&p.refunds.length)throw new IntegrationError('M11_STRIPE_REFUND_MANUAL_REVIEW');
  const operationId=m1OutboxEventUuid(createHash('sha256').update('full-stripe-test-cancel|'+id).digest('hex'));
  const fence=await reserveStripeTestRefundFence(config.ordersPool,{orderId:i.m1_order_id,buyerId:i.m1_buyer_id,paymentId:p.id,operationId,amountCents:p.amountCents});
  const refund=await requestM8TestRefund(config.paymentsPool,actor,{operationId,paymentId:p.id,amountCents:p.amountCents});
  if(refund.state==='failed')throw new IntegrationError('M11_STRIPE_REFUND_MANUAL_REVIEW');
  const sent=await sendM8TestRefund(config.paymentsPool,client,actor,refund.id,p.id);
  return {orderId:i.m1_order_id,refundId:refund.id,stripeRefundId:sent.stripeRefundId,orderVersion:fence.version,
   replayed:refund.replayed,fenced:true as const,awaitingReconciliation:true as const,commercialReady:false as const,livePayment:false as const};
 }finally{
  if(lock!==null)await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]).catch(()=>{});
  c.release();
 }
}

/** Host-only compensation when an internal custom pending payment has NEVER
 * claimed a provider method. A terminal neutral payment prevents future PI
 * creation. Ambiguous or attached provider operations are never released here. */
export async function cancelUnissuedCustomCheckoutLab(config:StripeTestLabConfig,host:{authenticated:boolean;canCancelUnissuedCustom:boolean},intentId:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL!=='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'||host?.authenticated!==true||host.canCancelUnissuedCustom!==true)throw Error('M11_CUSTOM_UNPAID_CANCEL_DISABLED');
 return cancelUnissuedCheckoutLab(config,intentId,'custom');
}
/** Explicit host-only cancellation of a fully linked custom hosted reservation.
 * No Stripe claim or session is allowed; M11 fence precedes M8 cancellation. */
export async function cancelUnissuedHostedCustomCheckoutLab(config:StripeTestLabConfig,host:{authenticated:boolean;canCancelUnissuedCustom:boolean},intentId:string,reason:'expired'|'cancel_before_issue'){
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL!=='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||host?.authenticated!==true||host.canCancelUnissuedCustom!==true||!['expired','cancel_before_issue'].includes(reason))throw Error('M11_CUSTOM_HOSTED_CANCEL_DISABLED');
 return cancelUnissuedCheckoutLab(config,intentId,'custom',reason);
}
/** Expiry after local M1/M8 commit, ONLY when no provider operation was issued.
 * Reuses the custom unpaid cancellation saga; no remote expiry inference.
 */
export async function cancelExpiredUnissuedDineInCheckoutLab(config:StripeTestLabConfig,host:{authenticated:boolean;canExpireDineIn:boolean},intentId:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_UNISSUED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_UNISSUED_DINE_IN_CANCEL_ONLY'||host?.authenticated!==true||host.canExpireDineIn!==true)throw new IntegrationError('DINE_IN_UNISSUED_CANCEL_DISABLED');
 return cancelUnissuedCheckoutLab(config,intentId,'dine_in');
}
/** Recover an already committed native pickup order when preparation was
 * interrupted before linking its local M8 payment or persisting the window.
 * Never create M1 orders, reserve stock, extend holds or call the provider. */
async function verifiedCustomHostedEvidence(c:PoolClient,config:StripeTestLabConfig,i:Intent,o:{id:string;buyer_id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>},hold:NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>,allowCompensated=false):Promise<CustomOrderEvidence>{
   // Verify immutable saved review and M1/M6 evidence before repairing references.
   const bound={...i,m1_order_id:o.id},order=o;
   const verified=await verifyBoundCustomPickupLab(c,config.restaurantsPool,bound,order,hold);
   type SavedLine={productId:string;variantId:string;baseUnitMinor:string;unitMinor:string;schemaDigest:string;selections:CustomOrderEvidence['lines'][number]['selections'];labels:CustomOrderEvidence['lines'][number]['labels']};
   const saved=(await c.query<{snapshot:{lines:SavedLine[]}}>('SELECT snapshot FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE id=$1 AND actor_id=$2',[verified.evidenceId,i.m4_customer_id])).rows[0]?.snapshot;
   if(!saved||!Array.isArray(saved.lines))throw Error('M11_CUSTOM_COMMITTED_EVIDENCE_REQUIRED');
   let coupon:CouponApplication|undefined;
   if(verified.coupon){
    const q=await checkCouponApplicationLab(c,bound,order),a=q.application;
    const release=(await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.holdId])).rows[0];
    if((release&&(!allowCompensated||release.operation_id!==i.intent_id))||(await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[a.holdId])).rowCount)throw Error('M11_CUSTOM_COMMITTED_EVIDENCE_REQUIRED');
    coupon={holdId:a.holdId,ruleId:a.ruleId,revision:a.revision,code:a.code,percentBps:a.percentBps,discountMinor:a.discountMinor,originalTotalMinor:a.originalTotalMinor,customerTotalMinor:a.customerTotalMinor,platformNetMinor:a.platformNetMinor};
   }
   return {evidenceId:verified.evidenceId,storeId:i.store_id,branchId:i.branch_id,lines:saved.lines.map(l=>({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,schemaDigest:l.schemaDigest,selections:l.selections,labels:l.labels})),...(coupon?{coupon}:{})};
}

type CommittedInput={sessionToken:string;intentId:string};
export async function repairCommittedNativeFoodPickupLab(config:StripeTestLabConfig,input:CommittedInput){
 return repairCommittedPickup(config,input,false);
}
export async function repairCommittedCustomHostedPickupLab(config:StripeTestLabConfig,input:CommittedInput){
 return repairCommittedPickup(config,input,true);
}
export async function repairCommittedNativeFoodDeliveryLab(config:StripeTestLabConfig,input:CommittedInput){
 return repairCommittedPickup(config,input,false,true);
}
async function repairCommittedPickup(config:StripeTestLabConfig,input:CommittedInput,custom:boolean,delivery=false){
 const fulfillment=delivery?'delivery':'pickup';
 if(!hostedWindowEnabled()||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||(delivery?(process.env.TALA_HOSTED_NATIVE_DELIVERY_COMMITTED_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COMMITTED_RECOVERY_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY') :custom?(process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_COMMITTED_RECOVERY_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||process.env.TALA_HOSTED_CUSTOM_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY'):(process.env.TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_PICKUP_PREPARATION_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_COMMITTED_RECOVERY_ONLY')))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_DISABLED');
 const id=validUuid(input.intentId);
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('M11_LAB_ONLY');
 }
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const first=(await config.integrationPool.query<{idempotency_key:string}>('SELECT idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND m4_customer_id=$2',[id,actor.userId])).rows[0];
 if(!first||!(delivery?/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/:custom?/^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/:/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/).test(first.idempotency_key))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
 return holdLock(config,input.sessionToken,first.idempotency_key,async(c,buyerId,m4Id)=>{
  const i=await byId(c,id);
  if(!i||i.m1_buyer_id!==buyerId||i.m4_customer_id!==m4Id||m4Id!==actor.userId||i.idempotency_key!==first.idempotency_key||!['started','reserved','order_created','payment_created'].includes(i.state))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  if(delivery&&(await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const committed=await m1ByKey(config.ordersPool,buyerId,i.idempotency_key);
  if(!committed||(i.m1_order_id&&i.m1_order_id!==committed.id)||(i.m8_payment_id&&!i.m1_order_id))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const o=(await config.ordersPool.query<{id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>;delivery_address:string|null}>("SELECT id,restaurant_id,total_minor::text,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3 AND fulfillment=$4 AND payment_method='stripe' AND status='awaiting_payment' AND payment_status='pending'",[committed.id,buyerId,i.idempotency_key,fulfillment])).rows[0];
  if(!o||await hasStripeTestRefundFence(config.ordersPool,committed.id))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const deliveryCoupon=delivery&&o.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
  if(deliveryCoupon){if(process.env.TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_ONLY')throw Error('NATIVE_DELIVERY_COUPON_LOCAL_ORDER_DISABLED');requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,'delivery');}
  else if(!custom)requireApprovedV4Snapshot(o.price_snapshot,fulfillment,o.total_minor);
  await assertStoredM1OrderLines(config.ordersPool,o.id,o.price_snapshot);
  const hold=await inspectM6StockHold(config.restaurantsPool,id);
  if(!hold||hold.state!=='reserved'||hold.orderId!==null||Date.parse(hold.expiresAt)<=Date.now())throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  hostedExpiryFromHold(hold.expiresAt);
  if((await config.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3",[id,i.store_id,i.branch_id])).rowCount!==1)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const cart=normalizedCart({storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))});
  let evidence=custom?await verifiedCustomHostedEvidence(c,config,i,{...o,buyer_id:buyerId},hold):undefined;
  let pricing:DeliveryPricingEvidence|undefined;
  let mode:IntentMode={fulfillment:'pickup'};
  if(delivery){
   pricing=normalizeDeliveryPricing(o.price_snapshot.deliveryPricing as DeliveryPricingEvidence|undefined,'delivery');
   if(!pricing||typeof o.delivery_address!=='string'||!o.delivery_address.startsWith('Destino ficticio ')||o.price_snapshot.tipMinor!==(pricing.tipMinor??'0')||(await c.query('SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1',[id])).rowCount!==1)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
   if(o.price_snapshot.customizationEvidenceId!==undefined)evidence=(await verifyBoundNativeCustomDeliveryLab(c,config.restaurantsPool,i,{...o,buyer_id:buyerId},hold,deliveryCoupon)).custom;
   if(deliveryCoupon&&!evidence?.coupon)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
   mode={fulfillment:'delivery',deliveryAddress:o.delivery_address};
  }
  if(cartDigest(cart,mode,pricing,evidence,Boolean(evidence))!==i.request_hash)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const mapped=await mapping(c,cart),frozen=o.price_snapshot.lines as FrozenOfferLine[];
  if(mapped.restaurantId!==o.restaurant_id||frozen.length!==hold.lines.length||mapped.links.some(link=>{
   const h=hold.lines.find(l=>l.variantId===link.variantId),line=frozen.find(l=>l.productId===link.productId);
   return !h||!line||h.quantity!==line.quantity||h.priceMinor!==(evidence?evidence.lines.find(x=>x.productId===link.productId)?.baseUnitMinor:line.unitMinor)||h.name!==line.name;
  }))throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  // Same durable M8 operation ID as original preparation: recover a commit
  // that lost its pointer, or create only the missing local pending record.
  const p=await createM8TestPayment(config.paymentsPool,{actorId:m4Id,canCreatePayments:true},{operationId:id,orderRef:o.id,customerRef:m4Id,amountCents:Number(o.total_minor),currency:'MXN'});
  if((i.m8_payment_id&&i.m8_payment_id!==p.id)||p.state!=='pending')throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  const payment=await readM8TestPayment(config.paymentsPool,{actorId:m4Id,canReadPayments:true},p.id);
  if(payment.provider!=='simulated_lab'||payment.state!=='pending'||payment.orderRef!==o.id||payment.customerRef!==m4Id||payment.currency!=='MXN'||String(payment.amountCents)!==o.total_minor||payment.stripeTestFacts.length||payment.refunds.length)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  if((await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[p.id])).rowCount)throw Error('NATIVE_FOOD_COMMITTED_RECOVERY_REQUIRED');
  await reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId:p.id,orderId:o.id,customerId:m4Id,totalMinor:o.total_minor});
  if(!i.m8_payment_id||i.state!=='payment_created'){
   if(!i.m1_order_id)await update(c,id,'order_created',o.id);
   await update(c,id,'payment_created',o.id,p.id);
  }
  return {intentId:id,orderId:o.id,paymentId:p.id,totalMinor:o.total_minor,paymentConfirmed:false as const,providerSessionCreated:false as const,testOnly:true as const,commercialReady:false as const};
 });
}
/** Expire an abandoned native review before any M1 order or M8 payment
 * was created. Uses the same buyer/key lock as preparation. A committed but
 * unlinked M1 order, window or claim is never interpreted as non-issuance. */
export async function expireUncommittedNativeFoodPickupLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelNativeFoodUnissued?:boolean},intentId:string){
 return expireUncommittedPickup(config,host,intentId,false);
}
export async function expireUncommittedCustomHostedPickupLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelUnissuedCustom?:boolean},intentId:string){
 return expireUncommittedPickup(config,{authenticated:host?.authenticated===true,canCancelNativeFoodUnissued:host?.canCancelUnissuedCustom===true},intentId,true);
}
export async function expireUncommittedNativeFoodDeliveryLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelNativeDeliveryUnissued?:boolean},intentId:string){
 return expireUncommittedPickup(config,{authenticated:host?.authenticated===true,canCancelNativeFoodUnissued:host?.canCancelNativeDeliveryUnissued===true},intentId,false,true);
}
async function expireUncommittedPickup(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelNativeFoodUnissued?:boolean},intentId:string,custom:boolean,delivery=false){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||(delivery?(process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY'):custom?(process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'):(process.env.TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY'))||host?.authenticated!==true||host.canCancelNativeFoodUnissued!==true)throw Error('NATIVE_FOOD_NONISSUANCE_DISABLED');
 const id=validUuid(intentId);
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('M11_LAB_ONLY');
 }
 const c=await config.integrationPool.connect();let lock:string|undefined,admission:string|undefined,destroy=false;
 try{
  const first=await byId(c,id);if(!first)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  if(custom||delivery){
   await c.query('SELECT pg_advisory_lock(hashtextextended($1,965117))',[first.m1_buyer_id]);admission=first.m1_buyer_id;
  }
  lock=first.m1_buyer_id+'|'+first.idempotency_key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const i=await byId(c,id);
  if(!i||!(delivery?/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/:custom?/^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/:/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/).test(i.idempotency_key)||!['started','reserved','expired'].includes(i.state)||i.m1_order_id||i.m8_payment_id||await m1ByKey(config.ordersPool,i.m1_buyer_id,i.idempotency_key))throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  const age=(await c.query<{expired:boolean}>("SELECT greatest(created_at,updated_at)<=clock_timestamp()-interval '5 minutes' AS expired FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1",[id])).rows[0];
  if(i.state!=='expired'&&!age?.expired)throw Error('NATIVE_FOOD_REVIEW_STILL_ACTIVE');
  const hold=await inspectM6StockHold(config.restaurantsPool,id);
  if(hold?.state==='confirmed'||hold?.orderId||(!hold&&i.state==='reserved'))throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  if(hold){
   const scoped=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,i.store_id,i.branch_id]);
   if(scoped.rowCount!==1)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  }
  if(delivery){
   // The original coordinator cannot issue M8 before its M1 commit.
   // Fail closed if an operation receipt, claim, signed evidence, or coupon
   // application exists. Release only the local hold scoped above.
   if((await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.idempotency_receipts WHERE actor_id=$1 AND operation_id=$2',[i.m4_customer_id,id])).rowCount||
      (await c.query('SELECT 1 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
   if(hold&&(await c.query('SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1',[id])).rowCount!==1)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
  }
  await c.query('BEGIN');
  try{
   if(delivery&&(await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[id])).rowCount)await releaseNativeDeliveryPreorderCouponLab(c,i,hold);
   if(custom){
    if((await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.idempotency_receipts WHERE actor_id=$1 AND operation_id=$2',[i.m4_customer_id,id])).rowCount)throw Error('M11_CUSTOM_PREORDER_PAYMENT_CONFLICT');
    type Snapshot=NonNullable<Awaited<ReturnType<ReturnType<typeof createTelegramCustomCheckoutEvidenceLab>['read']>>>['snapshot'];
    const evidenceId=i.idempotency_key.slice('custom-review-'.length);
    const e=(await c.query<{snapshot:Snapshot;expired:boolean}>('SELECT snapshot,expires_at<=clock_timestamp() AS expired FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE id=$1 AND actor_id=$2',[evidenceId,i.m4_customer_id])).rows[0];
    const s=e?.snapshot;
    if(!e?.expired||!s||s.reviewConfirmed!==true||s.fulfillment!=='pickup'||s.storeId!==i.store_id||s.branchId!==i.branch_id||!Array.isArray(s.lines)||!s.lines.length||s.additionalPlatformFundingMinor!=='0')throw Error('M11_CUSTOM_PREORDER_EVIDENCE_REQUIRED');
    const cart=normalizedCart({storeId:s.storeId,branchId:s.branchId,lines:s.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.version}))});
    let coupon:CouponApplication|undefined;
    const app=(await c.query<{hold_id:string;rule_id:string;actor_id:string;evidence_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT * FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[id])).rows[0];
    if(s.coupon){
     const a=s.coupon;
     await c.query('SELECT id FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1 AND store_id=$2 FOR UPDATE',[a.ruleId,i.store_id]);
     const h=(await c.query<{id:string;rule_id:string;checkout_ref:string;operation_id:string}>('SELECT id,rule_id,checkout_ref,operation_id FROM tala_integration_v2.crece_coupon_lab_holds WHERE operation_id=$1',[evidenceId])).rows[0];
     if(!h||h.rule_id!==a.ruleId||h.checkout_ref!==evidenceId||h.operation_id!==evidenceId||app&&(app.hold_id!==h.id||app.rule_id!==a.ruleId||app.actor_id!==i.m4_customer_id||app.evidence_id!==evidenceId||app.original_total_minor!==s.totals.totalMinor||app.discount_minor!==a.discountMinor||app.customer_total_minor!==s.finalTotalMinor||app.platform_net_minor!==s.platformNetMinor))throw Error('M11_CUSTOM_PREORDER_COUPON_CONFLICT');
     if((await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1 AND intent_id<>$2',[h.id,id])).rowCount)throw Error('M11_CUSTOM_PREORDER_COUPON_CONFLICT');
     coupon={holdId:h.id,ruleId:a.ruleId,revision:a.revision,code:a.code,percentBps:a.percentBps,discountMinor:a.discountMinor,originalTotalMinor:s.totals.totalMinor,customerTotalMinor:s.finalTotalMinor,platformNetMinor:s.platformNetMinor};
    }else if(app)throw Error('M11_CUSTOM_PREORDER_COUPON_CONFLICT');
    const frozen:CustomOrderEvidence={evidenceId,storeId:s.storeId,branchId:s.branchId,lines:s.lines.map(l=>({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,schemaDigest:l.schemaDigest,selections:l.selections,labels:l.labels})),...(coupon?{coupon}:{})};
    if(cartDigest(cart,{fulfillment:'pickup'},undefined,frozen,true)!==i.request_hash)throw Error('M11_CUSTOM_PREORDER_EVIDENCE_REQUIRED');
    if(hold&&(hold.lines.length!==s.lines.length||s.lines.some(l=>!hold.lines.some(h=>h.variantId===l.variantId&&h.variantVersion===l.version&&h.quantity===l.quantity&&h.priceMinor===l.baseUnitMinor&&h.name===l.name))))throw Error('M11_CUSTOM_PREORDER_EVIDENCE_REQUIRED');
    if(coupon){
     await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[coupon.holdId,id]);
     if((await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[coupon.holdId])).rows[0]?.operation_id!==id)throw Error('M11_CUSTOM_PREORDER_COUPON_CONFLICT');
    }
   }
   if(hold?.state==='reserved')await releaseM6BranchStock(config.restaurantsPool,id);
   const changed=await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='expired',updated_at=clock_timestamp() WHERE intent_id=$1 AND state IN ('started','reserved','expired') AND m1_order_id IS NULL AND m8_payment_id IS NULL",[id]);
   if(changed.rowCount!==1)throw Error('NATIVE_FOOD_PARTIAL_RECONCILIATION_REQUIRED');
   await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.expired') ON CONFLICT DO NOTHING",[id]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
  return {intentId:id,state:'expired' as const,replayed:i.state==='expired',reservationReleased:hold!==null,paymentConfirmed:false as const,commercialReady:false as const,testOnly:true as const};
 }finally{if(lock)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}if(admission)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,965117))',[admission]);}catch{destroy=true;}c.release(destroy);}
}
/** Local cancellation only: no provider claim, no remote session, and
 * no financial fact. A deliberate host cancellation may precede expiry. */
export async function cancelUnissuedNativeFoodPickupLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelNativeFoodUnissued?:boolean},intentId:string,reason:'expired'|'cancel_before_issue'){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY'||host?.authenticated!==true||host.canCancelNativeFoodUnissued!==true||!['expired','cancel_before_issue'].includes(reason))throw Error('NATIVE_FOOD_NONISSUANCE_DISABLED');
 return cancelUnissuedCheckoutLab(config,intentId,'native_pickup',reason);
}
export async function cancelUnissuedNativeFoodDeliveryLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canCancelNativeDeliveryUnissued?:boolean},intentId:string,reason:'expired'|'cancel_before_issue'){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'||host?.authenticated!==true||host.canCancelNativeDeliveryUnissued!==true||!['expired','cancel_before_issue'].includes(reason))throw Error('NATIVE_FOOD_NONISSUANCE_DISABLED');
 return cancelUnissuedCheckoutLab(config,intentId,'native_delivery',reason);
}
async function cancelUnissuedCheckoutLab(config:StripeTestLabConfig,intentId:string,mode:'custom'|'dine_in'|'native_pickup'|'native_delivery',nativeReason?:'expired'|'cancel_before_issue'){
 const delivery=mode==='native_delivery',native=mode==='native_pickup'||delivery;
 const hostedCustom=mode==='custom'&&nativeReason!==undefined,hostedPickup=native||hostedCustom;
 const id=validUuid(intentId);
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('M11_CUSTOM_UNPAID_DB_ONLY');
 }
 const c=await config.integrationPool.connect();let lock:string|undefined,destroy=false;
 try{
  const first=await byId(c,id);if(!first)throw Error('M11_CUSTOM_UNPAID_NOT_FOUND');
  lock=first.m1_buyer_id+'|'+first.idempotency_key;await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);
  const i=await byId(c,id);
  if(!i||(mode==='custom'?(!(hostedCustom?['started','reserved','order_created','payment_created','expired']:['payment_created','expired']).includes(i.state)||!i.idempotency_key.startsWith('custom-review-')||(!hostedCustom&&(!i.m1_order_id||!i.m8_payment_id))):!['started','reserved','order_created','payment_created','expired'].includes(i.state)))throw Error('M11_CUSTOM_UNPAID_NOT_FOUND');
  let orderId=i.m1_order_id,paymentId=i.m8_payment_id;
  let missingNativeWindow=false,missingWindowExpiry:string|null=null;
  if(native){
   if(!nativeReason||!(delivery?/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/:/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/).test(i.idempotency_key) )throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   const w=(await c.query<{expired:boolean;payment_id:string}>('SELECT expires_at<=clock_timestamp() AS expired,payment_id FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[id])).rows[0];
   if(w&&(!['payment_created','expired'].includes(i.state)||!orderId||!paymentId||w.payment_id!==paymentId))throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   if(!w){
    if(nativeReason!=='expired')throw Error('NATIVE_FOOD_WINDOW_STILL_ACTIVE');
    missingNativeWindow=true;
   }else if(nativeReason==='expired'&&!w.expired)throw Error('NATIVE_FOOD_WINDOW_STILL_ACTIVE');
   if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   if(delivery&&(await c.query('SELECT 1 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1',[id])).rowCount)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   const committed=await m1ByKey(config.ordersPool,i.m1_buyer_id,i.idempotency_key);
   if(!committed||(orderId&&committed.id!==orderId)||(!orderId&&paymentId)||(!paymentId&&['payment_created','expired'].includes(i.state)))throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   orderId=committed.id;
  }
  if(mode==='custom'){
   if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id])).rowCount)throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
   if(hostedCustom){
    const w=(await c.query<{expired:boolean;payment_id:string}>('SELECT expires_at<=clock_timestamp() AS expired,payment_id FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[id])).rows[0];
    if(w&&(!orderId||!paymentId||!['payment_created','expired'].includes(i.state)||w.payment_id!==paymentId||nativeReason==='expired'&&!w.expired))throw Error('M11_CUSTOM_HOSTED_WINDOW_STILL_ACTIVE');
    if(!w){if(nativeReason!=='expired')throw Error('M11_CUSTOM_HOSTED_WINDOW_STILL_ACTIVE');missingNativeWindow=true;
     const committed=await m1ByKey(config.ordersPool,i.m1_buyer_id,i.idempotency_key);
     if(!committed||(orderId&&orderId!==committed.id)||(!orderId&&paymentId)||(!paymentId&&['payment_created','expired'].includes(i.state)))throw Error('M11_CUSTOM_UNPAID_NOT_FOUND');
     orderId=committed.id;
    }
   }
  }
  let dineInSessionId:string|undefined;
  if(mode==='dine_in'){
   const b=(await c.query<{session_id:string;table_id:string;customer_id:string;store_id:string;branch_id:string;expected_total_minor:string;expired:boolean}>('SELECT b.session_id,s.table_id,b.customer_id,b.store_id,b.branch_id,b.expected_total_minor::text,b.review_expires_at<=clock_timestamp() AS expired FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id WHERE b.intent_id=$1',[id])).rows[0];
   if(!b||b.customer_id!==i.m4_customer_id||b.store_id!==i.store_id||b.branch_id!==i.branch_id)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
   if(!b.expired)throw new IntegrationError('DINE_IN_REVIEW_STILL_ACTIVE');
   // A fixed window is still local. A claim (even without a returned
   // session) is evidence of possible remote issuance and blocks compensation.
   if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[id])).rowCount)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   // An M1 commit may precede its M11 pointer. Recover by the canonical
   // buyer/key, never create a new order to compensate an expired review.
   const committed=await m1ByKey(config.ordersPool,i.m1_buyer_id,i.idempotency_key);
   if(!committed||(orderId&&orderId!==committed.id)||(!orderId&&paymentId)||(!paymentId&&['payment_created','expired'].includes(i.state)))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   orderId=committed.id;
   const context=await config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3 AND fulfillment=\'dine_in\' AND dine_in_store_id=$4 AND dine_in_branch_id=$5 AND dine_in_table_id=$6 AND dine_in_session_id=$7 AND total_minor=$8',[orderId,i.m1_buyer_id,i.idempotency_key,b.store_id,b.branch_id,b.table_id,b.session_id,b.expected_total_minor]);
   if(context.rowCount!==1)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
   dineInSessionId=b.session_id;
  }
  const o=(await config.ordersPool.query<{id:string;restaurant_id:string;buyer_id:string;status:string;payment_status:string;payment_method:string;fulfillment:string;total_minor:string;price_snapshot:Record<string,unknown>;delivery_address:string|null}>('SELECT id,restaurant_id,buyer_id,status,payment_status,payment_method,fulfillment,total_minor::text,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1',[orderId])).rows[0];
  if(!o||o.buyer_id!==i.m1_buyer_id||o.payment_method!=='stripe'||o.fulfillment!==(mode==='dine_in'?'dine_in':delivery?'delivery':'pickup')||(mode==='custom'&&o.price_snapshot.customizationEvidenceId!==i.idempotency_key.slice('custom-review-'.length))||!((o.status==='awaiting_payment'&&o.payment_status==='pending')||(o.status==='cancelled'&&o.payment_status==='failed')))throw Error('M11_CUSTOM_UNPAID_ORDER_INVALID');
  const deliveryCoupon=delivery&&o.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
  const coupon=mode==='custom'&&o.price_snapshot.policyVersion===COUPON_ORDER_POLICY?await checkCouponApplicationLab(c,{...i,m1_order_id:o.id},o):deliveryCoupon?requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,'delivery'):null;
  const configured=mode==='dine_in'&&i.idempotency_key.startsWith('configured-review-');
  if(configured&&process.env.TALA_DINE_IN_CONFIGURED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_CANCEL_ONLY')throw new IntegrationError('DINE_IN_CONFIGURED_CANCEL_DISABLED');
  if(mode==='dine_in'&&!configured)requireApprovedDineInSnapshot(o.price_snapshot,o.total_minor);
  else if(!coupon&&(native||mode==='custom'))requireApprovedV4Snapshot(o.price_snapshot,delivery?'delivery':'pickup',o.total_minor);
  else if(coupon&&(await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[coupon.application.holdId])).rowCount)throw Error('M11_CUSTOM_UNPAID_ALREADY_CONSUMED');
  await assertStoredM1OrderLines(config.ordersPool,o.id,o.price_snapshot);
  const hold=await inspectM6StockHold(config.restaurantsPool,id);
  if(!hold||hold.state==='confirmed'||(hold.state==='released'&&o.status!=='cancelled'))throw Error('M11_CUSTOM_UNPAID_HOLD_INVALID');
  if(hostedCustom){
   if(hold.orderId!==null)throw Error('M11_CUSTOM_UNPAID_HOLD_INVALID');
   await verifyBoundCustomPickupLab(c,config.restaurantsPool,{...i,m1_order_id:o.id},o,hold);
   if(await hasStripeTestRefundFence(config.ordersPool,o.id))throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
  }
  if(missingNativeWindow){
   const expires=Date.parse(hold.expiresAt);
   if(!Number.isFinite(expires)||expires>Date.now())throw Error('NATIVE_FOOD_HOLD_STILL_ACTIVE');
   missingWindowExpiry=hold.expiresAt;
  }
  if(mode==='dine_in'||native){
   const scoped=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,i.store_id,i.branch_id]);
   if(scoped.rowCount!==1||hold.orderId!==null)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   const mapped=await mapping(c,{storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))});
   const configuredEvidence=configured?await verifyBoundConfiguredOrderLab(c,i,o,hold):null;
   const deliveryEvidence=delivery&&o.price_snapshot.customizationEvidenceId!==undefined?await verifyBoundNativeCustomDeliveryLab(c,config.restaurantsPool,i,o,hold,deliveryCoupon?'nonissuance':false):null;
   if(deliveryCoupon&&!deliveryEvidence?.custom.coupon)throw Error('NATIVE_DELIVERY_COUPON_NONISSUANCE_CONFLICT');
   const frozen=configuredEvidence?.plan.baseLines??deliveryEvidence?.baseLines??o.price_snapshot.lines as FrozenOfferLine[];
   if(mapped.restaurantId!==o.restaurant_id||frozen.length!==hold.lines.length||mapped.links.some(link=>{
    const h=hold.lines.find(l=>l.variantId===link.variantId),f=frozen.find(l=>l.productId===link.productId);
    return !h||!f||h.quantity!==f.quantity||h.priceMinor!==f.unitMinor||h.name!==f.name||Boolean(configuredEvidence&&!configuredEvidence.plan.variantRefs.some(r=>r.variantId===link.variantId&&r.productId===link.productId));
   }))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   if(await hasStripeTestRefundFence(config.ordersPool,o.id))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   if(delivery){
    const pricing=normalizeDeliveryPricing(o.price_snapshot.deliveryPricing as DeliveryPricingEvidence|undefined,'delivery');
    if(!pricing||typeof o.delivery_address!=='string'||!o.delivery_address.startsWith('Destino ficticio ')||o.price_snapshot.tipMinor!==(pricing.tipMinor??'0')||(await c.query('SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1',[id])).rowCount!==1||cartDigest(normalizedCart({storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))}),{fulfillment:'delivery',deliveryAddress:o.delivery_address},pricing,deliveryEvidence?.custom,Boolean(deliveryEvidence))!==i.request_hash)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   }
   if(!delivery&&missingNativeWindow&&cartDigest(normalizedCart({storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))}),{fulfillment:'pickup'})!==i.request_hash)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   // Repair missing references only after verifying the frozen order, hold,
   // identity and amount. Use the same M8 creation key as checkout so a
   // committed-but-unlinked local payment is returned, not duplicated.
   if(!paymentId){
    if(o.status!=='awaiting_payment'||o.payment_status!=='pending'||hold.state!=='reserved')throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(!native)await update(c,id,'order_created',o.id);
    const pending=await createM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canCreatePayments:true},{operationId:id,orderRef:o.id,customerRef:i.m4_customer_id,amountCents:Number(o.total_minor),currency:'MXN'});
    paymentId=pending.id;
    // Do not advance an unexpected provider/terminal state.
    if(pending.state!=='pending')throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(!native)await update(c,id,'payment_created',o.id,paymentId);
   }
  }
  if(missingNativeWindow&&hostedCustom){
   const evidence=await verifiedCustomHostedEvidence(c,config,i,o,hold,o.status==='cancelled');
   const cart=normalizedCart({storeId:i.store_id,branchId:i.branch_id,lines:hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion}))});
   if(cartDigest(cart,{fulfillment:'pickup'},undefined,evidence,true)!==i.request_hash)throw Error('M11_CUSTOM_COMMITTED_EVIDENCE_REQUIRED');
   if(!paymentId){
    if(o.status!=='awaiting_payment'||o.payment_status!=='pending'||hold.state!=='reserved')throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
    const pending=await createM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canCreatePayments:true},{operationId:id,orderRef:o.id,customerRef:i.m4_customer_id,amountCents:Number(o.total_minor),currency:'MXN'});
    if(pending.state!=='pending')throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
    paymentId=pending.id;
   }
  }
  if(!paymentId)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  if(missingNativeWindow&&hostedPickup){
   // Reuse the original M8 operation and its local method reservation. A crash
   // before the method write must not strand stock. Never contact Stripe.
   const canonical=await createM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canCreatePayments:true},{operationId:id,orderRef:o.id,customerRef:i.m4_customer_id,amountCents:Number(o.total_minor),currency:'MXN'});
   if(canonical.id!==paymentId||!['pending','canceled'].includes(canonical.state))throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   const method=(await config.paymentsPool.query<{method:string}>('SELECT method FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1',[paymentId])).rows[0];
   if(!method){
    if(canonical.state!=='pending'||(await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.verified_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[paymentId])).rowCount)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
    await reserveHostedCheckoutMethodLab(config.paymentsPool,{paymentId,orderId:o.id,customerId:i.m4_customer_id,totalMinor:o.total_minor});
   }else if(method.method!=='hosted_checkout')throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   if(i.state!=='payment_created'&&i.state!=='expired'||!i.m1_order_id||!i.m8_payment_id){
    if(canonical.state!=='pending')throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
    if(!i.m1_order_id)await update(c,id,'order_created',o.id);
    await update(c,id,'payment_created',o.id,paymentId);
   }
  }
  const m=await config.paymentsPool.connect();
  try{
   await m.query('BEGIN');await m.query("SET LOCAL lock_timeout='3000ms'");
   const p=(await m.query<{provider:string;provider_ref:string|null;state:string;order_ref:string;customer_ref:string;currency:string;amount_cents:string}>('SELECT provider,provider_ref,state,order_ref,customer_ref,currency,amount_cents::text FROM tala_payments_v2.payments WHERE id=$1 FOR UPDATE',[paymentId])).rows[0];
   if(!p||p.provider!=='simulated_lab'||p.provider_ref!==null||!['pending','canceled'].includes(p.state)||p.order_ref!==o.id||p.customer_ref!==i.m4_customer_id||p.currency!=='MXN'||p.amount_cents!==o.total_minor)throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
   // M8 freezes hosted-method reservations until durable terminal evidence.
   // Never bypass that trigger or fabricate an expired provider session.
   const method=(await m.query<{method:string}>('SELECT method FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1',[paymentId])).rows[0];
   const localHosted=(mode==='dine_in'||hostedPickup)&&method?.method==='hosted_checkout';
   if(hostedPickup&&!localHosted)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');
   if(method&&!localHosted)throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
   if(localHosted&&!hostedPickup&&process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY')throw new IntegrationError('DINE_IN_HOSTED_TERMINAL_EVIDENCE_REQUIRED');
   if((await m.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1',[paymentId])).rowCount)throw Error('M11_CUSTOM_UNPAID_PROVIDER_UNCERTAIN');
   if((mode==='dine_in'||hostedPickup)&&(await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[id])).rowCount)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   if((mode==='dine_in'||hostedPickup)&&(await m.query('SELECT 1 FROM tala_payments_v2.verified_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1',[paymentId])).rowCount)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   if(localHosted){
    // M11 decision commits first. Its trigger excludes any provider claim.
    // A crash after this commit is safe: replay the same immutable decision.
    const fenceTable=hostedPickup?'tala_integration_v2.native_food_pickup_nonissuance':'tala_integration_v2.dine_in_hosted_nonissuance';
    let fence=(await c.query<{order_id:string;payment_id:string;reason?:string;hold_expires_at?:Date|null}>(`SELECT order_id,payment_id${hostedPickup?',reason,hold_expires_at':''} FROM ${fenceTable} WHERE intent_id=$1`,[id])).rows[0];
    if(!fence){
     if(p.state!=='pending')throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
     if(hostedPickup)await c.query(`INSERT INTO ${fenceTable}(intent_id,order_id,payment_id,reason,hold_expires_at) VALUES($1,$2,$3,$4,$5)`,[id,o.id,paymentId,nativeReason,missingWindowExpiry]);
     else await c.query(`INSERT INTO ${fenceTable}(intent_id,order_id,payment_id) VALUES($1,$2,$3)`,[id,o.id,paymentId]);
     fence=(await c.query<{order_id:string;payment_id:string;reason?:string;hold_expires_at?:Date|null}>(`SELECT order_id,payment_id${hostedPickup?',reason,hold_expires_at':''} FROM ${fenceTable} WHERE intent_id=$1`,[id])).rows[0];
    }
    if(fence?.order_id!==o.id||fence.payment_id!==paymentId||(hostedPickup&&(fence.reason!==nativeReason||(fence.hold_expires_at?.getTime()??null)!==(missingWindowExpiry===null?null:Date.parse(missingWindowExpiry)))))throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    let evidence=(await m.query<{intent_id:string;order_id:string}>('SELECT intent_id,order_id FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[paymentId])).rows[0];
    if(!evidence){
     if(p.state!=='pending')throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
     await m.query('INSERT INTO tala_payments_v2.hosted_test_nonissuance(payment_id,intent_id,order_id) VALUES($1,$2,$3)',[paymentId,id,o.id]);
     evidence=(await m.query<{intent_id:string;order_id:string}>('SELECT intent_id,order_id FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[paymentId])).rows[0];
    }
    if(evidence?.intent_id!==id||evidence.order_id!==o.id)throw new IntegrationError('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   }
   if(p.state==='pending')await m.query("UPDATE tala_payments_v2.payments SET state='canceled',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[paymentId]);
   await m.query('COMMIT');
  }catch(e){await m.query('ROLLBACK').catch(()=>{});throw e;}finally{m.release();}
  const proof={orderId:o.id,paymentId,buyerId:i.m1_buyer_id,totalMinor:o.total_minor,intentId:id};
  const result=mode==='dine_in'?await cancelUnissuedDineInLabOrder(config.ordersPool,{...proof,sessionId:dineInSessionId!}):delivery?await cancelUnissuedNativeFoodDeliveryLabOrder(config.ordersPool,proof):native?await cancelUnissuedNativeFoodPickupLabOrder(config.ordersPool,proof):await cancelUnissuedCustomLabOrder(config.ordersPool,proof);
  await releaseM6BranchStock(config.restaurantsPool,id);
  await c.query('BEGIN');
  try{
   if(coupon){const a=coupon.application;
    await c.query('SELECT id FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1 FOR UPDATE',[a.ruleId]);
    await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[a.holdId,id]);
    if((await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.holdId])).rows[0]?.operation_id!==id)throw Error('M11_CRECE_COUPON_RELEASE_CONFLICT');
   }
   await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='expired',updated_at=clock_timestamp() WHERE intent_id=$1",[id]);
   await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.expired') ON CONFLICT DO NOTHING",[id]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
  return {orderId:o.id,status:'cancelled' as const,replayed:result.replayed,inventoryRestored:true as const,couponCapacityRestored:Boolean(coupon),paymentConfirmed:false as const,commercialReady:false as const,testOnly:true as const};
 }finally{if(lock)try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}c.release(destroy);}
}
