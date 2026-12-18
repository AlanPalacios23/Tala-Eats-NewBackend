/** Record only an independently verified configured delivery plan.
 * Read after restart is evidence, not authorization to create an order.
 * The live review must still be revalidated at reservation. */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {createNativeFoodDeliveryPreviewLab} from './telegram-native-food-delivery-preview-lab.js';
import {validUuid} from '../src/events.js';
import {createCreceCouponReservationLab} from './crece-coupon-reservation-lab.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import {requireCouponAllocation,requireCouponOrderSnapshot,COUPON_ORDER_POLICY,type CouponApplication} from '../src/crece-coupon-order-policy.js';
type Config=Parameters<typeof createNativeFoodDeliveryPreviewLab>[0];
type Prepare=ReturnType<typeof createNativeFoodDeliveryPreviewLab>['prepareCustomizedCheckout'];
type Plan=Awaited<ReturnType<Prepare>>;
type CouponPlan=Awaited<ReturnType<ReturnType<typeof createNativeFoodDeliveryPreviewLab>['prepareCouponCheckout']>>;
type Snapshot=Omit<Plan,'reviewExpires'>|Omit<CouponPlan,'reviewExpires'>;
type Row={operation_id:string;m4_customer_id:string;m1_buyer_id:string;fingerprint:string;snapshot_digest:string;snapshot:Snapshot;reviewed_until:Date;recorded_at:Date};
function stable(v:unknown):unknown{
 if(Array.isArray(v))return v.map(stable);
 if(v!==null&&typeof v==='object')return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)]));
 return v;
}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY')throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_DISABLED');
}
async function owner(c:Config,db:PoolClient,token:string){
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken:token,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 const buyer=await resolveLinkedBuyer(c,token,db);
 return {actor:actor.userId,buyer};
}
async function tx<T>(c:Config,work:(db:PoolClient)=>Promise<T>){
 guard();
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.usersPool,'tala_users_v2_test'],[c.ordersPool,'tala_core_v2_test']] as const){
 const r=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(r?.db!==name||r.local!==true)throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_DB_ONLY');
 }
 const db=await c.integrationPool.connect();
 try{await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='12000ms'");
 const result=await work(db);await db.query('COMMIT');return result;
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
const select='SELECT * FROM tala_integration_v2.native_food_custom_delivery_evidence ';
function receipt(r:Row,replayed:boolean){
 if(r.operation_id!==r.snapshot.operationId||r.snapshot.customization.evidenceId!==r.operation_id||r.snapshot_digest!==digest(r.snapshot))throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_CONFLICT');
 return {operationId:r.operation_id,snapshot:r.snapshot,recordedAt:r.recorded_at.toISOString(),firstReviewedUntil:r.reviewed_until.toISOString(),replayed,executable:false as const,commercialReady:false as const,testOnly:true as const};
}
export function createNativeCustomDeliveryEvidenceLab(c:Config){
 const preview=createNativeFoodDeliveryPreviewLab(c);
 return {
 async record(sessionToken:string,input:Parameters<Prepare>[1],review:Parameters<Prepare>[2],expectedTotalMinor:string){
  guard();
  // No integration connection held while preview independently reads M1/M6/M7.
  const plan=input.couponCode===undefined?await preview.prepareCustomizedCheckout(sessionToken,input,review,expectedTotalMinor):await preview.prepareCouponCheckout(sessionToken,input,review,expectedTotalMinor);
  const {reviewExpires,...snapshot}=plan;
  const hash=digest(snapshot);
  return tx(c,async db=>{
   const {actor,buyer}=await owner(c,db,sessionToken);
   const inserted=await db.query<Row>(`INSERT INTO tala_integration_v2.native_food_custom_delivery_evidence(operation_id,m4_customer_id,m1_buyer_id,fingerprint,snapshot_digest,snapshot,reviewed_until)
    SELECT $1,$2,$3,$4,$5,$6::jsonb,$7::timestamptz WHERE clock_timestamp()<$7::timestamptz AND $7::timestamptz<=clock_timestamp()+interval '5 minutes'
    ON CONFLICT DO NOTHING RETURNING *`,[plan.operationId,actor,buyer,review.fingerprint,hash,JSON.stringify(snapshot),new Date(reviewExpires)]);
   if(inserted.rows[0])return receipt(inserted.rows[0],false);
   const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[plan.operationId,actor,buyer])).rows[0];
   if(!row||reviewExpires<=Date.now()||row.fingerprint!==review.fingerprint||row.snapshot_digest!==hash)throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_CONFLICT');
   return receipt(row,true);
  });
 },
 /** Capacity only, from immutable owned evidence. Same operation key on retry.
  * Unbound holds expire under the existing Crece policy. No stock or money. */
 async reserveCoupon(sessionToken:string,operationId:string){
  guard();validUuid(operationId);
  if(process.env.TALA_NATIVE_DELIVERY_COUPON_HOLD_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_HOLD_ONLY'||process.env.TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY')throw Error('NATIVE_DELIVERY_COUPON_HOLD_DISABLED');
  const saved=await tx(c,async db=>{
   const {actor,buyer}=await owner(c,db,sessionToken);
   const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[operationId,actor,buyer])).rows[0];
   if(!row)throw Error('NATIVE_DELIVERY_COUPON_EVIDENCE_REQUIRED');
   return receipt(row,true);
  });
  const p=saved.snapshot;
  if(!('coupon' in p)||!p.coupon||Date.parse(saved.firstReviewedUntil)<=Date.now())throw Error('NATIVE_DELIVERY_COUPON_EVIDENCE_REQUIRED');
  const r=p.coupon;
  const lines=p.customization.lines.map(l=>({productId:l.productId,unitMinor:l.unitMinor,quantity:p.cart.lines.find(x=>x.variantId===l.variantId)?.quantity}));
  const q=previewCreceCoupon({proposal:{code:r.code,percentBps:r.percentBps,maxUses:1,expiresOn:r.expiresOn},orderSnapshot:{...p.quote,fulfillment:'delivery',currency:'MXN',lines},orderTotal:r.originalTotalMinor,fulfillment:'delivery',businessDate:r.expiresOn,usedCount:0});
  if(q.discountMinor!==r.discountMinor||q.illustrativeTotalMinor!==p.expectedTotalMinor||q.illustrativeTotalMinor!==r.customerTotalMinor||q.illustrativePlatformNetMinor!==r.platformNetMinor||q.additionalPlatformFundingMinor!=='0')throw Error('NATIVE_DELIVERY_COUPON_ALLOCATION_CHANGED');
  const hold=await createCreceCouponReservationLab(c.integrationPool).reserve({storeId:p.cart.storeId,ruleId:r.ruleId,checkoutRef:operationId,operationId,expectedRule:{revision:r.revision,code:r.code,percentBps:r.percentBps,expiresOn:r.expiresOn,reviewExpires:Date.parse(saved.firstReviewedUntil)}});
  if(hold.status!=='held')throw Error('NATIVE_DELIVERY_COUPON_HOLD_UNAVAILABLE');
  return {...hold,operationId,discountMinor:r.discountMinor,reviewedTotalMinor:r.customerTotalMinor,usageReserved:true as const,orderCreated:false as const,stockReserved:false as const,paymentConfirmed:false as const,testOnly:true as const};
 },
 async read(sessionToken:string,operationId:string){
  guard();validUuid(operationId);
  return tx(c,async db=>{
   const {actor,buyer}=await owner(c,db,sessionToken);
   const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[operationId,actor,buyer])).rows[0];
   return row?receipt(row,true):null;
  });
 }
 };
}

