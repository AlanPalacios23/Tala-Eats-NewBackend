/** Host-managed LAB modifier definitions. No merchant write HTTP or order creation. */
import {createHash,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {OfferRef} from './food-catalog.ts';
import {retailerId} from './meta-catalog.ts';
import {whatsappTx,type WhatsAppLabConfig} from './db.ts';
export type ModifierOption={id:string,title:string,extraMinor:string};
export type ModifierGroup={id:string,title:string,min:number,max:number,options:ModifierOption[]};
export type ModifierSelection={groupId:string,optionIds:string[]};
export type ModifierState={schemaDigest:string,selections:ModifierSelection[]};
const id=/^[a-z][a-z0-9_]{0,23}$/;
const digest=(s:unknown)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
function fail():never{throw Error('M12_MODIFIER_INVALID');}
function title(s:unknown,max:number):string{
 if(typeof s!=='string'||!s.trim()||s.length>max||/[\u0000-\u001f\u007f]/.test(s))return fail();
 return s.trim();
}
export function validateModifierGroups(raw:unknown):ModifierGroup[]{
 if(!Array.isArray(raw)||raw.length>8)return fail();
 const groupIds=new Set<string>();
 return raw.map(g=>{
  if(!g||typeof g.id!=='string'||!id.test(g.id)||groupIds.has(g.id)||!Array.isArray(g.options)||g.options.length<1||g.options.length>8||
   !Number.isSafeInteger(g.min)||!Number.isSafeInteger(g.max)||g.min<0||g.max<1||g.min>g.max||g.max>g.options.length)return fail();
  groupIds.add(g.id);const optionIds=new Set<string>();
  const options=g.options.map((o:ModifierOption)=>{
   if(!o||typeof o.id!=='string'||!id.test(o.id)||optionIds.has(o.id)||typeof o.extraMinor!=='string'||!/^(0|[1-9][0-9]{0,6})$/.test(o.extraMinor)||BigInt(o.extraMinor)>1000000n)return fail();
   optionIds.add(o.id);
   return {id:o.id,title:title(o.title,40),extraMinor:o.extraMinor};
  });
  return {id:g.id,title:title(g.title,50),min:g.min,max:g.max,options};
 });
}
export function schemaDigest(groups:readonly ModifierGroup[]){return digest(groups);}
export async function readModifierGroups(c:PoolClient,ref:OfferRef){
 const r=await c.query<{groups:unknown}>('SELECT groups FROM tala_whatsapp_v2.food_modifier_schemas WHERE store_id=$1::uuid AND branch_id=$2::uuid AND variant_id=$3::uuid',[ref.storeId,ref.branchId,ref.variantId]);
 return validateModifierGroups(r.rows[0]?.groups??[]);
}
/** Only a trusted test host sets definitions; a real M6 merchant authorization adapter is still required. */
export async function setModifierGroupsLab(config:WhatsAppLabConfig,ref:OfferRef,raw:unknown){
 retailerId(ref);const groups=validateModifierGroups(raw);
 if(!config.foodCatalog||!await config.foodCatalog.read(ref))throw Error('M12_MODIFIER_OFFER_UNAVAILABLE');
 return whatsappTx(config,async c=>{
  await c.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1::uuid,$2::uuid,$3::uuid,$4::jsonb) ON CONFLICT(store_id,branch_id,variant_id) DO UPDATE SET groups=excluded.groups,updated_at=clock_timestamp()',[ref.storeId,ref.branchId,ref.variantId,JSON.stringify(groups)]);
  return {schemaDigest:schemaDigest(groups)};
 });
}
export function applyModifierGroup(groups:ModifierGroup[],old:ModifierState|undefined,groupId:string,optionIds:readonly string[]):ModifierState{
 const group=groups.find(g=>g.id===groupId);
 if(!group||!Array.isArray(optionIds)||optionIds.length<group.min||optionIds.length>group.max||new Set(optionIds).size!==optionIds.length||!optionIds.every(x=>group.options.some(o=>o.id===x)))return fail();
 const version=schemaDigest(groups);
 const selections=old?.schemaDigest===version?old.selections.filter(x=>x.groupId!==groupId):[];
 selections.push({groupId,optionIds:[...optionIds].sort()});
 return {schemaDigest:version,selections:selections.sort((a,b)=>a.groupId.localeCompare(b.groupId))};
}
export function priceModifiers(groups:ModifierGroup[],state?:ModifierState){
 if(state&&state.schemaDigest!==schemaDigest(groups))return {valid:false as const,missing:groups.map(g=>g.id),extraMinor:0n,labels:[] as string[]};
 let extraMinor=0n;const missing:string[]=[],labels:string[]=[];
 const selections=state?.selections??[];
 if(new Set(selections.map(x=>x.groupId)).size!==selections.length||selections.some(x=>!groups.some(g=>g.id===x.groupId)))return fail();
 for(const group of groups){
  const chosen=selections.find(x=>x.groupId===group.id)?.optionIds??[];
  if(chosen.length<group.min){missing.push(group.id);continue;}
  if(chosen.length>group.max||new Set(chosen).size!==chosen.length)return fail();
  for(const option of chosen){
   const value=group.options.find(o=>o.id===option);if(!value)return fail();
   extraMinor+=BigInt(value.extraMinor);labels.push(group.title+': '+value.title);
  }
 }
 return {valid:missing.length===0,missing,extraMinor,labels};
}
function canonical(value:unknown):unknown{
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
 return value;
}
export const cartModifierDigest=(lines:unknown)=>digest(canonical(lines));
export const flowTokenHash=(sender:string,token:string)=>digest([sender,token]);
export async function issueModifierFlow(c:PoolClient,input:{sender:string,lineRef:string,group:ModifierGroup,groups:ModifierGroup[],lines:unknown}){
 const token=randomBytes(24).toString('hex');
 await c.query("INSERT INTO tala_whatsapp_v2.modifier_flow_sessions(sender_hash,token_hash,line_ref,group_id,cart_digest,schema_digest,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes') ON CONFLICT(sender_hash) DO UPDATE SET token_hash=excluded.token_hash,line_ref=excluded.line_ref,group_id=excluded.group_id,cart_digest=excluded.cart_digest,schema_digest=excluded.schema_digest,expires_at=excluded.expires_at,consumed_at=NULL",
 [input.sender,flowTokenHash(input.sender,token),input.lineRef,input.group.id,cartModifierDigest(input.lines),schemaDigest(input.groups)]);
 return token;
}
