/**
 * TALA EATS CORE v2 · Module 3 FINANZAS ONLY.
 * Accounting policy/contracts, not payment processing or payment evidence.
 * Entries are proposed from trusted INTERNAL LAB accounting facts.
 * No Stripe, cards, webhooks, payment creation, refunds or payouts.
 */
import {createHash} from 'node:crypto';

export class FinanceError extends Error {
  constructor(code){super(code);this.code=code;this.name='FinanceError';}
}
export const FINANCE_POLICY_SCHEMA='finance.held-allocation.v1';
export const MONEY_FIELDS=Object.freeze([
  'itemsMinor','merchantCommissionMinor','merchantPayableMinor','serviceFeeMinor',
  'deliveryFeeMinor','driverPayableMinor','tipMinor','totalMinor','platformGrossMinor'
]);
const EXPECTED_KEYS=['currency','policyVersion','fulfillment',...MONEY_FIELDS].sort();
const COUPON_POLICY='pilot-2026-12-v4-crece-platform-coupon-lab';
const COUPON_KEYS=[...EXPECTED_KEYS,'originalTotalMinor','discountMinor','couponPercentBps'].sort();
const MAX_MINOR=1_000_000_000_000n;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMAND=/^[A-Za-z0-9_.:-]{16,128}$/;
const MONEY=/^(0|[1-9][0-9]{0,15})$/;
const sha256=value=>createHash('sha256').update(value).digest('hex');

export function requireId(value){
  if(typeof value!=='string'||!UUID.test(value))
    throw new FinanceError('FINANCE_ID_INVALID');
  return value.toLowerCase();
}
const minor=value=>{
  if(typeof value!=='string'||!MONEY.test(value))
    throw new FinanceError('FINANCE_MONEY_INVALID');
  const n=BigInt(value);
  if(n>MAX_MINOR)throw new FinanceError('FINANCE_MONEY_OUT_OF_RANGE');
  return n;
};

/** M3 validates a versioned financial snapshot; it does NOT choose prices. */
export function validateFinancialSnapshot(input){
  if(input?.policyVersion===COUPON_POLICY){
    if(Object.keys(input).sort().join('|')!==COUPON_KEYS.join('|')||!['pickup','delivery'].includes(input.fulfillment))throw new FinanceError('FINANCE_COUPON_SNAPSHOT_INVALID');
    const {originalTotalMinor,discountMinor,couponPercentBps,...net}=input;
    const original=minor(originalTotalMinor),discount=minor(discountMinor),bps=minor(couponPercentBps),items=minor(net.itemsMinor),total=minor(net.totalMinor),platform=minor(net.platformGrossMinor);
    if(bps<100n||bps>5000n||discount<=0n||discount!==(items*bps+5000n)/10000n||original!==total+discount||minor(net.merchantCommissionMinor)!==(items*1700n+5000n)/10000n||minor(net.serviceFeeMinor)!==((items*700n+5000n)/10000n>2500n?2500n:(items*700n+5000n)/10000n))throw new FinanceError('FINANCE_COUPON_SNAPSHOT_INVALID');
    if(input.fulfillment==='delivery'&&minor(net.driverPayableMinor)!==minor(net.deliveryFeeMinor)+minor(net.tipMinor))throw new FinanceError('FINANCE_COUPON_SNAPSHOT_INVALID');
    const base=validateFinancialSnapshot({...net,policyVersion:'pilot-2026-12-v4-17pct-7pct-cap2500',totalMinor:String(original),platformGrossMinor:String(platform+discount)});
    return Object.freeze({...base,policyVersion:COUPON_POLICY,totalMinor:String(total),platformGrossMinor:String(platform),originalTotalMinor:String(original),discountMinor:String(discount),couponPercentBps:String(bps)});
  }
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).sort().join('|')!==EXPECTED_KEYS.join('|')||
    input.currency!=='MXN'||!['pickup','delivery','dine_in'].includes(input.fulfillment)||
    typeof input.policyVersion!=='string'||
    !/^[A-Za-z0-9_.:-]{1,96}$/.test(input.policyVersion))
    throw new FinanceError('FINANCE_SNAPSHOT_INVALID');
  const m=Object.fromEntries(MONEY_FIELDS.map(k=>[k,minor(input[k])]));
  if(m.itemsMinor===0n||m.merchantCommissionMinor>=m.itemsMinor||
    m.merchantPayableMinor!==m.itemsMinor-m.merchantCommissionMinor)
    throw new FinanceError('FINANCE_MERCHANT_SHARE_INVALID');
  if(m.totalMinor!==m.itemsMinor+m.serviceFeeMinor+m.deliveryFeeMinor+m.tipMinor)
    throw new FinanceError('FINANCE_CUSTOMER_TOTAL_INVALID');
  if(m.merchantPayableMinor+m.driverPayableMinor+m.platformGrossMinor!==m.totalMinor)
    throw new FinanceError('FINANCE_ALLOCATION_INVALID');
  if(input.fulfillment==='pickup'&&
    (m.deliveryFeeMinor!==0n||m.driverPayableMinor!==0n||m.tipMinor!==0n))
    throw new FinanceError('FINANCE_PICKUP_INVALID');
  const dineInPolicy='dine-in-2026-12-v1-17pct-7pct-cap2500';
  if(input.fulfillment==='dine_in'||input.policyVersion===dineInPolicy){
    const fee=(m.itemsMinor*700n+5000n)/10000n;
    if(input.fulfillment!=='dine_in'||input.policyVersion!==dineInPolicy||
       m.deliveryFeeMinor!==0n||m.driverPayableMinor!==0n||m.tipMinor!==0n||
       m.merchantCommissionMinor!==(m.itemsMinor*1700n+5000n)/10000n||
       m.serviceFeeMinor!==(fee>2500n?2500n:fee))
      throw new FinanceError('FINANCE_DINE_IN_INVALID');
  }
  if(input.fulfillment==='delivery'&&
    (m.deliveryFeeMinor===0n||m.driverPayableMinor===0n))
    throw new FinanceError('FINANCE_DELIVERY_INVALID');
  return Object.freeze({currency:'MXN',fulfillment:input.fulfillment,
    policyVersion:input.policyVersion,
    ...Object.fromEntries(MONEY_FIELDS.map(k=>[k,m[k].toString()]))});
}

