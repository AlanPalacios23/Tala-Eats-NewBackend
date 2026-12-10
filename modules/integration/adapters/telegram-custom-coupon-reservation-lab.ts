/** Host-only coupon capacity reservation against an authenticated, persisted
 * customized checkout review. No redemption, discount order or payment yet. */
import {readAuthenticatedProfile,readMyIdentityRole} from '../../users/src/auth.js';
import {createTelegramCustomCheckoutEvidenceLab} from './telegram-custom-checkout-evidence-lab.js';
import {createCreceCouponReservationLab} from './crece-coupon-reservation-lab.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import type {CatalogLabConfig} from './catalog-checkout-lab.js';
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
