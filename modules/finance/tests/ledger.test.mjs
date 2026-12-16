import test from 'node:test';
import assert from 'node:assert/strict';
import {FinanceError,validateFinancialSnapshot,proposeHeldAllocation,
  proposeFullHeldReversal,financeSnapshotHash} from '../src/ledger.mjs';

export const orderId='11111111-1111-4111-8111-111111111111';
export const restaurantId='22222222-2222-4222-8222-222222222222';
export const snap={
  currency:'MXN',policyVersion:'pilot-contract-pending',fulfillment:'delivery',
  itemsMinor:'25000',merchantCommissionMinor:'3750',merchantPayableMinor:'21250',
  serviceFeeMinor:'1750',deliveryFeeMinor:'3900',driverPayableMinor:'3200',
  tipMinor:'0',totalMinor:'30650',platformGrossMinor:'6200'
};
const proposal=(override={})=>proposeHeldAllocation({
  orderId,restaurantId,snapshot:snap,
  commandKey:'finance-lab-command-000001',...override
});
const reject=(fn,code)=>assert.throws(fn,e=>
  e instanceof FinanceError&&e.code===code);

test('finance-only ledger is provider-neutral; holds every allocation',()=>{
  const p=proposal();
  assert.equal(p.kind,'allocation_held');
  assert.equal(p.currency,'MXN');
  assert.equal(p.lines.length,4);
  assert.deepEqual(p.lines.map(x=>x.accountCode),[
    'asset.external_clearing_pending',
    'liability.merchant_pending',
    'liability.delivery_held',
    'liability.platform_pending'
  ]);
  assert.equal(p.lines.find(x=>x.accountCode==='liability.delivery_held').partyId,undefined);
  assert.equal(p.lines.some(x=>/available|stripe|revenue|payable/.test(x.accountCode)),false);
  const debit=p.lines.filter(x=>x.side==='debit')
    .reduce((n,x)=>n+BigInt(x.amountMinor),0n);
  const credit=p.lines.filter(x=>x.side==='credit')
    .reduce((n,x)=>n+BigInt(x.amountMinor),0n);
  assert.equal(debit,credit);
  assert.equal(credit,30650n);
});
test('same command yields deterministic idempotency hash',()=>{
  assert.equal(proposal().eventKey,proposal().eventKey);
  assert.notEqual(proposal().eventKey,
    proposal({commandKey:'finance-lab-command-000002'}).eventKey);
  assert.notEqual(proposal().snapshotHash,
    proposal({snapshot:{...snap,policyVersion:'other-policy'}}).snapshotHash);
  assert.equal(proposal().snapshotHash,financeSnapshotHash(orderId,restaurantId,snap));
});
test('detects merchant share arithmetic error',()=>reject(()=>
  proposal({snapshot:{...snap,merchantPayableMinor:'22000'}}),
  'FINANCE_MERCHANT_SHARE_INVALID'));
test('detects total arithmetic error',()=>reject(()=>
  proposal({snapshot:{...snap,totalMinor:'30649'}}),
  'FINANCE_CUSTOMER_TOTAL_INVALID'));
test('detects impossible allocations',()=>reject(()=>
  proposal({snapshot:{...snap,driverPayableMinor:'9000'}}),
  'FINANCE_ALLOCATION_INVALID'));
test('rejects extra fields in a financial contract',()=>reject(()=>
  proposal({snapshot:{...snap,stripePaymentIntentId:'pi_not_allowed'}}),
  'FINANCE_SNAPSHOT_INVALID'));
test('rejects missing snapshot fields',()=>reject(()=>{
  const v={...snap};delete v.platformGrossMinor;
  proposal({snapshot:v});
},'FINANCE_SNAPSHOT_INVALID'));
test('rejects unsafe centavo types, negative, decimals and zeros with padding',()=>{
  for(const bad of [-1,'-1','3.14',10,'01',null]){
    reject(()=>validateFinancialSnapshot({...snap,serviceFeeMinor:bad}),
      'FINANCE_MONEY_INVALID');
  }
});
test('rejects centavos beyond maximum',()=>reject(()=>
  proposal({snapshot:{...snap,itemsMinor:'1000000000001'}}),
  'FINANCE_MONEY_OUT_OF_RANGE'));
