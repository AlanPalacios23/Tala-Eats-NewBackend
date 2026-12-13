/** Internal M1 contract for differentiated table-order lines. Base stock is
 * debited once per product. Each immutable configuration is priced separately.
 * This helper does not authorize checkout, reserve or settle a payment. */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {IntegrationError,validUuid} from '../src/events.js';
import {readModifierGroups,schemaDigest,applyModifierGroup,priceModifiers,type ModifierSelection,type ModifierState} from '../../../src/modules/whatsapp/modifiers.ts';
import type {FrozenOfferLine,DineInVariantRef,DineInOrderContext} from './stripe-test-orders.js';
export type DineInConfigurationLine={productId:string;variantId:string;quantity:number;schemaDigest:string;selections:ModifierSelection[];unitMinor:string;labels:string[]};
export type DineInConfigurationEvidence={reviewId:string;draftDigest:string;expectedTotalMinor:string;lines:DineInConfigurationLine[]};
const fail=(code:string):never=>{throw new IntegrationError(code);};
const hex=/^[a-f0-9]{64}$/;
const minor=/^[1-9][0-9]{0,8}$/;
const id=/^[a-z][a-z0-9_]{0,23}$/;
export function configuredOrderGate(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_CONFIGURED_M1_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_ORDER_ONLY')return fail('DINE_IN_CONFIGURED_M1_DISABLED');
}
export function canonicalConfiguredEvidence(raw:DineInConfigurationEvidence,base:FrozenOfferLine[],refs:DineInVariantRef[]){
 configuredOrderGate();
 if(!raw||!hex.test(raw.draftDigest)||!minor.test(raw.expectedTotalMinor)||!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>50)return fail('DINE_IN_CONFIGURED_M1_INVALID');
 const seen=new Set<string>(),totals=new Map<string,number>();
 const lines=raw.lines.map(l=>{
  const productId=validUuid(l.productId),variantId=validUuid(l.variantId);
  if(!refs.some(r=>r.productId===productId&&r.variantId===variantId)||!hex.test(l.schemaDigest)||!minor.test(l.unitMinor)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>100||!Array.isArray(l.selections)||l.selections.length>8||!Array.isArray(l.labels)||l.labels.length>64||l.labels.some(x=>typeof x!=='string'||x.length>180))return fail('DINE_IN_CONFIGURED_M1_INVALID');
  const groups=new Set<string>();
  const selections=l.selections.map(s=>{
   if(!s||!id.test(s.groupId)||groups.has(s.groupId)||!Array.isArray(s.optionIds)||s.optionIds.length>8||s.optionIds.some(o=>!id.test(o))||new Set(s.optionIds).size!==s.optionIds.length)return fail('DINE_IN_CONFIGURED_M1_INVALID');
   groups.add(s.groupId);return {groupId:s.groupId,optionIds:[...s.optionIds].sort()};
  }).sort((a,b)=>a.groupId.localeCompare(b.groupId));
  const configurationId=createHash('sha256').update(JSON.stringify([variantId,l.schemaDigest,selections])).digest('hex');
  if(seen.has(configurationId))return fail('DINE_IN_CONFIGURED_M1_INVALID');
  seen.add(configurationId);totals.set(productId,(totals.get(productId)??0)+l.quantity);
  return {productId,variantId,quantity:l.quantity,schemaDigest:l.schemaDigest,selections,unitMinor:l.unitMinor,labels:[...l.labels],configurationId};
 }).sort((a,b)=>a.productId.localeCompare(b.productId)||a.configurationId.localeCompare(b.configurationId));
 if([...totals].some(([productId,qty])=>base.find(x=>x.productId===productId)?.quantity!==qty))return fail('DINE_IN_CONFIGURED_M1_QUANTITY_MISMATCH');
 const count=lines.length+base.filter(l=>!totals.has(l.productId)).length;
 if(count>50)return fail('DINE_IN_CONFIGURED_M1_INVALID');
 return {reviewId:validUuid(raw.reviewId),draftDigest:raw.draftDigest,expectedTotalMinor:raw.expectedTotalMinor,lines};
}
export async function priceConfiguredOrderLines(c:PoolClient,scope:DineInOrderContext,base:FrozenOfferLine[],refs:DineInVariantRef[],evidence:ReturnType<typeof canonicalConfiguredEvidence>){
 configuredOrderGate();
 // Caller holds the same M1 transaction's catalog row locks and SHARE lock on
 // the modifier schema table. No caller-supplied modifier total is trusted.
 const priced=[];
 for(const l of base){
  const ref=refs.find(r=>r.productId===l.productId);
  if(!ref)return fail('DINE_IN_M1_VARIANT_REFS_REQUIRED');
  const groups=await readModifierGroups(c,{storeId:scope.storeId,branchId:scope.branchId,variantId:ref.variantId});
  const configured=evidence.lines.filter(x=>x.productId===l.productId);
  if(!configured.length){
   if(groups.length)return fail('DINE_IN_CONFIGURED_M1_SCHEMA_CHANGED');
   priced.push({...l});continue;
  }
  if(!groups.length)return fail('DINE_IN_CONFIGURED_M1_SCHEMA_CHANGED');
  for(const x of configured){
   if(schemaDigest(groups)!==x.schemaDigest)return fail('DINE_IN_CONFIGURED_M1_SCHEMA_CHANGED');
   let state:ModifierState|undefined;
   for(const s of x.selections)state=applyModifierGroup(groups,state,s.groupId,s.optionIds);
   const p=priceModifiers(groups,state);
   if(!p.valid||String(BigInt(l.unitMinor)+p.extraMinor)!==x.unitMinor||JSON.stringify(p.labels)!==JSON.stringify(x.labels))return fail('DINE_IN_CONFIGURED_M1_PRICE_CHANGED');
   priced.push({productId:l.productId,name:l.name,quantity:x.quantity,unitMinor:x.unitMinor,baseUnitMinor:l.unitMinor,extraUnitMinor:String(p.extraMinor),modifierSchemaDigest:x.schemaDigest,modifierSelections:x.selections,modifierLabels:p.labels,configurationId:x.configurationId,variantId:x.variantId});
  }
 }
 return priced;
}