/** Internal binding under the caller's open transaction and checkout lock.
 * No M1/M6/M8 writes. The coordinator must first independently resolve the
 * covered address from the same authenticated place/version. */
export async function bindNativeDeliveryCouponInTransactionLab(db:PoolClient,input:{intentId:string;operationId:string;actorId:string;buyerId:string;holdId:string;deliveryAddress:string}){
 guard();
 if(process.env.TALA_NATIVE_DELIVERY_COUPON_BIND_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_BIND_ONLY')throw Error('NATIVE_DELIVERY_COUPON_BIND_DISABLED');
 const {intentId,operationId,actorId,buyerId,holdId}=input;
 for(const id of [intentId,operationId,actorId,buyerId,holdId])validUuid(id);
 if(typeof input.deliveryAddress!=='string'||!input.deliveryAddress.startsWith('Destino ficticio '))throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 const target=(await db.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(target?.name!=='tala_integration_v2_test'||target.local!==true)throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_DB_ONLY');
 const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[operationId,actorId,buyerId])).rows[0];
 if(!row)throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 const p=receipt(row,true).snapshot;
 if(!('coupon' in p)||!p.coupon)throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 const r=p.coupon;
 const application:CouponApplication={holdId,ruleId:r.ruleId,revision:r.revision,code:r.code,percentBps:r.percentBps,discountMinor:r.discountMinor,originalTotalMinor:r.originalTotalMinor,customerTotalMinor:r.customerTotalMinor,platformNetMinor:r.platformNetMinor};
 const custom={evidenceId:operationId,storeId:p.cart.storeId,branchId:p.cart.branchId,lines:p.customization.lines.map(x=>({productId:x.productId,variantId:x.variantId,baseUnitMinor:x.baseUnitMinor,unitMinor:x.unitMinor,schemaDigest:x.schemaDigest,selections:x.selections.map(s=>({groupId:s.groupId,optionIds:[...s.optionIds]})),labels:[...x.labels]})),coupon:application};
 const canonicalPricing={source:p.pricing.source,tariffVersion:p.pricing.tariffVersion,distanceMeters:p.pricing.distanceMeters,deliveryFeeMinor:p.pricing.deliveryFeeMinor,driverBaseMinor:p.pricing.driverBaseMinor,...(p.pricing.tipMinor?{tipMinor:p.pricing.tipMinor}:{})};
 const lines=p.customization.lines.map(l=>({productId:l.productId,unitMinor:l.unitMinor,quantity:p.cart.lines.find(x=>x.variantId===l.variantId)?.quantity}));
 requireCouponAllocation({...p.quote,fulfillment:'delivery',currency:'MXN',lines},application,'delivery');
 if(p.expectedTotalMinor!==application.customerTotalMinor)throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 const hash=createHash('sha256').update(JSON.stringify({storeId:p.cart.storeId,branchId:p.cart.branchId,lines:p.cart.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.expectedVariantVersion})).sort((a,b)=>a.variantId.localeCompare(b.variantId)),paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:input.deliveryAddress,deliveryPricing:canonicalPricing,customization:custom,customHosted:true})).digest('hex');
 const intent=(await db.query<{state:string;request_hash:string}>("SELECT i.state,i.request_hash FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.covered_delivery_place_refs x USING(intent_id) WHERE i.intent_id=$1 AND i.idempotency_key=$2 AND i.m4_customer_id=$3 AND i.m1_buyer_id=$4 AND i.store_id=$5 AND i.branch_id=$6 AND x.place_id=$7 AND x.place_version=$8 FOR UPDATE OF i",[intentId,'native-food-delivery-'+operationId,actorId,buyerId,p.cart.storeId,p.cart.branchId,p.placeId,p.placeVersion])).rows[0];
 if(!intent||!['started','reserved','order_created','payment_created'].includes(intent.state)||intent.request_hash!==hash)throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 await db.query('LOCK TABLE tala_integration_v2.crece_feature_draft_versions IN SHARE MODE');
 const rule=(await db.query<{revision:number;code:string;percent_bps:number;expires_on:string;latest:number}>("SELECT r.revision,r.code,r.percent_bps,r.expires_on::text,(SELECT max(v.revision) FROM tala_integration_v2.crece_feature_draft_versions v WHERE v.draft_id=r.draft_id) AS latest FROM tala_integration_v2.crece_coupon_lab_rules r WHERE r.id=$1 AND r.store_id=$2 FOR UPDATE",[r.ruleId,p.cart.storeId])).rows[0];
 if(!rule||rule.revision!==r.revision||rule.code!==r.code||rule.percent_bps!==r.percentBps||rule.expires_on!==r.expiresOn)throw Error('NATIVE_DELIVERY_COUPON_RULE_CHANGED');
 const prior=(await db.query<{hold_id:string;evidence_id:string;delivery_evidence_id:string;intent_id:string;rule_id:string;actor_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT * FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1 OR evidence_id=$2 OR intent_id=$3',[holdId,operationId,intentId])).rows;
 const released=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[holdId]);
 if(released.rowCount)throw Error('NATIVE_DELIVERY_COUPON_HOLD_UNAVAILABLE');
 if(prior.length){
  const x=prior[0]!;
  if(prior.length!==1||x.hold_id!==holdId||x.evidence_id!==operationId||x.delivery_evidence_id!==operationId||x.intent_id!==intentId||x.rule_id!==r.ruleId||x.actor_id!==actorId||x.original_total_minor!==r.originalTotalMinor||x.discount_minor!==r.discountMinor||x.customer_total_minor!==r.customerTotalMinor||x.platform_net_minor!==r.platformNetMinor)throw Error('NATIVE_DELIVERY_COUPON_BIND_CONFLICT');
  return {application,custom,replayed:true as const};
 }
 if(intent.state!=='started')throw Error('NATIVE_DELIVERY_COUPON_BIND_SCOPE');
 if(rule.latest!==rule.revision)throw Error('NATIVE_DELIVERY_COUPON_RULE_CHANGED');
 const active=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_holds h JOIN tala_integration_v2.native_food_custom_delivery_evidence e ON e.operation_id=h.checkout_ref WHERE h.id=$1 AND h.rule_id=$2 AND h.checkout_ref=$3 AND h.operation_id=$3 AND h.expires_at>clock_timestamp() AND e.reviewed_until>clock_timestamp()',[holdId,r.ruleId,operationId]);
 if(active.rowCount!==1)throw Error('NATIVE_DELIVERY_COUPON_HOLD_UNAVAILABLE');
 await db.query('INSERT INTO tala_integration_v2.crece_coupon_lab_applications(hold_id,evidence_id,delivery_evidence_id,intent_id,rule_id,actor_id,original_total_minor,discount_minor,customer_total_minor,platform_net_minor) VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$9)',[holdId,operationId,intentId,r.ruleId,actorId,r.originalTotalMinor,r.discountMinor,r.customerTotalMinor,r.platformNetMinor]);
 return {application,custom,replayed:false as const};
}