export function financeSnapshotHash(orderId,restaurantId,snapshot){
  const id=requireId(orderId),merchant=requireId(restaurantId);
  const s=validateFinancialSnapshot(snapshot);
  return sha256(JSON.stringify([FINANCE_POLICY_SCHEMA,id,merchant,
    s.policyVersion,s.fulfillment,...MONEY_FIELDS.map(k=>s[k]),...(s.policyVersion===COUPON_POLICY?[s.originalTotalMinor,s.discountMinor,s.couponPercentBps]:[])]));
}

/**
 * All value remains HELD/PENDING. It is NOT available for withdrawal.
 * Delivery earnings are unassigned here: selecting a courier belongs to M2.
 */
export function proposeHeldAllocation({orderId,restaurantId,snapshot,commandKey}={}){
  const order=requireId(orderId),merchant=requireId(restaurantId);
  if(typeof commandKey!=='string'||!COMMAND.test(commandKey))
    throw new FinanceError('FINANCE_COMMAND_INVALID');
  const s=validateFinancialSnapshot(snapshot);
  const lines=[
    {accountCode:'asset.external_clearing_pending',side:'debit',amountMinor:s.totalMinor},
    {accountCode:'liability.merchant_pending',partyId:merchant,
      side:'credit',amountMinor:s.merchantPayableMinor},
    ...(s.driverPayableMinor!=='0'?[{accountCode:'liability.delivery_held',
      side:'credit',amountMinor:s.driverPayableMinor}]:[]),
    ...(s.platformGrossMinor!=='0'?[{accountCode:'liability.platform_pending',
      side:'credit',amountMinor:s.platformGrossMinor}]:[])
  ];
  const debit=lines.filter(l=>l.side==='debit')
    .reduce((sum,line)=>sum+BigInt(line.amountMinor),0n);
  const credit=lines.filter(l=>l.side==='credit')
    .reduce((sum,line)=>sum+BigInt(line.amountMinor),0n);
  if(debit!==credit||debit<=0n)throw new FinanceError('FINANCE_JOURNAL_UNBALANCED');
  return Object.freeze({
    orderId:order,restaurantId:merchant,kind:'allocation_held',
    eventKey:sha256(FINANCE_POLICY_SCHEMA+'|'+order+'|'+commandKey),
    snapshotHash:financeSnapshotHash(order,merchant,s),
    currency:'MXN',snapshot:s,
    lines:Object.freeze(lines.map(line=>Object.freeze(line)))
  });
}


/**
 * LAB accounting correction, not a provider refund or a payout.
 * Only a FULL inversion of an existing still-held allocation is supported.
 * The original journal remains immutable; no partial reversal is possible.
 */
export function proposeFullHeldReversal({
  originalJournalId,orderId,restaurantId,snapshot,snapshotHash,
  originalLines,commandKey
}={}){
  const originalId=requireId(originalJournalId);
  const order=requireId(orderId),merchant=requireId(restaurantId);
  if(typeof commandKey!=='string'||!COMMAND.test(commandKey))
    throw new FinanceError('FINANCE_COMMAND_INVALID');
  const canonical=proposeHeldAllocation({
    orderId:order,restaurantId:merchant,snapshot,
    commandKey:'finance-verify-base-journal-v1'
  });
  const tuple=(line)=>[line.accountCode,line.partyId??null,
    line.side,line.amountMinor];
  const normalized=lines=>JSON.stringify(lines.map(tuple).sort((a,b)=>
    a[0].localeCompare(b[0])));
  if(snapshotHash!==canonical.snapshotHash||
     !Array.isArray(originalLines)||
     normalized(originalLines)!==normalized(canonical.lines))
    throw new FinanceError('FINANCE_BASE_JOURNAL_INVALID');
  const lines=originalLines.map(line=>Object.freeze({
    ...line,side:line.side==='debit'?'credit':'debit'
  }));
  const debit=lines.filter(x=>x.side==='debit')
    .reduce((sum,x)=>sum+BigInt(x.amountMinor),0n);
  const credit=lines.filter(x=>x.side==='credit')
    .reduce((sum,x)=>sum+BigInt(x.amountMinor),0n);
  if(debit!==credit||credit<=0n)
    throw new FinanceError('FINANCE_REVERSAL_UNBALANCED');
  return Object.freeze({
    originalJournalId:originalId,orderId:order,restaurantId:merchant,
    kind:'full_held_reversal',currency:'MXN',
    eventKey:sha256('finance.full-held-reversal.v1|'+originalId+'|'+commandKey),
    snapshotHash:canonical.snapshotHash,
    lines:Object.freeze(lines)
  });
}
