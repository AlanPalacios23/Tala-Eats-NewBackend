/** TEMPORARY M1 TEST-only Stripe checkout extension, NOT part of original M1.
 * A M1-owned createStripeOrder port is a prerequisite before production.
 * Never call from a public endpoint. No Stripe SDK/network or real charges.
 */
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {normalizeDeliveryPricing,quoteWithDeliveryPricing,type DeliveryPricingEvidence} from '../adapters/delivery-tariff-lab.js';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {validateCart} from '../../../src/modules/orders/checkout.ts';
import {readModifierGroups,schemaDigest,priceModifiers,type ModifierSelection} from '../../../src/modules/whatsapp/modifiers.ts';
import {verifyConfiguredDineInMoney} from '../src/policy-v3.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {canonicalConfiguredEvidence,priceConfiguredOrderLines,type DineInConfigurationEvidence} from './dine-in-configured-lines.js';
import {buildCouponOrderSnapshot,COUPON_ORDER_POLICY,type CouponApplication} from '../src/crece-coupon-order-policy.js';

export type FrozenOfferLine={
 productId:string,name:string,unitMinor:string,quantity:number
};
export type CustomOrderLine={productId:string;variantId:string;baseUnitMinor:string;unitMinor:string;schemaDigest:string;selections:ModifierSelection[];labels:string[]};
export type CustomOrderEvidence={evidenceId:string;storeId:string;branchId:string;lines:CustomOrderLine[];coupon?:CouponApplication};
export type DineInVariantRef={productId:string;variantId:string};
export type DineInOrderContext={storeId:string;branchId:string;tableId:string;sessionId:string};
export type StripeLabOrderInput={
 restaurantId:string,lines:FrozenOfferLine[],idempotencyKey:string,
 fulfillment?:'pickup'|'delivery'|'dine_in',deliveryAddress?:string,deliveryPricing?:DeliveryPricingEvidence,customization?:CustomOrderEvidence,dineInContext?:DineInOrderContext,dineInVariantRefs?:DineInVariantRef[],dineInConfigured?:DineInConfigurationEvidence
};
const guard=()=>{
 if(process.env.NODE_ENV==='production')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
};
function canonical(input:StripeLabOrderInput){
 const restaurantId=validUuid(input.restaurantId);
 if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>50||
   typeof input.idempotencyKey!=='string'||
   !/^[a-zA-Z0-9_.:-]{16,128}$/.test(input.idempotencyKey))
  throw new IntegrationError('M11_STRIPE_ORDER_INPUT_INVALID');
 const seen=new Set<string>();
 const lines=input.lines.map(l=>{
  const productId=validUuid(l.productId);
  if(seen.has(productId)||typeof l.name!=='string'||
    l.name.length<2||l.name.length>180||
    !/^[1-9][0-9]{0,8}$/.test(l.unitMinor)||
    !Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>100)
   throw new IntegrationError('M11_STRIPE_ORDER_INPUT_INVALID');
  seen.add(productId);
  return {productId,name:l.name,unitMinor:l.unitMinor,quantity:l.quantity};
 });
 const fulfillment=input.fulfillment??'pickup';
 const deliveryAddress=input.deliveryAddress?.trim();
 let dineInContext:DineInOrderContext|undefined;
 if(fulfillment==='dine_in'){
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_M1_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY')throw new IntegrationError('DINE_IN_M1_DISABLED');
  if(!input.dineInContext||input.deliveryAddress!==undefined||input.deliveryPricing!==undefined||input.customization!==undefined)throw new IntegrationError('DINE_IN_M1_CONTEXT_INVALID');
  dineInContext={storeId:validUuid(input.dineInContext.storeId),branchId:validUuid(input.dineInContext.branchId),tableId:validUuid(input.dineInContext.tableId),sessionId:validUuid(input.dineInContext.sessionId)};
 }else{
  if(input.dineInContext!==undefined||input.dineInVariantRefs!==undefined||input.dineInConfigured!==undefined)throw new IntegrationError('DINE_IN_M1_CONTEXT_INVALID');
  validateCart({restaurantId,fulfillment,...(deliveryAddress===undefined?{}:{deliveryAddress}),
   lines:lines.map(x=>({productId:x.productId,quantity:x.quantity}))});
 }
 const deliveryPricing=fulfillment==='dine_in'?undefined:normalizeDeliveryPricing(input.deliveryPricing,fulfillment);
 const custom=input.customization;
 if(custom){
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY'||fulfillment!=='pickup'||!Array.isArray(custom.lines)||custom.lines.length!==lines.length)throw Error('M11_CUSTOM_ORDER_DISABLED');
  validUuid(custom.evidenceId);validUuid(custom.storeId);validUuid(custom.branchId);
  if(custom.coupon&&process.env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY')throw Error('M11_CUSTOM_ORDER_COUPON_DISABLED');
  for(const l of lines){const matches=custom.lines.filter(x=>x.productId===l.productId),x=matches[0];if(matches.length!==1||!x||!Array.isArray(x.selections)||!Array.isArray(x.labels)||x.baseUnitMinor!==l.unitMinor||!(/^[1-9][0-9]{0,8}$/.test(x.unitMinor))||!(/^[a-f0-9]{64}$/.test(x.schemaDigest)))throw Error('M11_CUSTOM_ORDER_INVALID');validUuid(x.variantId);}
 }
 const refs=input.dineInVariantRefs;
 let dineInVariantRefs:DineInVariantRef[]|undefined;
 if(refs!==undefined){
  if(!dineInContext||!Array.isArray(refs)||refs.length!==lines.length)throw new IntegrationError('DINE_IN_M1_VARIANT_REFS_REQUIRED');
  dineInVariantRefs=refs.map(r=>({productId:validUuid(r.productId),variantId:validUuid(r.variantId)}));
  if(new Set(dineInVariantRefs.map(r=>r.variantId)).size!==lines.length||new Set(dineInVariantRefs.map(r=>r.productId)).size!==lines.length||!lines.every(l=>dineInVariantRefs!.some(r=>r.productId===l.productId)))throw new IntegrationError('DINE_IN_M1_VARIANT_REFS_REQUIRED');
 }
 const dineInConfigured=input.dineInConfigured===undefined?undefined:canonicalConfiguredEvidence(input.dineInConfigured,lines,dineInVariantRefs??[]);
 if(dineInConfigured&&(!dineInContext||!dineInVariantRefs))throw new IntegrationError('DINE_IN_M1_CONTEXT_INVALID');
 return {restaurantId,lines,idempotencyKey:input.idempotencyKey,fulfillment,deliveryAddress,deliveryPricing,customization:custom,dineInContext,dineInVariantRefs,dineInConfigured};
}
const hashInput=(input:ReturnType<typeof canonical>)=>createHash('sha256')
 .update(JSON.stringify({restaurantId:input.restaurantId,
  fulfillment:input.fulfillment,paymentMethod:'stripe',lines:[...input.lines]
  .sort((a,b)=>a.productId.localeCompare(b.productId)),...(input.fulfillment==='delivery'?{deliveryAddress:input.deliveryAddress}:{}),...(input.deliveryPricing?{deliveryPricing:input.deliveryPricing}:{}),...(input.customization?{customization:input.customization}:{}),...(input.dineInContext?{dineInContext:input.dineInContext}:{}),...(input.dineInConfigured?{dineInConfigured:input.dineInConfigured,dineInVariantRefs:[...input.dineInVariantRefs!].sort((a,b)=>a.productId.localeCompare(b.productId))}:{})})).digest('hex');
