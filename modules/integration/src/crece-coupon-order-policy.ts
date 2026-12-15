/** Separate versioned LAB policy; ordinary v4 validators must reject these
 * discounted orders until the coupon-aware settlement path is certified. */
import {APPROVED_POLICY_V4,requireApprovedV4Snapshot} from './policy-v3.js';
import {IntegrationError,validUuid} from './events.js';
import {COUPON_CHECKOUT_POLICY} from '../../../src/modules/whatsapp/stripe-checkout-contract.js';
export const COUPON_ORDER_POLICY=COUPON_CHECKOUT_POLICY;
export type CouponApplication={holdId:string;ruleId:string;revision:number;code:string;percentBps:number;discountMinor:string;originalTotalMinor:string;customerTotalMinor:string;platformNetMinor:string};
const reject=():never=>{throw new IntegrationError('M11_CRECE_COUPON_ORDER_POLICY_MISMATCH');};
/** Explicit delivery mode is a financial proof only, not checkout authorization.
 * Existing consumers remain pickup-only until their full delivery contract is wired. */
export function requireCouponAllocation(raw:unknown,application:CouponApplication,fulfillment:'pickup'|'delivery'='pickup'){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!application)return reject();
 const s=raw as Record<string,unknown>;
 validUuid(application.holdId);validUuid(application.ruleId);
 if(!Number.isSafeInteger(application.revision)||application.revision<1||!(/^[A-Z0-9_-]{4,16}$/.test(application.code))||!Number.isSafeInteger(application.percentBps)||application.percentBps<100||application.percentBps>5000)return reject();
 if(fulfillment!=='pickup'&&fulfillment!=='delivery')return reject();
 if(fulfillment==='delivery'&&s.fulfillment!=='delivery')return reject();
 const q=requireApprovedV4Snapshot(s,fulfillment,application.originalTotalMinor);
 const discount=(BigInt(q.itemsMinor)*BigInt(application.percentBps)+5000n)/10000n;
 const total=BigInt(q.totalMinor)-discount,platform=BigInt(q.platformGrossMinor)-discount;
 // No extra subsidy financing is available in this first order contract.
 if(discount<=0n||total<=0n||platform<0n||total!==BigInt(q.merchantPayableMinor)+BigInt(q.driverPayableMinor)+platform||application.discountMinor!==String(discount)||application.customerTotalMinor!==String(total)||application.platformNetMinor!==String(platform))return reject();
 return {base:q,customerTotalMinor:String(total),discountMinor:String(discount),platformNetMinor:String(platform)};
}
export function buildCouponOrderSnapshot(raw:Record<string,unknown>,application:CouponApplication,fulfillment:'pickup'|'delivery'='pickup'){
 requireCouponAllocation(raw,application,fulfillment);
 return {...raw,policyVersion:COUPON_ORDER_POLICY,couponApplication:{...application},originalTotalMinor:application.originalTotalMinor,totalMinor:application.customerTotalMinor,platformGrossMinor:application.platformNetMinor};
}
export function requireCouponOrderSnapshot(raw:unknown,orderTotal:string,fulfillment:'pickup'|'delivery'='pickup'){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return reject();
 const s=raw as Record<string,unknown>,a=s.couponApplication as CouponApplication|undefined;
 if(s.policyVersion!==COUPON_ORDER_POLICY||!a||s.totalMinor!==orderTotal||a.customerTotalMinor!==orderTotal||s.originalTotalMinor!==a.originalTotalMinor||s.platformGrossMinor!==a.platformNetMinor)return reject();
 // Restore original platform gross from original customer total and original merchant/driver allocations, then independently verify V4 and the discount.
 if(typeof s.merchantPayableMinor!=='string'||typeof s.driverPayableMinor!=='string'||!(/^(0|[1-9]\d{0,15})$/.test(s.merchantPayableMinor))||!(/^(0|[1-9]\d{0,15})$/.test(s.driverPayableMinor))||!(/^[1-9]\d{0,15}$/.test(a.originalTotalMinor)))return reject();
 const base={...s,policyVersion:APPROVED_POLICY_V4,totalMinor:a.originalTotalMinor,platformGrossMinor:String(BigInt(a.originalTotalMinor)-BigInt(s.merchantPayableMinor)-BigInt(s.driverPayableMinor))};
 return {...requireCouponAllocation(base,a,fulfillment),application:a};
}