test('pickup has no courier or delivery allocation',()=>{
  const pickup={...snap,fulfillment:'pickup',deliveryFeeMinor:'0',
    driverPayableMinor:'0',tipMinor:'0',totalMinor:'26750',
    platformGrossMinor:'5500'};
  const p=proposal({snapshot:pickup});
  assert.equal(p.lines.length,3);
  assert.equal(p.lines.some(x=>x.accountCode==='liability.delivery_held'),false);
  assert.equal(p.lines.find(x=>x.accountCode==='liability.merchant_pending')
    .amountMinor,'21250');
});
test('pickup cannot include delivery or tip',()=>reject(()=>
  proposal({snapshot:{...snap,fulfillment:'pickup'}}),
  'FINANCE_PICKUP_INVALID'));
test('delivery must have a nonzero logistics allocation',()=>reject(()=>
  proposal({snapshot:{...snap,driverPayableMinor:'0',platformGrossMinor:'9400'}}),
  'FINANCE_DELIVERY_INVALID'));
test('strict order and restaurant identity',()=>reject(()=>
  proposal({restaurantId:'not-uuid'}),'FINANCE_ID_INVALID'));
test('strict command idempotency key',()=>reject(()=>
  proposal({commandKey:'short'}),'FINANCE_COMMAND_INVALID'));
test('immutable proposal cannot be mutated after construction',()=>{
  const p=proposal();
  assert.ok(Object.isFrozen(p));
  assert.ok(Object.isFrozen(p.lines));
  assert.ok(Object.isFrozen(p.snapshot));
  assert.ok(p.lines.every(Object.isFrozen));
});


test('full correction is the exact inverse of held allocation, not a refund',()=>{
  const original=proposal();
  const rev=proposeFullHeldReversal({
    originalJournalId:'33333333-3333-4333-8333-333333333333',
    orderId,restaurantId,snapshot:snap,snapshotHash:original.snapshotHash,
    originalLines:original.lines,
    commandKey:'finance-correction-command-000001'
  });
  assert.equal(rev.kind,'full_held_reversal');
  assert.equal(rev.currency,'MXN');
  assert.equal(rev.lines.length,original.lines.length);
  assert.ok(rev.lines.every((line,i)=>
    line.amountMinor===original.lines[i].amountMinor&&
    line.accountCode===original.lines[i].accountCode&&
    line.side!==original.lines[i].side));
  assert.equal(new Set(rev.lines.map(x=>x.accountCode)).size,rev.lines.length);
  assert.ok(Object.isFrozen(rev.lines));
  assert.ok(rev.lines.every(Object.isFrozen));
  assert.equal(rev.eventKey,proposeFullHeldReversal({
    originalJournalId:'33333333-3333-4333-8333-333333333333',
    orderId,restaurantId,snapshot:snap,snapshotHash:original.snapshotHash,
    originalLines:original.lines,
    commandKey:'finance-correction-command-000001'
  }).eventKey);
});

test('reversal rejects forged base journal contents and snapshot hash',()=>{
  const original=proposal();
  const input={
    originalJournalId:'33333333-3333-4333-8333-333333333333',
    orderId,restaurantId,snapshot:snap,snapshotHash:original.snapshotHash,
    originalLines:original.lines,commandKey:'finance-correction-command-000001'
  };
  reject(()=>proposeFullHeldReversal({...input,snapshotHash:'a'.repeat(64)}),
    'FINANCE_BASE_JOURNAL_INVALID');
  const broken=original.lines.map(x=>({...x}));
  broken[0].amountMinor='1';
  reject(()=>proposeFullHeldReversal({...input,originalLines:broken}),
    'FINANCE_BASE_JOURNAL_INVALID');
  reject(()=>proposeFullHeldReversal({...input,commandKey:'bad'}),
    'FINANCE_COMMAND_INVALID');
});


