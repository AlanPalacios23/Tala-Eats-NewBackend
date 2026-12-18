/**
 * TALA EATS CORE v2 — independent FINANZAS LAB accounting journal.
 * No provider SDK or HTTP endpoints; this does not prove a customer paid.
 * A trusted future module must authorize every source fact before calling.
 */
import {FinanceError,proposeHeldAllocation,proposeFullHeldReversal,requireId} from './ledger.mjs';
import {createHash} from 'node:crypto';

const LAB=new Set(['tala_finance_v2_test','tala_finance_v2_lab']);
const tx=async(pool,readOnly,work,{repeatableRead=false}={})=>{
  const c=await pool.connect();
  try{
    await c.query(readOnly?(repeatableRead?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN READ ONLY'):'BEGIN');
    await c.query("SET LOCAL lock_timeout='3000ms'");
    await c.query("SET LOCAL statement_timeout='10000ms'");
    const d=await c.query('SELECT current_database() AS name');
    if(!LAB.has(d.rows[0]?.name))throw new FinanceError('FINANCE_LAB_ONLY');
    const value=await work(c);
    await c.query('COMMIT');
    return value;
  }catch(error){
    await c.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally{c.release();}
};

/**
 * Record one accounting allocation in a disposable LAB DB. This proposal is
 * not a payment, nor merchant/driver earnings available for withdrawal.
 * Command keys serialize retries; one held allocation per order, always.
 */
export async function recordLabHeldAllocation(pool,input){
  const j=proposeHeldAllocation(input);
  return tx(pool,false,async c=>{
    const args=[j.orderId,j.restaurantId,j.eventKey,j.snapshotHash,
      JSON.stringify(j.snapshot),JSON.stringify(j.lines)];
    const inserted=await c.query(`
      INSERT INTO tala_finance_v2.journals
        (order_id,restaurant_id,kind,event_key,snapshot_hash,currency,snapshot,lines)
      VALUES($1::uuid,$2::uuid,'allocation_held',$3,$4,'MXN',$5::jsonb,$6::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`,args);
    if(inserted.rowCount){
      return Object.freeze({orderId:j.orderId,journalId:inserted.rows[0].id,
        status:'held',replayed:false});
    }
    const prev=await c.query(`
      SELECT id,order_id,event_key,restaurant_id,snapshot_hash,
        snapshot=$3::jsonb AS snapshot_matches,
        lines=$4::jsonb AS lines_match
      FROM tala_finance_v2.journals
      WHERE order_id=$1::uuid OR event_key=$2 FOR UPDATE`,
      [j.orderId,j.eventKey,JSON.stringify(j.snapshot),JSON.stringify(j.lines)]);
    if(prev.rows.length!==1)throw new FinanceError('FINANCE_JOURNAL_CONFLICT');
    const old=prev.rows[0];
    if(old.order_id!==j.orderId)throw new FinanceError('FINANCE_IDEMPOTENCY_CONFLICT');
    if(old.event_key!==j.eventKey)throw new FinanceError('FINANCE_ORDER_ALREADY_ALLOCATED');
    if(old.restaurant_id!==j.restaurantId||
       old.snapshot_hash!==j.snapshotHash||
       old.snapshot_matches!==true||old.lines_match!==true)
      throw new FinanceError('FINANCE_IDEMPOTENCY_CONFLICT');
    return Object.freeze({orderId:j.orderId,journalId:old.id,status:'held',
      replayed:true});
  });
}

/** Preview, never a payout authorization or a promise of liquidity. */
export async function readMerchantFinancialBalance(pool,restaurantId){
  const id=requireId(restaurantId);
  return tx(pool,true,c=>merchantBalance(c,id));
}
async function merchantBalance(c,id){
    const r=await c.query(`
      SELECT pending_minor::text,available_minor::text
      FROM tala_finance_v2.merchant_pending_balances
      WHERE restaurant_id=$1::uuid`,[id]);
    return Object.freeze({restaurantId:id,currency:'MXN',
      pendingMinor:r.rows[0]?.pending_minor??'0',
      availableMinor:'0',withdrawable:false,source:'internal_accounting_only'});
}


/**
 * Compensate a HELD accounting allocation in full, append-only.
 * This is an INTERNAL LAB correction, never an external refund.
 * Exactly one reversal per original allocation, including under concurrent
 * requests. The source journal remains unchanged and auditable.
 */
export async function reverseLabHeldAllocation(pool,{orderId,commandKey}={}){
  const order=requireId(orderId);
  return tx(pool,false,async c=>{
    const src=await c.query(`
      SELECT id,order_id,restaurant_id,snapshot,snapshot_hash,lines
      FROM tala_finance_v2.journals WHERE order_id=$1::uuid
      AND kind='allocation_held' FOR UPDATE`,[order]);
    if(src.rowCount!==1)throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
    const base=src.rows[0];
    if((await c.query('SELECT 1 FROM tala_finance_v2.merchant_cash_remittances WHERE original_journal_id=$1',[base.id])).rowCount)
      throw new FinanceError('FINANCE_CASH_REMITTANCE_ALREADY_POSTED');
    if((await c.query('SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$1',[base.id])).rowCount)
      throw new FinanceError('FINANCE_STRIPE_CHARGE_ALREADY_POSTED');
    const j=proposeFullHeldReversal({
      originalJournalId:base.id,orderId:base.order_id,
      restaurantId:base.restaurant_id,snapshot:base.snapshot,
      snapshotHash:base.snapshot_hash,originalLines:base.lines,commandKey
    });
    const existing=await c.query(`
      SELECT id,original_journal_id,order_id,restaurant_id,event_key,
        snapshot_hash,lines
      FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1::uuid
      OR event_key=$2 FOR UPDATE`,[j.originalJournalId,j.eventKey]);
    if(existing.rowCount){
      if(existing.rowCount!==1)throw new FinanceError('FINANCE_REVERSAL_CONFLICT');
      const old=existing.rows[0];
      if(old.original_journal_id!==j.originalJournalId||
         old.order_id!==j.orderId||old.restaurant_id!==j.restaurantId)
        throw new FinanceError('FINANCE_IDEMPOTENCY_CONFLICT');
      if(old.event_key!==j.eventKey)
        throw new FinanceError('FINANCE_ALREADY_REVERSED');
      if(old.snapshot_hash!==j.snapshotHash||
         JSON.stringify(old.lines.map(x=>[x.accountCode,x.partyId??null,x.side,x.amountMinor]))!==
         JSON.stringify(j.lines.map(x=>[x.accountCode,x.partyId??null,x.side,x.amountMinor])))
        throw new FinanceError('FINANCE_REVERSAL_CONFLICT');
      return Object.freeze({orderId:order,originalJournalId:j.originalJournalId,
        reversalId:old.id,status:'fully_reversed',replayed:true});
    }
    const inserted=await c.query(`
      INSERT INTO tala_finance_v2.held_reversals
        (original_journal_id,order_id,restaurant_id,event_key,snapshot_hash,currency,lines)
      VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,'MXN',$6::jsonb)
      RETURNING id`,[
      j.originalJournalId,j.orderId,j.restaurantId,j.eventKey,j.snapshotHash,
      JSON.stringify(j.lines)
    ]);
    return Object.freeze({orderId:order,originalJournalId:j.originalJournalId,
      reversalId:inserted.rows[0].id,status:'fully_reversed',replayed:false});
  });
}


const STATEMENT_KINDS=new Set(['allocation_held','full_held_reversal','merchant_cash_remittance']);
const EXACT_TIME=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
function decodeStatementCursor(cursor){
  if(cursor===null||cursor===undefined)return null;
  if(typeof cursor!=='string'||cursor.length>300||!(/^[A-Za-z0-9_-]+$/).test(cursor))
    throw new FinanceError('FINANCE_STATEMENT_CURSOR_INVALID');
  try{
    const value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
    if(!Array.isArray(value)||value.length!==3||
       typeof value[0]!=='string'||!EXACT_TIME.test(value[0])||
       !Number.isFinite(Date.parse(value[0]))||
       !STATEMENT_KINDS.has(value[2]))
      throw Error('CURSOR_INVALID');
    return [value[0],requireId(value[1]),value[2]];
  }catch{
    throw new FinanceError('FINANCE_STATEMENT_CURSOR_INVALID');
  }
}
/**
 * Internal accounting statement for ONE restaurant. Purely pending movements
 * from HELD entries and full compensations. No financial transfer semantics.
 * Keyset pagination preserves PostgreSQL's microsecond timestamp precision.
 */
export async function readMerchantLedgerStatement(pool,restaurantId,{
  limit=25,cursor=null
}={}){
  const merchant=requireId(restaurantId);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw new FinanceError('FINANCE_STATEMENT_LIMIT_INVALID');
  const key=decodeStatementCursor(cursor);
  return tx(pool,true,c=>merchantStatement(c,merchant,limit,key));
}
async function merchantStatement(c,merchant,limit,key){
    const rows=await c.query(`
      WITH movements AS (
        SELECT id,recorded_at,order_id,restaurant_id,
          'allocation_held'::text AS entry_kind,
          (snapshot->>'merchantPayableMinor')::bigint AS delta_minor
        FROM tala_finance_v2.journals
        UNION ALL
        SELECT r.id,r.recorded_at,r.order_id,r.restaurant_id,
          'full_held_reversal'::text AS entry_kind,
          -(j.snapshot->>'merchantPayableMinor')::bigint AS delta_minor
        FROM tala_finance_v2.held_reversals r
        JOIN tala_finance_v2.journals j ON j.id=r.original_journal_id
        UNION ALL
        SELECT id,recorded_at,order_id,restaurant_id,'merchant_cash_remittance'::text,-amount_minor
        FROM tala_finance_v2.merchant_cash_remittances
      )
      SELECT id,order_id,entry_kind,delta_minor::text AS delta_minor,
        to_char(recorded_at AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS exact_time
      FROM movements WHERE restaurant_id=$1::uuid
        AND ($2::timestamptz IS NULL
          OR (recorded_at,id,entry_kind)<($2::timestamptz,$3::uuid,$4::text))
      ORDER BY recorded_at DESC,id DESC,entry_kind DESC
      LIMIT $5`,[merchant,key?.[0]??null,key?.[1]??null,key?.[2]??null,limit+1]);
    const hasMore=rows.rows.length>limit;
    const page=rows.rows.slice(0,limit);
    const entries=page.map(r=>Object.freeze({
      entryId:r.id,orderId:r.order_id,kind:r.entry_kind,
      recordedAt:r.exact_time,pendingDeltaMinor:r.delta_minor
    }));
    const last=page[page.length-1];
    const nextCursor=hasMore
      ?Buffer.from(JSON.stringify([last.exact_time,last.id,last.entry_kind]))
        .toString('base64url'):null;
    return Object.freeze({
      restaurantId:merchant,currency:'MXN',source:'internal_accounting_only',
      balanceAvailableMinor:'0',withdrawalsAuthorized:false,
      entries:Object.freeze(entries),hasMore,nextCursor
    });
}

/** Read both existing projections in one read-only PostgreSQL snapshot. */
export async function readMerchantWalletSnapshot(pool,restaurantId){
  const merchant=requireId(restaurantId);
  return tx(pool,true,async c=>Object.freeze({
    balance:await merchantBalance(c,merchant),
    statement:await merchantStatement(c,merchant,25,null),
    singleSnapshotVerified:true
  }),{repeatableRead:true});
}


/**
 * FINANZAS-only LAB auxiliary ownership of a pre-existing driver HELD share.
 * The caller is an internal TEST fixture: this does NOT validate M2 delivery,
 * employee identity, cash custody, earned money, or an external payout.
 * Assigning a claim cannot change the general ledger or create new value.
 */
export async function assignLabDriverHeldClaim(pool,{
  orderId,driverId,commandKey
}={}){
  const order=requireId(orderId),driver=requireId(driverId);
  if(typeof commandKey!=='string'||!/^[A-Za-z0-9_.:-]{16,128}$/.test(commandKey))
    throw new FinanceError('FINANCE_COMMAND_INVALID');
  const eventKey=createHash('sha256')
    .update('finance.driver-held-claim.v1|'+order+'|'+commandKey).digest('hex');
  return tx(pool,false,async c=>{
    const source=await c.query(`
      SELECT j.id,j.order_id,j.restaurant_id,j.snapshot
      FROM tala_finance_v2.journals j
      WHERE j.order_id=$1::uuid AND j.kind='allocation_held'
      FOR UPDATE OF j`,[order]);
    if(source.rowCount!==1)
      throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
    const j=source.rows[0];
    // READ COMMITTED takes a fresh statement snapshot only after the
    // original journal lock has been acquired. A reversal can commit while
    // the preceding SELECT FOR UPDATE waits; its subquery would be stale.
    const reversed=await c.query(
      'SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1::uuid',[j.id]);
    if(reversed.rowCount)throw new FinanceError('FINANCE_ALREADY_REVERSED');
    if(j.snapshot?.fulfillment!=='delivery'||
       !/^[1-9][0-9]*$/.test(j.snapshot?.driverPayableMinor??''))
      throw new FinanceError('FINANCE_NO_DRIVER_HELD');
    const minor=j.snapshot.driverPayableMinor;
    const inserted=await c.query(`
      INSERT INTO tala_finance_v2.driver_held_claims
       (original_journal_id,order_id,restaurant_id,driver_id,amount_minor,event_key)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6)
      ON CONFLICT DO NOTHING RETURNING id`,
      [j.id,order,j.restaurant_id,driver,minor,eventKey]);
    if(inserted.rowCount)return Object.freeze({
      orderId:order,driverId:driver,claimId:inserted.rows[0].id,
      heldMinor:minor,replayed:false,availableMinor:'0'
    });
    const existing=await c.query(`
      SELECT id,original_journal_id,order_id,driver_id,event_key,
        amount_minor::text AS amount_minor
      FROM tala_finance_v2.driver_held_claims
      WHERE order_id=$1::uuid OR event_key=$2 FOR UPDATE`,
      [order,eventKey]);
    if(existing.rowCount!==1)
      throw new FinanceError('FINANCE_DRIVER_CLAIM_CONFLICT');
    const old=existing.rows[0];
    if(old.order_id!==order||old.original_journal_id!==j.id||
       old.driver_id!==driver||old.event_key!==eventKey||
       old.amount_minor!==minor)
      throw new FinanceError('FINANCE_DRIVER_CLAIM_CONFLICT');
    return Object.freeze({
      orderId:order,driverId:driver,claimId:old.id,
      heldMinor:minor,replayed:true,availableMinor:'0'
    });
  });
}

/** Driver pending is only attributed, not delivered/earned/withdrawable. */
export async function readDriverHeldBalance(pool,driverId){
  const id=requireId(driverId);
  return tx(pool,true,async c=>{
    const r=await c.query(`
      SELECT pending_minor::text FROM tala_finance_v2.driver_held_balances
      WHERE driver_id=$1::uuid`,[id]);
    return Object.freeze({driverId:id,currency:'MXN',
      pendingHeldMinor:r.rows[0]?.pending_minor??'0',
      availableMinor:'0',withdrawable:false,
      source:'internal_accounting_only'});
  });
}

/** Trusted internal M11 source; this port does not verify physical money.
 * One append-only debit to merchant liability, credit to existing clearing
 * asset. Original allocation remains immutable and all other shares held.
 */
export async function recordLabMerchantCashRemittance(pool,input={}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new FinanceError('FINANCE_LAB_ONLY');
 const order=requireId(input.orderId),restaurant=requireId(input.restaurantId),driver=requireId(input.driverId);
 const key=input.sourceEventKey,amount=input.amountMinor;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||typeof amount!=='string'||!/^[1-9]\d{0,12}$/.test(amount))
  throw new FinanceError('FINANCE_CASH_REMITTANCE_INVALID');
 return tx(pool,false,async c=>{
  const j=(await c.query("SELECT id,restaurant_id,snapshot,snapshot_hash FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' FOR UPDATE",[order])).rows[0];
  if(!j)throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
  if(j.restaurant_id!==restaurant||j.snapshot.fulfillment!=='delivery'||j.snapshot.merchantPayableMinor!==amount||
    !(await c.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE original_journal_id=$1 AND driver_id=$2',[j.id,driver])).rowCount)
   throw new FinanceError('FINANCE_CASH_REMITTANCE_INVALID');
  if((await c.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1',[j.id])).rowCount)
   throw new FinanceError('FINANCE_ALREADY_REVERSED');
  if((await c.query('SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$1',[j.id])).rowCount)
   throw new FinanceError('FINANCE_STRIPE_CHARGE_ALREADY_POSTED');
  const lines=[{accountCode:'liability.merchant_pending',partyId:restaurant,side:'debit',amountMinor:amount},
   {accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
  const old=(await c.query('SELECT id,original_journal_id,order_id,restaurant_id,driver_id,amount_minor::text,source_event_key,snapshot_hash,lines=$3::jsonb AS lines_match FROM tala_finance_v2.merchant_cash_remittances WHERE order_id=$1 OR source_event_key=$2',[order,key,JSON.stringify(lines)])).rows;
  if(old.length){
   const p=old[0];
   if(old.length!==1||p.original_journal_id!==j.id||p.order_id!==order||p.restaurant_id!==restaurant||p.driver_id!==driver||
      p.amount_minor!==amount||p.source_event_key!==key||p.snapshot_hash!==j.snapshot_hash||p.lines_match!==true)
    throw new FinanceError('FINANCE_CASH_REMITTANCE_CONFLICT');
   return Object.freeze({orderId:order,remittanceId:p.id,amountMinor:amount,replayed:true,availableMinor:'0'});
  }
  const ins=await c.query('INSERT INTO tala_finance_v2.merchant_cash_remittances(original_journal_id,order_id,restaurant_id,driver_id,amount_minor,source_event_key,snapshot_hash,lines) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING id',
   [j.id,order,restaurant,driver,amount,key,j.snapshot_hash,JSON.stringify(lines)]);
  return Object.freeze({orderId:order,remittanceId:ins.rows[0].id,amountMinor:amount,replayed:false,availableMinor:'0'});
 });
}

/** Internal TEST source; M11 must verify the driver's own retention declaration. */
export async function recordLabDriverCashRetention(pool,input={}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')throw new FinanceError('FINANCE_LAB_ONLY');
 const order=requireId(input.orderId),restaurant=requireId(input.restaurantId),driver=requireId(input.driverId);
 const key=input.sourceEventKey,amount=input.amountMinor,due=input.platformDueMinor;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||typeof amount!=='string'||!/^[1-9]\d{0,12}$/.test(amount)||
    typeof due!=='string'||!/^(0|[1-9]\d{0,12})$/.test(due))throw new FinanceError('FINANCE_DRIVER_CASH_RETENTION_INVALID');
 return tx(pool,false,async c=>{
  const j=(await c.query("SELECT id,restaurant_id,snapshot,snapshot_hash FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' FOR UPDATE",[order])).rows[0];
  if(!j)throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
  if(j.restaurant_id!==restaurant||j.snapshot.fulfillment!=='delivery'||j.snapshot.driverPayableMinor!==amount||j.snapshot.platformGrossMinor!==due||
    !(await c.query('SELECT 1 FROM tala_finance_v2.merchant_cash_remittances WHERE original_journal_id=$1 AND driver_id=$2',[j.id,driver])).rowCount||
    !(await c.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE original_journal_id=$1 AND driver_id=$2 AND amount_minor=$3',[j.id,driver,amount])).rowCount||
    (await c.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1',[j.id])).rowCount)
   throw new FinanceError('FINANCE_DRIVER_CASH_RETENTION_INVALID');
  const lines=[{accountCode:'liability.delivery_held',side:'debit',amountMinor:amount},{accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
  const rows=(await c.query('SELECT id,original_journal_id,order_id,restaurant_id,driver_id,amount_minor::text,platform_due_minor::text,source_event_key,snapshot_hash,lines=$3::jsonb AS lines_match FROM tala_finance_v2.driver_cash_retentions WHERE order_id=$1 OR source_event_key=$2',[order,key,JSON.stringify(lines)])).rows;
  if(rows.length){
   const x=rows[0];
   if(rows.length!==1||x.original_journal_id!==j.id||x.order_id!==order||x.restaurant_id!==restaurant||x.driver_id!==driver||
      x.amount_minor!==amount||x.platform_due_minor!==due||x.source_event_key!==key||x.snapshot_hash!==j.snapshot_hash||!x.lines_match)
    throw new FinanceError('FINANCE_DRIVER_CASH_RETENTION_CONFLICT');
   return Object.freeze({orderId:order,retentionId:x.id,amountMinor:amount,platformDueMinor:due,replayed:true,availableMinor:'0'});
  }
  const ins=await c.query('INSERT INTO tala_finance_v2.driver_cash_retentions(original_journal_id,order_id,restaurant_id,driver_id,amount_minor,platform_due_minor,source_event_key,snapshot_hash,lines) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING id',[j.id,order,restaurant,driver,amount,due,key,j.snapshot_hash,JSON.stringify(lines)]);
  return Object.freeze({orderId:order,retentionId:ins.rows[0].id,amountMinor:amount,platformDueMinor:due,replayed:false,availableMinor:'0'});
 });
}
export async function readDriverCashPlatformDue(pool,driverId){
 const id=requireId(driverId);
 return tx(pool,true,async c=>{
  const r=(await c.query('SELECT due_minor::text FROM tala_finance_v2.driver_cash_platform_due WHERE driver_id=$1',[id])).rows[0];
  return Object.freeze({driverId:id,currency:'MXN',platformDueMinor:r?.due_minor??'0',availableMinor:'0',withdrawable:false,source:'internal_accounting_only'});
 });
}

/** Trusted M11 receipt assertion, not an external payment or bank proof. */
export async function recordLabPlatformCashReceipt(pool,input={}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')throw new FinanceError('FINANCE_LAB_ONLY');
 const order=requireId(input.orderId),restaurant=requireId(input.restaurantId),driver=requireId(input.driverId),
  staff=requireId(input.staffId),op=requireId(input.operationId),amount=input.amountMinor,evidence=input.evidenceSha256;
 if(typeof evidence!=='string'||!/^[a-f0-9]{64}$/.test(evidence)||typeof amount!=='string'||!/^[1-9]\d{0,12}$/.test(amount))
  throw new FinanceError('FINANCE_PLATFORM_CASH_RECEIPT_INVALID');
 return tx(pool,false,async c=>{
  const j=(await c.query("SELECT id,restaurant_id,snapshot,snapshot_hash FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' FOR UPDATE",[order])).rows[0];
  if(!j)throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
  if(j.restaurant_id!==restaurant||j.snapshot.platformGrossMinor!==amount||
   !(await c.query('SELECT 1 FROM tala_finance_v2.driver_cash_retentions WHERE original_journal_id=$1 AND driver_id=$2 AND platform_due_minor=$3',[j.id,driver,amount])).rowCount||
   (await c.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1',[j.id])).rowCount)
   throw new FinanceError('FINANCE_PLATFORM_CASH_RECEIPT_INVALID');
  const lines=[{accountCode:'asset.platform_cash_received_lab',side:'debit',amountMinor:amount},{accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:amount}];
  const find=()=>c.query('SELECT id,original_journal_id,order_id,restaurant_id,driver_id,staff_id,operation_id,evidence_sha256,amount_minor::text,snapshot_hash,lines=$4::jsonb AS lines_match FROM tala_finance_v2.platform_cash_receipts WHERE order_id=$1 OR operation_id=$2 OR evidence_sha256=$3',[order,op,evidence,JSON.stringify(lines)]);
  const prior=await find();
  if(!prior.rowCount){
   const inserted=await c.query('INSERT INTO tala_finance_v2.platform_cash_receipts(original_journal_id,order_id,restaurant_id,driver_id,staff_id,operation_id,evidence_sha256,amount_minor,snapshot_hash,lines) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT DO NOTHING RETURNING id',[j.id,order,restaurant,driver,staff,op,evidence,amount,j.snapshot_hash,JSON.stringify(lines)]);
   if(inserted.rowCount)return Object.freeze({orderId:order,receiptId:inserted.rows[0].id,amountMinor:amount,replayed:false,availableMinor:'0'});
  }
  const rows=(await find()).rows,x=rows[0];
  if(rows.length!==1||x.original_journal_id!==j.id||x.order_id!==order||x.restaurant_id!==restaurant||x.driver_id!==driver||
   x.staff_id!==staff||x.operation_id!==op||x.evidence_sha256!==evidence||x.amount_minor!==amount||x.snapshot_hash!==j.snapshot_hash||!x.lines_match)
   throw new FinanceError('FINANCE_PLATFORM_CASH_RECEIPT_CONFLICT');
  return Object.freeze({orderId:order,receiptId:x.id,amountMinor:amount,replayed:true,availableMinor:'0'});
 });
}

/** Trusted M11 observation only; immutable economics, not provider availability. */
export async function recordLabStripeTestChargePosting(pool,input={}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')throw new FinanceError('FINANCE_LAB_ONLY');
 const order=requireId(input.orderId),restaurant=requireId(input.restaurantId),payment=requireId(input.paymentId),
  txn=input.balanceTransactionId,gross=input.grossMinor,fee=input.feeMinor,net=input.netMinor;
 if(typeof txn!=='string'||!/^txn_[A-Za-z0-9]{4,128}$/.test(txn)||
    [gross,fee,net].some(x=>typeof x!=='string'||!/^(0|[1-9]\d{0,8})$/.test(x))||
    BigInt(gross)<1n||BigInt(gross)>100000000n||BigInt(gross)!==BigInt(fee)+BigInt(net))
  throw new FinanceError('FINANCE_STRIPE_CHARGE_INVALID');
 return tx(pool,false,async c=>{
  const j=(await c.query("SELECT id,restaurant_id,snapshot,snapshot_hash FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' FOR UPDATE",[order])).rows[0];
  if(!j)throw new FinanceError('FINANCE_ALLOCATION_NOT_FOUND');
  if(j.restaurant_id!==restaurant||j.snapshot.fulfillment!=='delivery'||j.snapshot.totalMinor!==gross||
    (await c.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=$1',[j.id])).rowCount||
    (await c.query('SELECT 1 FROM tala_finance_v2.merchant_cash_remittances WHERE original_journal_id=$1',[j.id])).rowCount||
    !(await c.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE original_journal_id=$1',[j.id])).rowCount)
   throw new FinanceError('FINANCE_STRIPE_CHARGE_INVALID');
  const lines=[...(net==='0'?[]:[{accountCode:'asset.stripe_test_receivable',side:'debit',amountMinor:net}]),
   ...(fee==='0'?[]:[{accountCode:'expense.stripe_test_processing',side:'debit',amountMinor:fee}]),
   {accountCode:'asset.external_clearing_pending',side:'credit',amountMinor:gross}];
  const find=()=>c.query('SELECT id,original_journal_id,order_id,restaurant_id,payment_id,balance_transaction_id,gross_minor::text,fee_minor::text,net_minor::text,snapshot_hash,lines=$4::jsonb AS lines_match FROM tala_finance_v2.stripe_test_charge_postings WHERE order_id=$1 OR payment_id=$2 OR balance_transaction_id=$3',[order,payment,txn,JSON.stringify(lines)]);
  if(!(await find()).rowCount){
   const ins=await c.query('INSERT INTO tala_finance_v2.stripe_test_charge_postings(original_journal_id,order_id,restaurant_id,payment_id,balance_transaction_id,gross_minor,fee_minor,net_minor,snapshot_hash,lines) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT DO NOTHING RETURNING id',[j.id,order,restaurant,payment,txn,gross,fee,net,j.snapshot_hash,JSON.stringify(lines)]);
   if(ins.rowCount)return Object.freeze({orderId:order,postingId:ins.rows[0].id,replayed:false,availableMinor:'0'});
  }
  const rows=(await find()).rows,x=rows[0];
  if(rows.length!==1||x.original_journal_id!==j.id||x.order_id!==order||x.restaurant_id!==restaurant||x.payment_id!==payment||x.balance_transaction_id!==txn||
    x.gross_minor!==gross||x.fee_minor!==fee||x.net_minor!==net||x.snapshot_hash!==j.snapshot_hash||!x.lines_match)
   throw new FinanceError('FINANCE_STRIPE_CHARGE_CONFLICT');
  return Object.freeze({orderId:order,postingId:x.id,replayed:true,availableMinor:'0'});
 });
}

/** Record an already verified complete provider payout cohort; no ledger movement. */
export async function recordLabStripeTestPayoutEvidence(pool,input={}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')throw new FinanceError('FINANCE_LAB_ONLY');
 const invalid=()=>new FinanceError('FINANCE_STRIPE_PAYOUT_COHORT_INVALID');
 const conflict=()=>new FinanceError('FINANCE_STRIPE_PAYOUT_CONFLICT');
 const payout=input.payoutId,txn=input.payoutBalanceTransactionId,amount=input.payoutAmountMinor,date=input.arrivalDate;
 if(typeof payout!=='string'||!/^po_[A-Za-z0-9]{4,128}$/.test(payout)||
    typeof txn!=='string'||!/^txn_[A-Za-z0-9]{4,128}$/.test(txn)||
    typeof amount!=='string'||! /^[1-9]\d{0,9}$/.test(amount)||BigInt(amount)>1000000000n||
    !Number.isSafeInteger(date)||date<1||date>4102444800||
    !Array.isArray(input.orders)||input.orders.length<1||input.orders.length>10)throw invalid();
 const members=input.orders.map(x=>{
  if(!x||typeof x.chargeId!=='string'||!/^ch_[A-Za-z0-9]{4,128}$/.test(x.chargeId)||
     typeof x.balanceTransactionId!=='string'||!/^txn_[A-Za-z0-9]{4,128}$/.test(x.balanceTransactionId)||x.balanceTransactionId===txn||
     [x.grossMinor,x.feeMinor,x.netMinor].some(v=>typeof v!=='string'||!/^(0|[1-9]\d{0,8})$/.test(v))||
     BigInt(x.grossMinor)<1n||BigInt(x.grossMinor)!==BigInt(x.feeMinor)+BigInt(x.netMinor))throw invalid();
  return {postingId:requireId(x.postingId),orderId:requireId(x.orderId),chargeId:x.chargeId,
   balanceTransactionId:x.balanceTransactionId,grossMinor:x.grossMinor,feeMinor:x.feeMinor,netMinor:x.netMinor};
 }).sort((a,b)=>a.postingId.localeCompare(b.postingId));
 if(['postingId','orderId','chargeId','balanceTransactionId'].some(k=>new Set(members.map(x=>x[k])).size!==members.length)||
    members.reduce((n,x)=>n+BigInt(x.netMinor),0n)!==BigInt(amount))throw invalid();
 return tx(pool,false,async c=>{
  // Serialize identical payout IDs and overlapping charge postings. No remote IO under lock.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['stripe-test-payout:'+payout]);
  const rows=(await c.query('SELECT id,order_id,balance_transaction_id,gross_minor::text,fee_minor::text,net_minor::text FROM tala_finance_v2.stripe_test_charge_postings WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[members.map(x=>x.postingId)])).rows;
  if(rows.length!==members.length||members.some(x=>!rows.some(r=>r.id===x.postingId&&r.order_id===x.orderId&&r.balance_transaction_id===x.balanceTransactionId&&
     r.gross_minor===x.grossMinor&&r.fee_minor===x.feeMinor&&r.net_minor===x.netMinor)))throw invalid();
  const find=()=>c.query('SELECT payout_id,payout_balance_transaction_id,amount_minor::text,arrival_date::text,item_count FROM tala_finance_v2.stripe_test_payout_evidence WHERE payout_id=$1 OR payout_balance_transaction_id=$2',[payout,txn]);
  let prior=(await find()).rows;
  if(!prior.length){
   const inserted=await c.query('INSERT INTO tala_finance_v2.stripe_test_payout_evidence(payout_id,payout_balance_transaction_id,amount_minor,arrival_date,item_count) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING payout_id',[payout,txn,amount,date,members.length]);
   if(inserted.rowCount){
    for(const x of members){
     const item=await c.query('INSERT INTO tala_finance_v2.stripe_test_payout_members(posting_id,payout_id,charge_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING posting_id',[x.postingId,payout,x.chargeId]);
     if(item.rowCount!==1)throw conflict();
    }
    return Object.freeze({payoutId:payout,replayed:false,payoutAmountMinor:amount,bankReconciled:false,availableMinor:'0'});
   }
   prior=(await find()).rows;
  }
  const p=prior[0];
  if(prior.length!==1||p.payout_id!==payout||p.payout_balance_transaction_id!==txn||p.amount_minor!==amount||
     p.arrival_date!==String(date)||p.item_count!==members.length)throw conflict();
  const old=(await c.query('SELECT posting_id,charge_id FROM tala_finance_v2.stripe_test_payout_members WHERE payout_id=$1',[payout])).rows;
  if(old.length!==members.length||members.some(x=>!old.some(y=>y.posting_id===x.postingId&&y.charge_id===x.chargeId)))throw conflict();
  return Object.freeze({payoutId:payout,replayed:true,payoutAmountMinor:amount,bankReconciled:false,availableMinor:'0'});
 });
}
