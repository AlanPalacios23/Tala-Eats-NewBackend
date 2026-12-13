/** Synthetic loyalty points ledger. Not real order evidence, marketing
 * consent, monetary redemption or customer authentication. Internal LAB only.
 * One account lock serializes consent, accrual and FIFO point consumption.
 */
import type {Pool,PoolClient} from 'pg';
import {IntegrationError,validUuid} from '../src/events.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,financialWrites:false as const,rewardIssued:false as const};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_CRECE_COMMERCIAL_DISABLED');
}
async function tx<T>(pool:Pool,fn:(c:PoolClient)=>Promise<T>):Promise<T>{
 guard();const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')
   fail('M11_CRECE_LAB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
type Account={id:string;store_id:string;customer_ref:string;draft_id:string;revision:number;
 rate:number;max_points:number;expires_days:number};
type Identity={storeId:string;customerRef:string};
async function account(c:PoolClient,input:Identity){
 const r=await c.query<Account>('SELECT * FROM tala_integration_v2.crece_loyalty_lab_accounts WHERE store_id=$1 AND customer_ref=$2 FOR UPDATE',
  [validUuid(input.storeId),validUuid(input.customerRef)]);
 return r.rows[0]??fail('M11_CRECE_LOYALTY_ACCOUNT_NOT_FOUND');
}
async function opted(c:PoolClient,id:string){
 return (await c.query<{opted_in:boolean}>('SELECT opted_in FROM tala_integration_v2.crece_loyalty_lab_consents WHERE account_id=$1 ORDER BY seq DESC LIMIT 1',[id])).rows[0]?.opted_in===true;
}
type Lot={id:string;available:number};
async function lots(c:PoolClient,id:string){
 return (await c.query<Lot>(
  'SELECT g.id,(g.points-coalesce(sum(a.points),0))::int AS available '+
  'FROM tala_integration_v2.crece_loyalty_lab_credits g LEFT JOIN tala_integration_v2.crece_loyalty_lab_allocations a ON a.credit_id=g.id '+
  'WHERE g.account_id=$1 AND g.expires_at>clock_timestamp() GROUP BY g.id,g.points,g.expires_at '+
  'HAVING g.points>coalesce(sum(a.points),0) ORDER BY g.expires_at,g.id',[id])).rows;
}
const balance=(entries:Lot[])=>entries.reduce((n,x)=>n+x.available,0);
export function createCreceLoyaltyLab(pool:Pool){
 guard();
 return Object.freeze({
  enroll:async(input:Identity&{draftId:string;revision:number})=>{
   const store=validUuid(input.storeId),customer=validUuid(input.customerRef),draft=validUuid(input.draftId);
   if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100)
    return fail('M11_CRECE_DRAFT_VERSION_INVALID');
   return tx(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.loyalty|'+store+'|'+customer]);
    const old=await c.query<Account>('SELECT * FROM tala_integration_v2.crece_loyalty_lab_accounts WHERE store_id=$1 AND customer_ref=$2',[store,customer]);
    if(old.rows[0]){
     const a=old.rows[0];
     if(a.draft_id!==draft||a.revision!==input.revision)return fail('M11_CRECE_LOYALTY_RULE_CONFLICT');
     return Object.freeze({accountId:a.id,replayed:true,...flags});
    }
    const row=(await c.query<{revision:number;proposal:unknown}>(
     'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
     "WHERE d.id=$1 AND d.store_id=$2 AND d.feature_id='fidelidad' ORDER BY v.revision DESC LIMIT 1",[draft,store])).rows[0]
     ??fail('M11_CRECE_DRAFT_NOT_FOUND');
    if(row.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
    const p=normalizeCreceDraft('fidelidad',row.proposal);
    const a=(await c.query<{id:string}>('INSERT INTO tala_integration_v2.crece_loyalty_lab_accounts '+
     '(store_id,customer_ref,draft_id,revision,rate,max_points,expires_days) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
     [store,customer,draft,input.revision,p.pointsPer100Pesos,p.maxPoints,p.expiresDays])).rows[0]!;
    return Object.freeze({accountId:a.id,replayed:false,...flags});
   });
  },
  setConsent:async(input:Identity&{operationId:string;optedIn:boolean})=>{
   const op=validUuid(input.operationId);
   if(typeof input.optedIn!=='boolean')return fail('M11_CRECE_LOYALTY_CONSENT_INVALID');
   return tx(pool,async c=>{
    const a=await account(c,input);
    const old=await c.query<{account_id:string;opted_in:boolean}>('SELECT account_id,opted_in FROM tala_integration_v2.crece_loyalty_lab_consents WHERE operation_id=$1',[op]);
    if(old.rows[0]){
     if(old.rows[0].account_id!==a.id||old.rows[0].opted_in!==input.optedIn)return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
     return Object.freeze({optedIn:await opted(c,a.id),replayed:true,...flags});
    }
    const ins=await c.query('INSERT INTO tala_integration_v2.crece_loyalty_lab_consents (account_id,operation_id,opted_in) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[a.id,op,input.optedIn]);
    if(ins.rowCount!==1)return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
    return Object.freeze({optedIn:input.optedIn,replayed:false,...flags});
   });
  },
  accrue:async(input:Identity&{orderRef:string;operationId:string;paidProductsMinor:number})=>{
   const id=validUuid(input.operationId),order=validUuid(input.orderRef),paid=input.paidProductsMinor;
   if(!Number.isSafeInteger(paid)||paid<1||paid>100000000)return fail('M11_CRECE_LOYALTY_AMOUNT_INVALID');
   return tx(pool,async c=>{
    const a=await account(c,input);
    const old=await c.query<{id:string;account_id:string;order_ref:string;paid_products_minor:string;points:number}>(
     'SELECT * FROM tala_integration_v2.crece_loyalty_lab_credits WHERE id=$1 OR order_ref=$2',[id,order]);
    if(old.rows.length){
     const g=old.rows[0]!;
     if(old.rows.length!==1||g.id!==id||g.account_id!==a.id||g.order_ref!==order||g.paid_products_minor!==String(paid))
      return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
     return Object.freeze({points:g.points,replayed:true,...flags});
    }
    if(!await opted(c,a.id))return fail('M11_CRECE_LOYALTY_CONSENT_REQUIRED');
    const earned=Number(BigInt(paid)*BigInt(a.rate)/10000n);
    const points=Math.min(earned,Math.max(0,a.max_points-balance(await lots(c,a.id))));
    const ins=await c.query('WITH stamp AS (SELECT clock_timestamp() AS at) '+
     'INSERT INTO tala_integration_v2.crece_loyalty_lab_credits (id,account_id,order_ref,paid_products_minor,points,created_at,expires_at) '+
     "SELECT $1,$2,$3,$4,$5,at,at+($6::int*interval '24 hours') FROM stamp ON CONFLICT DO NOTHING",
     [id,a.id,order,paid,points,a.expires_days]);
    if(ins.rowCount!==1)return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
    return Object.freeze({points,replayed:false,...flags});
   });
  },
  consume:async(input:Identity&{operationId:string;points:number})=>{
   const id=validUuid(input.operationId),points=input.points;
   if(!Number.isSafeInteger(points)||points<1||points>100000)return fail('M11_CRECE_LOYALTY_POINTS_INVALID');
   return tx(pool,async c=>{
    const a=await account(c,input);
    const old=await c.query<{account_id:string;points:number}>('SELECT account_id,points FROM tala_integration_v2.crece_loyalty_lab_consumptions WHERE id=$1',[id]);
    if(old.rows[0]){
     if(old.rows[0].account_id!==a.id||old.rows[0].points!==points)return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
     return Object.freeze({points,replayed:true,...flags});
    }
    if(!await opted(c,a.id))return fail('M11_CRECE_LOYALTY_CONSENT_REQUIRED');
    const entries=await lots(c,a.id);
    if(balance(entries)<points)return fail('M11_CRECE_LOYALTY_INSUFFICIENT_POINTS');
    const ins=await c.query('INSERT INTO tala_integration_v2.crece_loyalty_lab_consumptions (id,account_id,points) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[id,a.id,points]);
    if(ins.rowCount!==1)return fail('M11_CRECE_LOYALTY_OPERATION_CONFLICT');
    let left=points;
    for(const g of entries){
     if(left===0)break;
     const used=Math.min(left,g.available);
     await c.query('INSERT INTO tala_integration_v2.crece_loyalty_lab_allocations (consumption_id,credit_id,account_id,points) VALUES($1,$2,$3,$4)',[id,g.id,a.id,used]);
     left-=used;
    }
    if(left!==0)return fail('M11_CRECE_LOYALTY_ALLOCATION_INVALID');
    return Object.freeze({points,replayed:false,...flags});
   });
  },
  readBalance:async(input:Identity)=>tx(pool,async c=>{
   const a=await account(c,input);
   return Object.freeze({accountId:a.id,points:balance(await lots(c,a.id)),optedIn:await opted(c,a.id),...flags});
  })
 });
}
