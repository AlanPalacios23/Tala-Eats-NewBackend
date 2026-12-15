/** Financial boundary regression: all accepted facts originate in REAL M1
 * quoteOrder, M11 independently checks them before M3 / M8 side effects.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteOrder,PRICING_POLICY_VERSION}
 from '../../../src/modules/orders/pricing.js';
import {IntegrationError} from '../src/events.js';
import {APPROVED_POLICY_V3,APPROVED_POLICY_V4,requireApprovedV3Snapshot,requireApprovedV4Snapshot}
 from '../src/policy-v3.js';

const money=['itemsMinor','merchantCommissionMinor','merchantPayableMinor',
 'serviceFeeMinor','deliveryFeeMinor','driverPayableMinor','tipMinor',
 'totalMinor','platformGrossMinor'] as const;
type Fulfillment='pickup'|'delivery';
function priced(subtotal:bigint,fulfillment:Fulfillment='pickup',tip=0n){
 const delivery=fulfillment==='delivery';
 const q=quoteOrder({lines:[{unitMinor:subtotal,quantity:1}],fulfillment,
  deliveryFeeMinor:delivery?3900n:0n,
  driverBaseMinor:delivery?3200n:0n,tipMinor:tip});
 const source={policyVersion:q.policyVersion,
  ...Object.fromEntries(money.map(key=>[key,q[key].toString()])),
  lines:[{productId:'129a9ba5-5dda-4bdb-82d8-19bac483e7e1',
   unitMinor:subtotal.toString(),quantity:1}]};
 return {q,source};
}
const deny=(snapshot:unknown,fulfillment:Fulfillment,total:string)=>
 assert.throws(()=>requireApprovedV4Snapshot(snapshot,fulfillment,total),
  err=>err instanceof IntegrationError&&
  err.code==='M11_PRICING_POLICY_MISMATCH');

test('new capped v4 version explicit; older policies cannot approve new orders',()=>{
 assert.equal(PRICING_POLICY_VERSION,APPROVED_POLICY_V4);
 const {q,source}=priced(50000n);
 assert.equal(q.merchantCommissionMinor,8500n);
 assert.equal(q.serviceFeeMinor,2500n);
 const snapshot=requireApprovedV4Snapshot(source,'pickup',q.totalMinor.toString());
 assert.equal(snapshot.serviceFeeMinor,'2500');
 deny({...source,policyVersion:APPROVED_POLICY_V3},'pickup',q.totalMinor.toString());
 deny({...source,policyVersion:'pilot-2026-11-v2-17pct'},'pickup',
  q.totalMinor.toString());
});
test('M1↔M11 integer-cents exact parity across small, middle and large carts',()=>{
 for(const subtotal of [1n,2n,3n,9n,10n,99n,100n,101n,999n,
  35714n,35715n,50000n,199999n,500000n]){
  const {q,source}=priced(subtotal);
  const canonical=requireApprovedV4Snapshot(source,'pickup',q.totalMinor.toString());
  assert.equal(canonical.merchantCommissionMinor,q.merchantCommissionMinor.toString());
  assert.equal(canonical.serviceFeeMinor,q.serviceFeeMinor.toString());
  assert.equal(canonical.totalMinor,q.totalMinor.toString());
 }
});
test('tip is credited in full to courier without increasing platform margin',()=>{
 const without=priced(50000n,'delivery');
 const withTip=priced(50000n,'delivery',1500n);
 assert.equal(withTip.q.merchantCommissionMinor,without.q.merchantCommissionMinor);
 assert.equal(withTip.q.serviceFeeMinor,without.q.serviceFeeMinor);
 assert.equal(withTip.q.platformGrossMinor,without.q.platformGrossMinor);
 assert.equal(withTip.q.driverPayableMinor-without.q.driverPayableMinor,1500n);
 assert.equal(withTip.q.totalMinor-without.q.totalMinor,1500n);
 const approved=requireApprovedV4Snapshot(withTip.source,'delivery',
  withTip.q.totalMinor.toString());
 assert.equal(approved.driverPayableMinor,'4700');
});
test('tampered commission, 7% service, merchant, driver, or platform fails closed',()=>{
 const {q,source}=priced(50000n,'delivery',500n);
 const total=q.totalMinor.toString();
 const tampered:Array<readonly [string,string]>=[
  ['merchantCommissionMinor','0'],['merchantCommissionMinor','7500'],
  ['serviceFeeMinor','3500'],['serviceFeeMinor','0'],
  ['merchantPayableMinor','50000'],['driverPayableMinor','500'],
  ['tipMinor','0'],['totalMinor','0'],['platformGrossMinor','1'],
  ['deliveryFeeMinor','0'],['itemsMinor','-1'],
  ['itemsMinor','NaN'],['itemsMinor','01']
 ];
 for(const [key,next] of tampered){
  deny({...source,[key]:next},'delivery',total);
 }
 deny(source,'pickup',total);
 deny(source,'delivery','0');
 deny(null,'delivery',total);
 deny({},'delivery',total);
});

test('M11 rejects altered frozen line price, quantity, identity and cart totals',()=>{
 const {q,source}=priced(50000n,'delivery',500n);
 const total=q.totalMinor.toString();
 const line=source.lines[0]!;
 const changes=[
  {...source,lines:[]},
  {...source,lines:[{...line,unitMinor:'49999'}]},
  {...source,lines:[{...line,unitMinor:'50001'}]},
  {...source,lines:[{...line,quantity:2}]},
  {...source,lines:[{...line,quantity:1.5}]},
  {...source,lines:[{...line,productId:'invalid'}]},
  {...source,lines:[line,{...line}]},
  {...source,lines:[{...line,unitMinor:'-1'}]}
 ];
 for(const value of changes)deny(value,'delivery',total);
 // An absent cart is not an accepted alternative to frozen M1 evidence.
 deny({...source,lines:undefined},'delivery',total);
});
test('M11 refuses wrong currency or fulfillment when provided by M1',()=>{
 const {q,source}=priced(10000n);
 const total=q.totalMinor.toString();
 deny({...source,currency:'USD'},'pickup',total);
 deny({...source,currency:null},'pickup',total);
 deny({...source,fulfillment:'delivery'},'pickup',total);
 deny({...source,fulfillment:'other'},'pickup',total);
 const approved=requireApprovedV4Snapshot({...source,currency:'MXN',
  fulfillment:'pickup'},'pickup',total);
 assert.equal(approved.currency,'MXN');
});
test('M11 matches M1 multi-line cart with independent cents rounding',()=>{
 const products=[
  {productId:'129a9ba5-5dda-4bdb-82d8-19bac483e7e1',
   unitMinor:'101',quantity:2},
  {productId:'219a9ba5-5dda-4bdb-82d8-19bac483e7e1',
   unitMinor:'333',quantity:1}
 ];
 const q=quoteOrder({lines:products.map(p=>({
  unitMinor:BigInt(p.unitMinor),quantity:p.quantity
 })),fulfillment:'pickup',deliveryFeeMinor:0n,
  driverBaseMinor:0n,tipMinor:0n});
 const source={policyVersion:q.policyVersion,fulfillment:'pickup',
  currency:'MXN',lines:products,
  ...Object.fromEntries(money.map(key=>[key,q[key].toString()]))};
 assert.equal(q.itemsMinor,535n);
 assert.equal(requireApprovedV4Snapshot(source,'pickup',
  q.totalMinor.toString()).itemsMinor,'535');
});

test('historical v3 remains verifiable but cannot authorize v4 money operations',()=>{
 const {source}=priced(50000n);
 const historical={...source,policyVersion:APPROVED_POLICY_V3,serviceFeeMinor:'3500',totalMinor:'53500',platformGrossMinor:'12000'};
 assert.equal(requireApprovedV3Snapshot(historical,'pickup','53500').policyVersion,APPROVED_POLICY_V3);
 deny(historical,'pickup','53500');
 const forged={...historical,policyVersion:APPROVED_POLICY_V4};
 deny(forged,'pickup','53500');
});

test('explicit delivery coupon proof preserves merchant, courier, tip and exact balance',async()=>{
 const {buildCouponOrderSnapshot,requireCouponOrderSnapshot}=await import('../src/crece-coupon-order-policy.js');
 const {q,source}=priced(8000n,'delivery',1000n);
 const base={...source,fulfillment:'delivery',currency:'MXN'};
 const discount=800n;
 const application={holdId:'129a9ba5-5dda-4bdb-82d8-19bac483e7e1',ruleId:'219a9ba5-5dda-4bdb-82d8-19bac483e7e1',revision:1,code:'TEST10',percentBps:1000,discountMinor:String(discount),originalTotalMinor:String(q.totalMinor),customerTotalMinor:String(q.totalMinor-discount),platformNetMinor:String(q.platformGrossMinor-discount)};
 // Pickup consumers must continue rejecting delivery snapshots by default.
 assert.throws(()=>buildCouponOrderSnapshot(base,application));
 const frozen=buildCouponOrderSnapshot(base,application,'delivery');
 assert.throws(()=>requireCouponOrderSnapshot(frozen,application.customerTotalMinor));
 const verified=requireCouponOrderSnapshot(frozen,application.customerTotalMinor,'delivery');
 assert.equal(verified.base.merchantPayableMinor,String(q.merchantPayableMinor));
 assert.equal(verified.base.driverPayableMinor,String(q.driverPayableMinor));
 assert.equal(verified.base.tipMinor,'1000');
 assert.equal(BigInt(verified.customerTotalMinor),BigInt(verified.base.merchantPayableMinor)+BigInt(verified.base.driverPayableMinor)+BigInt(verified.platformNetMinor));
 assert.throws(()=>requireCouponOrderSnapshot({...frozen,driverPayableMinor:String(q.driverPayableMinor-1n)},application.customerTotalMinor,'delivery'));
 assert.throws(()=>buildCouponOrderSnapshot(base,{...application,platformNetMinor:'0'},'delivery'));
 assert.throws(()=>buildCouponOrderSnapshot(base,{...application,percentBps:5000,discountMinor:'4000',customerTotalMinor:String(q.totalMinor-4000n),platformNetMinor:String(q.platformGrossMinor-4000n)},'delivery'));
 assert.throws(()=>buildCouponOrderSnapshot({...base,fulfillment:undefined},application,'delivery'));
});
