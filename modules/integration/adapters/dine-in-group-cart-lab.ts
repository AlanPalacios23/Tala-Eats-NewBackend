/** Shared draft only; identity, catalog, quote and order engines remain existing.
 * Individual contributions are owned by M4 participants. Group totals are
 * advisory; no checkout or payment authority is created here.
 */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {readOfferSnapshot} from '../../restaurants/src/catalog.js';
import {readModifierGroups,applyModifierGroup,priceModifiers,schemaDigest,type ModifierSelection,type ModifierState} from '../../../src/modules/whatsapp/modifiers.ts';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {inspectM6StockHold,reserveM6BranchStock} from '../m6-extension/reservations.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {normalizedCart,previewLinkedDineInQuote,previewDineInConfiguredDraftLab,inspectDineInConfiguredDraftLab,resolveLinkedBuyer,type CatalogLabConfig,type LinkedCartLine} from './catalog-checkout-lab.js';
import {createLabM1StripeAwaitingPayment} from '../m1-extension/stripe-test-orders.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {hostedWindowEnabled,HOSTED_HOLD_SECONDS,hostedExpiryFromHold} from './hosted-window-lab.js';
import {reserveHostedCheckoutMethodLab} from '../m8-extension/hosted-method-lab.js';
import {requireConfiguredHostedGate,verifyBoundConfiguredOrderLab} from './configured-order-evidence-lab.js';
import {createM8TestPayment} from './m8-test-boundary.js';
import {configuredOrderGate,canonicalConfiguredEvidence,type DineInConfigurationLine} from '../m1-extension/dine-in-configured-lines.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_GROUP_CART_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_CART_ONLY')return fail('DINE_IN_GROUP_CART_DISABLED');
}
type Scope={storeId:string;branchId:string};
type CustomDraftInput={variantId:string;quantity:number;expectedVariantVersion:number;schemaDigest:string;selections:ModifierSelection[];expectedTotalMinor:string};
type CustomDraftLine=CustomDraftInput&{name:string;baseUnitMinor:string;extraUnitMinor:string;unitMinor:string;labels:string[];configurationId:string};
type Contribution={customer_id:string;version:number;lines:LinkedCartLine[];custom_lines:CustomDraftLine[]};
function customGate(){guard();if(process.env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CUSTOM_DRAFT_ONLY')return fail('DINE_IN_CUSTOM_DRAFT_DISABLED');}
function configuredLines(rows:Contribution[]){
 return rows.flatMap(r=>[...r.lines,...r.custom_lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.expectedVariantVersion,configuration:{schemaDigest:l.schemaDigest,selections:l.selections,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,labels:l.labels}}))]);
}
function noCustom(rows:Contribution[]){if(rows.some(r=>r.custom_lines.length))return fail('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');}

