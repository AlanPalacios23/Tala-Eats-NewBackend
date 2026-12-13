import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteOrder,DINE_IN_PRICING_POLICY_VERSION,PRICING_POLICY_VERSION} from '../../../src/modules/orders/pricing.js';
import {transitionOrder,type TransitionInput} from '../../../src/modules/orders/order-machine.js';

test('dine-in reuses canonical centavo arithmetic, caps service per purchase and never charges logistics',()=>{
 const base={lines:[{unitMinor:15000n,quantity:6},{unitMinor:22000n,quantity:4},{unitMinor:9000n,quantity:2}],deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n};
 const q=quoteOrder({...base,fulfillment:'dine_in'});
 assert.equal(q.policyVersion,DINE_IN_PRICING_POLICY_VERSION);
 assert.equal(q.itemsMinor,196000n);
 assert.equal(q.serviceFeeMinor,2500n);
 assert.equal(q.totalMinor,198500n);
 assert.equal(q.merchantCommissionMinor,33320n);
 assert.equal(q.merchantPayableMinor,162680n);
 assert.equal(q.driverPayableMinor,0n);
 assert.equal(q.platformGrossMinor,35820n);
 assert.equal(q.merchantPayableMinor+q.driverPayableMinor+q.platformGrossMinor,q.totalMinor);
 const p=quoteOrder({...base,fulfillment:'pickup'});
 assert.deepEqual({...p,policyVersion:DINE_IN_PRICING_POLICY_VERSION},q);
 assert.equal(p.policyVersion,PRICING_POLICY_VERSION);
 const small=quoteOrder({...base,lines:[{unitMinor:8500n,quantity:1}],fulfillment:'dine_in'});
 assert.equal(small.serviceFeeMinor,595n);assert.equal(small.totalMinor,9095n);
 for(const extra of [{deliveryFeeMinor:1n},{driverBaseMinor:1n},{tipMinor:1n}]){
  assert.throws(()=>quoteOrder({...base,fulfillment:'dine_in',...extra}),/DINE_IN_LOGISTICS_OR_TIP_INVALID/);
 }
 const d=quoteOrder({...base,fulfillment:'delivery',deliveryFeeMinor:3900n,driverBaseMinor:3200n});
 assert.equal(d.policyVersion,PRICING_POLICY_VERSION);assert.equal(d.driverPayableMinor,3200n);
});

test('dine-in canonical lifecycle is card-only and requires table-service proof, never pickup or driver proof',()=>{
 const ready:TransitionInput={current:'ready',target:'delivered',fulfillment:'dine_in',paymentMethod:'stripe',actor:'merchant',paymentVerified:true};
 assert.equal(transitionOrder({...ready,tableServiceVerified:true}),'delivered');
 assert.throws(()=>transitionOrder({...ready,pickupProofVerified:true,deliveryPinVerified:true}),/TABLE_SERVICE_PROOF_REQUIRED/);
 assert.throws(()=>transitionOrder({...ready,tableServiceVerified:true,paymentVerified:false}),/PAYMENT_VERIFICATION_REQUIRED/);
 assert.throws(()=>transitionOrder({...ready,tableServiceVerified:true,paymentMethod:'cash'}),/DINE_IN_CARD_ONLY/);
 assert.throws(()=>transitionOrder({...ready,tableServiceVerified:true,actor:'customer'}),/ACTOR_FORBIDDEN/);
 assert.throws(()=>transitionOrder({...ready,target:'assigned',actor:'system'}),/PICKUP_HAS_NO_DRIVER|DELIVERY_ONLY_TRANSITION/);
 assert.throws(()=>transitionOrder({...ready,current:'awaiting_payment',target:'received',actor:'system',paymentVerified:false}),/PAYMENT_VERIFICATION_REQUIRED/);
 assert.equal(transitionOrder({...ready,current:'awaiting_payment',target:'received',actor:'system'}),'received');
 for(const [current,target] of [['received','confirmed'],['confirmed','preparing'],['preparing','ready']] as const){
  assert.equal(transitionOrder({...ready,current,target}),target);
  assert.throws(()=>transitionOrder({...ready,current,target,paymentVerified:false}),/PAYMENT_VERIFICATION_REQUIRED/);
 }
 assert.throws(()=>transitionOrder({...ready,fulfillment:'pickup',tableServiceVerified:true}),/PICKUP_PROOF_REQUIRED/);
 assert.equal(transitionOrder({...ready,fulfillment:'pickup',pickupProofVerified:true}),'delivered');
 assert.throws(()=>transitionOrder({...ready,fulfillment:'delivery',current:'on_the_way',actor:'driver',tableServiceVerified:true}),/DELIVERY_PIN_REQUIRED/);
 assert.equal(transitionOrder({...ready,fulfillment:'delivery',current:'on_the_way',actor:'driver',deliveryPinVerified:true}),'delivered');
});
