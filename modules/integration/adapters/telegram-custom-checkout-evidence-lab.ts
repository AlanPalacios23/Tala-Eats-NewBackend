/** Durable, host-only review evidence; no checkout execution. */
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
import type {inspectM6StockHold} from '../m6-extension/reservations.js';
import {createTelegramCustomizedCheckoutLab} from './telegram-customized-checkout-lab.js';
type Config=Parameters<typeof createTelegramCustomizedCheckoutLab>[0];
type Service=ReturnType<typeof createTelegramCustomizedCheckoutLab>;
type Input=Parameters<Service['confirm']>[1];
type Review=Parameters<Service['confirm']>[2];
type Snapshot=Omit<Awaited<ReturnType<Service['confirm']>>,'review'>;
type Row={id:string;actor_id:string;operation_id:string;fingerprint:string;signature_digest:string;input_digest:string;expires_at:Date;recorded_at:Date;snapshot:Snapshot;expired:boolean};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const fail=(s:string):never=>{throw Error('TELEGRAM_CUSTOM_EVIDENCE_'+s);};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
function guard(c:Config){if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY'||process.env.TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY'||!Buffer.isBuffer(c.reviewKey)||c.reviewKey.length!==32)fail('LAB_ONLY');}
function identity(s:string){if(typeof s!=='string'||!uuid.test(s))return fail('ID_INVALID');return s;}
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>){
 const db=await pool.connect();
 try{
  await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='12000ms'");await db.query("SET LOCAL lock_timeout='3000ms'");
  const check=(await db.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(check?.name!=='tala_integration_v2_test'||check.local!==true)return fail('DB_ONLY');
  const value=await fn(db);await db.query('COMMIT');return value;
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
const select="SELECT *,expires_at<=clock_timestamp() AS expired FROM tala_integration_v2.telegram_custom_checkout_reviews ";
function receipt(r:Row,replayed:boolean){return {evidenceId:r.id,recordedAt:r.recorded_at.toISOString(),expiresAt:r.expires_at.toISOString(),expired:r.expired,replayed,snapshot:r.snapshot,executable:false as const,commercialReady:false as const};}
export function createTelegramCustomCheckoutEvidenceLab(c:Config){
 const checkout=createTelegramCustomizedCheckoutLab(c);
 return {
  async record(actorId:string,operationId:string,input:Input,review:Review){
   guard(c);identity(actorId);identity(operationId);
   if(!review||typeof review.fingerprint!=='string'||!hex.test(review.fingerprint)||typeof review.signature!=='string'||!hex.test(review.signature)||!Number.isSafeInteger(review.expires)||!input)return fail('INPUT_INVALID');
   const signatureDigest=hash(review.signature),raw=JSON.stringify(input);
   if(!raw||raw.length>24000)return fail('INPUT_INVALID');
   // Exact input on replay: intentionally reject differently serialized requests.
   const inputDigest=hash(raw);
   // Do not hold an integration connection while the quote itself uses the pool.
   const lookup=async()=>tx(c.integrationPool,async db=>{
    const found=(await db.query<Row>(select+'WHERE actor_id=$1 AND (operation_id=$2 OR (fingerprint=$3 AND signature_digest=$4))',[actorId,operationId,review.fingerprint,signatureDigest])).rows;
    if(!found.length)return null;
    const r=found[0]!;
    if(found.length!==1||r.operation_id!==operationId||r.fingerprint!==review.fingerprint||r.signature_digest!==signatureDigest||r.input_digest!==inputDigest||r.expires_at.getTime()!==review.expires)return fail('CONFLICT');
    return receipt(r,true);
   });
   const existing=await lookup();if(existing)return existing;
   const verified=await checkout.confirm(actorId,input,review);
   const {review:discard,...snapshot}=verified;
   const inserted=await tx(c.integrationPool,async db=>{
    const r=await db.query<Row>("INSERT INTO tala_integration_v2.telegram_custom_checkout_reviews(id,actor_id,operation_id,fingerprint,signature_digest,input_digest,expires_at,snapshot) SELECT $1,$2,$3,$4,$5,$6,$7,$8::jsonb WHERE clock_timestamp()<$7::timestamptz AND $7::timestamptz<=clock_timestamp()+interval '5 minutes' ON CONFLICT DO NOTHING RETURNING *,false AS expired",[randomUUID(),actorId,operationId,review.fingerprint,signatureDigest,inputDigest,new Date(review.expires),JSON.stringify(snapshot)]);
    return r.rows[0]?receipt(r.rows[0],false):null;
   });
   if(inserted)return inserted;
   const replay=await lookup();if(replay)return replay;
   return fail('EXPIRED');
  },
  async read(actorId:string,evidenceId:string){
   guard(c);identity(actorId);identity(evidenceId);
   return tx(c.integrationPool,async db=>{const r=(await db.query<Row>(select+'WHERE id=$1 AND actor_id=$2',[evidenceId,actorId])).rows[0];return r?receipt(r,true):null;});
  }
 };
}

/** Native Telegram confirmation bridge. The caller supplies the server cart
 * within registration.withCustomer; actor is independently resolved in M4.
 * Retries derive the same operation from the signed review, not chat state.
 * This never reserves stock, coupon capacity or a payment. */
export async function recordNativeFoodCustomReviewLab(c:Config&{usersPool:Pool;usersPasswordPepper:Buffer},sessionToken:string,input:Input,review:Review){
 guard(c);
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_EVIDENCE_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')return fail('NATIVE_DISABLED');
 const db=(await c.usersPool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(db?.name!=='tala_users_v2_test'||db.local!==true)return fail('DB_ONLY');
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 if(!review||!hex.test(review.fingerprint??'')||!hex.test(review.signature??'')||!Number.isSafeInteger(review.expires)||review.expires<=Date.now()||review.expires>Date.now()+300000)return fail('INPUT_INVALID');
 const digest=hash(JSON.stringify(['native-food-confirm-v1',actor.userId,review.fingerprint,review.signature,review.expires]));
 const operationId=[digest.slice(0,8),digest.slice(8,12),'4'+digest.slice(13,16),'8'+digest.slice(17,20),digest.slice(20,32)].join('-');
 const receipt=await createTelegramCustomCheckoutEvidenceLab(c).record(actor.userId,operationId,input,review);
 if(receipt.expired||receipt.snapshot.reviewConfirmed!==true||Date.parse(receipt.expiresAt)!==review.expires)return fail('EXPIRED');
 return {...receipt.snapshot,review,evidenceId:receipt.evidenceId,replayed:receipt.replayed};
}

type BoundIntent={intent_id:string;m4_customer_id:string;m1_buyer_id:string;idempotency_key:string;store_id:string;branch_id:string;m1_order_id:string|null};
type BoundOrder={id:string;buyer_id:string;total_minor:string;price_snapshot:Record<string,unknown>};
type BoundHold=NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>;
function stable(value:unknown):unknown{
 if(Array.isArray(value))return value.map(stable);
 if(value!==null&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)]));
 return value;
}
const equal=(a:unknown,b:unknown)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
/** Read immutable review, not current catalog: already committed orders must
 * remain verifiable even when a restaurant changes its menu or review expires.
 * This verifies evidence only; it cannot authorize a charge or refund. */
export async function verifyBoundCustomPickupLab(c:PoolClient,restaurantsPool:Pool,i:BoundIntent,o:BoundOrder,hold:BoundHold){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')return fail('LAB_ONLY');
 const id=identity(i.intent_id),evidenceId=identity(i.idempotency_key.startsWith('custom-review-')?i.idempotency_key.slice('custom-review-'.length):'');
 if(i.m1_order_id!==o.id||i.m1_buyer_id!==o.buyer_id||o.price_snapshot.customizationEvidenceId!==evidenceId||hold.holdId!==id||(hold.orderId!==null&&hold.orderId!==o.id))return fail('BOUND_MISMATCH');
 const saved=(await c.query<{snapshot:Snapshot}>('SELECT snapshot FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE id=$1 AND actor_id=$2',[evidenceId,i.m4_customer_id])).rows[0]?.snapshot;
 const scope=await restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,i.store_id,i.branch_id]);
 if(!saved||scope.rowCount!==1||saved.reviewConfirmed!==true||saved.fulfillment!=='pickup'||saved.storeId!==i.store_id||saved.branchId!==i.branch_id||saved.finalTotalMinor!==o.total_minor||!Array.isArray(saved.lines)||!saved.lines.length||saved.lines.length!==hold.lines.length)return fail('BOUND_MISMATCH');
 const snapshot=o.price_snapshot;
 const coupon=snapshot.policyVersion===COUPON_ORDER_POLICY?requireCouponOrderSnapshot(snapshot,o.total_minor):null;
 const money=coupon?coupon.base:requireApprovedV4Snapshot(snapshot,'pickup',o.total_minor);
 if(!equal(saved.totals,money)||Boolean(saved.coupon)!==Boolean(coupon)||saved.additionalPlatformFundingMinor!=='0')return fail('BOUND_MISMATCH');
 if(coupon){
  const a=coupon.application,r=saved.coupon!;
  if(r.ruleId!==a.ruleId||r.revision!==a.revision||r.code!==a.code||r.percentBps!==a.percentBps||r.discountMinor!==a.discountMinor||saved.platformNetMinor!==a.platformNetMinor||saved.merchantPayableMinor!==money.merchantPayableMinor)return fail('BOUND_MISMATCH');
 }else if(saved.platformNetMinor!==money.platformGrossMinor||saved.merchantPayableMinor!==money.merchantPayableMinor)return fail('BOUND_MISMATCH');
 const lines=snapshot.lines;
 if(!Array.isArray(lines)||lines.length!==saved.lines.length||new Set(saved.lines.map(l=>l.productId)).size!==saved.lines.length||new Set(saved.lines.map(l=>l.variantId)).size!==saved.lines.length)return fail('BOUND_MISMATCH');
 for(const l of saved.lines){
  const h=hold.lines.filter(x=>x.variantId===l.variantId);
  const stored=lines.filter(x=>x?.productId===l.productId);
  if(h.length!==1||stored.length!==1||h[0]!.quantity!==l.quantity||h[0]!.variantVersion!==l.version||h[0]!.priceMinor!==l.baseUnitMinor||h[0]!.name!==l.name)return fail('BOUND_MISMATCH');
  const expected={productId:l.productId,name:l.name,quantity:l.quantity,unitMinor:l.unitMinor,baseUnitMinor:l.baseUnitMinor,extraUnitMinor:l.extraUnitMinor,modifierSchemaDigest:l.schemaDigest,modifierSelections:l.selections,modifierLabels:l.labels};
  if(!equal(stored[0],expected))return fail('BOUND_MISMATCH');
 }
 return {evidenceId,money,coupon};
}
