/** Host-only LAB customization preview. Reuses existing M12 definitions and
 * M6 offer authority without enabling WhatsApp, cart writes or checkout. */
import type {Pool} from 'pg';
import type {FoodCatalogPort,FoodOffer,OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
import {readModifierGroups,schemaDigest,applyModifierGroup,priceModifiers,type ModifierState,type ModifierSelection} from '../../../src/modules/whatsapp/modifiers.ts';
import {quoteOrder} from '../../../src/modules/orders/pricing.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail=(code:string):never=>{throw Error('TELEGRAM_MODIFIER_'+code);};
const flags={commercialReady:false as const,cartChanged:false as const,stockReserved:false as const,paymentConfirmed:false as const,previewOnly:true as const};
function guard(){if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY')fail('LAB_ONLY');}
const same=(a:FoodOffer,b:FoodOffer)=>a.storeId===b.storeId&&a.branchId===b.branchId&&a.variantId===b.variantId&&a.version===b.version&&a.priceMinor===b.priceMinor&&a.name===b.name&&a.label===b.label&&a.tracked===b.tracked;
export function createTelegramModifierPreviewLab(pool:Pool,port:FoodCatalogPort,fulfillment:'pickup'|'dine_in'='pickup'){
 if(!['pickup','dine_in'].includes(fulfillment))return fail('INPUT_INVALID');
 async function snapshot(ref:OfferRef){
  guard();
  if(!ref||![ref.storeId,ref.branchId,ref.variantId].every(x=>typeof x==='string'&&uuid.test(x)))return fail('REF_INVALID');
  const offer=await port.read(ref);
  if(!offer||offer.storeId!==ref.storeId||offer.branchId!==ref.branchId||offer.variantId!==ref.variantId||offer.tracked&&offer.stock<1)return fail('OFFER_UNAVAILABLE');
  const c=await pool.connect();
  try{
   const row=(await c.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(row?.db!=='tala_core_v2_test'||row.local!==true)return fail('DB_ONLY');
   const groups=await readModifierGroups(c,ref);
   return {offer,groups,digest:schemaDigest(groups)};
  }finally{c.release();}
 }
 return {
  async describe(ref:OfferRef){
   const first=await snapshot(ref),last=await snapshot(ref);
   if(!same(first.offer,last.offer)||first.digest!==last.digest)return fail('STALE');
   return {version:last.offer.version,baseUnitMinor:last.offer.priceMinor,schemaDigest:last.digest,groups:last.groups,...flags};
  },
  async preview(input:{ref:OfferRef;expectedVersion:number;expectedBaseUnitMinor:string;schemaDigest:string;quantity:number;selections:readonly ModifierSelection[]}){
   guard();
   if(!input||!Number.isSafeInteger(input.quantity)||input.quantity<1||input.quantity>10||!Number.isSafeInteger(input.expectedVersion)||typeof input.expectedBaseUnitMinor!=='string'||!/^\d{1,10}$/.test(input.expectedBaseUnitMinor)||typeof input.schemaDigest!=='string'||!(/^[a-f0-9]{64}$/.test(input.schemaDigest))||!Array.isArray(input.selections)||input.selections.length>8)return fail('INPUT_INVALID');
   const first=await snapshot(input.ref);
   if(first.digest!==input.schemaDigest||first.offer.version!==input.expectedVersion||first.offer.priceMinor!==input.expectedBaseUnitMinor)return fail('STALE');
   const seen=new Set<string>();let state:ModifierState|undefined;
   for(const selection of input.selections){
    if(!selection||typeof selection.groupId!=='string'||seen.has(selection.groupId)||!Array.isArray(selection.optionIds)||selection.optionIds.length>8||!selection.optionIds.every((x:unknown)=>typeof x==='string'))return fail('INPUT_INVALID');
    seen.add(selection.groupId);
    state=applyModifierGroup(first.groups,state,selection.groupId,selection.optionIds);
   }
   const price=priceModifiers(first.groups,state);
   if(!price.valid)return fail('REQUIRED');
   const last=await snapshot(input.ref);
   if(!same(first.offer,last.offer)||first.digest!==last.digest)return fail('STALE');
   if(last.offer.tracked&&last.offer.stock<input.quantity)return fail('STOCK');
   const unit=BigInt(last.offer.priceMinor)+price.extraMinor;
   const q=quoteOrder({lines:[{unitMinor:unit,quantity:input.quantity}],fulfillment,deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
   return {schemaDigest:last.digest,version:last.offer.version,baseUnitMinor:last.offer.priceMinor,extraUnitMinor:String(price.extraMinor),illustrativeUnitMinor:String(unit),quantity:input.quantity,labels:price.labels,itemsMinor:String(q.itemsMinor),serviceFeeMinor:String(q.serviceFeeMinor),illustrativeTotalMinor:String(q.totalMinor),currency:'MXN' as const,...flags};
  }
 };
}