/** Called only inside the existing abandoned-checkout transaction, after
 * buyer/intent locks and proof of no committed M1/M8/provider operation.
 * Bound capacity cannot be released by the ordinary coupon release port. */
export async function releaseNativeDeliveryPreorderCouponLab(db:PoolClient,i:{intent_id:string;idempotency_key:string;m4_customer_id:string;m1_buyer_id:string;store_id:string;branch_id:string;state:string},hold:Awaited<ReturnType<typeof import('../m6-extension/reservations.js').inspectM6StockHold>>){
 guard();
 if(process.env.TALA_NATIVE_DELIVERY_COUPON_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PREORDER_EXPIRY_ONLY')throw Error('NATIVE_DELIVERY_COUPON_EXPIRY_DISABLED');
 const id=validUuid(i.intent_id),op=validUuid(i.idempotency_key.slice('native-food-delivery-'.length));
 const fail=():never=>{throw Error('NATIVE_DELIVERY_COUPON_EXPIRY_CONFLICT');};
 if(i.idempotency_key!=='native-food-delivery-'+op||!['started','reserved','expired'].includes(i.state))return fail();
 const row=(await db.query<Row&{expired:boolean}>(select.replace('SELECT *','SELECT *,reviewed_until<=clock_timestamp() AS expired')+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[op,i.m4_customer_id,i.m1_buyer_id])).rows[0];
 if(!row||!row.expired)return fail();
 const p=receipt(row,true).snapshot;
 if(!('coupon' in p)||!p.coupon||p.cart.storeId!==i.store_id||p.cart.branchId!==i.branch_id)return fail();
 const r=p.coupon;
 const rule=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1 AND store_id=$2 AND revision=$3 AND code=$4 AND percent_bps=$5 AND expires_on=$6 FOR UPDATE',[r.ruleId,i.store_id,r.revision,r.code,r.percentBps,r.expiresOn]);
 if(rule.rowCount!==1)return fail();
 const a=(await db.query<{hold_id:string;evidence_id:string;delivery_evidence_id:string;actor_id:string;rule_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT * FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[id])).rows[0];
 if(!a||a.evidence_id!==op||a.delivery_evidence_id!==op||a.actor_id!==i.m4_customer_id||a.rule_id!==r.ruleId||a.original_total_minor!==r.originalTotalMinor||a.discount_minor!==r.discountMinor||a.customer_total_minor!==r.customerTotalMinor||a.platform_net_minor!==r.platformNetMinor||p.expectedTotalMinor!==r.customerTotalMinor)return fail();
 const scoped=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_holds h JOIN tala_integration_v2.covered_delivery_place_refs x ON x.intent_id=$5 WHERE h.id=$1 AND h.rule_id=$2 AND h.checkout_ref=$3 AND h.operation_id=$3 AND x.place_id=$4 AND x.place_version=$6',[a.hold_id,r.ruleId,op,p.placeId,id,p.placeVersion]);
 if(scoped.rowCount!==1||(await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[a.hold_id])).rowCount)return fail();
 const lines=p.customization.lines.map(l=>({productId:l.productId,unitMinor:l.unitMinor,quantity:p.cart.lines.find(x=>x.variantId===l.variantId)?.quantity}));
 requireCouponAllocation({...p.quote,fulfillment:'delivery',currency:'MXN',lines},{holdId:a.hold_id,ruleId:r.ruleId,revision:r.revision,code:r.code,percentBps:r.percentBps,discountMinor:r.discountMinor,originalTotalMinor:r.originalTotalMinor,customerTotalMinor:r.customerTotalMinor,platformNetMinor:r.platformNetMinor},'delivery');
 if(hold&&(hold.holdId!==id||hold.orderId!==null||!['reserved','released'].includes(hold.state)||hold.lines.length!==p.cart.lines.length||p.cart.lines.some(l=>!hold.lines.some(h=>h.variantId===l.variantId&&h.quantity===l.quantity&&h.variantVersion===l.expectedVariantVersion&&h.priceMinor===p.customization.lines.find(x=>x.variantId===l.variantId)?.baseUnitMinor))))return fail();
 await db.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[a.hold_id,id]);
 if((await db.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.hold_id])).rows[0]?.operation_id!==id)return fail();
}

