import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {Pool} from 'pg';
import {FinanceError} from '../src/ledger.mjs';
import {recordLabHeldAllocation,assignLabDriverHeldClaim,recordLabMerchantCashRemittance,reverseLabHeldAllocation,readMerchantFinancialBalance,readMerchantLedgerStatement,readDriverHeldBalance} from '../src/store.mjs';
import {auditInternalLedger} from '../src/reconciliation.mjs';
const url=process.env.FINANCE_CI_URL??'';
const enabled=/\/tala_finance_v2_test(?:$|\?)/.test(url);
const snapshot={currency:'MXN',policyVersion:'finance-remittance-v1',fulfillment:'delivery',itemsMinor:'50000',merchantCommissionMinor:'8500',merchantPayableMinor:'41500',serviceFeeMinor:'2500',deliveryFeeMinor:'3900',driverPayableMinor:'3200',tipMinor:'0',totalMinor:'56400',platformGrossMinor:'11700'};
const key=()=>randomUUID(),source=()=>createHash('sha256').update(key()).digest('hex');
test('M3 merchant cash posting exact balanced append-only; no second merchant payment or full reversal',{skip:!enabled,timeout:70000},async()=>{
 const p=new Pool({connectionString:url,max:10});
 try{
  const orderId=key(),restaurantId=key(),driverId=key();
  const original=await recordLabHeldAllocation(p,{orderId,restaurantId,snapshot,commandKey:key()});
  await assignLabDriverHeldClaim(p,{orderId,driverId,commandKey:key()});
  const input={orderId,restaurantId,driverId,amountMinor:'41500',sourceEventKey:source()};
  await assert.rejects(recordLabMerchantCashRemittance(p,{...input,amountMinor:'41501'}),e=>e instanceof FinanceError&&e.code==='FINANCE_CASH_REMITTANCE_INVALID');
  const both=await Promise.all([recordLabMerchantCashRemittance(p,input),recordLabMerchantCashRemittance(p,input)]);
  assert.equal(both.filter(x=>!x.replayed).length,1);assert.equal(both[0].remittanceId,both[1].remittanceId);
  assert.equal((await readMerchantFinancialBalance(p,restaurantId)).pendingMinor,'0');
  assert.equal((await readDriverHeldBalance(p,driverId)).pendingHeldMinor,'3200');
  const statement=await readMerchantLedgerStatement(p,restaurantId);
  assert.equal(statement.entries.length,2);
  assert.equal(statement.entries.find(x=>x.kind==='merchant_cash_remittance').pendingDeltaMinor,'-41500');
  assert.equal(statement.withdrawalsAuthorized,false);
  const ledger=await auditInternalLedger(p,{orderIds:[orderId]});
  assert.equal(ledger.needsReview,0);
  await assert.rejects(recordLabMerchantCashRemittance(p,{...input,sourceEventKey:source()}),e=>e instanceof FinanceError&&e.code==='FINANCE_CASH_REMITTANCE_CONFLICT');
  await assert.rejects(reverseLabHeldAllocation(p,{orderId,commandKey:key()}),e=>e instanceof FinanceError&&e.code==='FINANCE_CASH_REMITTANCE_ALREADY_POSTED');
  const j=(await p.query('SELECT snapshot_hash,lines FROM tala_finance_v2.journals WHERE id=$1',[original.journalId])).rows[0];
  const inverse=j.lines.map(x=>({...x,side:x.side==='debit'?'credit':'debit'}));
  await assert.rejects(p.query('INSERT INTO tala_finance_v2.held_reversals(original_journal_id,order_id,restaurant_id,event_key,snapshot_hash,lines) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[original.journalId,orderId,restaurantId,source(),j.snapshot_hash,JSON.stringify(inverse)]),/FINANCE_CASH_REMITTANCE_ALREADY_POSTED/);
  await assert.rejects(p.query('DELETE FROM tala_finance_v2.merchant_cash_remittances WHERE order_id=$1',[orderId]),/FINANCE_JOURNAL_IMMUTABLE/);
  const rows=(await p.query('SELECT side,amount_minor::text FROM tala_finance_v2.cash_remittance_postings WHERE order_id=$1',[orderId])).rows;
  assert.equal(rows.length,2);assert.equal(rows.reduce((n,x)=>n+(x.side==='debit'?1n:-1n)*BigInt(x.amount_minor),0n),0n);
 }finally{await p.end();}
});
