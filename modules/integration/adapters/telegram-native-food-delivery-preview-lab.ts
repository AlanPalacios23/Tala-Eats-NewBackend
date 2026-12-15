/** Native identity Food delivery read-only preview. No DEMO account, offline payment or checkout. */
import {createHmac,timingSafeEqual} from 'node:crypto';
import type {CustomOrderLine,CustomOrderEvidence} from '../m1-extension/stripe-test-orders.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {listPlaces} from '../../locations/src/places.js';
import {resolveCoveredDeliveryAddress} from './inventory-checkout-lab.js';
import {previewLinkedM6M1Checkout,normalizedCart,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {createTelegramCouponRuleReaderLab} from './telegram-coupon-preview-lab.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import {createTelegramModifierPreviewLab} from './telegram-modifier-preview-lab.js';
import {createWhatsAppFoodCatalogLab} from './whatsapp-food-catalog-lab.js';
import {quoteWithDeliveryPricing,resolveDistanceTariff,normalizeNativeDeliveryTip,type DistanceTariffConfig} from './delivery-tariff-lab.js';

type Config=Parameters<typeof resolveCoveredDeliveryAddress>[0]&DistanceTariffConfig&{reviewKey:Buffer};
type Choice={variantId:string;schemaDigest:string;selections:import('../../../src/modules/whatsapp/modifiers.ts').ModifierSelection[]};
type Input={placeId:string;placeVersion:number;cart:LinkedPickupCart;choices?:Choice[];tipMinor?:string;couponCode?:string};
type Review={fingerprint:string;expires:number;signature:string};
const hex=/^[a-f0-9]{64}$/;
const REVIEW_TTL=300000;
const TARIFF_VERSION='fixed-lab-v1-3900-3200';
export const NATIVE_DELIVERY_APPROVAL='I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY';
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL!==NATIVE_DELIVERY_APPROVAL||process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'||process.env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY')throw Error('TELEGRAM_NATIVE_DELIVERY_DISABLED');
}
const synthetic=(p:Awaited<ReturnType<typeof listPlaces>>[number])=>p.data.city==='tala'&&/^DEMO [a-zA-Z0-9 _-]{1,45}$/.test(p.data.label)&&p.data.addressLine.startsWith('Destino ficticio ')&&p.data.reference===''&&p.data.postalCode===null;
export function createNativeFoodDeliveryPreviewLab(config:Config){
 guard();
 if(!Buffer.isBuffer(config.reviewKey)||config.reviewKey.length!==32)throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_KEY');
 const key=Buffer.from(config.reviewKey);
 const mac=(value:string)=>createHmac('sha256',key).update(value).digest('hex');
 const modifiers=createTelegramModifierPreviewLab(config.ordersPool,createWhatsAppFoodCatalogLab(config.restaurantsPool));
 const couponRule=createTelegramCouponRuleReaderLab(config);
 async function owned(sessionToken:string){
  guard();
  for(const [pool,name] of [[config.locationsPool,'tala_locations_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test'],[config.integrationPool,'tala_integration_v2_test']] as const){
   const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(row?.db!==name||row.local!==true)throw Error('TELEGRAM_NATIVE_DELIVERY_DB_ONLY');
  }
  const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
  return {actorId:actor.userId,places:(await listPlaces(config.locationsPool,config.locationCipher,{actorId:actor.userId})).filter(synthetic)};
 }
 const operationFor=(fingerprint:string)=>{const id=mac('native-food-delivery-checkout-v1:'+fingerprint).slice(0,32);return id.slice(0,8)+'-'+id.slice(8,12)+'-4'+id.slice(13,16)+'-8'+id.slice(17,20)+'-'+id.slice(20);};
 async function calculate(sessionToken:string,input:Input,reviewOperationId?:string){
   const cart=normalizedCart(input.cart);
   if(cart.lines.length>8||cart.lines.some(l=>l.quantity>10))throw Error('TELEGRAM_NATIVE_DELIVERY_CART_LIMIT');
   const owner=await owned(sessionToken);
   const place=owner.places.find(p=>p.id===input.placeId&&p.version===input.placeVersion);
   if(!place)throw Error('TELEGRAM_NATIVE_DELIVERY_PLACE_CHANGED');
   const scoped={sessionToken,cart,placeId:place.id,expectedPlaceVersion:place.version};
   const resolved=await resolveCoveredDeliveryAddress(config,scoped);
   if(resolved.deliveryAddress!==place.data.addressLine||JSON.stringify(resolved.destination)!==JSON.stringify(place.data.point))throw Error('TELEGRAM_NATIVE_DELIVERY_PLACE_CHANGED');
   const mapped=await previewLinkedM6M1Checkout(config,cart,{fulfillment:'delivery',deliveryAddress:resolved.deliveryAddress});
   const choices=input.choices??[];
   if(!Array.isArray(choices)||choices.length>cart.lines.length||new Set(choices.map(c=>c?.variantId)).size!==choices.length||choices.some(c=>!c||Object.keys(c).sort().join('|')!=='schemaDigest|selections|variantId'||!cart.lines.some(l=>l.variantId===c.variantId)||typeof c.schemaDigest!=='string'||!hex.test(c.schemaDigest)||!Array.isArray(c.selections)))throw Error('TELEGRAM_NATIVE_DELIVERY_MODIFIERS_INVALID');
   const configured:Array<Choice&{labels:string[];unitMinor:string}>=[];
   const checkoutLines:CustomOrderLine[]=[];
   for(const l of mapped.lines){
    const ref={storeId:cart.storeId,branchId:cart.branchId,variantId:l.variantId};
    const m=await modifiers.describe(ref),choice=choices.find(c=>c.variantId===l.variantId);
    if(!m.previewOnly||m.version!==l.expectedVersion||m.baseUnitMinor!==l.unitMinor||(!choice&&m.groups.length)|| (choice&&(!m.groups.length||choice.schemaDigest!==m.schemaDigest)))throw Error('TELEGRAM_NATIVE_DELIVERY_MODIFIERS_REQUIRED');
    if(choice){
     const p=await modifiers.preview({ref,expectedVersion:l.expectedVersion,expectedBaseUnitMinor:l.unitMinor,schemaDigest:choice.schemaDigest,quantity:l.quantity,selections:choice.selections});
     if(!p.previewOnly||p.schemaDigest!==choice.schemaDigest||p.version!==l.expectedVersion||p.baseUnitMinor!==l.unitMinor||p.quantity!==l.quantity)throw Error('TELEGRAM_NATIVE_DELIVERY_MODIFIERS_CHANGED');
     configured.push({variantId:l.variantId,schemaDigest:choice.schemaDigest,selections:choice.selections,labels:p.labels,unitMinor:p.illustrativeUnitMinor});
     checkoutLines.push({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.unitMinor,unitMinor:p.illustrativeUnitMinor,schemaDigest:choice.schemaDigest,selections:choice.selections.map(s=>({groupId:s.groupId,optionIds:[...s.optionIds]})),labels:[...p.labels]});
    }else checkoutLines.push({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.unitMinor,unitMinor:l.unitMinor,schemaDigest:m.schemaDigest,selections:[],labels:[]});
   }
   const latest=await resolveCoveredDeliveryAddress(config,scoped);
   if(JSON.stringify(latest)!==JSON.stringify(resolved))throw Error('TELEGRAM_NATIVE_DELIVERY_PLACE_CHANGED');
   const rechecked=await previewLinkedM6M1Checkout(config,cart,{fulfillment:'delivery',deliveryAddress:latest.deliveryAddress});
   if(JSON.stringify(rechecked)!==JSON.stringify(mapped))throw Error('TELEGRAM_NATIVE_DELIVERY_CART_CHANGED');
   // Existing M1 fixed LAB tariff, not a commercial tariff or distance claim.
   const lines=mapped.lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity}));
   const fixed=quoteWithDeliveryPricing(lines,'delivery');
   for(const key of ['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'] as const)if(mapped.quote[key]!==String(fixed[key]))throw Error('TELEGRAM_NATIVE_DELIVERY_QUOTE_DIVERGENCE');
   const routeInput={storeId:cart.storeId,branchId:cart.branchId,destination:resolved.destination};
   const routePricing=await resolveDistanceTariff(config,routeInput);
   const tip=normalizeNativeDeliveryTip(input.tipMinor);
   if(tip!=='0'&&!routePricing)throw Error('TELEGRAM_NATIVE_DELIVERY_CHECKOUT_SCOPE');
   const pricing=routePricing?{...routePricing,...(tip!=='0'?{tipMinor:tip}:{})}:undefined;
   if(config.deliveryTariff&&!pricing)throw Error('TELEGRAM_NATIVE_DISTANCE_UNAVAILABLE');
   if(JSON.stringify(await resolveDistanceTariff(config,routeInput))!==JSON.stringify(routePricing))throw Error('TELEGRAM_NATIVE_DISTANCE_CHANGED');
   const priced=mapped.lines.map(l=>({unitMinor:BigInt(configured.find(c=>c.variantId===l.variantId)?.unitMinor??l.unitMinor),quantity:l.quantity}));
   const q=quoteWithDeliveryPricing(priced,'delivery',pricing);
   // Quote-only: bind rule and discounted total to the existing signed review.
   // Never accept a client supplied discount or reserve capacity at preview.
   let coupon;
   if(input.couponCode!==undefined){
    if(!pricing||process.env.TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_DISABLED');
    if(typeof input.couponCode!=='string'||!(/^[A-Z0-9_-]{4,16}$/i.test(input.couponCode.trim())))throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_INVALID');
    const rule=await couponRule(cart.storeId,input.couponCode.trim().toUpperCase(),reviewOperationId?{operationId:reviewOperationId,actorId:owner.actorId}:undefined);
    const snapshot={...Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),currency:'MXN',fulfillment:'delivery',lines:mapped.lines.map(l=>({productId:l.productId,unitMinor:configured.find(c=>c.variantId===l.variantId)?.unitMinor??l.unitMinor,quantity:l.quantity}))};
    const p=previewCreceCoupon({proposal:{code:rule.code,percentBps:rule.percent_bps,maxUses:rule.max_uses,expiresOn:rule.expires_on},orderSnapshot:snapshot,fulfillment:'delivery',orderTotal:String(q.totalMinor),businessDate:rule.business_date,usedCount:rule.used_count});
    if(p.additionalPlatformFundingMinor!=='0')throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_MARGIN');
    coupon={ruleId:rule.id,revision:rule.revision,code:p.code,percentBps:p.percentBps,expiresOn:p.expiresOn,discountMinor:p.discountMinor,originalTotalMinor:p.originalTotalMinor,customerTotalMinor:p.illustrativeTotalMinor,platformNetMinor:p.illustrativePlatformNetMinor,previewOnly:true as const};
   }
   const result={placeId:place.id,placeVersion:place.version,storeId:cart.storeId,branchId:cart.branchId,lines:mapped.lines,...(configured.length?{configured,baseQuote:Object.fromEntries(Object.entries(quoteWithDeliveryPricing(lines,'delivery',pricing)).map(([k,v])=>[k,String(v)]))}:{}),quote:Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),...(coupon?{coupon}:{}),source:pricing?'native_distance_lab_tariff':'native_fixed_lab_tariff',tariffVersion:pricing?.tariffVersion??TARIFF_VERSION,...(pricing?{pricing,tariff:config.deliveryTariff!.tariff}:{}),testOnly:true,commercialReady:false,coverageChecked:true,orderCreated:false,stockReserved:false,paymentAuthorized:false};
   const fingerprint=mac(JSON.stringify(['native-food-delivery-v1',owner.actorId,cart,resolved,result]));
   return {result,fingerprint,checkoutLines:checkoutLines.sort((a,b)=>a.variantId.localeCompare(b.variantId))};
 }
 function identifySignedReview(review:Review){
   guard();
   if(!review||Object.keys(review).sort().join('|')!=='expires|fingerprint|signature'||typeof review.fingerprint!=='string'||!hex.test(review.fingerprint)||typeof review.signature!=='string'||!hex.test(review.signature)||!Number.isSafeInteger(review.expires)||review.expires<=Date.now()||review.expires>Date.now()+REVIEW_TTL)throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_INVALID');
   if(!timingSafeEqual(Buffer.from(mac(review.fingerprint+':'+review.expires),'hex'),Buffer.from(review.signature,'hex')))throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_INVALID');
   return operationFor(review.fingerprint);
 }
 async function verifyReview(sessionToken:string,input:Input,review:Review){
   const operationId=identifySignedReview(review);
   const {result,fingerprint,checkoutLines}=await calculate(sessionToken,input,operationId);
   if(fingerprint!==review.fingerprint||review.expires<=Date.now())throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_CHANGED');
   return {confirmed:{...result,review,estimateConfirmed:true as const},checkoutLines};
 }
 return {
  identifySignedReview,
  async places(sessionToken:string){return (await owned(sessionToken)).places.map(p=>({id:p.id,version:p.version,label:p.data.label}));},
  async quote(sessionToken:string,input:Input){
   const {result,fingerprint}=await calculate(sessionToken,input);
   const expires=Date.now()+REVIEW_TTL;
   return {...result,review:{fingerprint,expires,signature:mac(fingerprint+':'+expires)}};
  },
  async confirm(sessionToken:string,input:Input,review:Review){
   return (await verifyReview(sessionToken,input,review)).confirmed;
  },
  /** Host-only bridge to the future reservation coordinator. Revalidate the
   * complete signed review rather than accepting cart totals from chat.
   * No M1/M6/M8 writes and no provider request. Customized delivery cannot
   * be executed by a plain-order adapter, even if the totals happen to match. */
  async prepareCheckout(sessionToken:string,input:Input,review:Review,expectedTotalMinor:string){
   if(process.env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHECKOUT_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_DELIVERY_CHECKOUT_PLAN_DISABLED');
   if(typeof expectedTotalMinor!=='string'||!/^[1-9][0-9]{0,8}$/.test(expectedTotalMinor))throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_INVALID');
   const {confirmed}=await verifyReview(sessionToken,input,review);
   if(input.couponCode!==undefined)throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHECKOUT_NOT_CONNECTED');
   if(confirmed.source!=='native_distance_lab_tariff'||!confirmed.pricing||confirmed.configured?.length||input.choices?.length)throw Error('TELEGRAM_NATIVE_DELIVERY_CHECKOUT_SCOPE');
   if(confirmed.quote.totalMinor!==expectedTotalMinor)throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_CHANGED');
   // Stable operation identity derived only from the authenticated signed
   // fingerprint. Re-signing an unchanged quote does not create a new key.
   const operationId=operationFor(review.fingerprint);
   return Object.freeze({operationId,cart:normalizedCart(input.cart),placeId:confirmed.placeId,placeVersion:confirmed.placeVersion,expectedTotalMinor,expectedDistance:Object.freeze({tariffVersion:confirmed.pricing.tariffVersion,distanceMeters:confirmed.pricing.distanceMeters}),...(confirmed.pricing.tipMinor?{tipMinor:confirmed.pricing.tipMinor}:{}),reviewExpires:review.expires,fulfillment:'delivery' as const,method:'hosted_checkout' as const,orderCreated:false as const,stockReserved:false as const,paymentConfirmed:false as const,providerSessionCreated:false as const,executable:false as const,commercialReady:false as const,testOnly:true as const});
  },
  /** Frozen coupon preparation; the ordinary checkout ports remain closed.
   * Uses the same operation identity, owner, cart, price and review signature. */
  async prepareCouponCheckout(sessionToken:string,input:Input,review:Review,expectedTotalMinor:string){
   if(process.env.TALA_NATIVE_DELIVERY_COUPON_HOLD_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_HOLD_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHECKOUT_PLAN_ONLY'||process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_HOLD_DISABLED');
   const {confirmed,checkoutLines}=await verifyReview(sessionToken,input,review);
   if(!confirmed.coupon||!confirmed.pricing||confirmed.source!=='native_distance_lab_tariff'||confirmed.coupon.customerTotalMinor!==expectedTotalMinor)throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_REVIEW_REQUIRED');
   const cart=normalizedCart(input.cart);
   if(checkoutLines.length!==cart.lines.length||new Set(checkoutLines.map(l=>l.productId)).size!==checkoutLines.length||new Set(checkoutLines.map(l=>l.variantId)).size!==checkoutLines.length)throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_REVIEW_REQUIRED');
   const operationId=operationFor(review.fingerprint);
   const customization:CustomOrderEvidence={evidenceId:operationId,storeId:cart.storeId,branchId:cart.branchId,lines:checkoutLines};
   return Object.freeze({operationId,cart,customization,pricing:confirmed.pricing,coupon:confirmed.coupon,quote:confirmed.quote,placeId:confirmed.placeId,placeVersion:confirmed.placeVersion,expectedTotalMinor,reviewExpires:review.expires,fulfillment:'delivery' as const,method:'hosted_checkout' as const,orderCreated:false as const,stockReserved:false as const,paymentConfirmed:false as const,providerSessionCreated:false as const,executable:false as const,commercialReady:false as const,testOnly:true as const});
  },
  /** Separate immutable preparation contract for configured delivery.
   * No order/hold/payment writes. The plain executor intentionally still
   * rejects configured carts until reservation and terminal proofs are wired. */
  async prepareCustomizedCheckout(sessionToken:string,input:Input,review:Review,expectedTotalMinor:string){
   if(process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHECKOUT_PLAN_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_PLAN_DISABLED');
   if(typeof expectedTotalMinor!=='string'||!/^[1-9][0-9]{0,8}$/.test(expectedTotalMinor))throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_INVALID');
   const {confirmed,checkoutLines}=await verifyReview(sessionToken,input,review);
   if(input.couponCode!==undefined)throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHECKOUT_NOT_CONNECTED');
   if(confirmed.source!=='native_distance_lab_tariff'||!confirmed.pricing||!confirmed.configured?.length||!input.choices?.length)throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_PLAN_SCOPE');
   if(confirmed.quote.totalMinor!==expectedTotalMinor)throw Error('TELEGRAM_NATIVE_DELIVERY_REVIEW_CHANGED');
   const cart=normalizedCart(input.cart);
   if(checkoutLines.length!==cart.lines.length||new Set(checkoutLines.map(l=>l.productId)).size!==checkoutLines.length||new Set(checkoutLines.map(l=>l.variantId)).size!==checkoutLines.length)throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_PLAN_SCOPE');
   const operationId=operationFor(review.fingerprint);
   const customization:CustomOrderEvidence={evidenceId:operationId,storeId:cart.storeId,branchId:cart.branchId,lines:checkoutLines};
   return Object.freeze({operationId,cart,customization,pricing:confirmed.pricing,placeId:confirmed.placeId,placeVersion:confirmed.placeVersion,expectedTotalMinor,reviewExpires:review.expires,fulfillment:'delivery' as const,method:'hosted_checkout' as const,orderCreated:false as const,stockReserved:false as const,paymentConfirmed:false as const,providerSessionCreated:false as const,executable:false as const,commercialReady:false as const,testOnly:true as const});
  }
 };
}
