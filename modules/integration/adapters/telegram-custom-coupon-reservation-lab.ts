/** Host-only coupon capacity reservation against an authenticated, persisted
 * customized checkout review. No redemption, discount order or payment yet. */
import {readAuthenticatedProfile,readMyIdentityRole} from '../../users/src/auth.js';
import {createTelegramCustomCheckoutEvidenceLab} from './telegram-custom-checkout-evidence-lab.js';
import {createCreceCouponReservationLab} from './crece-coupon-reservation-lab.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import type {CatalogLabConfig} from './catalog-checkout-lab.js';
import type {PoolClient} from 'pg';
import {requireCouponAllocation,type CouponApplication} from '../src/crece-coupon-order-policy.js';
type Config=CatalogLabConfig&{reviewKey:Buffer};
export async function reserveCustomizedCouponLab(c:Config,p:{m4SessionToken:string;evidenceId:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_COUPON_HOLD_ONLY')throw Error('TELEGRAM_CUSTOM_COUPON_DISABLED');
 const auth={sessionToken:p.m4SessionToken,secret:c.usersPasswordPepper};
 const user=await readAuthenticatedProfile(c.usersPool,auth),role=await readMyIdentityRole(c.usersPool,auth);
 if(!user||role?.role!=='customer'||role.userId!==user.id)throw Error('TELEGRAM_CUSTOM_COUPON_IDENTITY_REQUIRED');
 const evidence=await createTelegramCustomCheckoutEvidenceLab(c).read(user.id,p.evidenceId);
 if(!evidence||evidence.expired||Date.parse(evidence.expiresAt)<=Date.now()||!evidence.snapshot.coupon)throw Error('TELEGRAM_CUSTOM_COUPON_EVIDENCE_REQUIRED');
 const s=evidence.snapshot,r=s.coupon!;
 // Reuse the independent v4 and Crece policy check over frozen line prices.
 // Usage and business expiry are verified atomically by the reservation port.
 const q=previewCreceCoupon({proposal:{code:r.code,percentBps:r.percentBps,maxUses:1,expiresOn:r.expiresOn},orderSnapshot:{...s.totals,lines:s.lines.map(l=>({productId:l.productId,unitMinor:l.unitMinor,quantity:l.quantity}))},orderTotal:s.totals.totalMinor,fulfillment:'pickup',businessDate:r.expiresOn,usedCount:0});
 if(q.discountMinor!==r.discountMinor||q.illustrativeTotalMinor!==s.finalTotalMinor||q.illustrativeMerchantPayableMinor!==s.merchantPayableMinor||q.illustrativePlatformNetMinor!==s.platformNetMinor||q.additionalPlatformFundingMinor!==s.additionalPlatformFundingMinor)throw Error('TELEGRAM_CUSTOM_COUPON_ALLOCATION_CHANGED');
 const hold=await createCreceCouponReservationLab(c.integrationPool).reserve({storeId:s.storeId,ruleId:r.ruleId,checkoutRef:evidence.evidenceId,operationId:evidence.evidenceId,expectedRule:{revision:r.revision,code:r.code,percentBps:r.percentBps,expiresOn:r.expiresOn,reviewExpires:Date.parse(evidence.expiresAt)}});
 if(hold.status!=='held')throw Error('TELEGRAM_CUSTOM_COUPON_HOLD_UNAVAILABLE');
 return {...hold,evidenceId:evidence.evidenceId,discountMinor:r.discountMinor,originalTotalMinor:s.totals.totalMinor,reviewedTotalMinor:s.finalTotalMinor,usageReserved:true as const,orderCreated:false as const,paymentConfirmed:false as const,testOnly:true as const};
}

/** Called only under the existing checkout-intent lock. Serializes with
 * Crece reserve/release using the rule row. Once bound, capacity is retained
 * even past TTL until a future verified terminal compensation/consumption. */
export async function bindCustomizedCouponApplicationLab(c:PoolClient,p:{actorId:string;evidenceId:string;intentId:string;storeId:string;application:CouponApplication}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY')throw Error('TELEGRAM_CUSTOM_COUPON_ORDER_DISABLED');
 const a=p.application;
 await c.query('BEGIN');
 try{
  await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='10000ms'");
  const db=(await c.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.name!=='tala_integration_v2_test'||db.local!==true)throw Error('TELEGRAM_CUSTOM_COUPON_DB_ONLY');
  await c.query('LOCK TABLE tala_integration_v2.crece_feature_draft_versions IN SHARE MODE');
  const r=(await c.query<{revision:number;code:string;percent_bps:number;latest:number}>('SELECT r.revision,r.code,r.percent_bps,(SELECT max(v.revision) FROM tala_integration_v2.crece_feature_draft_versions v WHERE v.draft_id=r.draft_id) AS latest FROM tala_integration_v2.crece_coupon_lab_rules r WHERE r.id=$1 AND r.store_id=$2 FOR UPDATE',[a.ruleId,p.storeId])).rows[0];
  if(!r||r.revision!==a.revision||r.code!==a.code||r.percent_bps!==a.percentBps)throw Error('TELEGRAM_CUSTOM_COUPON_RULE_CHANGED');
  const old=(await c.query<{hold_id:string;evidence_id:string;intent_id:string;rule_id:string;actor_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT * FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1 OR evidence_id=$2 OR intent_id=$3',[a.holdId,p.evidenceId,p.intentId])).rows;
  if(old.length){
   const x=old[0]!;
   if(old.length!==1||x.hold_id!==a.holdId||x.evidence_id!==p.evidenceId||x.intent_id!==p.intentId||x.rule_id!==a.ruleId||x.actor_id!==p.actorId||x.original_total_minor!==a.originalTotalMinor||x.discount_minor!==a.discountMinor||x.customer_total_minor!==a.customerTotalMinor||x.platform_net_minor!==a.platformNetMinor)throw Error('TELEGRAM_CUSTOM_COUPON_BIND_CONFLICT');
   await c.query('COMMIT');return {replayed:true as const};
  }
  if(r.latest!==r.revision)throw Error('TELEGRAM_CUSTOM_COUPON_RULE_CHANGED');
  const row=(await c.query<{snapshot:Record<string,unknown>}>("SELECT e.snapshot FROM tala_integration_v2.telegram_custom_checkout_reviews e JOIN tala_integration_v2.crece_coupon_lab_holds h ON h.checkout_ref=e.id JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.m4_customer_id=e.actor_id AND i.store_id=$5 AND i.idempotency_key='custom-review-'||e.id::text WHERE e.id=$1 AND e.actor_id=$2 AND h.id=$3 AND h.rule_id=$4 AND i.intent_id=$6 AND e.expires_at>clock_timestamp() AND h.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases x WHERE x.hold_id=h.id)",[p.evidenceId,p.actorId,a.holdId,a.ruleId,p.storeId,p.intentId])).rows[0];
  if(!row)throw Error('TELEGRAM_CUSTOM_COUPON_HOLD_UNAVAILABLE');
  const s=row.snapshot, coupon=s.coupon as Record<string,unknown>|null;
  if(!coupon||coupon.ruleId!==a.ruleId||coupon.revision!==a.revision||coupon.code!==a.code||coupon.percentBps!==a.percentBps||coupon.discountMinor!==a.discountMinor||s.finalTotalMinor!==a.customerTotalMinor||s.platformNetMinor!==a.platformNetMinor||s.additionalPlatformFundingMinor!=='0')throw Error('TELEGRAM_CUSTOM_COUPON_ALLOCATION_CHANGED');
  requireCouponAllocation({...s.totals as Record<string,unknown>,lines:s.lines},a);
  await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_applications(hold_id,evidence_id,intent_id,rule_id,actor_id,original_total_minor,discount_minor,customer_total_minor,platform_net_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[a.holdId,p.evidenceId,p.intentId,a.ruleId,p.actorId,a.originalTotalMinor,a.discountMinor,a.customerTotalMinor,a.platformNetMinor]);
  await c.query('COMMIT');return {replayed:false as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
}
