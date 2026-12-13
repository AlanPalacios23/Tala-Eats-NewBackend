/** Verify a configured pending order against the frozen M11 plan, M1
 * snapshot and M6 hold. No current modifier schema is used for compensation:
 * catalog changes must not strand a previously committed unpaid order.
 * This is not authorization to issue or settle a provider payment. */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {IntegrationError} from '../src/events.js';
import {verifyConfiguredDineInMoney} from '../src/policy-v3.js';
import type {FrozenOfferLine,DineInVariantRef,DineInOrderContext} from '../m1-extension/stripe-test-orders.js';
import type {DineInConfigurationLine} from '../m1-extension/dine-in-configured-lines.js';
import type {ReserveLine,inspectM6StockHold} from '../m6-extension/reservations.js';
type Plan={restaurantId:string;scope:DineInOrderContext;sessionVersion:number;reviewExpires:number;baseLines:FrozenOfferLine[];variantRefs:DineInVariantRef[];reserveLines:ReserveLine[];evidence:{reviewId:string;draftDigest:string;expectedTotalMinor:string;lines:(DineInConfigurationLine&{configurationId:string})[]};checkoutAuthorized:false;previewOnly:true};
type Intent={intent_id:string;m1_buyer_id:string;m4_customer_id:string;idempotency_key:string;request_hash:string;store_id:string;branch_id:string};
type Order={restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>};
const fail=():never=>{throw new IntegrationError('DINE_IN_CONFIGURED_ORDER_EVIDENCE_MISMATCH');};
function stable(v:unknown):unknown{
 if(Array.isArray(v))return v.map(stable);
 if(v!==null&&typeof v==='object')return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,stable(x)]));
 return v;
}
const digest=(v:unknown)=>{const encoded=JSON.stringify(stable(v));if(encoded===undefined)return fail();return createHash('sha256').update(encoded).digest('hex');};
const configurationDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function requireConfiguredHostedGate(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY')throw new IntegrationError('DINE_IN_CONFIGURED_HOSTED_DISABLED');
}
export function assertConfiguredOrderEvidence(plan:Plan,order:Order,hold:NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>){
 if(!plan||plan.checkoutAuthorized!==false||plan.previewOnly!==true||plan.restaurantId!==order.restaurant_id||plan.evidence?.expectedTotalMinor!==order.total_minor||!Array.isArray(plan.baseLines)||!Array.isArray(plan.variantRefs)||!Array.isArray(plan.reserveLines)||!Array.isArray(plan.evidence.lines)||!plan.evidence.lines.length)return fail();
 const snapshot=order.price_snapshot;
 if(digest(snapshot.dineInConfiguredReview)!==digest({reviewId:plan.evidence.reviewId,draftDigest:plan.evidence.draftDigest,expectedTotalMinor:plan.evidence.expectedTotalMinor}))return fail();
 if(plan.baseLines.length!==plan.variantRefs.length||plan.baseLines.length!==plan.reserveLines.length||plan.reserveLines.length!==hold.lines.length||new Set(plan.baseLines.map(x=>x.productId)).size!==plan.baseLines.length||new Set(plan.variantRefs.map(x=>x.variantId)).size!==plan.variantRefs.length||new Set(plan.variantRefs.map(x=>x.productId)).size!==plan.variantRefs.length)return fail();
 const expected:Record<string,unknown>[]=[];const used=new Set<string>();
 for(const base of plan.baseLines){
  const ref=plan.variantRefs.find(x=>x.productId===base.productId);
  const reserve=plan.reserveLines.find(x=>x.variantId===ref?.variantId);
  const h=hold.lines.find(x=>x.variantId===ref?.variantId);
  if(!ref||!reserve||!h||reserve.quantity!==base.quantity||reserve.expectedPriceMinor!==base.unitMinor||reserve.expectedName!==base.name||h.quantity!==reserve.quantity||h.priceMinor!==reserve.expectedPriceMinor||h.name!==reserve.expectedName||h.variantVersion!==reserve.expectedVersion)return fail();
  const custom=plan.evidence.lines.filter(x=>x.productId===base.productId);
  if(!custom.length){expected.push({...base});continue;}
  if(custom.reduce((n,x)=>n+x.quantity,0)!==base.quantity)return fail();
  for(const x of custom){
   if(x.variantId!==ref.variantId||!Array.isArray(x.selections)||!Array.isArray(x.labels)||!/^[a-f0-9]{64}$/.test(x.schemaDigest)||!/^[1-9][0-9]{0,8}$/.test(x.unitMinor)||!/^[1-9][0-9]{0,8}$/.test(base.unitMinor))return fail();
   const selections=x.selections.map(s=>({groupId:s.groupId,optionIds:[...s.optionIds].sort()})).sort((a,b)=>a.groupId.localeCompare(b.groupId));
   const id=configurationDigest([ref.variantId,x.schemaDigest,selections]);
   if(id!==x.configurationId||used.has(id)||BigInt(x.unitMinor)<BigInt(base.unitMinor))return fail();
   used.add(id);
   expected.push({productId:base.productId,name:base.name,quantity:x.quantity,unitMinor:x.unitMinor,baseUnitMinor:base.unitMinor,extraUnitMinor:String(BigInt(x.unitMinor)-BigInt(base.unitMinor)),modifierSchemaDigest:x.schemaDigest,modifierSelections:selections,modifierLabels:x.labels,configurationId:id,variantId:x.variantId});
  }
 }
 if(used.size!==plan.evidence.lines.length||!Array.isArray(snapshot.lines)||snapshot.lines.length!==expected.length||digest(snapshot.lines)!==digest(expected))return fail();
 return verifyConfiguredDineInMoney(snapshot,order.total_minor);
}
export async function verifyBoundConfiguredOrderLab(c:PoolClient,intent:Intent,order:Order,hold:NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>){
 const row=(await c.query<{plan:Plan;plan_digest:string;review_id:string;session_id:string;table_id:string;review_digest:string;expected_total_minor:string;review_expires_at:Date}>(`SELECT p.plan,p.plan_digest,p.review_id,b.session_id,s.table_id,b.review_digest,b.expected_total_minor::text,b.review_expires_at
 FROM tala_integration_v2.dine_in_configured_intent_plans p JOIN tala_integration_v2.dine_in_group_checkout_claims g ON g.review_id=p.review_id AND g.intent_id=p.intent_id
 JOIN tala_integration_v2.dine_in_group_reviews r ON r.review_id=p.review_id
 JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=p.intent_id AND b.session_id=r.session_id AND b.customer_id=r.payer_id
 JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id
 WHERE p.intent_id=$1 AND r.payer_id=$2 AND b.store_id=$3 AND b.branch_id=$4 AND r.draft_digest=b.review_digest`,[intent.intent_id,intent.m4_customer_id,intent.store_id,intent.branch_id])).rows[0];
 if(!row||intent.idempotency_key!=='configured-review-'+row.review_id||row.plan_digest!==digest(row.plan)||intent.request_hash!==digest(['configured-intent:v1',intent.m1_buyer_id,intent.m4_customer_id,intent.idempotency_key,row.plan_digest]))return fail();
 const p=row.plan;
 if(p.scope.sessionId!==row.session_id||p.scope.tableId!==row.table_id||p.scope.storeId!==intent.store_id||p.scope.branchId!==intent.branch_id||p.evidence.reviewId!==row.review_id||p.evidence.draftDigest!==row.review_digest||p.evidence.expectedTotalMinor!==row.expected_total_minor||p.reviewExpires!==new Date(row.review_expires_at).getTime()||hold.holdId!==intent.intent_id)return fail();
 return {plan:p,money:assertConfiguredOrderEvidence(p,order,hold)};
}
