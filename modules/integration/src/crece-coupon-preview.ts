/** Crece LAB coupon economic simulation. Not a coupon redemption engine.
 * Preserve the approved historical v3 quote. Tala Eats funds the entire
 * discount; the merchant and driver keep the original payable amounts.
 * Signed platform margin is a LAB calculation, not a posted journal.
 */
import {IntegrationError} from './events.js';
import {requireApprovedV3Snapshot} from './policy-v3.js';
import {normalizeCreceDraft} from '../adapters/crece-future-contracts.js';

const fail=(code:string):never=>{throw new IntegrationError(code);};
export function previewCreceCoupon(input:{
 proposal:unknown;orderSnapshot:unknown;fulfillment:'pickup'|'delivery';
 orderTotal:string;businessDate:string;usedCount:number;
}){
 const proposal=normalizeCreceDraft('cupones',input.proposal);
 const date=input.businessDate;
 if(typeof date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(date)||
    !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
  return fail('M11_CRECE_COUPON_DATE_INVALID');
 if(!Number.isSafeInteger(input.usedCount)||input.usedCount<0)
  return fail('M11_CRECE_COUPON_USAGE_INVALID');
 if(date>(proposal.expiresOn as string))
  return fail('M11_CRECE_COUPON_EXPIRED');
 if(input.usedCount>=(proposal.maxUses as number))
  return fail('M11_CRECE_COUPON_LIMIT_REACHED');
 const q=requireApprovedV3Snapshot(input.orderSnapshot,input.fulfillment,input.orderTotal);
 const items=BigInt(q.itemsMinor);
 const discount=(items*BigInt(proposal.percentBps as number)+5000n)/10000n;
 if(discount===0n)return fail('M11_CRECE_COUPON_ZERO_DISCOUNT');
 const merchant=BigInt(q.merchantPayableMinor);
 const total=BigInt(q.totalMinor)-discount;
 const driver=BigInt(q.driverPayableMinor);
 const platform=BigInt(q.platformGrossMinor)-discount;
 if(merchant<0n||total<=0n||total!==merchant+driver+platform)
  return fail('M11_CRECE_COUPON_ALLOCATION_INVALID');
 return Object.freeze({
  code:proposal.code as string,percentBps:proposal.percentBps as number,
  expiresOn:proposal.expiresOn as string,
  remainingUsesIllustrative:(proposal.maxUses as number)-input.usedCount,
  currency:'MXN' as const,basePolicy:q.policyVersion,
  financing:'platform_funded_original_fee_base' as const,
  itemsMinor:q.itemsMinor,discountMinor:String(discount),
  discountedItemsMinor:String(items-discount),
  merchantCommissionMinor:q.merchantCommissionMinor,serviceFeeMinor:q.serviceFeeMinor,
  deliveryFeeMinor:q.deliveryFeeMinor,tipMinor:q.tipMinor,
  driverPayableMinor:q.driverPayableMinor,platformGrossMinor:q.platformGrossMinor,
  platformSubsidyMinor:String(discount),illustrativePlatformNetMinor:String(platform),
  additionalPlatformFundingMinor:String(platform<0n?-platform:0n),
  originalTotalMinor:q.totalMinor,illustrativeTotalMinor:String(total),
  illustrativeMerchantPayableMinor:String(merchant),
  commercialReady:false as const,redeemed:false as const,published:false as const,
  // No usage counter, stock, payment or ledger mutation happens here.
  usageReserved:false as const
 });
}