/** Independently check a frozen M1 order and M6 hold against the durable
 * approved plan. No current-menu read: committed prices survive menu edits.
 * This is read-only, including for expired reviews and released holds. */
export async function verifyBoundNativeCustomDeliveryLab(db:PoolClient|import('pg').Pool,restaurantsPool:import('pg').Pool,
 i:{intent_id:string;idempotency_key:string;m4_customer_id:string;m1_buyer_id:string;store_id:string;branch_id:string;request_hash:string;m8_payment_id?:string|null},
 o:{id:string;buyer_id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>;delivery_address:string|null;status?:string},
 hold:NonNullable<Awaited<ReturnType<typeof import('../m6-extension/reservations.js').inspectM6StockHold>>>,couponProofOnly:boolean|'nonissuance'|'paid'|'expired'|'refund'=false,refundId?:string){
 guard();
 const fail=()=>{throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');};
 const operationId=i.idempotency_key.slice('native-food-delivery-'.length);
 if(i.idempotency_key!=='native-food-delivery-'+operationId||!i.idempotency_key.startsWith('native-food-delivery-')||o.price_snapshot.customizationEvidenceId!==operationId||o.buyer_id!==i.m1_buyer_id||hold.holdId!==i.intent_id||(hold.orderId!==null&&hold.orderId!==o.id)||typeof o.delivery_address!=='string'||!o.delivery_address.startsWith('Destino ficticio '))return fail();
 validUuid(operationId);
 const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[operationId,i.m4_customer_id,i.m1_buyer_id])).rows[0];
 if(!row)return fail();
 const p=receipt(row,true).snapshot;
 let coupon:CouponApplication|undefined;
 if('coupon' in p){
  // Explicit isolated proof only: existing hosted/terminal callers stay closed.
  if(!couponProofOnly||process.env.TALA_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_ONLY')return fail();
  const r=p.coupon,q=requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,'delivery');
  const a=q.application;
  const bound=(await db.query<{hold_id:string;evidence_id:string;delivery_evidence_id:string;intent_id:string;rule_id:string;actor_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT * FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[i.intent_id])).rows[0];
  if(!bound||bound.hold_id!==a.holdId||bound.evidence_id!==operationId||bound.delivery_evidence_id!==operationId||bound.intent_id!==i.intent_id||bound.actor_id!==i.m4_customer_id||bound.rule_id!==a.ruleId||bound.original_total_minor!==a.originalTotalMinor||bound.discount_minor!==a.discountMinor||bound.customer_total_minor!==a.customerTotalMinor||bound.platform_net_minor!==a.platformNetMinor||a.ruleId!==r.ruleId||a.revision!==r.revision||a.code!==r.code||a.percentBps!==r.percentBps||a.originalTotalMinor!==r.originalTotalMinor||a.discountMinor!==r.discountMinor||a.customerTotalMinor!==r.customerTotalMinor||a.platformNetMinor!==r.platformNetMinor)return fail();
  const held=await db.query<{release_operation:string|null;consumed_order:string|null;consumed_payment:string|null}>('SELECT x.operation_id AS release_operation,z.order_id AS consumed_order,z.payment_id AS consumed_payment FROM tala_integration_v2.crece_coupon_lab_holds h LEFT JOIN tala_integration_v2.crece_coupon_lab_releases x ON x.hold_id=h.id LEFT JOIN tala_integration_v2.crece_coupon_lab_consumptions z ON z.hold_id=h.id WHERE h.id=$1 AND h.rule_id=$2 AND h.checkout_ref=$3 AND h.operation_id=$3',[a.holdId,a.ruleId,operationId]);
  const release=held.rows[0]?.release_operation;
  if(held.rowCount!==1)return fail();
  const consumed=held.rows[0]!;
  if(couponProofOnly==='paid'){
   if(process.env.TALA_NATIVE_DELIVERY_COUPON_SETTLEMENT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_SETTLEMENT_ONLY'||!i.m8_payment_id||release!==null||!['reserved','confirmed'].includes(hold.state)||(hold.state==='confirmed'?hold.orderId!==o.id:hold.orderId!==null)||(consumed.consumed_order!==null&&(consumed.consumed_order!==o.id||consumed.consumed_payment!==i.m8_payment_id)))return fail();
  }else if(couponProofOnly==='refund'){
   if(process.env.TALA_NATIVE_DELIVERY_COUPON_REFUND_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REFUND_ONLY'||!refundId||!i.m8_payment_id||consumed.consumed_order!==o.id||consumed.consumed_payment!==i.m8_payment_id||!['received','cancelled'].includes(o.status??'')||(hold.state==='confirmed'?hold.orderId!==o.id:hold.state!=='released'||hold.orderId!==null||o.status!=='cancelled')||(release!==null&&(release!==refundId||o.status!=='cancelled'||hold.state!=='released')))return fail();
  }else if(hold.orderId!==null||consumed.consumed_order!==null)return fail();
  if(couponProofOnly==='nonissuance'||couponProofOnly==='expired'){
   if((couponProofOnly==='nonissuance'?process.env.TALA_NATIVE_DELIVERY_COUPON_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_NONISSUANCE_ONLY':process.env.TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_TERMINAL_ONLY')||!['awaiting_payment','cancelled'].includes(o.status??'')||(hold.state!=='reserved'&&(hold.state!=='released'||o.status!=='cancelled'))||(release!==null&&(release!==i.intent_id||o.status!=='cancelled'||hold.state!=='released')))return fail();
  }else if(couponProofOnly!=='paid'&&couponProofOnly!=='refund'&&(hold.state!=='reserved'||release!==null))return fail();
  for(const key of ['itemsMinor','merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor','deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor','platformGrossMinor'] as const)if(q.base[key]!==p.quote[key])return fail();
  coupon={holdId:a.holdId,ruleId:a.ruleId,revision:a.revision,code:a.code,percentBps:a.percentBps,discountMinor:a.discountMinor,originalTotalMinor:a.originalTotalMinor,customerTotalMinor:a.customerTotalMinor,platformNetMinor:a.platformNetMinor};
 }else if(o.price_snapshot.policyVersion===COUPON_ORDER_POLICY||o.price_snapshot.couponApplication!==undefined)return fail();
 if(p.cart.storeId!==i.store_id||p.cart.branchId!==i.branch_id||p.customization.storeId!==i.store_id||p.customization.branchId!==i.branch_id||p.customization.coupon!==undefined||p.expectedTotalMinor!==o.total_minor||digest(p.pricing)!==digest(o.price_snapshot.deliveryPricing)||p.cart.lines.length!==hold.lines.length||p.customization.lines.length!==hold.lines.length)return fail();
 const binding=await db.query('SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs WHERE intent_id=$1 AND place_id=$2 AND place_version=$3',[i.intent_id,p.placeId,p.placeVersion]);
 const scoped=await restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[i.intent_id,i.store_id,i.branch_id]);
 if(binding.rowCount!==1||scoped.rowCount!==1)return fail();
 const mapped=(await db.query<{m6_variant_id:string;m1_product_id:string;m1_restaurant_id:string}>('SELECT m6_variant_id,m1_product_id,m1_restaurant_id FROM tala_integration_v2.variant_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2 AND m6_variant_id=ANY($3::uuid[])',[i.store_id,i.branch_id,hold.lines.map(l=>l.variantId)])).rows;
 const frozen=o.price_snapshot.lines;
 if(!Array.isArray(frozen)||frozen.length!==hold.lines.length||mapped.length!==hold.lines.length)return fail();
 const lines=p.customization.lines.map(x=>({productId:x.productId,variantId:x.variantId,baseUnitMinor:x.baseUnitMinor,unitMinor:x.unitMinor,schemaDigest:x.schemaDigest,selections:x.selections.map(s=>({groupId:s.groupId,optionIds:[...s.optionIds]})),labels:[...x.labels]}));
 const custom={evidenceId:operationId,storeId:i.store_id,branchId:i.branch_id,lines,...(coupon?{coupon}:{})};
 for(const l of lines){
  const h=hold.lines.find(x=>x.variantId===l.variantId),cart=p.cart.lines.find(x=>x.variantId===l.variantId),link=mapped.find(x=>x.m6_variant_id===l.variantId),f=frozen.filter(x=>x?.productId===l.productId);
  if(!h||!cart||!link||link.m1_product_id!==l.productId||link.m1_restaurant_id!==o.restaurant_id||cart.quantity!==h.quantity||cart.expectedVariantVersion!==h.variantVersion||h.priceMinor!==l.baseUnitMinor||f.length!==1)return fail();
  const expected={productId:l.productId,name:h.name,quantity:h.quantity,unitMinor:l.unitMinor,baseUnitMinor:l.baseUnitMinor,extraUnitMinor:String(BigInt(l.unitMinor)-BigInt(l.baseUnitMinor)),modifierSchemaDigest:l.schemaDigest,modifierSelections:l.selections,modifierLabels:l.labels};
  if(digest(expected)!==digest(f[0]))return fail();
 }
 const pricing={source:p.pricing.source,tariffVersion:p.pricing.tariffVersion,distanceMeters:p.pricing.distanceMeters,deliveryFeeMinor:p.pricing.deliveryFeeMinor,driverBaseMinor:p.pricing.driverBaseMinor,...(p.pricing.tipMinor?{tipMinor:p.pricing.tipMinor}:{})};
 const cartLines=hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion})).sort((a,b)=>a.variantId.localeCompare(b.variantId));
 const hash=createHash('sha256').update(JSON.stringify({storeId:i.store_id,branchId:i.branch_id,lines:cartLines,paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:o.delivery_address,deliveryPricing:pricing,customization:custom,customHosted:true})).digest('hex');
 if(hash!==i.request_hash)return fail();
 const baseLines=lines.map(l=>{const h=hold.lines.find(x=>x.variantId===l.variantId)!;return {productId:l.productId,name:h.name,quantity:h.quantity,unitMinor:h.priceMinor};});
 return {custom,baseLines,pricing};
}

