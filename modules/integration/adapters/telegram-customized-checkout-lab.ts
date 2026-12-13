/** Internal synthetic pickup checkout REVIEW only. No order or payment executor.
 * One canonical base mapping, existing modifier schemas, existing Crece rules,
 * signed immutable review of the exact selections and allocations. */
import {createHmac,timingSafeEqual} from 'node:crypto';
import {normalizedCart,previewLinkedM6M1Pickup,type CatalogQuoteLabConfig,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {createTelegramModifierPreviewLab} from './telegram-modifier-preview-lab.js';
import {createTelegramCouponRuleReaderLab} from './telegram-coupon-preview-lab.js';
import {createWhatsAppFoodCatalogLab} from './whatsapp-food-catalog-lab.js';
import {quoteOrder} from '../../../src/modules/orders/pricing.ts';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import type {ModifierSelection} from '../../../src/modules/whatsapp/modifiers.ts';
const fail=(code:string):never=>{throw Error('TELEGRAM_CUSTOM_CHECKOUT_'+code);};
type Choice={variantId:string;schemaDigest:string;selections:ModifierSelection[]};
type Input={cart:LinkedPickupCart;choices:Choice[];couponCode?:string};
type Review={fingerprint:string;expires:number;signature:string};
type Config=CatalogQuoteLabConfig&{reviewKey:Buffer};
const flags={testOnly:true as const,commercialReady:false as const,orderCreated:false as const,stockReserved:false as const,usageReserved:false as const,paymentAuthorized:false as const,paymentConfirmed:false as const};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const ident=/^[a-z][a-z0-9_]{0,23}$/;
const exact=(v:unknown,keys:string[])=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)));
function guard(c:Config){if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY'||!Buffer.isBuffer(c.reviewKey)||c.reviewKey.length!==32)fail('LAB_ONLY');}
function normalize(input:Input){
 if(!input||!exact(input,input.couponCode===undefined?['cart','choices']:['cart','choices','couponCode'])||!Array.isArray(input.choices))return fail('INPUT_INVALID');
 const cart=normalizedCart(input.cart);
 if(cart.lines.length>8||cart.lines.some(l=>l.quantity>10)||input.choices.length!==cart.lines.length)return fail('INPUT_INVALID');
 const choices:Choice[]=cart.lines.map(l=>{
  const matches=input.choices.filter(x=>x?.variantId===l.variantId),x=matches[0];
  if(matches.length!==1||!x||!exact(x,['variantId','schemaDigest','selections'])||typeof x.schemaDigest!=='string'||!hex.test(x.schemaDigest)||!Array.isArray(x.selections)||x.selections.length>8)return fail('INPUT_INVALID');
  const seen=new Set<string>();
  const selections=x.selections.map(s=>{
   if(!exact(s,['groupId','optionIds'])||typeof s.groupId!=='string'||!ident.test(s.groupId)||seen.has(s.groupId)||!Array.isArray(s.optionIds)||s.optionIds.length>8||s.optionIds.some(o=>typeof o!=='string'||!ident.test(o))||new Set(s.optionIds).size!==s.optionIds.length)return fail('INPUT_INVALID');
   seen.add(s.groupId);return {groupId:s.groupId,optionIds:[...s.optionIds].sort()};
  }).sort((a,b)=>a.groupId.localeCompare(b.groupId));
  return {variantId:l.variantId,schemaDigest:x.schemaDigest,selections};
 });
 if(input.couponCode!==undefined&&(typeof input.couponCode!=='string'||!(/^[A-Z0-9_-]{4,16}$/i.test(input.couponCode.trim()))))return fail('INPUT_INVALID');
 return {cart,choices,couponCode:input.couponCode?.trim().toUpperCase()??null};
}
export function createTelegramCustomizedCheckoutLab(c:Config){
 const base=createWhatsAppFoodCatalogLab(c.restaurantsPool),modifier=createTelegramModifierPreviewLab(c.ordersPool,base),rule=createTelegramCouponRuleReaderLab(c);
 const mac=(s:string)=>createHmac('sha256',c.reviewKey).update(s).digest('hex');
 async function calculate(actorId:string,input:Input){
  guard(c);if(typeof actorId!=='string'||!uuid.test(actorId))return fail('ACTOR_INVALID');
  for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.integrationPool,'tala_integration_v2_test']] as const){
   const db=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(db?.name!==name||db.local!==true)return fail('DB_ONLY');
  }
  const n=normalize(input),mapped=await previewLinkedM6M1Pickup(c,n.cart);
  const baseQuote=quoteOrder({lines:mapped.quote.lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  for(const k of ['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'] as const)if(String(baseQuote[k])!==mapped.quote[k])return fail('BASE_DIVERGENCE');
  const lines=[];
  for(const l of mapped.lines){
   const choice=n.choices.find(x=>x.variantId===l.variantId);
   if(!choice)return fail('INPUT_INVALID');
   const q=await modifier.preview({ref:{storeId:n.cart.storeId,branchId:n.cart.branchId,variantId:l.variantId},expectedVersion:l.expectedVersion,expectedBaseUnitMinor:l.unitMinor,schemaDigest:choice.schemaDigest,quantity:l.quantity,selections:choice.selections});
   lines.push({variantId:l.variantId,productId:l.productId,name:l.name,quantity:l.quantity,version:l.expectedVersion,baseUnitMinor:l.unitMinor,extraUnitMinor:q.extraUnitMinor,unitMinor:q.illustrativeUnitMinor,schemaDigest:choice.schemaDigest,selections:choice.selections,labels:q.labels});
  }
  const q=quoteOrder({lines:lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  const snapshot={...Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),lines:lines.map(l=>({productId:l.productId,quantity:l.quantity,unitMinor:l.unitMinor}))};
  const verified=requireApprovedV4Snapshot(snapshot,'pickup',String(q.totalMinor));
  const coupon=n.couponCode?await rule(n.cart.storeId,n.couponCode):null;
  const discount=coupon?previewCreceCoupon({proposal:{code:coupon.code,percentBps:coupon.percent_bps,maxUses:coupon.max_uses,expiresOn:coupon.expires_on},orderSnapshot:snapshot,orderTotal:String(q.totalMinor),fulfillment:'pickup',businessDate:coupon.business_date,usedCount:coupon.used_count}):null;
  // Recheck base mapping after modifier and coupon reads. Cross-database
  // atomicity is not claimed; this is an expiring point-in-time review.
  const latest=await previewLinkedM6M1Pickup(c,n.cart);
  if(JSON.stringify(latest.quote)!==JSON.stringify(mapped.quote)||JSON.stringify(latest.lines)!==JSON.stringify(mapped.lines))return fail('BASE_CHANGED');
  const result={storeId:n.cart.storeId,branchId:n.cart.branchId,fulfillment:'pickup' as const,lines,baseItemsMinor:String(baseQuote.itemsMinor),modifierExtrasMinor:String(q.itemsMinor-baseQuote.itemsMinor),totals:verified,coupon:coupon&&discount?{ruleId:coupon.id,revision:coupon.revision,code:coupon.code,percentBps:coupon.percent_bps,expiresOn:coupon.expires_on,discountMinor:discount.discountMinor}:null,finalTotalMinor:discount?.illustrativeTotalMinor??String(q.totalMinor),merchantPayableMinor:verified.merchantPayableMinor,platformNetMinor:discount?.illustrativePlatformNetMinor??verified.platformGrossMinor,additionalPlatformFundingMinor:discount?.additionalPlatformFundingMinor??'0',...flags};
  return {result,fingerprint:mac(JSON.stringify(['custom-checkout-v1',actorId,n,result]))};
 }
 return {
  async preview(actorId:string,input:Input){const {result,fingerprint}=await calculate(actorId,input),expires=Date.now()+300000;return {...result,review:{fingerprint,expires,signature:mac(fingerprint+':'+expires)}};},
  async confirm(actorId:string,input:Input,review:Review){
   guard(c);
   if(!exact(review,['fingerprint','expires','signature'])||typeof review.fingerprint!=='string'||!hex.test(review.fingerprint)||typeof review.signature!=='string'||!hex.test(review.signature)||!Number.isSafeInteger(review.expires)||review.expires<=Date.now()||review.expires>Date.now()+300000)return fail('REVIEW_INVALID');
   if(!timingSafeEqual(Buffer.from(mac(review.fingerprint+':'+review.expires),'hex'),Buffer.from(review.signature,'hex')))return fail('REVIEW_INVALID');
   const {result,fingerprint}=await calculate(actorId,input);
   if(fingerprint!==review.fingerprint||review.expires<=Date.now())return fail('REVIEW_CHANGED');
   return {...result,review,reviewConfirmed:true as const};
  }
 };
}
