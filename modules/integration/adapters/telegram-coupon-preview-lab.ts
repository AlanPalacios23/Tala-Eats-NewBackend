/** Read-only coupon illustration for an already mapped M6/M1 cart.
 * Existing Crece pinned rules and canonical pricing, never redemption. */
import type {Pool} from 'pg';
import {previewLinkedM6M1Pickup,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import {quoteOrder} from '../../../src/modules/orders/pricing.ts';
const fail=(code:string):never=>{throw Error('TELEGRAM_COUPON_'+code);};
function guard(){if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY')fail('LAB_ONLY');}
type Config={integrationPool:Pool;restaurantsPool:Pool;ordersPool:Pool};
type Rule={id:string;revision:number;latest_revision:number;code:string;percent_bps:number;max_uses:number;expires_on:string;business_date:string;used_count:number};
export function createTelegramCouponRuleReaderLab(config:Pick<Config,'integrationPool'>){
 return async function rule(storeId:string,code:string,ownedReview?:{operationId:string;actorId:string}){
  guard();
  const db=(await config.integrationPool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!=='tala_integration_v2_test'||db.local!==true)return fail('DB_ONLY');
  const result=await config.integrationPool.query<Rule>(`SELECT r.id,r.revision,r.code,r.percent_bps,r.max_uses,r.expires_on::text,
    (SELECT max(v.revision) FROM tala_integration_v2.crece_feature_draft_versions v WHERE v.draft_id=r.draft_id) AS latest_revision,
    (clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date::text AS business_date,
    (SELECT count(*)::int FROM tala_integration_v2.crece_coupon_lab_holds h WHERE h.rule_id=r.id AND (h.expires_at>clock_timestamp() OR EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications a WHERE a.hold_id=h.id)) AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases x WHERE x.hold_id=h.id)
     AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_custom_delivery_evidence e WHERE e.operation_id=$3::uuid AND e.m4_customer_id=$4::uuid AND e.operation_id=h.operation_id AND h.checkout_ref=e.operation_id AND e.snapshot->'coupon'->>'ruleId'=r.id::text AND e.snapshot->'coupon'->>'code'=r.code AND e.reviewed_until>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions z WHERE z.hold_id=h.id))) AS used_count
    FROM tala_integration_v2.crece_coupon_lab_rules r WHERE r.store_id=$1::uuid AND r.code=$2 LIMIT 2`,[storeId,code,ownedReview?.operationId??null,ownedReview?.actorId??null]);
  const row=result.rows[0];if(result.rows.length!==1||!row||row.revision!==row.latest_revision)return fail('UNAVAILABLE');
  return row;
 };
}
export function createTelegramCouponPreviewLab(config:Config){
 const rule=createTelegramCouponRuleReaderLab(config);
 return async(cart:LinkedPickupCart,rawCode:string)=>{
  guard();if(typeof rawCode!=='string'||!(/^[A-Z0-9_-]{4,16}$/i.test(rawCode.trim())))return fail('CODE_INVALID');
  const code=rawCode.trim().toUpperCase();
  const initial=await rule(cart.storeId,code);
  const mapped=await previewLinkedM6M1Pickup(config,cart);
  const current=await rule(cart.storeId,code);
  if(initial.id!==current.id||initial.revision!==current.revision||initial.business_date!==current.business_date)return fail('STALE');
  // M1 customer preview deliberately omits the internal financial split.
  // Reconstruct it only from independently reconciled M6/M1 line items and
  // compare every published amount before passing the full snapshot to M11.
  const q=quoteOrder({lines:mapped.quote.lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  for(const k of ['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'] as const)if(String(q[k])!==mapped.quote[k])return fail('QUOTE_DIVERGENCE');
  const snapshot={...Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),lines:mapped.quote.lines};
  const result=previewCreceCoupon({proposal:{code:current.code,percentBps:current.percent_bps,maxUses:current.max_uses,expiresOn:current.expires_on},orderSnapshot:snapshot,orderTotal:mapped.quote.totalMinor,fulfillment:'pickup',businessDate:current.business_date,usedCount:current.used_count});
  return {...result,previewOnly:true as const,cartChanged:false as const,stockReserved:false as const,paymentConfirmed:false as const};
 };
}