/** Downstream guard for a committed native delivery. Re-use the immutable
 * proof rather than re-price ingredients. Legacy/plain orders are unchanged.
 * Called after the caller has verified payment and inventory/role scope. */
export async function requireCommittedNativeCustomDeliveryLab(c:Pick<Config,'integrationPool'|'ordersPool'|'restaurantsPool'>,orderId:string,intentId:string,mode:'operational'|'audit_read_only'='operational'){
 const i=(await c.integrationPool.query<{intent_id:string;idempotency_key:string;m4_customer_id:string;m1_buyer_id:string;store_id:string;branch_id:string;request_hash:string;m8_payment_id:string|null}>( "SELECT intent_id,idempotency_key,m4_customer_id,m1_buyer_id,store_id,branch_id,request_hash,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND m1_order_id=$2 AND state='verified'",[validUuid(intentId),validUuid(orderId)])).rows[0];
 if(!i)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 if(!i.idempotency_key.startsWith('native-food-delivery-'))return;
 const o=(await c.ordersPool.query<{id:string;buyer_id:string;restaurant_id:string;total_minor:string;price_snapshot:Record<string,unknown>;delivery_address:string|null}>("SELECT id,buyer_id,restaurant_id,total_minor::text,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery' AND idempotency_key=$2",[orderId,i.idempotency_key])).rows[0];
 if(!o)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 const operationId=validUuid(i.idempotency_key.slice('native-food-delivery-'.length));
 const exists=await c.integrationPool.query('SELECT 1 FROM tala_integration_v2.native_food_custom_delivery_evidence WHERE operation_id=$1',[operationId]);
 if(!exists.rowCount&&o.price_snapshot.customizationEvidenceId===undefined)return;
 if(exists.rowCount!==1||o.price_snapshot.customizationEvidenceId!==operationId)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 const {inspectM6StockHold,inspectM6StockHoldReadOnlyLab}=await import('../m6-extension/reservations.js');
 const hold=await (mode==='audit_read_only'?inspectM6StockHoldReadOnlyLab:inspectM6StockHold)(c.restaurantsPool,intentId);
 if(!hold||(hold.state==='confirmed'?hold.orderId!==orderId:hold.state!=='released'||hold.orderId!==null))throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 if(hold.state==='released'){
  const original=await c.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.order_stock_hold_events WHERE hold_id=$1 AND order_id=$2 AND event_type='inventory.confirmed'",[intentId,orderId]);
  if(original.rowCount!==1)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 }
 const coupon=o.price_snapshot.policyVersion===COUPON_ORDER_POLICY;
 if(coupon){
  if(process.env.TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_OPERATION_ONLY'||!i.m8_payment_id||hold.state!=='confirmed'||hold.orderId!==orderId)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
  const q=requireCouponOrderSnapshot(o.price_snapshot,o.total_minor,'delivery');
  const consumption=await c.integrationPool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions z WHERE z.hold_id=$1 AND z.order_id=$2 AND z.payment_id=$3 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases x WHERE x.hold_id=z.hold_id)',[q.application.holdId,orderId,i.m8_payment_id]);
  if(consumption.rowCount!==1)throw Error('NATIVE_CUSTOM_DELIVERY_BOUND_MISMATCH');
 }
 await verifyBoundNativeCustomDeliveryLab(c.integrationPool,c.restaurantsPool,i,o,hold,coupon?'paid':false);
}