type ReviewMode='individual'|'group';
type Quote=Awaited<ReturnType<typeof previewLinkedDineInQuote>>;
type ReviewSnapshot={required:string[];lines:LinkedCartLine[];quote:Quote;kind?:never};
type ConfiguredQuote=Awaited<ReturnType<typeof previewDineInConfiguredDraftLab>>;
type ConfiguredReviewSnapshot={kind:'configured_preview_v1';required:string[];lines:[];quote:ConfiguredQuote;contributions:Contribution[]};
type ReviewRow={review_id:string;payer_id:string;mode:ReviewMode;draft_digest:string;snapshot:ReviewSnapshot|ConfiguredReviewSnapshot;expires_at:Date};
export function groupCheckoutGate(){
 reviewGate();
 if(process.env.TALA_DINE_IN_GROUP_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_CHECKOUT_ONLY')return fail('DINE_IN_GROUP_CHECKOUT_DISABLED');
}
function reviewGate(){
 guard();
 if(process.env.TALA_DINE_IN_GROUP_REVIEW_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_REVIEW_ONLY')return fail('DINE_IN_GROUP_REVIEW_DISABLED');
}
function modeCheck(mode:unknown):ReviewMode{
 if(mode!=='individual'&&mode!=='group')return fail('DINE_IN_GROUP_REVIEW_INVALID');return mode;
}
function revision(id:string,version:number,rows:Contribution[],quote:Quote|null,mode:ReviewMode){
 return digest([mode==='group'?'group-cart-preview:v1':'group-cart-individual:v1',id,version,rows.map(r=>[r.customer_id,r.version,r.lines]),quote]);
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// JSONB may reorder object keys. Canonicalize this new plan's hash only;
// preserve the historical group review digest.
function stablePlanValue(value:unknown):unknown{
 if(Array.isArray(value))return value.map(stablePlanValue);
 if(value!==null&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,stablePlanValue(v)]));
 return value;
}
const planDigest=(value:unknown)=>digest(stablePlanValue(value));
function configuredBindingGate(){
 customGate();groupCheckoutGate();configuredOrderGate();
 if(process.env.TALA_DINE_IN_INTENT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_INTENT_ONLY'||process.env.TALA_DINE_IN_CONFIGURED_BIND_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_BIND_ONLY')return fail('DINE_IN_CONFIGURED_BIND_DISABLED');
}
function canonicalLines(scope:Scope,lines:LinkedCartLine[]){
 if(!Array.isArray(lines))return fail('DINE_IN_GROUP_CART_INVALID');
 return lines.length===0?[]:normalizedCart({...scope,lines}).lines.sort((a,b)=>a.variantId.localeCompare(b.variantId));
}
/** A reduction cannot add a variant, increase quantity or replace its frozen version. */
export function isStrictDraftReduction(before:ReadonlyArray<LinkedCartLine>,after:ReadonlyArray<LinkedCartLine>){
 return after.every(line=>before.some(old=>old.variantId===line.variantId&&old.expectedVariantVersion===line.expectedVariantVersion&&old.quantity>=line.quantity))&&after.reduce((n,l)=>n+l.quantity,0)<before.reduce((n,l)=>n+l.quantity,0);
}
export function aggregateDineInGroupLines(scope:Scope,contributions:ReadonlyArray<ReadonlyArray<LinkedCartLine>>){
 const combined=new Map<string,LinkedCartLine>();
 for(const lines of contributions){
  for(const line of canonicalLines(scope,[...lines])){
   const old=combined.get(line.variantId);
   if(old&&old.expectedVariantVersion!==line.expectedVariantVersion)return fail('DINE_IN_GROUP_VARIANT_CHANGED');
   const quantity=(old?.quantity??0)+line.quantity;
   if(quantity>100)return fail('DINE_IN_GROUP_QUANTITY_LIMIT');
   combined.set(line.variantId,{...line,quantity});
  }
 }
 if(combined.size>50)return fail('DINE_IN_GROUP_VARIANT_LIMIT');
 return canonicalLines(scope,[...combined.values()]);
}
/** Called only inside the canonical checkout binding transaction, with the
 * visit table already locked. A replay must match the original intent. */
export async function verifyGroupCheckoutClaimLab(c:PoolClient,input:{reviewId:string;sessionId:string;payerId:string;scope:Scope;sessionVersion:number;cartLines:LinkedCartLine[];quote:Quote;reviewExpires:number;idempotencyKey:string}){
 groupCheckoutGate();
 const row=(await c.query<ReviewRow&{intent_id:string|null}>(`SELECT r.review_id,r.payer_id,r.mode,r.draft_digest,r.snapshot,r.expires_at,g.intent_id
 FROM tala_integration_v2.dine_in_group_reviews r LEFT JOIN tala_integration_v2.dine_in_group_checkout_claims g ON g.review_id=r.review_id
 WHERE r.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND r.expires_at>clock_timestamp()`,[input.reviewId,input.sessionId,input.payerId])).rows[0];
 if(!row||input.idempotencyKey!=='group-review-'+input.reviewId||new Date(row.expires_at).getTime()!==input.reviewExpires)return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
 if(row.snapshot.kind==='configured_preview_v1')return fail('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
 if(JSON.stringify(canonicalLines(input.scope,row.snapshot.lines))!==JSON.stringify(canonicalLines(input.scope,input.cartLines))||row.snapshot.quote.totalMinor!==input.quote.totalMinor)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
 if(row.intent_id)return {intentId:row.intent_id,required:[] as string[]};
 const rows=(await c.query<Contribution>('SELECT customer_id,version,lines,custom_lines FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$1 ORDER BY customer_id',[input.sessionId])).rows.filter(r=>row.mode==='group'||r.customer_id===input.payerId);
 noCustom(rows);
 if(revision(input.sessionId,input.sessionVersion,rows,input.quote,row.mode)!==row.draft_digest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
 const required=rows.filter(r=>r.lines.length>0).map(r=>r.customer_id);
 if(!required.length||JSON.stringify(required)!==JSON.stringify(row.snapshot.required)||!required.includes(input.payerId))return fail('DINE_IN_GROUP_REVIEW_CHANGED');
 const approvals=(await c.query<{customer_id:string}>('SELECT customer_id FROM tala_integration_v2.dine_in_group_review_approvals WHERE review_id=$1',[input.reviewId])).rows.map(r=>r.customer_id);
 if(!required.every(id=>approvals.includes(id)))return fail('DINE_IN_GROUP_APPROVALS_REQUIRED');
 return {intentId:null,required};
}
export async function consumeGroupCheckoutClaimLab(c:PoolClient,input:{reviewId:string;intentId:string;sessionId:string;required:string[]}){
 groupCheckoutGate();
 if(!input.required.length)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
 const claim=await c.query('INSERT INTO tala_integration_v2.dine_in_group_checkout_claims(review_id,intent_id) VALUES($1,$2)',[input.reviewId,input.intentId]);
 if(claim.rowCount!==1)return fail('DINE_IN_GROUP_CLAIM_CONFLICT');
 const saved=await c.query(`INSERT INTO tala_integration_v2.dine_in_group_consumed_lines(review_id,session_id,customer_id,original_version,lines)
  SELECT $1,session_id,customer_id,version,lines FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$2 AND customer_id=ANY($3::uuid[]) AND jsonb_array_length(lines)>0 AND jsonb_array_length(custom_lines)=0 AND version<2147483646`,[input.reviewId,input.sessionId,input.required]);
 if(saved.rowCount!==input.required.length)return fail('DINE_IN_GROUP_CLAIM_CONFLICT');
 const consumed=await c.query("UPDATE tala_integration_v2.dine_in_group_cart_contributions SET lines='[]'::jsonb,version=version+1,updated_at=clock_timestamp() WHERE session_id=$1 AND customer_id=ANY($2::uuid[]) AND jsonb_array_length(lines)>0 AND jsonb_array_length(custom_lines)=0 AND version<2147483646",[input.sessionId,input.required]);
 if(consumed.rowCount!==input.required.length)return fail('DINE_IN_GROUP_CLAIM_CONFLICT');
}
export function createDineInGroupCartLab(config:CatalogLabConfig&Partial<Pick<StripeTestLabConfig,'paymentsPool'>>){
 async function transaction<T>(credential:string,sessionId:string,operationId:string|null,work:(c:PoolClient,actor:string,scope:Scope,version:number)=>Promise<T>,checkoutKey?:string){
  guard();const id=validUuid(sessionId);
  const targets:[typeof config.integrationPool,string][]=[[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']];
  await Promise.all(targets.map(async([pool,name])=>{
   const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(row?.db!==name||row.local!==true)return fail('DINE_IN_DB_ONLY');
  }));
  const profile=await requireLabAccountRole(config.usersPool,{sessionToken:credential,secret:config.usersPasswordPepper,allowedRoles:['customer']});
  const actor=validUuid(profile.userId),c=await config.integrationPool.connect();
  try{
   await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='10000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
   if(operationId)await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,936))',[actor+':'+operationId]);
   // Match canonical checkout and expiry lock order: buyer/key before table.
   const lockedBuyer=checkoutKey?await resolveLinkedBuyer(config,credential,c):null;
   if(checkoutKey)await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,7651))',[lockedBuyer+'|'+checkoutKey]);
   const row=(await c.query<{store_id:string;branch_id:string;version:number}>(`SELECT s.store_id,s.branch_id,s.version FROM tala_integration_v2.dine_in_sessions s
    JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id
    JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id
    WHERE s.id=$1 AND p.customer_id=$2 AND s.closed_at IS NULL AND t.enabled
    FOR UPDATE OF t`,[id,actor])).rows[0];
   if(!row)return fail('DINE_IN_SESSION_UNAVAILABLE');
   // Re-read after acquiring the same table lock as close and checkout binding.
   const open=await c.query('SELECT 1 FROM tala_integration_v2.dine_in_sessions WHERE id=$1 AND closed_at IS NULL',[id]);
   if(!open.rowCount)return fail('DINE_IN_SESSION_UNAVAILABLE');
   const currentBuyer=await resolveLinkedBuyer(config,credential,c);
   if(lockedBuyer&&lockedBuyer!==currentBuyer)return fail('M11_IDENTITY_LINK_REQUIRED');
   const result=await work(c,actor,{storeId:row.store_id,branchId:row.branch_id},row.version);
   await c.query('COMMIT');return result;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 async function read(c:PoolClient,id:string){
  return (await c.query<Contribution>('SELECT customer_id,version,lines,custom_lines FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$1 ORDER BY customer_id',[id])).rows;
 }
 async function active(c:PoolClient,id:string){
  return (await c.query<ReviewRow>('SELECT r.review_id,r.payer_id,r.mode,r.draft_digest,r.snapshot,r.expires_at FROM tala_integration_v2.dine_in_group_reviews r WHERE r.session_id=$1 AND r.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_group_checkout_claims g WHERE g.review_id=r.review_id) ORDER BY r.created_at DESC LIMIT 1',[id])).rows[0];
 }
 async function assertNoPendingGroup(c:PoolClient,id:string){
  const pending=await c.query("SELECT 1 FROM tala_integration_v2.dine_in_group_checkout_claims g JOIN tala_integration_v2.dine_in_group_reviews r ON r.review_id=g.review_id JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=g.intent_id WHERE r.session_id=$1 AND i.state NOT IN ('verified','expired') LIMIT 1",[id]);
  if(pending.rowCount)return fail('DINE_IN_GROUP_CHECKOUT_PENDING');
 }
 async function selected(c:PoolClient,id:string,actor:string,scope:Scope,version:number,mode:ReviewMode){
  const all=await read(c,id),rows=mode==='group'?all:all.filter(r=>r.customer_id===actor);
  noCustom(rows);
  const lines=aggregateDineInGroupLines(scope,rows.map(r=>r.lines));
  const quote=lines.length?await previewLinkedDineInQuote(config,{...scope,lines}):null;
  return {lines,quote,required:rows.filter(r=>r.lines.length>0).map(r=>r.customer_id),draftDigest:revision(id,version,rows,quote,mode)};
 }
 async function project(c:PoolClient,row:ReviewRow,actor:string){
  if(row.snapshot.kind==='configured_preview_v1')return fail('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
  const approved=(await c.query<{customer_id:string}>('SELECT customer_id FROM tala_integration_v2.dine_in_group_review_approvals WHERE review_id=$1',[row.review_id])).rows.map(r=>r.customer_id);
  const required=row.snapshot.required;
  const count=required.filter(x=>approved.includes(x)).length;
  return {reviewId:row.review_id,mode:row.mode,draftDigest:row.draft_digest,expiresAt:new Date(row.expires_at).toISOString(),quote:row.snapshot.quote,
   requiredApprovals:required.length,approvedCount:count,ownApproved:approved.includes(actor),isPayer:row.payer_id===actor,
   reviewComplete:required.length>0&&count===required.length,checkoutAuthorized:false as const,stockReserved:false as const,paymentConfirmed:false as const,commercialReady:false as const,testOnly:true as const};
 }
 async function configuredSelection(c:PoolClient,id:string,actor:string,scope:Scope,version:number,mode:ReviewMode){
  customGate();reviewGate();
  const all=await read(c,id),rows=mode==='group'?all:all.filter(r=>r.customer_id===actor);
  if(!rows.some(r=>r.custom_lines.length))return fail('DINE_IN_CUSTOM_REVIEW_EMPTY');
  const lines=configuredLines(rows);
  const quote=await previewDineInConfiguredDraftLab(config,c,scope,lines);
  const required=rows.filter(r=>r.lines.length||r.custom_lines.length).map(r=>r.customer_id);
  const draftDigest=digest(['configured-review:v1',id,version,mode,rows.map(r=>[r.customer_id,r.version,r.lines,r.custom_lines]),quote]);
  return {quote,required,draftDigest,contributions:rows};
 }
 async function projectConfigured(c:PoolClient,row:ReviewRow,actor:string){
  if(row.snapshot.kind!=='configured_preview_v1'||!row.snapshot.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
  const approved=(await c.query<{customer_id:string}>('SELECT customer_id FROM tala_integration_v2.dine_in_group_review_approvals WHERE review_id=$1',[row.review_id])).rows.map(r=>r.customer_id);
  const count=row.snapshot.required.filter(x=>approved.includes(x)).length;
  // No identity of other contributors or internal product IDs are exposed.
  const {lines,...totals}=row.snapshot.quote;
  return {reviewId:row.review_id,mode:row.mode,draftDigest:row.draft_digest,expiresAt:new Date(row.expires_at).toISOString(),quote:{...totals,lines:lines.map(({name,quantity,unitMinor,labels})=>({name,quantity,unitMinor,labels}))},requiredApprovals:row.snapshot.required.length,approvedCount:count,ownApproved:approved.includes(actor),isPayer:row.payer_id===actor,reviewComplete:count===row.snapshot.required.length,checkoutAuthorized:false as const,previewOnly:true as const};
 }
 async function configuredPlan(c:PoolClient,actor:string,scope:Scope,version:number,id:string,rid:string,expectedDraftDigest:string,claimedIntent?:string){
    const row=claimedIntent?(await c.query<ReviewRow>(`SELECT r.review_id,r.payer_id,r.mode,r.draft_digest,r.snapshot,r.expires_at FROM tala_integration_v2.dine_in_group_reviews r
      JOIN tala_integration_v2.dine_in_group_checkout_claims g ON g.review_id=r.review_id WHERE r.review_id=$1 AND r.session_id=$2 AND g.intent_id=$3 AND r.expires_at>clock_timestamp()`,[rid,id,claimedIntent])).rows[0]:await active(c,id);
    if(!row||row.review_id!==rid||row.payer_id!==actor||row.snapshot.kind!=='configured_preview_v1')return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
    if(row.draft_digest!==expectedDraftDigest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    if(!claimedIntent)await assertNoPendingGroup(c,id);
    const fresh=await configuredSelection(c,id,actor,scope,version,row.mode);
    if(fresh.draftDigest!==row.draft_digest||!fresh.required.length||JSON.stringify(fresh.required)!==JSON.stringify(row.snapshot.required))return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const approved=(await c.query<{customer_id:string}>('SELECT customer_id FROM tala_integration_v2.dine_in_group_review_approvals WHERE review_id=$1',[rid])).rows.map(x=>x.customer_id);
    if(!fresh.required.every(x=>approved.includes(x)))return fail('DINE_IN_GROUP_APPROVALS_REQUIRED');
    const verified=await inspectDineInConfiguredDraftLab(config,c,scope,configuredLines(fresh.contributions));
    if(digest(verified.quote)!==digest(fresh.quote))return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const refs=verified.baseOffers.map(x=>({productId:x.productId,variantId:x.variantId}));
    const base=verified.baseOffers.map(x=>({productId:x.productId,name:x.name,unitMinor:x.unitMinor,quantity:x.quantity}));
    const configured=new Map<string,DineInConfigurationLine>();
    for(const contribution of fresh.contributions)for(const l of contribution.custom_lines){
     const ref=refs.find(x=>x.variantId===l.variantId);
     if(!ref)return fail('M11_VARIANT_NOT_MAPPED');
     const selections=l.selections.map(x=>({groupId:x.groupId,optionIds:[...x.optionIds].sort()})).sort((a,b)=>a.groupId.localeCompare(b.groupId));
     const key=digest([l.variantId,l.schemaDigest,selections]);
     const old=configured.get(key);
     if(old&&(old.unitMinor!==l.unitMinor||JSON.stringify(old.labels)!==JSON.stringify(l.labels)))return fail('DINE_IN_CUSTOM_DRAFT_PRICE_CHANGED');
     configured.set(key,{...ref,quantity:(old?.quantity??0)+l.quantity,schemaDigest:l.schemaDigest,selections,unitMinor:l.unitMinor,labels:l.labels});
    }
    const evidence=canonicalConfiguredEvidence({reviewId:rid,draftDigest:row.draft_digest,expectedTotalMinor:verified.quote.totalMinor,lines:[...configured.values()]},base,refs);
    const visit=(await c.query<{table_id:string}>('SELECT table_id FROM tala_integration_v2.dine_in_sessions WHERE id=$1 AND closed_at IS NULL',[id])).rows[0];
    if(!visit||Date.now()>=new Date(row.expires_at).getTime())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    return {restaurantId:verified.restaurantId,scope:{...scope,sessionId:id,tableId:visit.table_id},sessionVersion:version,reviewExpires:new Date(row.expires_at).getTime(),baseLines:base,variantRefs:refs,reserveLines:verified.baseOffers.map(x=>({variantId:x.variantId,quantity:x.quantity,expectedVersion:x.expectedVersion,expectedPriceMinor:x.unitMinor,expectedName:x.name})),evidence,previewOnly:true as const,checkoutAuthorized:false as const,stockReserved:false as const,paymentAuthorized:false as const};
 }
 return Object.freeze({
  async previewChatReview(credential:string,sessionId:string,mode:ReviewMode){
   reviewGate();const id=validUuid(sessionId);modeCheck(mode);
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const plain=!(await read(c,id)).some(r=>(mode==='group'||r.customer_id===actor)&&r.custom_lines.length);
    const fresh=plain?await selected(c,id,actor,scope,version,mode):await configuredSelection(c,id,actor,scope,version,mode);
    if(!fresh.quote||!fresh.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_EMPTY');
    return {...fresh.quote,plain,draftDigest:fresh.draftDigest};
   });
  },
  async readChatReview(credential:string,sessionId:string){
   reviewGate();const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor)=>{
    const row=await active(c,id);
    if(!row||!row.snapshot.required.includes(actor))return null;
    if(row.snapshot.kind==='configured_preview_v1'){customGate();return projectConfigured(c,row,actor);}
    return {...await project(c,row,actor),plain:true};
   });
  },
  async previewConfiguredReview(credential:string,sessionId:string,mode:ReviewMode){
   customGate();reviewGate();const id=validUuid(sessionId);modeCheck(mode);
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const fresh=await configuredSelection(c,id,actor,scope,version,mode);
    if(!fresh.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_EMPTY');
    return {draftDigest:fresh.draftDigest,totalMinor:fresh.quote.totalMinor,itemsMinor:fresh.quote.itemsMinor,serviceFeeMinor:fresh.quote.serviceFeeMinor,requiredApprovals:fresh.required.length,lines:fresh.quote.lines.map(({name,quantity,unitMinor,labels})=>({name,quantity,unitMinor,labels})),checkoutAuthorized:false as const};
   });
  },
  async freezeConfiguredReview(credential:string,input:{sessionId:string;operationId:string;mode:ReviewMode;expectedDraftDigest:string}){
   customGate();reviewGate();const id=validUuid(input.sessionId),op=validUuid(input.operationId),mode=modeCheck(input.mode);
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,op,async(c,actor,scope,version)=>{
    const fingerprint=digest(['configured-freeze:v1',id,mode,input.expectedDraftDigest]);
    const prior=(await c.query<{request_digest:string}>('SELECT request_digest FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    const existing=await active(c,id);
    if(prior){
     if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');
     if(!existing||existing.review_id!==op||existing.payer_id!==actor)return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
     return {...await projectConfigured(c,existing,actor),replayed:true};
    }
    await assertNoPendingGroup(c,id);
    if(existing)return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const fresh=await configuredSelection(c,id,actor,scope,version,mode);
    if(!fresh.required.includes(actor)||fresh.draftDigest!==input.expectedDraftDigest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const snapshot:ConfiguredReviewSnapshot={kind:'configured_preview_v1',required:fresh.required,lines:[],quote:fresh.quote,contributions:fresh.contributions};
    const row=(await c.query<ReviewRow>(`INSERT INTO tala_integration_v2.dine_in_group_reviews(review_id,session_id,payer_id,mode,draft_digest,snapshot,expires_at)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,clock_timestamp()+CASE WHEN $4='group' THEN interval '4 minutes' ELSE interval '2 minutes' END) RETURNING review_id,payer_id,mode,draft_digest,snapshot,expires_at`,[op,id,actor,mode,fresh.draftDigest,JSON.stringify(snapshot)])).rows[0];
    if(!row)return fail('DINE_IN_GROUP_REVIEW_INVALID');
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_review_approvals(review_id,session_id,customer_id) VALUES($1,$2,$3)',[op,id,actor]);
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify({reviewId:op})]);
    return {...await projectConfigured(c,row,actor),replayed:false};
   });
  },
  /** Discover only the current review of an authenticated contributor. */
  /** Internal non-executable plan. Only payer, complete approvals, current
   * review and canonical mapping. Does not claim the review or mutate stock. */
  async inspectConfiguredOrderPlan(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string}){
   customGate();reviewGate();const id=validUuid(input.sessionId),rid=validUuid(input.reviewId);
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,(c,actor,scope,version)=>configuredPlan(c,actor,scope,version,id,rid,input.expectedDraftDigest));
  },
  /** Freeze the approved plan in the existing checkout intent. Until the
   * configured executor is certified, this claim is explicitly non-executable.
   * Keep contributions intact: ordinary uncommitted expiry releases the fence
   * without needing to reconstruct or restore a personalized draft. */
  async bindConfiguredOrderPlan(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string;confirmed:true}){
   configuredBindingGate();
   if(input.confirmed!==true)return fail('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED');
   const id=validUuid(input.sessionId),rid=validUuid(input.reviewId),key='configured-review-'+rid;
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const buyer=await resolveLinkedBuyer(config,credential,c);
    type Plan=Awaited<ReturnType<typeof configuredPlan>>;
    const prior=(await c.query<{intent_id:string;state:string;m1_order_id:string|null;m8_payment_id:string|null;request_hash:string;plan_digest:string;plan:Plan;review_digest:string;expected_total_minor:string}>(`SELECT i.intent_id,i.state,i.m1_order_id,i.m8_payment_id,i.request_hash,p.plan_digest,p.plan,b.review_digest,b.expected_total_minor::text
      FROM tala_integration_v2.dine_in_configured_intent_plans p JOIN tala_integration_v2.dine_in_group_reviews r ON r.review_id=p.review_id
      JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=p.intent_id
      JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
      WHERE p.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND i.m4_customer_id=$3 AND i.m1_buyer_id=$4 AND i.idempotency_key=$5 AND b.session_id=$2 AND b.customer_id=$3 AND b.store_id=$6 AND b.branch_id=$7`,[rid,id,actor,buyer,key,scope.storeId,scope.branchId])).rows[0];
    if(prior){
     if(prior.review_digest!==input.expectedDraftDigest||prior.plan.evidence.draftDigest!==input.expectedDraftDigest||prior.plan.evidence.expectedTotalMinor!==prior.expected_total_minor||prior.plan_digest!==planDigest(prior.plan)||prior.request_hash!==planDigest(['configured-intent:v1',buyer,actor,key,prior.plan_digest]))return fail('DINE_IN_CONFIGURED_BIND_CONFLICT');
     const hold=await inspectM6StockHold(config.restaurantsPool,prior.intent_id);
     return {intentId:prior.intent_id,reviewId:rid,state:prior.state,plan:prior.plan,replayed:true,checkoutAuthorized:false as const,stockReserved:hold?.state==='reserved'&&Date.parse(hold.expiresAt)>Date.now(),paymentCreated:prior.m8_payment_id!==null,orderId:prior.m1_order_id,paymentId:prior.m8_payment_id};
    }
    const plan=await configuredPlan(c,actor,scope,version,id,rid,input.expectedDraftDigest);
    const checksum=planDigest(plan),requestHash=planDigest(['configured-intent:v1',buyer,actor,key,checksum]);
    if((await c.query('SELECT 1 FROM tala_integration_v2.inventory_checkout_intents WHERE buyer_m1_id=$1 AND idempotency_key=$2',[buyer,key])).rowCount)return fail('M11_CHECKOUT_PAYMENT_METHOD_CONFLICT');
    const intent=(await c.query<{intent_id:string}>(`INSERT INTO tala_integration_v2.stripe_test_checkout_intents(m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(m1_buyer_id,idempotency_key) DO NOTHING RETURNING intent_id`,[actor,buyer,key,requestHash,scope.storeId,scope.branchId])).rows[0];
    if(!intent)return fail('DINE_IN_CONFIGURED_BIND_CONFLICT');
    await c.query('INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,\'stripe.started\')',[intent.intent_id]);
    if(plan.reviewExpires<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    await c.query('INSERT INTO tala_integration_v2.dine_in_checkout_bindings(intent_id,session_id,customer_id,store_id,branch_id,review_digest,expected_total_minor,review_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[intent.intent_id,id,actor,scope.storeId,scope.branchId,input.expectedDraftDigest,plan.evidence.expectedTotalMinor,new Date(plan.reviewExpires)]);
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_checkout_claims(review_id,intent_id) VALUES($1,$2)',[rid,intent.intent_id]);
    await c.query('INSERT INTO tala_integration_v2.dine_in_configured_intent_plans(intent_id,review_id,plan_digest,plan) VALUES($1,$2,$3,$4::jsonb)',[intent.intent_id,rid,checksum,JSON.stringify(plan)]);
    return {intentId:intent.intent_id,reviewId:rid,state:'started',plan,replayed:false,checkoutAuthorized:false as const,stockReserved:false as const,paymentCreated:false as const,orderId:null,paymentId:null};
   },key);
  },
  /** Reserve only the immutable plan's base inventory using the existing M6
   * hold. The buyer/key and table locks serialize with expiry and edits.
   * If M6 commits before M11, a retry discovers the hold by the same intent ID
   * and verifies the canonical fingerprint instead of reserving twice. */
  async reserveConfiguredOrderPlan(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string;confirmed:true;hosted?:true}){
   configuredBindingGate();
   if(process.env.TALA_DINE_IN_CONFIGURED_RESERVE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_RESERVE_ONLY'||process.env.TALA_DINE_IN_STOCK_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY')return fail('DINE_IN_CONFIGURED_RESERVE_DISABLED');
   if(input.confirmed!==true)return fail('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED');
   const hosted=input.hosted===true;
   if(input.hosted!==undefined){
    requireConfiguredHostedGate();
    if(!hosted||!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'||process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY')return fail('DINE_IN_HOSTED_DISABLED');
   }
   const id=validUuid(input.sessionId),rid=validUuid(input.reviewId),key='configured-review-'+rid;
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const buyer=await resolveLinkedBuyer(config,credential,c);
    type Plan=Awaited<ReturnType<typeof configuredPlan>>;
    const row=(await c.query<{intent_id:string;state:string;request_hash:string;plan_digest:string;plan:Plan;review_digest:string;expected_total_minor:string;review_expires_at:Date;m1_order_id:string|null;m8_payment_id:string|null}>(`SELECT i.intent_id,i.state,i.request_hash,i.m1_order_id,i.m8_payment_id,p.plan_digest,p.plan,b.review_digest,b.expected_total_minor::text,b.review_expires_at
      FROM tala_integration_v2.dine_in_configured_intent_plans p JOIN tala_integration_v2.dine_in_group_reviews r ON r.review_id=p.review_id
      JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=p.intent_id
      JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
      WHERE p.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND i.m4_customer_id=$3 AND i.m1_buyer_id=$4 AND i.idempotency_key=$5 AND b.session_id=$2 AND b.customer_id=$3 AND b.store_id=$6 AND b.branch_id=$7`,[rid,id,actor,buyer,key,scope.storeId,scope.branchId])).rows[0];
    if(!row||!['started','reserved'].includes(row.state)||row.m1_order_id||row.m8_payment_id)return fail('DINE_IN_INTENT_NOT_PREPARABLE');
    const plan=row.plan,expires=new Date(row.review_expires_at).getTime();
    if(row.review_digest!==input.expectedDraftDigest||plan.evidence.draftDigest!==input.expectedDraftDigest||plan.evidence.reviewId!==rid||plan.evidence.expectedTotalMinor!==row.expected_total_minor||plan.reviewExpires!==expires||plan.sessionVersion!==version||plan.scope.sessionId!==id||plan.scope.storeId!==scope.storeId||plan.scope.branchId!==scope.branchId||row.plan_digest!==planDigest(plan)||row.request_hash!==planDigest(['configured-intent:v1',buyer,actor,key,row.plan_digest]))return fail('DINE_IN_CONFIGURED_BIND_CONFLICT');
    if(expires<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    const previous=await inspectM6StockHold(config.restaurantsPool,row.intent_id);
    if(!previous){
     if(row.state!=='started')return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
     const fresh=await configuredPlan(c,actor,scope,version,id,rid,input.expectedDraftDigest,row.intent_id);
     if(planDigest(fresh)!==row.plan_digest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    }else{
     if(previous.state!=='reserved'||previous.orderId||Date.parse(previous.expiresAt)<=Date.now())return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    }
    if(expires<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    const hold=await reserveM6BranchStock(config.restaurantsPool,{holdId:row.intent_id,...scope,lines:plan.reserveLines,ttlSeconds:hosted?HOSTED_HOLD_SECONDS:300,fulfillment:'dine_in',...(hosted?{hostedWindow:true as const}:{})});
    if(hold.state!=='reserved'||Date.parse(hold.expiresAt)<=Date.now())return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    // If the review expired while M6 was committing, leave the durable hold
    // discoverable for the existing expiry coordinator; do not advance M11.
    if(expires<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    const changed=await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',updated_at=clock_timestamp() WHERE intent_id=$1 AND state IN ('started','reserved') AND m1_order_id IS NULL AND m8_payment_id IS NULL",[row.intent_id]);
    if(changed.rowCount!==1)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.reserved') ON CONFLICT DO NOTHING",[row.intent_id]);
    return {intentId:row.intent_id,reviewId:rid,state:'reserved' as const,holdExpiresAt:hold.expiresAt,replayed:hold.replayed,stockReserved:true as const,orderCreated:false as const,paymentCreated:false as const,checkoutAuthorized:false as const,commercialReady:false as const};
   },key);
  },
  /** Host-only pending order from the durable M11 plan and matching M6 hold.
   * No M8 payment, provider issuance or contribution consumption. */
  async commitConfiguredPendingOrder(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string;confirmed:true;hosted?:true}){
   configuredBindingGate();
   if(process.env.TALA_DINE_IN_CONFIGURED_PENDING_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_PENDING_ONLY'||process.env.TALA_DINE_IN_CONFIGURED_RESERVE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_RESERVE_ONLY'||process.env.TALA_DINE_IN_STOCK_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY')return fail('DINE_IN_CONFIGURED_PENDING_DISABLED');
   if(input.confirmed!==true)return fail('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED');
   const hosted=input.hosted===true;
   if(input.hosted!==undefined){
    requireConfiguredHostedGate();
    if(!hosted||!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'||process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY')return fail('DINE_IN_HOSTED_DISABLED');
   }
   const id=validUuid(input.sessionId),rid=validUuid(input.reviewId),key='configured-review-'+rid;
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const buyer=await resolveLinkedBuyer(config,credential,c);
    type Plan=Awaited<ReturnType<typeof configuredPlan>>;
    const row=(await c.query<{intent_id:string;state:string;request_hash:string;plan_digest:string;plan:Plan;review_digest:string;expected_total_minor:string;review_expires_at:Date;m1_order_id:string|null;m8_payment_id:string|null;table_id:string}>(`SELECT i.intent_id,i.state,i.request_hash,i.m1_order_id,i.m8_payment_id,p.plan_digest,p.plan,b.review_digest,b.expected_total_minor::text,b.review_expires_at,s.table_id
      FROM tala_integration_v2.dine_in_configured_intent_plans p JOIN tala_integration_v2.dine_in_group_reviews r ON r.review_id=p.review_id
      JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=p.intent_id
      JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
      JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id
      WHERE p.review_id=$1 AND r.session_id=$2 AND r.payer_id=$3 AND i.m4_customer_id=$3 AND i.m1_buyer_id=$4 AND i.idempotency_key=$5 AND b.session_id=$2 AND b.customer_id=$3 AND b.store_id=$6 AND b.branch_id=$7`,[rid,id,actor,buyer,key,scope.storeId,scope.branchId])).rows[0];
    if(!row||!['reserved','order_created'].includes(row.state)||row.m8_payment_id)return fail('DINE_IN_INTENT_NOT_PREPARABLE');
    const plan=row.plan,expires=new Date(row.review_expires_at).getTime();
    if(row.review_digest!==input.expectedDraftDigest||plan.evidence.draftDigest!==input.expectedDraftDigest||plan.evidence.reviewId!==rid||plan.evidence.expectedTotalMinor!==row.expected_total_minor||plan.reviewExpires!==expires||plan.sessionVersion!==version||plan.scope.sessionId!==id||plan.scope.tableId!==row.table_id||plan.scope.storeId!==scope.storeId||plan.scope.branchId!==scope.branchId||row.plan_digest!==planDigest(plan)||row.request_hash!==planDigest(['configured-intent:v1',buyer,actor,key,row.plan_digest]))return fail('DINE_IN_CONFIGURED_BIND_CONFLICT');
    const before=await inspectM6StockHold(config.restaurantsPool,row.intent_id);
    if(!before||before.state!=='reserved'||before.orderId)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    // Recheck exact fingerprint by invoking the idempotent M6 reserve port.
    const hold=await reserveM6BranchStock(config.restaurantsPool,{holdId:row.intent_id,...scope,lines:plan.reserveLines,ttlSeconds:hosted?HOSTED_HOLD_SECONDS:300,fulfillment:'dine_in',...(hosted?{hostedWindow:true as const}:{})});
    if(!hold.replayed||hold.state!=='reserved'||hold.lines.length!==plan.reserveLines.length||plan.reserveLines.some(l=>!hold.lines.some(h=>h.variantId===l.variantId&&h.quantity===l.quantity&&h.variantVersion===l.expectedVersion&&h.priceMinor===l.expectedPriceMinor&&h.name===l.expectedName)))return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(hosted)hostedExpiryFromHold(hold.expiresAt);
    const prior=(await config.ordersPool.query<{id:string}>('SELECT id FROM tala_core_v2.orders WHERE buyer_id=$1 AND idempotency_key=$2',[buyer,key])).rows[0];
    if(row.m1_order_id&&prior?.id!==row.m1_order_id)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(!prior&&(expires<=Date.now()||Date.parse(hold.expiresAt)<=Date.now()||row.state!=='reserved'))return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    // M1 rechecks the frozen base rows and modifier schema under its locks.
    // Retry after interrupted commit uses the same buyer/key and full evidence.
    const order=await createLabM1StripeAwaitingPayment(config.ordersPool,buyer,{restaurantId:plan.restaurantId,lines:plan.baseLines,idempotencyKey:key,fulfillment:'dine_in',dineInContext:plan.scope,dineInVariantRefs:plan.variantRefs,dineInConfigured:plan.evidence});
    if(order.status!=='awaiting_payment'||order.totalMinor!==row.expected_total_minor||row.m1_order_id&&row.m1_order_id!==order.orderId)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    const stored=(await config.ordersPool.query<{price_snapshot:unknown}>('SELECT price_snapshot FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND payment_status=\'pending\'',[order.orderId,buyer])).rows[0];
    if(!stored)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    await assertStoredM1OrderLines(config.ordersPool,order.orderId,stored.price_snapshot);
    const changed=await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='order_created',m1_order_id=$2,updated_at=clock_timestamp() WHERE intent_id=$1 AND state IN ('reserved','order_created') AND (m1_order_id IS NULL OR m1_order_id=$2) AND m8_payment_id IS NULL",[row.intent_id,order.orderId]);
    if(changed.rowCount!==1)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.order_created') ON CONFLICT DO NOTHING",[row.intent_id]);
    return {intentId:row.intent_id,reviewId:rid,orderId:order.orderId,totalMinor:order.totalMinor,state:'order_created' as const,replayed:order.replayed,stockReserved:true as const,paymentCreated:false as const,paymentAuthorized:false as const,commercialReady:false as const};
   },key);
  },
  /** Complete local payment preparation only; never issue a Stripe intent
   * or hosted URL. Same operation key is used by unpaid compensation. */
  async prepareConfiguredLocalPayment(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string;confirmed:true;hosted?:true}){
   configuredBindingGate();
   if(process.env.TALA_DINE_IN_CONFIGURED_PENDING_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_PENDING_ONLY'||process.env.TALA_DINE_IN_CONFIGURED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_CANCEL_ONLY'||process.env.TALA_DINE_IN_PENDING_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_PENDING_CHECKOUT_ONLY')return fail('DINE_IN_CONFIGURED_PENDING_DISABLED');
   if(input.confirmed!==true)return fail('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED');
   const hosted=input.hosted===true;
   if(input.hosted!==undefined){
    requireConfiguredHostedGate();
    if(!hosted||!hostedWindowEnabled()||process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY'||process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY')return fail('DINE_IN_HOSTED_DISABLED');
   }
   const id=validUuid(input.sessionId),rid=validUuid(input.reviewId),key='configured-review-'+rid;
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   const paymentsPool=config.paymentsPool;
   if(!paymentsPool)return fail('DINE_IN_CONFIGURED_PENDING_DISABLED');
   const paymentsDb=(await paymentsPool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(paymentsDb?.db!=='tala_payments_v2_test'||paymentsDb.local!==true)return fail('DINE_IN_DB_ONLY');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const buyer=await resolveLinkedBuyer(config,credential,c);
    const i=(await c.query<{intent_id:string;state:string;request_hash:string;m1_buyer_id:string;m4_customer_id:string;idempotency_key:string;store_id:string;branch_id:string;m1_order_id:string|null;m8_payment_id:string|null;review_digest:string;review_expires_at:Date;expected_total_minor:string;table_id:string}>(`SELECT i.*,b.review_digest,b.review_expires_at,b.expected_total_minor::text,s.table_id
     FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_configured_intent_plans p ON p.intent_id=i.intent_id
     JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id
     WHERE p.review_id=$1 AND b.session_id=$2 AND b.customer_id=$3 AND i.m1_buyer_id=$4 AND i.m4_customer_id=$3 AND i.idempotency_key=$5 AND b.store_id=$6 AND b.branch_id=$7`,[rid,id,actor,buyer,key,scope.storeId,scope.branchId])).rows[0];
    if(!i||!['order_created','payment_created'].includes(i.state)||!i.m1_order_id||i.review_digest!==input.expectedDraftDigest)return fail('DINE_IN_INTENT_NOT_PREPARABLE');
    if(new Date(i.review_expires_at).getTime()<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    if((await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[i.intent_id])).rowCount)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    const order=(await config.ordersPool.query<{restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>}>(`SELECT restaurant_id,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3 AND fulfillment='dine_in' AND status='awaiting_payment' AND payment_status='pending' AND payment_method='stripe' AND dine_in_store_id=$4 AND dine_in_branch_id=$5 AND dine_in_table_id=$6 AND dine_in_session_id=$7`,[i.m1_order_id,buyer,key,scope.storeId,scope.branchId,i.table_id,id])).rows[0];
    const hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
    if(!order||!hold||hold.state!=='reserved'||hold.orderId||Date.parse(hold.expiresAt)<=Date.now())return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(hosted)hostedExpiryFromHold(hold.expiresAt);
    const verified=await verifyBoundConfiguredOrderLab(c,i,order,hold);
    if(verified.plan.sessionVersion!==version||order.total_minor!==i.expected_total_minor)return fail('DINE_IN_CONFIGURED_BIND_CONFLICT');
    await assertStoredM1OrderLines(config.ordersPool,i.m1_order_id,order.price_snapshot);
    if(new Date(i.review_expires_at).getTime()<=Date.now())return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
    const payment=await createM8TestPayment(paymentsPool,{actorId:actor,canCreatePayments:true},{operationId:i.intent_id,orderRef:i.m1_order_id,customerRef:actor,amountCents:Number(order.total_minor),currency:'MXN'});
    if(payment.state!=='pending'||i.m8_payment_id&&i.m8_payment_id!==payment.id)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    if(hosted)await reserveHostedCheckoutMethodLab(paymentsPool,{paymentId:payment.id,orderId:i.m1_order_id,customerId:actor,totalMinor:order.total_minor});
    const local=(await paymentsPool.query<{ok:boolean}>(`SELECT EXISTS(SELECT 1 FROM tala_payments_v2.payments p WHERE p.id=$1 AND p.provider='simulated_lab' AND p.provider_ref IS NULL AND p.state='pending' AND p.order_ref=$2 AND p.customer_ref=$3 AND p.amount_cents=$4 AND p.currency='MXN' AND (CASE WHEN $5::boolean THEN EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods m WHERE m.payment_id=p.id AND m.method='hosted_checkout') ELSE NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods m WHERE m.payment_id=p.id) END) AND NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents t WHERE t.payment_id=p.id)) AS ok`,[payment.id,i.m1_order_id,actor,order.total_minor,hosted])).rows[0];
    if(local?.ok!==true)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    const updated=await c.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='payment_created',m8_payment_id=$2,updated_at=clock_timestamp() WHERE intent_id=$1 AND state IN ('order_created','payment_created') AND (m8_payment_id IS NULL OR m8_payment_id=$2)",[i.intent_id,payment.id]);
    if(updated.rowCount!==1)return fail('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
    await c.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.payment_created') ON CONFLICT DO NOTHING",[i.intent_id]);
    return {intentId:i.intent_id,orderId:i.m1_order_id,paymentId:payment.id,totalMinor:order.total_minor,state:'payment_created' as const,replayed:i.m8_payment_id!==null,providerIssued:false as const,paymentAuthorized:false as const,commercialReady:false as const};
   },key);
  },
  async readActiveConfiguredReview(credential:string,sessionId:string){
   customGate();reviewGate();const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor)=>{
    const row=await active(c,id);
    if(!row||row.snapshot.kind!=='configured_preview_v1'||!row.snapshot.required.includes(actor))return null;
    return projectConfigured(c,row,actor);
   });
  },
  async readConfiguredReview(credential:string,sessionId:string,reviewId:string){
   customGate();reviewGate();const id=validUuid(sessionId),rid=validUuid(reviewId);
   return transaction(credential,id,null,async(c,actor)=>{
    const row=await active(c,id);
    if(!row||row.review_id!==rid)return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
    return projectConfigured(c,row,actor);
   });
  },
  async approveConfiguredReview(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string}){
   customGate();reviewGate();const id=validUuid(input.sessionId),rid=validUuid(input.reviewId);
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const row=await active(c,id);
    if(!row||row.review_id!==rid||row.snapshot.kind!=='configured_preview_v1'||!row.snapshot.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
    if(row.draft_digest!==input.expectedDraftDigest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const fresh=await configuredSelection(c,id,row.payer_id,scope,version,row.mode);
    if(fresh.draftDigest!==row.draft_digest||Date.now()>=new Date(row.expires_at).getTime())return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_review_approvals(review_id,session_id,customer_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[rid,id,actor]);
    return projectConfigured(c,row,actor);
   });
  },
  async replaceOwn(credential:string,input:{sessionId:string;operationId:string;expectedVersion:number;lines:LinkedCartLine[]}){
   const id=validUuid(input.sessionId),op=validUuid(input.operationId);
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>=2147483646)return fail('DINE_IN_GROUP_VERSION_INVALID');
   return transaction(credential,id,op,async(c,actor,scope)=>{
    const lines=canonicalLines(scope,input.lines),fingerprint=digest(['group-cart-replace:v1',id,input.expectedVersion,lines]);
    const prior=(await c.query<{request_digest:string;result:{sessionId:string;version:number;lines:LinkedCartLine[];checkoutAuthorized:false}}>('SELECT request_digest,result FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    if(prior){if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');return {...prior.result,replayed:true};}
    await assertNoPendingGroup(c,id);
    if(await active(c,id))return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    if((own?.version??0)!==input.expectedVersion)return fail('DINE_IN_GROUP_VERSION_CONFLICT');
    const version=input.expectedVersion+1;
    const customLines=own?.custom_lines??[];
    if(lines.length+customLines.length>50)return fail('DINE_IN_GROUP_VARIANT_LIMIT');
    // Strict owner-only reductions are repairs, not quotes. Review and checkout still reprice all lines.
    if(isStrictDraftReduction(own?.lines??[],lines)){
     // Preserve custom lines, versions, operation fingerprint and fences.
    }else if(all.some(r=>r.custom_lines.length)){
     customGate();
     const candidate=[...all.filter(r=>r.customer_id!==actor),{customer_id:actor,version,lines,custom_lines:customLines}];
     const mixed=configuredLines(candidate);
     if(mixed.length)await previewDineInConfiguredDraftLab(config,c,scope,mixed);
    }else{
     const aggregate=aggregateDineInGroupLines(scope,[...all.filter(r=>r.customer_id!==actor).map(r=>r.lines),lines]);
     if(aggregate.length)await previewLinkedDineInQuote(config,{...scope,lines:aggregate});
    }
    await c.query(`INSERT INTO tala_integration_v2.dine_in_group_cart_contributions(session_id,customer_id,version,lines)
     VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(session_id,customer_id) DO UPDATE SET version=EXCLUDED.version,lines=EXCLUDED.lines,updated_at=clock_timestamp()`,[id,actor,version,JSON.stringify(lines)]);
    const result={sessionId:id,version,lines,checkoutAuthorized:false as const};
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify(result)]);
    return {...result,replayed:false};
   });
  },
  /** Durable owner-scoped configuration, strictly non-executable. Distinct
   * option sets may coexist for one variant; no client-supplied price is stored. */
  async saveOwnCustomization(credential:string,input:{sessionId:string;operationId:string;expectedVersion:number;line:CustomDraftInput}){
   customGate();const id=validUuid(input.sessionId),op=validUuid(input.operationId),l=input.line;
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>=2147483646||!l||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10||!Number.isSafeInteger(l.expectedVariantVersion)||l.expectedVariantVersion<1||!/^[a-f0-9]{64}$/.test(l.schemaDigest)||!/^[1-9][0-9]{0,8}$/.test(l.expectedTotalMinor)||!Array.isArray(l.selections)||l.selections.length>8)return fail('DINE_IN_CUSTOM_DRAFT_INVALID');
   const variantId=validUuid(l.variantId);
   const seen=new Set<string>();
   const selections=l.selections.map(x=>{
    if(!x||typeof x.groupId!=='string'||!/^[a-z][a-z0-9_]{0,23}$/.test(x.groupId)||seen.has(x.groupId)||!Array.isArray(x.optionIds)||x.optionIds.length>8||new Set(x.optionIds).size!==x.optionIds.length||!x.optionIds.every(v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,23}$/.test(v)))return fail('DINE_IN_CUSTOM_DRAFT_INVALID');
    seen.add(x.groupId);return {groupId:x.groupId,optionIds:[...x.optionIds].sort()};
   }).sort((a,b)=>a.groupId.localeCompare(b.groupId));
   const fingerprint=digest(['custom-draft-save:v1',id,input.expectedVersion,variantId,l.quantity,l.expectedVariantVersion,l.schemaDigest,selections,l.expectedTotalMinor]);
   return transaction(credential,id,op,async(c,actor,scope)=>{
    const prior=(await c.query<{request_digest:string;result:{version:number;line:CustomDraftLine}}>('SELECT request_digest,result FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    if(prior){if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');return {...prior.result,replayed:true,checkoutAuthorized:false as const};}
    await assertNoPendingGroup(c,id);if(await active(c,id))return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    if((own?.version??0)!==input.expectedVersion)return fail('DINE_IN_GROUP_VERSION_CONFLICT');
    const o=await readOfferSnapshot(config.restaurantsPool,{...scope,variantId});
    if(!o.available||!o.track_stock||o.variant_version!==l.expectedVariantVersion||o.stock_quantity<l.quantity||o.currency!=='MXN')return fail('DINE_IN_CUSTOM_DRAFT_OFFER_CHANGED');
    const mapped=(await c.query<{m1_product_id:string;m1_restaurant_id:string}>('SELECT m1_product_id,m1_restaurant_id FROM tala_integration_v2.variant_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2 AND m6_variant_id=$3',[scope.storeId,scope.branchId,variantId])).rows[0];
    if(!mapped)return fail('M11_VARIANT_NOT_MAPPED');
    const db=await config.ordersPool.connect();
    let line:CustomDraftLine;
    try{
     await db.query('BEGIN READ ONLY');await db.query("SET LOCAL statement_timeout='8000ms'");
     const p=(await db.query<{name:string;price_minor:string;stock:number;is_available:boolean;is_open:boolean}>('SELECT p.name,p.price_minor::text,p.stock,p.is_available,r.is_open FROM tala_core_v2.catalog_products p JOIN tala_core_v2.restaurants r ON r.id=p.restaurant_id WHERE p.id=$1 AND r.id=$2',[mapped.m1_product_id,mapped.m1_restaurant_id])).rows[0];
     if(!p||!p.is_available||!p.is_open||p.name!==o.product_name+' — '+o.variant_label||p.price_minor!==o.price_cents||p.stock!==o.stock_quantity)return fail('DINE_IN_CUSTOM_DRAFT_OFFER_CHANGED');
     const groups=await readModifierGroups(db,{...scope,variantId});
     if(!groups.length||schemaDigest(groups)!==l.schemaDigest)return fail('DINE_IN_CUSTOM_DRAFT_SCHEMA_CHANGED');
     let state:ModifierState|undefined;
     for(const x of selections)state=applyModifierGroup(groups,state,x.groupId,x.optionIds);
     const priced=priceModifiers(groups,state);
     if(!priced.valid)return fail('DINE_IN_CUSTOM_DRAFT_REQUIRED');
     const unit=BigInt(o.price_cents)+priced.extraMinor;
     const quote=quoteOrder({lines:[{unitMinor:unit,quantity:l.quantity}],fulfillment:'dine_in',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
     if(String(quote.totalMinor)!==l.expectedTotalMinor)return fail('DINE_IN_CUSTOM_DRAFT_PRICE_CHANGED');
     const canonical=state?.selections??[];
     line={variantId,quantity:l.quantity,expectedVariantVersion:l.expectedVariantVersion,schemaDigest:l.schemaDigest,selections:canonical,expectedTotalMinor:String(quote.totalMinor),name:p.name,baseUnitMinor:p.price_minor,extraUnitMinor:String(priced.extraMinor),unitMinor:String(unit),labels:priced.labels,configurationId:digest([variantId,l.schemaDigest,canonical])};
     await db.query('COMMIT');
    }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
    const customLines=[...(own?.custom_lines??[]).filter(x=>x.configurationId!==line.configurationId),line].sort((a,b)=>a.configurationId.localeCompare(b.configurationId));
    const plain=own?.lines??[];
    if(plain.length+customLines.length>50)return fail('DINE_IN_GROUP_VARIANT_LIMIT');
    const total=[...all.filter(r=>r.customer_id!==actor).flatMap(r=>[...r.lines,...r.custom_lines]),...plain,...customLines].filter(x=>x.variantId===variantId).reduce((n,x)=>n+x.quantity,0);
    if(total>100||total>o.stock_quantity)return fail('DINE_IN_GROUP_QUANTITY_LIMIT');
    const version=input.expectedVersion+1;
    await previewDineInConfiguredDraftLab(config,c,scope,configuredLines([...all.filter(r=>r.customer_id!==actor),{customer_id:actor,version,lines:plain,custom_lines:customLines}]));
    await c.query(`INSERT INTO tala_integration_v2.dine_in_group_cart_contributions(session_id,customer_id,version,lines,custom_lines) VALUES($1,$2,$3,$4::jsonb,$5::jsonb) ON CONFLICT(session_id,customer_id) DO UPDATE SET version=EXCLUDED.version,custom_lines=EXCLUDED.custom_lines,updated_at=clock_timestamp()`,[id,actor,version,JSON.stringify(plain),JSON.stringify(customLines)]);
    const result={version,line};
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify(result)]);
    return {...result,replayed:false,checkoutAuthorized:false as const};
   });
  },
  async removeOwnCustomization(credential:string,input:{sessionId:string;operationId:string;expectedVersion:number;configurationId:string}){
   customGate();const id=validUuid(input.sessionId),op=validUuid(input.operationId);
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||input.expectedVersion>=2147483646||!/^[a-f0-9]{64}$/.test(input.configurationId))return fail('DINE_IN_CUSTOM_DRAFT_INVALID');
   return transaction(credential,id,op,async(c,actor)=>{
    const fingerprint=digest(['custom-draft-remove:v1',id,input.expectedVersion,input.configurationId]);
    const prior=(await c.query<{request_digest:string;result:{version:number}}>('SELECT request_digest,result FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    if(prior){if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');return {...prior.result,replayed:true,checkoutAuthorized:false as const};}
    await assertNoPendingGroup(c,id);if(await active(c,id))return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const own=(await read(c,id)).find(r=>r.customer_id===actor);
    if(!own||own.version!==input.expectedVersion||!own.custom_lines.some(x=>x.configurationId===input.configurationId))return fail('DINE_IN_GROUP_VERSION_CONFLICT');
    const version=own.version+1;
    await c.query('UPDATE tala_integration_v2.dine_in_group_cart_contributions SET custom_lines=$4::jsonb,version=$3,updated_at=clock_timestamp() WHERE session_id=$1 AND customer_id=$2',[id,actor,version,JSON.stringify(own.custom_lines.filter(x=>x.configurationId!==input.configurationId))]);
    const result={version};
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify(result)]);
    return {...result,replayed:false,checkoutAuthorized:false as const};
   });
  },
  /** Owner-only draft read, even when a price or stock change prevents a quote.
   * No group/customer identifiers and no permission to bypass review fences. */
  async readOwnDraft(credential:string,sessionId:string){
   const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor,scope)=>{
    const own=(await read(c,id)).find(r=>r.customer_id===actor);
    return {sessionId:id,ownVersion:own?.version??0,ownLines:canonicalLines(scope,own?.lines??[]),customLines:own?.custom_lines??[],checkoutAuthorized:false as const};
   });
  },
  /** Separate, non-executable mixed projection. Never used by freeze/claim. */
  async previewConfiguredDraft(credential:string,sessionId:string){
   customGate();const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor,scope)=>{
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    const groupLines=configuredLines(all),ownLines=configuredLines(own?[own]:[]);
    const groupQuote=groupLines.length?await previewDineInConfiguredDraftLab(config,c,scope,groupLines):null;
    const ownQuote=ownLines.length?await previewDineInConfiguredDraftLab(config,c,scope,ownLines):null;
    // Do not expose other diners' configuration details.
    return {ownVersion:own?.version??0,ownQuote,groupTotalMinor:groupQuote?.totalMinor??'0',previewOnly:true as const,checkoutAuthorized:false as const};
   });
  },
  async preview(credential:string,sessionId:string){
   const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    noCustom(all);
    const lines=aggregateDineInGroupLines(scope,all.map(r=>r.lines));
    const quote=lines.length?await previewLinkedDineInQuote(config,{...scope,lines}):null;
    const ownLines=own?.lines??[];
    const ownQuote=ownLines.length?await previewLinkedDineInQuote(config,{...scope,lines:ownLines}):null;
    return {sessionId:id,sessionVersion:version,ownVersion:own?.version??0,ownLines,ownQuote,quote,
     contributors:all.filter(r=>r.lines.length>0).length,
     draftDigest:revision(id,version,all,quote,'group'),ownDraftDigest:revision(id,version,all.filter(r=>r.customer_id===actor),ownQuote,'individual'),
     checkoutAuthorized:false as const,stockReserved:false as const,testOnly:true as const,commercialReady:false as const};
   });
  },
  /** Explicit payer opens an immutable review: two minutes individually, four as a group.
   * Group approval is not a checkout grant; no participant is charged. */
  async freezeReview(credential:string,input:{sessionId:string;operationId:string;mode:ReviewMode;expectedDraftDigest:string}){
   reviewGate();const id=validUuid(input.sessionId),op=validUuid(input.operationId),mode=modeCheck(input.mode);
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,op,async(c,actor,scope,version)=>{
    const fingerprint=digest(['group-freeze:v1',id,mode,input.expectedDraftDigest]);
    const prior=(await c.query<{request_digest:string}>('SELECT request_digest FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    const existing=await active(c,id);
    if(prior){
     if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');
     if(!existing||existing.review_id!==op||existing.payer_id!==actor)return fail('DINE_IN_GROUP_REVIEW_EXPIRED');
     return {...await project(c,existing,actor),replayed:true};
    }
    await assertNoPendingGroup(c,id);
    if(existing)return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const fresh=await selected(c,id,actor,scope,version,mode);
    if(!fresh.quote||!fresh.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_EMPTY');
    if(fresh.draftDigest!==input.expectedDraftDigest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const snapshot:ReviewSnapshot={required:fresh.required,lines:fresh.lines,quote:fresh.quote};
    const row=(await c.query<ReviewRow>(`INSERT INTO tala_integration_v2.dine_in_group_reviews(review_id,session_id,payer_id,mode,draft_digest,snapshot,expires_at)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,clock_timestamp()+CASE WHEN $4='group' THEN interval '4 minutes' ELSE interval '2 minutes' END) RETURNING review_id,payer_id,mode,draft_digest,snapshot,expires_at`,[op,id,actor,mode,fresh.draftDigest,JSON.stringify(snapshot)])).rows[0];
    if(!row)return fail('DINE_IN_GROUP_REVIEW_INVALID');
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_review_approvals(review_id,session_id,customer_id) VALUES($1,$2,$3)',[op,id,actor]);
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify({reviewId:op})]);
    return {...await project(c,row,actor),replayed:false};
   });
  },
  /** Each participant can recover only their original, still-empty draft
   * after canonical expiry has committed. Never modifies an order/payment. */
  async restoreOwnExpired(credential:string,input:{sessionId:string;reviewId:string},paymentsPool:StripeTestLabConfig['paymentsPool']){
   groupCheckoutGate();
   if(process.env.TALA_DINE_IN_GROUP_RESTORE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_RESTORE_ONLY')return fail('DINE_IN_GROUP_RESTORE_DISABLED');
   const id=validUuid(input.sessionId),rid=validUuid(input.reviewId);
   const target=(await paymentsPool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(target?.db!=='tala_payments_v2_test'||target.local!==true)return fail('DINE_IN_DB_ONLY');
   return transaction(credential,id,null,async(c,actor,scope)=>{
    const row=(await c.query<{intent_id:string;state:string;m1_order_id:string|null;m8_payment_id:string|null;m1_buyer_id:string;idempotency_key:string;original_version:number;lines:LinkedCartLine[];restored_version:number|null}>(`SELECT i.intent_id,i.state,i.m1_order_id,i.m8_payment_id,i.m1_buyer_id,i.idempotency_key,d.original_version,d.lines,t.restored_version
     FROM tala_integration_v2.dine_in_group_consumed_lines d
     JOIN tala_integration_v2.dine_in_group_checkout_claims g ON g.review_id=d.review_id
     JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=g.intent_id
     JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id AND b.session_id=d.session_id
     LEFT JOIN tala_integration_v2.dine_in_group_restorations t ON t.review_id=d.review_id AND t.customer_id=d.customer_id
     WHERE d.review_id=$1 AND d.session_id=$2 AND d.customer_id=$3`,[rid,id,actor])).rows[0];
    if(!row)return fail('DINE_IN_GROUP_RESTORE_UNAVAILABLE');
    if(row.restored_version!==null)return {reviewId:rid,version:row.restored_version,restored:true as const,replayed:true,checkoutAuthorized:false as const};
    if(row.state!=='expired'||!(await c.query("SELECT 1 FROM tala_integration_v2.stripe_test_intent_events WHERE intent_id=$1 AND event_type='stripe.expired'",[row.intent_id])).rowCount)return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
    await assertNoPendingGroup(c,id);
    if(await active(c,id))return fail('DINE_IN_GROUP_REVIEW_FROZEN');
    const order=(await config.ordersPool.query<{id:string;status:string;payment_status:string;dine_in_session_id:string;dine_in_store_id:string;dine_in_branch_id:string}>('SELECT id,status,payment_status,dine_in_session_id,dine_in_store_id,dine_in_branch_id FROM tala_core_v2.orders WHERE buyer_id=$1 AND idempotency_key=$2',[row.m1_buyer_id,row.idempotency_key])).rows[0];
    const hold=await inspectM6StockHold(config.restaurantsPool,row.intent_id);
    if(hold&&(hold.state!=='released'||hold.orderId!==null))return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
    if(row.m1_order_id||row.m8_payment_id){
     if(!row.m1_order_id||!row.m8_payment_id||!order||order.id!==row.m1_order_id||order.status!=='cancelled'||order.payment_status!=='failed'||order.dine_in_session_id!==id||order.dine_in_store_id!==scope.storeId||order.dine_in_branch_id!==scope.branchId||!hold)return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
     const payment=(await paymentsPool.query<{state:string;order_ref:string}>('SELECT state,order_ref FROM tala_payments_v2.payments WHERE id=$1',[row.m8_payment_id])).rows[0];
     if(payment?.state!=='canceled'||payment.order_ref!==order.id)return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
     if((await paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type=\'FundsConfirmed.v1\'',[row.m8_payment_id])).rowCount)return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
    }else if(order||(await c.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[row.intent_id])).rowCount)return fail('DINE_IN_GROUP_RESTORE_NOT_TERMINAL');
    const all=await read(c,id),own=all.find(x=>x.customer_id===actor);
    if(!own||own.version!==row.original_version+1||own.lines.length!==0||own.custom_lines.length!==0||own.version>=2147483646)return fail('DINE_IN_GROUP_RESTORE_DRAFT_CHANGED');
    const lines=canonicalLines(scope,row.lines),version=own.version+1;
    const candidate=[...all.filter(x=>x.customer_id!==actor),{customer_id:actor,version,lines,custom_lines:[]}];
    if(candidate.some(x=>x.custom_lines.length)){
     customGate();
     await previewDineInConfiguredDraftLab(config,c,scope,configuredLines(candidate));
    }else{
     const aggregate=aggregateDineInGroupLines(scope,candidate.map(x=>x.lines));
     await previewLinkedDineInQuote(config,{...scope,lines:aggregate});
    }
    const changed=await c.query("UPDATE tala_integration_v2.dine_in_group_cart_contributions SET lines=$3::jsonb,version=$4,updated_at=clock_timestamp() WHERE session_id=$1 AND customer_id=$2 AND version=$5 AND lines='[]'::jsonb AND custom_lines='[]'::jsonb",[id,actor,JSON.stringify(lines),version,own.version]);
    if(changed.rowCount!==1)return fail('DINE_IN_GROUP_RESTORE_DRAFT_CHANGED');
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_restorations(review_id,customer_id,restored_version) VALUES($1,$2,$3)',[rid,actor,version]);
    return {reviewId:rid,version,restored:true as const,replayed:false,checkoutAuthorized:false as const};
   });
  },
  async readReview(credential:string,sessionId:string,reviewId:string){
   reviewGate();const id=validUuid(sessionId),rid=validUuid(reviewId);
   return transaction(credential,id,null,async(c,actor)=>{
    const row=await active(c,id);
    if(!row||row.review_id!==rid||!row.snapshot.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
    return project(c,row,actor);
   });
  },
  async approveReview(credential:string,input:{sessionId:string;reviewId:string;expectedDraftDigest:string}){
   reviewGate();const id=validUuid(input.sessionId),rid=validUuid(input.reviewId);
   if(!/^[a-f0-9]{64}$/.test(input.expectedDraftDigest))return fail('DINE_IN_GROUP_REVIEW_INVALID');
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const row=await active(c,id);
    if(!row||row.review_id!==rid||!row.snapshot.required.includes(actor))return fail('DINE_IN_GROUP_REVIEW_UNAVAILABLE');
    if(row.snapshot.kind==='configured_preview_v1')return fail('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE');
    if(row.draft_digest!==input.expectedDraftDigest)return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    const fresh=await selected(c,id,row.payer_id,scope,version,row.mode);
    if(fresh.draftDigest!==row.draft_digest||Date.now()>=new Date(row.expires_at).getTime())return fail('DINE_IN_GROUP_REVIEW_CHANGED');
    await c.query('INSERT INTO tala_integration_v2.dine_in_group_review_approvals(review_id,session_id,customer_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[rid,id,actor]);
    return project(c,row,actor);
   });
  }
 });
}