test('coupon accounting retains original fee base and hashes the actual discount',async()=>{
 const {validateFinancialSnapshot,proposeHeldAllocation,financeSnapshotHash}=await import('../src/ledger.mjs');
 const snapshot={currency:'MXN',fulfillment:'pickup',policyVersion:'pilot-2026-12-v4-crece-platform-coupon-lab',itemsMinor:'8000',merchantCommissionMinor:'1360',merchantPayableMinor:'6640',serviceFeeMinor:'560',deliveryFeeMinor:'0',driverPayableMinor:'0',tipMinor:'0',totalMinor:'7760',platformGrossMinor:'1120',originalTotalMinor:'8560',discountMinor:'800',couponPercentBps:'1000'};
 const orderId='12345678-1234-1234-1234-123456789012',restaurantId='12345678-1234-1234-1234-123456789013';
 const q=proposeHeldAllocation({orderId,restaurantId,snapshot,commandKey:'coupon-held-test-0001'});
 assert.equal(q.snapshot.discountMinor,'800');assert.equal(q.lines[0].amountMinor,'7760');assert.equal(q.lines[1].amountMinor,'6640');assert.equal(q.lines[2].amountMinor,'1120');assert.equal(q.snapshotHash,financeSnapshotHash(orderId,restaurantId,snapshot));
 assert.throws(()=>validateFinancialSnapshot({...snapshot,discountMinor:'799'}));assert.throws(()=>validateFinancialSnapshot({...snapshot,merchantPayableMinor:'6639'}));assert.throws(()=>validateFinancialSnapshot({...snapshot,couponPercentBps:'999'}));
});

test('native table service held allocation preserves exact capped policy without courier',()=>{
 const table={currency:'MXN',policyVersion:'dine-in-2026-12-v1-17pct-7pct-cap2500',fulfillment:'dine_in',itemsMinor:'4000',merchantCommissionMinor:'680',merchantPayableMinor:'3320',serviceFeeMinor:'280',deliveryFeeMinor:'0',driverPayableMinor:'0',tipMinor:'0',totalMinor:'4280',platformGrossMinor:'960'};
 const journal=proposal({snapshot:table});
 assert.equal(journal.lines.length,3);assert.equal(journal.snapshot.fulfillment,'dine_in');
 assert.equal(journal.lines.find(x=>x.accountCode==='liability.merchant_pending').amountMinor,'3320');
 reject(()=>proposal({snapshot:{...table,merchantCommissionMinor:'679',merchantPayableMinor:'3321',platformGrossMinor:'959'}}),'FINANCE_DINE_IN_INVALID');
 reject(()=>proposal({snapshot:{...table,serviceFeeMinor:'281',totalMinor:'4281',platformGrossMinor:'961'}}),'FINANCE_DINE_IN_INVALID');
 reject(()=>proposal({snapshot:{...table,policyVersion:'other'}}),'FINANCE_DINE_IN_INVALID');
 reject(()=>proposal({snapshot:{...table,fulfillment:'pickup'}}),'FINANCE_DINE_IN_INVALID');
});

test('delivery coupon preserves complete courier fare and tip in held journal and reversal',()=>{
 const snapshot={currency:'MXN',fulfillment:'delivery',policyVersion:'pilot-2026-12-v4-crece-platform-coupon-lab',itemsMinor:'3500',merchantCommissionMinor:'595',merchantPayableMinor:'2905',serviceFeeMinor:'245',deliveryFeeMinor:'3500',driverPayableMinor:'4000',tipMinor:'500',totalMinor:'7395',platformGrossMinor:'490',originalTotalMinor:'7745',discountMinor:'350',couponPercentBps:'1000'};
 const j=proposal({snapshot});
 assert.deepEqual(j.lines.map(l=>l.amountMinor),['7395','2905','4000','490']);
 assert.equal(j.snapshotHash,financeSnapshotHash(orderId,restaurantId,snapshot));
 assert.throws(()=>validateFinancialSnapshot({...snapshot,driverPayableMinor:'3999',platformGrossMinor:'491'}));
 assert.throws(()=>validateFinancialSnapshot({...snapshot,discountMinor:'351',totalMinor:'7394',platformGrossMinor:'489'}));
 assert.throws(()=>validateFinancialSnapshot({...snapshot,fulfillment:'dine_in'}));
 const reversal=proposeFullHeldReversal({originalJournalId:'33333333-3333-4333-8333-333333333333',orderId,restaurantId,snapshot,snapshotHash:j.snapshotHash,originalLines:j.lines,commandKey:'coupon-delivery-reversal-001'});
 assert.deepEqual(reversal.lines.map(l=>l.side),['credit','debit','debit','debit']);
});