async function gated(c:{query:Pool['query']}){
 guard();
 const db=await c.query<{name:string}>('SELECT current_database() AS name');
 if(db.rows[0]?.name!=='tala_core_v2_test')
  throw new IntegrationError('M11_M1_LAB_ONLY');
}
/** Stock, lines, snapshot and outbox share the M1 transaction.
 * Expected amounts are cross-checked against LOCKED M1 catalog rows.
 */
export async function createLabM1StripeAwaitingPayment(pool:Pool,buyerId:string,
 raw:StripeLabOrderInput){
 guard();
 const buyer=validUuid(buyerId),input=canonical(raw),
  requestHash=hashInput(input);
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await gated(c);
  if(input.dineInContext){const local=(await c.query<{local:boolean}>("SELECT inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];if(local?.local!==true)throw new IntegrationError('M11_M1_LAB_ONLY');}
  const customer=await c.query(
   'SELECT 1 FROM tala_core_v2.accounts '+
   "WHERE id=$1::uuid AND role='customer' AND is_active=true FOR UPDATE",
   [buyer]);
  if(!customer.rowCount)
   throw new IntegrationError('M11_M1_BUYER_FORBIDDEN');
  const existing=await c.query<{id:string,request_hash:string,
   status:string,payment_method:string,total_minor:string}>(
   'SELECT id,request_hash,status,payment_method,total_minor::text '+
   'FROM tala_core_v2.orders WHERE buyer_id=$1::uuid '+
   'AND idempotency_key=$2 FOR UPDATE',[buyer,input.idempotencyKey]);
  if(existing.rows[0]){
   const old=existing.rows[0];
   if(old.request_hash!==requestHash||old.payment_method!=='stripe')
    throw new IntegrationError('M11_STRIPE_ORDER_IDEMPOTENCY_CONFLICT');
   await c.query('COMMIT');
   return Object.freeze({orderId:old.id,totalMinor:old.total_minor,
    status:old.status,paymentMethod:'stripe' as const,replayed:true});
  }
  const store=await c.query<{is_open:boolean}>(
   'SELECT is_open FROM tala_core_v2.restaurants WHERE id=$1::uuid FOR SHARE',
   [input.restaurantId]);
  if(!store.rows[0]?.is_open)
   throw new IntegrationError('M11_M1_RESTAURANT_UNAVAILABLE');
  const products=await c.query<{id:string,name:string,
   price_minor:string,stock:number,is_available:boolean}>(
   'SELECT id,name,price_minor::text,stock,is_available '+
   'FROM tala_core_v2.catalog_products '+
   'WHERE restaurant_id=$1::uuid AND id=ANY($2::uuid[]) '+
   'ORDER BY id FOR UPDATE',
   [input.restaurantId,input.lines.map(x=>x.productId)]);
  if(products.rows.length!==input.lines.length)
   throw new IntegrationError('M11_M1_PRODUCT_UNAVAILABLE');
  const lookup=new Map(products.rows.map(x=>[x.id,x]));
  for(const line of input.lines){
   const p=lookup.get(line.productId);
   if(!p||!p.is_available||p.name!==line.name||
      p.price_minor!==line.unitMinor||p.stock<line.quantity)
    throw new IntegrationError('M11_M1_OFFER_CHANGED');
  }
  // Serialize modifier definitions against merchant updates, including absent rows.
  // Only this explicitly approved LAB path touches the retained schema.
  if(input.customization||input.dineInContext)await c.query('LOCK TABLE tala_whatsapp_v2.food_modifier_schemas IN SHARE MODE');
  // The M11 mapping is supplied by the bound checkout, not the customer.
  // Lock even absent definitions until the new order transaction commits.
  // An already committed order remains replayable with its original snapshot.
  if(input.dineInContext){
   if(!input.dineInVariantRefs)throw new IntegrationError('DINE_IN_M1_VARIANT_REFS_REQUIRED');
   if(!input.dineInConfigured)for(const ref of input.dineInVariantRefs){
    const groups=await readModifierGroups(c,{storeId:input.dineInContext.storeId,branchId:input.dineInContext.branchId,variantId:ref.variantId});
    if(groups.length)throw new IntegrationError('DINE_IN_MODIFIER_CHECKOUT_NOT_SUPPORTED');
   }
  }
  const priced=[];
  if(input.dineInConfigured)priced.push(...await priceConfiguredOrderLines(c,input.dineInContext!,input.lines,input.dineInVariantRefs!,input.dineInConfigured));
  else for(const l of input.lines){
   const custom=input.customization?.lines.find(x=>x.productId===l.productId);
   if(!custom){priced.push({...l});continue;}
   const groups=await readModifierGroups(c,{storeId:input.customization!.storeId,branchId:input.customization!.branchId,variantId:custom.variantId});
   if(schemaDigest(groups)!==custom.schemaDigest)throw Error('M11_CUSTOM_ORDER_SCHEMA_CHANGED');
   const p=priceModifiers(groups,{schemaDigest:custom.schemaDigest,selections:custom.selections});
   if(!p.valid||String(BigInt(l.unitMinor)+p.extraMinor)!==custom.unitMinor||JSON.stringify(p.labels)!==JSON.stringify(custom.labels))throw Error('M11_CUSTOM_ORDER_PRICE_CHANGED');
   priced.push({...l,unitMinor:custom.unitMinor,baseUnitMinor:l.unitMinor,extraUnitMinor:String(p.extraMinor),modifierSchemaDigest:custom.schemaDigest,modifierSelections:custom.selections,modifierLabels:p.labels});
  }
  const quoteLines=priced.map(x=>({unitMinor:BigInt(x.unitMinor),quantity:x.quantity}));
  const quote=input.fulfillment==='dine_in'?quoteOrder({lines:quoteLines,fulfillment:'dine_in',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}):quoteWithDeliveryPricing(quoteLines,input.fulfillment,input.deliveryPricing);
  if(input.dineInConfigured&&String(quote.totalMinor)!==input.dineInConfigured.expectedTotalMinor)throw new IntegrationError('DINE_IN_CONFIGURED_M1_PRICE_CHANGED');
  if(quote.totalMinor>100_000_000n)
   throw new IntegrationError('M11_STRIPE_AMOUNT_TOO_LARGE');
  const money=(n:bigint)=>n.toString();
  const baseSnapshot={
   currency:'MXN',policyVersion:quote.policyVersion,
   fulfillment:input.fulfillment,itemsMinor:money(quote.itemsMinor),
   merchantCommissionMinor:money(quote.merchantCommissionMinor),
   merchantPayableMinor:money(quote.merchantPayableMinor),
   serviceFeeMinor:money(quote.serviceFeeMinor),
   deliveryFeeMinor:money(quote.deliveryFeeMinor),
   driverPayableMinor:money(quote.driverPayableMinor),
   tipMinor:money(quote.tipMinor),totalMinor:money(quote.totalMinor),
   platformGrossMinor:money(quote.platformGrossMinor),
   lines:priced,...(input.dineInConfigured?{dineInConfiguredReview:{reviewId:input.dineInConfigured.reviewId,draftDigest:input.dineInConfigured.draftDigest,expectedTotalMinor:input.dineInConfigured.expectedTotalMinor}}:{}),...(input.customization?{customizationEvidenceId:input.customization.evidenceId}:{}),...(input.deliveryPricing?{deliveryPricing:input.deliveryPricing}:{})
  };
  const snapshot=input.customization?.coupon?buildCouponOrderSnapshot(baseSnapshot,input.customization.coupon):baseSnapshot;
  const totalMinor=input.customization?.coupon?.customerTotalMinor??money(quote.totalMinor);
  const policyVersion=input.customization?.coupon?COUPON_ORDER_POLICY:quote.policyVersion;
  for(const line of input.lines){
   const result=await c.query(
    'UPDATE tala_core_v2.catalog_products SET stock=stock-$2,'+
    'updated_at=now() WHERE id=$1::uuid AND stock>=$2',
    [line.productId,line.quantity]);
   if(result.rowCount!==1)
    throw new IntegrationError('M11_M1_OFFER_CHANGED');
  }
  const inserted=await c.query<{id:string}>(
   'INSERT INTO tala_core_v2.orders ('+
   'buyer_id,restaurant_id,fulfillment,status,payment_method,'+
   'payment_status,total_minor,pricing_policy_version,price_snapshot,'+
   'idempotency_key,request_hash,delivery_address'+(input.dineInContext?',dine_in_store_id,dine_in_branch_id,dine_in_table_id,dine_in_session_id':'')+') VALUES ('+
   "$1::uuid,$2::uuid,$8,'awaiting_payment','stripe','pending',"+
   '$3,$4,$5::jsonb,$6,$7,$9'+(input.dineInContext?',$10,$11,$12,$13':'')+') RETURNING id',
   [buyer,input.restaurantId,totalMinor,
    policyVersion,JSON.stringify(snapshot),input.idempotencyKey,
    requestHash,input.fulfillment,input.fulfillment==='delivery'?input.deliveryAddress:null,...(input.dineInContext?[input.dineInContext.storeId,input.dineInContext.branchId,input.dineInContext.tableId,input.dineInContext.sessionId]:[])]);
  const orderId=inserted.rows[0]!.id;
  for(const [i,line] of priced.entries()){
   await c.query(
    'INSERT INTO tala_core_v2.order_lines '+
    '(order_id,line_number,product_id,product_name_snapshot,'+
    'unit_minor,quantity) VALUES($1::uuid,$2,$3::uuid,$4,$5,$6)',
    [orderId,i+1,line.productId,line.name,line.unitMinor,line.quantity]);
  }
  const eventKey=createHash('sha256')
   .update('order.awaiting_payment|'+orderId).digest('hex');
  await c.query(
   'INSERT INTO tala_core_v2.order_events '+
   '(order_id,event_key,previous_status,new_status,actor_role,data) '+
   "VALUES($1::uuid,$2,NULL,'awaiting_payment','system','{}'::jsonb)",
   [orderId,eventKey]);
  await c.query(
   'INSERT INTO tala_core_v2.outbox '+
   '(aggregate_id,event_key,event_type,payload) '+
   "VALUES($1::uuid,$2,'order.awaiting_payment',$3::jsonb)",
   [orderId,eventKey,JSON.stringify({orderId,
    status:'awaiting_payment',method:'stripe_test_lab'})]);
  await c.query('COMMIT');
  return Object.freeze({orderId,totalMinor,
   status:'awaiting_payment' as const,paymentMethod:'stripe' as const,
   replayed:false});
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;
 }finally{c.release();}
}

/** INTERNAL ONLY: caller must first verify M8 stripe_test_facts against a
 * signed TEST webhook; this function is deliberately NOT an HTTP handler.
 * Future M1 implementation must accept an authenticated internal port.
 */
export async function commitVerifiedLabStripePayment(pool:Pool,proof:{
 orderId:string,paymentId:string,amountCents:number,
 source:'stripe_test_verified_in_m8_lab',dineInContext?:DineInOrderContext,configuredReview?:{reviewId:string;draftDigest:string;expectedTotalMinor:string}
}){
 guard();
 const orderId=validUuid(proof.orderId),paymentId=validUuid(proof.paymentId);
 if(proof.source!=='stripe_test_verified_in_m8_lab'||
    !Number.isSafeInteger(proof.amountCents)||
    proof.amountCents<1||proof.amountCents>100_000_000)
  throw new IntegrationError('M11_UNTRUSTED_PAYMENT_PROOF');
 const eventKey=createHash('sha256')
  .update('m11-stripe-test-paid|'+orderId+'|'+paymentId).digest('hex');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await gated(c);
  const r=await c.query<{id:string,status:string,payment_status:string,
   payment_method:string,total_minor:string,version:string,fulfillment:string,price_snapshot:Record<string,unknown>}>(
   'SELECT id,status,payment_status,payment_method,total_minor::text,version::text,fulfillment,price_snapshot '+
   'FROM tala_core_v2.orders WHERE id=$1::uuid FOR UPDATE',[orderId]);
  const order=r.rows[0];
  if(order?.price_snapshot?.dineInConfiguredReview!==undefined){
   if(process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY'||!proof.configuredReview||!proof.dineInContext)throw new IntegrationError('DINE_IN_CONFIGURED_SETTLEMENT_DISABLED');
   const marker=order.price_snapshot.dineInConfiguredReview as Record<string,unknown>;
   if(marker.reviewId!==validUuid(proof.configuredReview.reviewId)||marker.draftDigest!==proof.configuredReview.draftDigest||marker.expectedTotalMinor!==proof.configuredReview.expectedTotalMinor||marker.expectedTotalMinor!==order.total_minor)throw new IntegrationError('DINE_IN_CONFIGURED_ORDER_EVIDENCE_MISMATCH');
   verifyConfiguredDineInMoney(order.price_snapshot,order.total_minor);
  }else if(proof.configuredReview)throw new IntegrationError('DINE_IN_CONFIGURED_ORDER_EVIDENCE_MISMATCH');
  // Internal M11 port only: M8 FundsConfirmed and M6 confirmation must precede this commit.
  if(order?.fulfillment==='dine_in'){
   if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'||!proof.dineInContext)throw new IntegrationError('DINE_IN_PAYMENT_RECONCILIATION_DISABLED');
   const d=proof.dineInContext;
   const binding=await c.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5 AND inet_server_addr()=inet '127.0.0.1'",[orderId,validUuid(d.storeId),validUuid(d.branchId),validUuid(d.tableId),validUuid(d.sessionId)]);
   if(binding.rowCount!==1)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
  }else if(proof.dineInContext!==undefined)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');
  if(!order||order.payment_method!=='stripe'||
     order.total_minor!==String(proof.amountCents))
   throw new IntegrationError('M11_STRIPE_PAYMENT_ORDER_MISMATCH');
  const original=await c.query<{event_key:string}>(
   'SELECT event_key FROM tala_core_v2.order_events '+
   'WHERE order_id=$1::uuid AND event_key=$2',[orderId,eventKey]);
  if(original.rowCount){
   if(order.status!=='received'&&order.status!=='confirmed'&&
      order.status!=='preparing'&&order.status!=='ready'&&
      order.status!=='delivered')
    throw new IntegrationError('M11_PAYMENT_REPLAY_STATE_INVALID');
   if(order.payment_status!=='paid')
    throw new IntegrationError('M11_PAYMENT_REPLAY_STATE_INVALID');
   await c.query('COMMIT');
   return Object.freeze({orderId,paymentId,verified:true as const,
    replayed:true as const,paymentStatus:'paid' as const});
  }
  if(order.status!=='awaiting_payment'||order.payment_status!=='pending')
   throw new IntegrationError('M11_STRIPE_PAYMENT_STATE_CONFLICT');
  const change=await c.query<{version:string}>(
   'UPDATE tala_core_v2.orders SET '+
   "status='received',payment_status='paid',version=version+1,"+
   'updated_at=now() WHERE id=$1::uuid AND version=$2::bigint '+
   'RETURNING version',[orderId,order.version]);
  if(!change.rows[0])
   throw new IntegrationError('M11_STRIPE_PAYMENT_STATE_CONFLICT');
  await c.query(
   'INSERT INTO tala_core_v2.order_events '+
   '(order_id,event_key,previous_status,new_status,actor_role,data) '+
   "VALUES($1::uuid,$2,'awaiting_payment','received','system',$3::jsonb)",
   [orderId,eventKey,JSON.stringify({paymentId,provider:'stripe_test',
    verifiedIn:'m8_lab',amountCents:proof.amountCents,...(proof.dineInContext?{dineInContext:proof.dineInContext}:{}),
    resultVersion:change.rows[0].version})]);
  await c.query(
   'INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) '+
   "VALUES($1::uuid,$2,'order.payment.verified.test',$3::jsonb)",
   [orderId,eventKey,JSON.stringify({orderId,paymentId,
    provider:'stripe_test',status:'received',testOnly:true})]);
  await c.query('COMMIT');
  return Object.freeze({orderId,paymentId,verified:true as const,
   replayed:false as const,paymentStatus:'paid' as const});
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;
 }finally{c.release();}
}

/** Internal compensation after verified hosted session expired without a PI.
 * M11 must first persist terminal M8 proof and own the checkout saga lock.
 * Never invoked by a client. Both stock restoration and event are atomic.
 */
export async function cancelExpiredHostedLabOrder(pool:Pool,proof:{orderId:string;paymentId:string;buyerId:string;totalMinor:string;sessionId:string;dineInSessionId?:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY')throw Error('M13_HOSTED_RECONCILE_DISABLED');
 if(!/^cs_test_[A-Za-z0-9_]{8,256}$/.test(proof.sessionId)||!/^[1-9]\d{0,8}$/.test(proof.totalMinor))throw Error('M13_HOSTED_EXPIRY_INVALID');
 if(proof.dineInSessionId!==undefined){
  if(process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw new IntegrationError('DINE_IN_HOSTED_RECONCILIATION_DISABLED');
  validUuid(proof.dineInSessionId);
 }
 return cancelUnpaidLabOrder(pool,{...proof,reference:proof.sessionId,reason:'hosted_expired_unpaid'});
}
export async function cancelUnissuedCustomLabOrder(pool:Pool,proof:{orderId:string;paymentId:string;buyerId:string;totalMinor:string;intentId:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL!=='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY')throw Error('M11_CUSTOM_UNPAID_CANCEL_DISABLED');
 validUuid(proof.intentId);
 return cancelUnpaidLabOrder(pool,{...proof,reference:proof.intentId,reason:'custom_unissued_unpaid'});
}
/** Trusted M11 only, after M8 unissued cancellation is durable. */
export async function cancelUnissuedDineInLabOrder(pool:Pool,proof:{orderId:string;paymentId:string;buyerId:string;totalMinor:string;intentId:string;sessionId:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_UNISSUED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_UNISSUED_DINE_IN_CANCEL_ONLY')throw new IntegrationError('DINE_IN_UNISSUED_CANCEL_DISABLED');
 validUuid(proof.intentId);validUuid(proof.sessionId);
 return cancelUnpaidLabOrder(pool,{...proof,reference:proof.intentId,reason:'dine_in_unissued_unpaid'});
}
/** Trusted M11 only, after the native non-issuance decision and M8 cancellation. */
export async function cancelUnissuedNativeFoodPickupLabOrder(pool:Pool,proof:{orderId:string;paymentId:string;buyerId:string;totalMinor:string;intentId:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY')throw Error('NATIVE_FOOD_NONISSUANCE_DISABLED');
 validUuid(proof.intentId);
 return cancelUnpaidLabOrder(pool,{...proof,reference:proof.intentId,reason:'native_food_unissued_unpaid'});
}
async function cancelUnpaidLabOrder(pool:Pool,proof:{orderId:string;paymentId:string;buyerId:string;totalMinor:string;reference:string;reason:'hosted_expired_unpaid'|'custom_unissued_unpaid'|'dine_in_unissued_unpaid'|'native_food_unissued_unpaid';sessionId?:string;dineInSessionId?:string}){
 const orderId=validUuid(proof.orderId),paymentId=validUuid(proof.paymentId),buyerId=validUuid(proof.buyerId);
 if(!/^[1-9][0-9]{0,8}$/.test(proof.totalMinor))throw Error('M13_HOSTED_EXPIRY_INVALID');
 const hosted=proof.reason==='hosted_expired_unpaid',dineIn=proof.reason==='dine_in_unissued_unpaid'||(hosted&&proof.dineInSessionId!==undefined);
 const native=proof.reason==='native_food_unissued_unpaid';
 const eventKey=createHash('sha256').update((hosted?'m11-hosted-expired|':dineIn?'m11-dine-in-unissued|':native?'m11-native-food-unissued|':'m11-custom-unissued|')+orderId+'|'+paymentId).digest('hex');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='12000ms'");
  await gated(c);
  const row=(await c.query<{buyer_id:string;status:string;payment_status:string;payment_method:string;total_minor:string;fulfillment:string;version:string}>('SELECT buyer_id,status,payment_status,payment_method,total_minor::text,fulfillment,version::text FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!row||row.buyer_id!==buyerId||row.payment_method!=='stripe'||row.fulfillment!==(dineIn?'dine_in':'pickup')||row.total_minor!==proof.totalMinor)throw Error('M13_HOSTED_ORDER_INVALID');
  if(native){const scoped=await c.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND idempotency_key ~ '^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}await c.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_session_id=$2 AND inet_server_addr()=inet '127.0.0.1'",[orderId,hosted?proof.dineInSessionId:proof.sessionId]);if(!ctx.rowCount)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');}
  const prior=(await c.query<{data:Record<string,unknown>}>('SELECT data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2',[orderId,eventKey])).rows[0];
  if(prior){
   if(row.status!=='cancelled'||row.payment_status!=='failed'||(hosted?prior.data.sessionId:prior.data.intentId)!==proof.reference||prior.data.reason!==proof.reason||prior.data.paymentId!==paymentId)throw Error('M13_HOSTED_EXPIRY_CONFLICT');
   await c.query('COMMIT');return {replayed:true as const};
  }
  if(row.status!=='awaiting_payment'||row.payment_status!=='pending')throw Error('M13_HOSTED_EXPIRY_CONFLICT');
  const lines=(await c.query<{product_id:string;quantity:number}>('SELECT product_id,quantity FROM tala_core_v2.order_lines WHERE order_id=$1 ORDER BY product_id',[orderId])).rows;
  if(!lines.length)throw Error('M13_HOSTED_ORDER_INVALID');
  for(const l of lines){const q=await c.query('UPDATE tala_core_v2.catalog_products SET stock=stock+$2,updated_at=now() WHERE id=$1',[l.product_id,l.quantity]);if(q.rowCount!==1)throw Error('M13_HOSTED_ORDER_INVALID');}
  await c.query("UPDATE tala_core_v2.orders SET status='cancelled',payment_status='failed',version=version+1,updated_at=now() WHERE id=$1",[orderId]);
  const data={paymentId,...(hosted?{sessionId:proof.reference,...(dineIn?{dineInSessionId:proof.dineInSessionId}:{})}:{intentId:proof.reference,...(dineIn?{sessionId:proof.sessionId}:{})}),provider:hosted?'stripe_test':'simulated_lab',reason:proof.reason,restocked:true,testOnly:true};
  await c.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,data) VALUES($1,$2,'awaiting_payment','cancelled','system',$3::jsonb)",[orderId,eventKey,JSON.stringify(data)]);
  await c.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,'order.cancelled',$3::jsonb)",[orderId,eventKey,JSON.stringify({orderId,to:'cancelled',...data})]);
  await c.query('COMMIT');return {replayed:false as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
 AND inet_server_addr()=inet '127.0.0.1'",[orderId]);if(scoped.rowCount!==1)throw Error('NATIVE_FOOD_NONISSUANCE_CONFLICT');}
  if(dineIn){const ctx=await c.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_session_id=$2 AND inet_server_addr()=inet '127.0.0.1'",[orderId,hosted?proof.dineInSessionId:proof.sessionId]);if(!ctx.rowCount)throw new IntegrationError('DINE_IN_INTENT_BINDING_REQUIRED');}
  const prior=(await c.query<{data:Record<string,unknown>}>('SELECT data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2',[orderId,eventKey])).rows[0];
  if(prior){
   if(row.status!=='cancelled'||row.payment_status!=='failed'||(hosted?prior.data.sessionId:prior.data.intentId)!==proof.reference||prior.data.reason!==proof.reason||prior.data.paymentId!==paymentId)throw Error('M13_HOSTED_EXPIRY_CONFLICT');
   await c.query('COMMIT');return {replayed:true as const};
  }
  if(row.status!=='awaiting_payment'||row.payment_status!=='pending')throw Error('M13_HOSTED_EXPIRY_CONFLICT');
  const lines=(await c.query<{product_id:string;quantity:number}>('SELECT product_id,quantity FROM tala_core_v2.order_lines WHERE order_id=$1 ORDER BY product_id',[orderId])).rows;
  if(!lines.length)throw Error('M13_HOSTED_ORDER_INVALID');
  for(const l of lines){const q=await c.query('UPDATE tala_core_v2.catalog_products SET stock=stock+$2,updated_at=now() WHERE id=$1',[l.product_id,l.quantity]);if(q.rowCount!==1)throw Error('M13_HOSTED_ORDER_INVALID');}
  await c.query("UPDATE tala_core_v2.orders SET status='cancelled',payment_status='failed',version=version+1,updated_at=now() WHERE id=$1",[orderId]);
  const data={paymentId,...(hosted?{sessionId:proof.reference,...(dineIn?{dineInSessionId:proof.dineInSessionId}:{})}:{intentId:proof.reference,...(dineIn?{sessionId:proof.sessionId}:{})}),provider:hosted?'stripe_test':'simulated_lab',reason:proof.reason,restocked:true,testOnly:true};
  await c.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,data) VALUES($1,$2,'awaiting_payment','cancelled','system',$3::jsonb)",[orderId,eventKey,JSON.stringify(data)]);
  await c.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,'order.cancelled',$3::jsonb)",[orderId,eventKey,JSON.stringify({orderId,to:'cancelled',...data})]);
  await c.query('COMMIT');return {replayed:false as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
