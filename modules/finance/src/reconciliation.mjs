/**
 * Module 3 FINANZAS: strictly INTERNAL, read-only journal reconciliation.
 * It does not query processors, mark payments paid or release any funds.
 * Scope is one finite batch of accounting entries in the LAB database.
 */
import {FinanceError,financeSnapshotHash,proposeHeldAllocation,requireId}
  from './ledger.mjs';

const LAB=new Set(['tala_finance_v2_test','tala_finance_v2_lab']);
const SIGNATURE=/^[a-f0-9]{64}$/;
const asLineTuple=l=>[l.accountCode,l.partyId??null,l.side,l.amountMinor];
const sortedLineTuples=lines=>JSON.stringify(lines.map(asLineTuple).sort((a,b)=>
  a[0].localeCompare(b[0])));

export async function auditInternalLedger(pool,{limit=50,orderIds}={}){
  if(!Number.isInteger(limit)||limit<1||limit>100)
    throw new FinanceError('FINANCE_AUDIT_LIMIT_INVALID');
  if(orderIds!==undefined&&(!Array.isArray(orderIds)||orderIds.length===0||
     orderIds.length>100))
    throw new FinanceError('FINANCE_AUDIT_SCOPE_INVALID');
  let scoped=null;
  if(orderIds!==undefined){
    try{scoped=orderIds.map(requireId);}
    catch{throw new FinanceError('FINANCE_AUDIT_SCOPE_INVALID');}
  }
  const c=await pool.connect();
  try{
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await c.query("SET LOCAL statement_timeout='10000ms'");
    const db=await c.query('SELECT current_database() AS name');
    if(!LAB.has(db.rows[0]?.name))throw new FinanceError('FINANCE_LAB_ONLY');
    const res=await c.query(`
      SELECT j.id,j.order_id,j.restaurant_id,j.event_key,j.snapshot_hash,j.snapshot,
        j.lines,j.kind,j.currency,
        r.id AS reversal_id,r.event_key AS reversal_event_key,
        r.snapshot_hash AS reversal_snapshot_hash,r.lines AS reversal_lines,
        m.id AS remittance_id,m.amount_minor::text AS remittance_minor,m.snapshot_hash AS remittance_snapshot_hash,
        m.source_event_key AS remittance_source_key,m.lines AS remittance_lines,
        EXISTS(SELECT 1 FROM tala_finance_v2.driver_held_claims c WHERE c.original_journal_id=j.id AND c.driver_id=m.driver_id) AS remittance_driver_matches,
        t.id AS retention_id,t.amount_minor::text AS retention_minor,t.platform_due_minor::text AS retention_due,t.snapshot_hash AS retention_hash,t.source_event_key AS retention_key,t.lines AS retention_lines,t.driver_id=m.driver_id AS retention_driver_matches,
        p.id AS receipt_id,p.amount_minor::text AS receipt_minor,p.snapshot_hash AS receipt_hash,p.evidence_sha256 AS receipt_evidence,p.lines AS receipt_lines,p.driver_id=t.driver_id AS receipt_driver_matches,
        s.id AS stripe_id,s.gross_minor::text AS stripe_gross,s.fee_minor::text AS stripe_fee,s.net_minor::text AS stripe_net,s.snapshot_hash AS stripe_hash,s.lines AS stripe_lines
      FROM tala_finance_v2.journals j
      LEFT JOIN tala_finance_v2.held_reversals r ON r.original_journal_id=j.id
      LEFT JOIN tala_finance_v2.merchant_cash_remittances m ON m.original_journal_id=j.id
      LEFT JOIN tala_finance_v2.driver_cash_retentions t ON t.original_journal_id=j.id
      LEFT JOIN tala_finance_v2.platform_cash_receipts p ON p.original_journal_id=j.id
      LEFT JOIN tala_finance_v2.stripe_test_charge_postings s ON s.original_journal_id=j.id
      WHERE ($1::uuid[] IS NULL OR j.order_id=ANY($1::uuid[]))
      ORDER BY j.recorded_at,j.id LIMIT $2`,[scoped,limit]);
    const results=res.rows.map(row=>{
      const anomalies=[];
      let total='0';
      try{
        const proposal=proposeHeldAllocation({
          orderId:row.order_id,restaurantId:row.restaurant_id,snapshot:row.snapshot,
          commandKey:'finance-audit-v1-00000001'
        });
        const expectedHash=financeSnapshotHash(row.order_id,row.restaurant_id,row.snapshot);
        total=proposal.snapshot.totalMinor;
        if(row.snapshot_hash!==expectedHash)
          anomalies.push('SNAPSHOT_HASH_MISMATCH');
        if(sortedLineTuples(row.lines)!==sortedLineTuples(proposal.lines))
          anomalies.push('ALLOCATION_LINES_MISMATCH');
        if(row.kind!=='allocation_held'||row.currency!=='MXN'||
           !SIGNATURE.test(row.event_key))
          anomalies.push('JOURNAL_CONTRACT_INVALID');
      }catch{
        anomalies.push('JOURNAL_CONTRACT_INVALID');
      }
      if(row.reversal_id){
        const expected=row.lines.map(line=>({
          ...line,side:line.side==='debit'?'credit':'debit'
        }));
        if(!Array.isArray(row.reversal_lines)||
           sortedLineTuples(row.reversal_lines)!==sortedLineTuples(expected)||
           row.reversal_snapshot_hash!==row.snapshot_hash||
           !SIGNATURE.test(row.reversal_event_key))
          anomalies.push('REVERSAL_INTEGRITY_MISMATCH');
      }
      if(row.remittance_id){
        const amount=row.snapshot?.merchantPayableMinor;
        const expected=[{accountCode:'liability.merchant_pending',partyId:row.restaurant_id,side:'debit',amountMinor:amount},
          {accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
        if(row.reversal_id||row.snapshot?.fulfillment!=='delivery'||row.remittance_minor!==amount||
          row.remittance_snapshot_hash!==row.snapshot_hash||!SIGNATURE.test(row.remittance_source_key)||
          !row.remittance_driver_matches||!Array.isArray(row.remittance_lines)||
          sortedLineTuples(row.remittance_lines)!==sortedLineTuples(expected))anomalies.push('CASH_REMITTANCE_INTEGRITY_MISMATCH');
      }
      if(row.retention_id){
        const amount=row.snapshot?.driverPayableMinor;
        const expected=[{accountCode:'liability.delivery_held',side:'debit',amountMinor:amount},{accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
        if(row.reversal_id||!row.remittance_id||!row.retention_driver_matches||row.retention_minor!==amount||row.retention_due!==row.snapshot?.platformGrossMinor||
           row.retention_hash!==row.snapshot_hash||!SIGNATURE.test(row.retention_key)||!Array.isArray(row.retention_lines)||sortedLineTuples(row.retention_lines)!==sortedLineTuples(expected))
          anomalies.push('DRIVER_CASH_RETENTION_INTEGRITY_MISMATCH');
      }
      if(row.receipt_id){
        const amount=row.snapshot?.platformGrossMinor;
        const expected=[{accountCode:'asset.platform_cash_received_lab',side:'debit',amountMinor:amount},{accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
        if(row.reversal_id||!row.retention_id||!row.receipt_driver_matches||row.receipt_minor!==amount||
           row.receipt_hash!==row.snapshot_hash||!SIGNATURE.test(row.receipt_evidence)||!Array.isArray(row.receipt_lines)||sortedLineTuples(row.receipt_lines)!==sortedLineTuples(expected))
          anomalies.push('PLATFORM_CASH_RECEIPT_INTEGRITY_MISMATCH');
      }
      if(row.stripe_id){
        const gross=row.stripe_gross,fee=row.stripe_fee,net=row.stripe_net;
        const expected=[...(net==='0'?[]:[{accountCode:'asset.stripe_test_receivable',side:'debit',amountMinor:net}]),
         ...(fee==='0'?[]:[{accountCode:'expense.stripe_test_processing',side:'debit',amountMinor:fee}]),
         {accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:gross}];
        if(row.reversal_id||row.remittance_id||row.snapshot?.fulfillment!=='delivery'||gross!==total||
           BigInt(gross)!==BigInt(fee)+BigInt(net)||BigInt(fee)<0n||BigInt(net)<0n||
           row.stripe_hash!==row.snapshot_hash||!Array.isArray(row.stripe_lines)||sortedLineTuples(row.stripe_lines)!==sortedLineTuples(expected))
          anomalies.push('STRIPE_CHARGE_POSTING_INTEGRITY_MISMATCH');
      }
      return Object.freeze({journalId:row.id,orderId:row.order_id,
        state:anomalies.length?'needs_review':
          row.reversal_id?'fully_reversed':'held_internally_consistent',
        anomalies:Object.freeze(anomalies),totalMinor:total,
        availableMinor:'0'});
    });
    await c.query('COMMIT');
    return Object.freeze({scope:scoped?'explicit_orders':'first_batch_only',
      limit,examined:results.length,
      consistent:results.filter(x=>x.state!=='needs_review').length,
      reversed:results.filter(x=>x.state==='fully_reversed').length,
      needsReview:results.filter(x=>x.state==='needs_review').length,
      externallyReconciled:false,withdrawalsAuthorized:false,
      entries:Object.freeze(results)});
  }catch(error){
    await c.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally{c.release();}
}
