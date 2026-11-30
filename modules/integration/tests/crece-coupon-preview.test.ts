import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {previewCreceCoupon} from '../src/crece-coupon-preview.js';
import {IntegrationError} from '../src/events.js';
const proposal={code:'TALA10',percentBps:1000,maxUses:20,expiresOn:'2027-01-01'};
const make=(amount:bigint,fulfillment:'pickup'|'delivery'='pickup',tip=0n)=>{
 const delivery=fulfillment==='delivery';
 const quote=quoteOrder({lines:[{unitMinor:amount,quantity:1}],fulfillment,
  deliveryFeeMinor:delivery?3900n:0n,driverBaseMinor:delivery?3200n:0n,tipMinor:tip});
 const orderSnapshot={...Object.fromEntries(Object.entries(quote).map(([k,v])=>[k,String(v)])),
  lines:[{productId:'129a9ba5-5dda-4bdb-82d8-19bac483e7e1',unitMinor:String(amount),quantity:1}]};
 return {proposal,orderSnapshot,fulfillment,orderTotal:String(quote.totalMinor),
  businessDate:'2026-11-29',usedCount:0};
};
const denied=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
test('Crece coupon simulates actual v4 quote with platform-funded discount and unchanged fees',()=>{
 const result=previewCreceCoupon(make(50000n));
 assert.equal(result.discountMinor,'5000');
 assert.equal(result.illustrativeTotalMinor,'47500');
 assert.equal(result.illustrativeMerchantPayableMinor,'41500');
 assert.equal(result.platformSubsidyMinor,'5000');
 assert.equal(result.illustrativePlatformNetMinor,'6000');
 assert.equal(result.additionalPlatformFundingMinor,'0');
 assert.equal(result.merchantCommissionMinor,'8500');
 assert.equal(result.serviceFeeMinor,'2500');
 assert.equal(result.platformGrossMinor,'11000');
 assert.equal(result.redeemed,false);
 assert.equal(result.usageReserved,false);
 assert.equal(result.published,false);
 assert.equal(result.commercialReady,false);
});
test('Crece coupon does not discount shipping or tips and all allocations balance',()=>{
 for(const amount of [100n,101n,999n,50000n,500000n]){
  for(const percentBps of [100,1000,5000]){
   const input=make(amount,'delivery',1500n);
   const result=previewCreceCoupon({...input,proposal:{...proposal,percentBps}});
   assert.equal(result.deliveryFeeMinor,'3900');
   assert.equal(result.tipMinor,'1500');
   assert.equal(result.driverPayableMinor,'4700');
   assert.equal(BigInt(result.illustrativeTotalMinor),
    BigInt(result.illustrativeMerchantPayableMinor)+BigInt(result.driverPayableMinor)+BigInt(result.illustrativePlatformNetMinor));
   assert.equal(BigInt(result.illustrativeMerchantPayableMinor),amount-(amount*1700n+5000n)/10000n);
   assert.equal(BigInt(result.discountMinor),(amount*BigInt(percentBps)+5000n)/10000n);
  }
 }
});
test('Crece coupon rejects expired, exhausted, malformed and zero-value simulations',()=>{
 const input=make(50000n);
 assert.throws(()=>previewCreceCoupon({...input,businessDate:'2027-01-02'}),denied('M11_CRECE_COUPON_EXPIRED'));
 assert.throws(()=>previewCreceCoupon({...input,businessDate:'2026-02-30'}),denied('M11_CRECE_COUPON_DATE_INVALID'));
 assert.throws(()=>previewCreceCoupon({...input,usedCount:20}),denied('M11_CRECE_COUPON_LIMIT_REACHED'));
 assert.throws(()=>previewCreceCoupon({...input,usedCount:-1}),denied('M11_CRECE_COUPON_USAGE_INVALID'));
 assert.throws(()=>previewCreceCoupon({...input,proposal:{...proposal,percentBps:10000}}),denied('M11_CRECE_PROPOSAL_INVALID'));
 assert.throws(()=>previewCreceCoupon(make(1n)),denied('M11_CRECE_COUPON_ZERO_DISCOUNT'));
 assert.equal(previewCreceCoupon({...input,businessDate:'2027-01-01',usedCount:19}).remainingUsesIllustrative,1);
});
test('Crece coupon cannot bypass the independent M11 snapshot validation',()=>{
 const input=make(50000n);
 assert.throws(()=>previewCreceCoupon({...input,orderSnapshot:{...input.orderSnapshot,merchantCommissionMinor:'0'}}),
  denied('M11_PRICING_POLICY_MISMATCH'));
 assert.throws(()=>previewCreceCoupon({...input,orderTotal:'1'}),denied('M11_PRICING_POLICY_MISMATCH'));
 assert.throws(()=>previewCreceCoupon({...input,orderSnapshot:{...input.orderSnapshot,lines:[]}}),
  denied('M11_PRICING_POLICY_MISMATCH'));
});

test('Crece platform-funded promotion may exceed margin without reducing merchant payable',()=>{
 const q=previewCreceCoupon({...make(50000n),proposal:{...proposal,percentBps:5000}});
 assert.equal(q.illustrativeMerchantPayableMinor,'41500');
 assert.equal(q.illustrativePlatformNetMinor,'-14000');
 assert.equal(q.additionalPlatformFundingMinor,'14000');
 assert.equal(q.illustrativeTotalMinor,'27500');
});
