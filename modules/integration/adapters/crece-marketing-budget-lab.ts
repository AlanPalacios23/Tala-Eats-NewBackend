/** Internal LAB budget allocator. Synthetic customer and checkout refs only.
 * No money movement, no auth gateway, no public routes. All writes serialize
 * on the same fund row before checking any of its aggregate limits.
 */
import type {Pool,PoolClient} from 'pg';
import {IntegrationError,validUuid} from '../src/events.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,financialWrites:false as const};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_CRECE_COMMERCIAL_DISABLED');
}
const money=(n:unknown,max=10000000000)=>{
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>max)
  return fail('M11_CRECE_MARKETING_AMOUNT_INVALID');
 return n;
};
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
type Fund={budget_minor:string;store_cap_minor:string;customer_cap_minor:string};
async function fund(c:PoolClient,id:string){
 const r=await c.query<Fund>('SELECT * FROM tala_integration_v2.crece_marketing_lab_funds WHERE id=$1 FOR UPDATE',[id]);
 return r.rows[0]??fail('M11_CRECE_MARKETING_FUND_NOT_FOUND');
}
type Campaign={id:string;fund_id:string;store_id:string;draft_id:string;revision:number;budget_minor:string;
 starts_on:string;ends_on:string;open:boolean};
async function campaign(c:PoolClient,fundId:string,id:string,storeId:string){
 const r=await c.query<Campaign>(
  "SELECT *,starts_on::text AS starts_on,ends_on::text AS ends_on,((clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date BETWEEN starts_on AND ends_on) AS open "+
  'FROM tala_integration_v2.crece_marketing_lab_campaigns WHERE id=$1 AND fund_id=$2 AND store_id=$3',[id,fundId,storeId]);
 return r.rows[0]??fail('M11_CRECE_MARKETING_CAMPAIGN_NOT_FOUND');
}
type Hold={id:string;campaign_id:string;fund_id:string;customer_ref:string;checkout_ref:string;
 subsidy_minor:string;expired:boolean;outcome:string|null};
const holdSql="SELECT h.*,h.expires_at<=clock_timestamp() AS expired,o.outcome FROM "+
 "tala_integration_v2.crece_marketing_lab_holds h LEFT JOIN tala_integration_v2.crece_marketing_lab_outcomes o ON o.hold_id=h.id ";
const status=(h:Hold)=>h.outcome??(h.expired?'expired':'held');
function receipt(h:Hold,replayed:boolean){return Object.freeze({holdId:h.id,
 subsidyMinor:h.subsidy_minor,status:status(h),replayed,...flags});}
async function totals(c:PoolClient,fundId:string,campaignId:string,storeId:string,customer:string){
 const x=await c.query<{total:string;campaign:string;store:string;customer:string;spent:string;held:string}>(
  "SELECT coalesce(sum(h.subsidy_minor),0)::text AS total,"+
  "coalesce(sum(h.subsidy_minor) FILTER(WHERE h.campaign_id=$2),0)::text AS campaign,"+
  "coalesce(sum(h.subsidy_minor) FILTER(WHERE p.store_id=$3),0)::text AS store,"+
  "coalesce(sum(h.subsidy_minor) FILTER(WHERE h.customer_ref=$4),0)::text AS customer,"+
  "coalesce(sum(h.subsidy_minor) FILTER(WHERE o.outcome='simulated_spent'),0)::text AS spent,"+
  "coalesce(sum(h.subsidy_minor) FILTER(WHERE o.outcome IS NULL),0)::text AS held "+
  "FROM tala_integration_v2.crece_marketing_lab_holds h "+
  "JOIN tala_integration_v2.crece_marketing_lab_campaigns p ON p.id=h.campaign_id "+
  "LEFT JOIN tala_integration_v2.crece_marketing_lab_outcomes o ON o.hold_id=h.id "+
  "WHERE h.fund_id=$1 AND (o.outcome='simulated_spent' OR (o.outcome IS NULL AND h.expires_at>clock_timestamp()))",
  [fundId,campaignId,storeId,customer]);
 return x.rows[0]??fail('M11_CRECE_MARKETING_TOTALS_UNAVAILABLE');
}
export function createCreceMarketingLab(pool:Pool){
 guard();
 return Object.freeze({
  configureFund:async(input:{fundId:string;budgetMinor:number;storeCapMinor:number;customerCapMinor:number})=>{
   const id=validUuid(input.fundId),budget=money(input.budgetMinor),
    store=money(input.storeCapMinor,budget),customer=money(input.customerCapMinor,budget);
   return tx(pool,async c=>{
    const inserted=await c.query('INSERT INTO tala_integration_v2.crece_marketing_lab_funds '+
     '(id,budget_minor,store_cap_minor,customer_cap_minor) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[id,budget,store,customer]);
    const f=await fund(c,id);
    if(f.budget_minor!==String(budget)||f.store_cap_minor!==String(store)||f.customer_cap_minor!==String(customer))
     return fail('M11_CRECE_MARKETING_FUND_CONFLICT');
    return Object.freeze({fundId:id,replayed:inserted.rowCount===0,...flags});
   });
  },
  configureCampaign:async(input:{fundId:string;campaignId:string;storeId:string;draftId:string;revision:number})=>{
   const fundId=validUuid(input.fundId),id=validUuid(input.campaignId),store=validUuid(input.storeId),draft=validUuid(input.draftId);
   if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100)return fail('M11_CRECE_DRAFT_VERSION_INVALID');
   return tx(pool,async c=>{
    const f=await fund(c,fundId);
    const old=await c.query<Campaign>('SELECT * FROM tala_integration_v2.crece_marketing_lab_campaigns WHERE id=$1 OR draft_id=$2',[id,draft]);
    if(old.rows.length){
     const v=old.rows[0]!;
     if(old.rows.length!==1||v.id!==id||v.fund_id!==fundId||v.store_id!==store||v.draft_id!==draft||v.revision!==input.revision)
      return fail('M11_CRECE_MARKETING_CAMPAIGN_CONFLICT');
     return Object.freeze({campaignId:id,replayed:true,...flags});
    }
    const d=await c.query<{revision:number;proposal:unknown}>(
     'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
     "WHERE d.id=$1 AND d.store_id=$2 AND d.feature_id='temporadas' ORDER BY v.revision DESC LIMIT 1",[draft,store]);
    const row=d.rows[0]??fail('M11_CRECE_DRAFT_NOT_FOUND');
    if(row.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
    const p=normalizeCreceDraft('temporadas',row.proposal),budget=money(p.budgetMinor,100000000);
    if(BigInt(budget)>BigInt(f.budget_minor))return fail('M11_CRECE_MARKETING_CAMPAIGN_BUDGET_INVALID');
    const ins=await c.query('INSERT INTO tala_integration_v2.crece_marketing_lab_campaigns '+
     '(id,fund_id,store_id,draft_id,revision,budget_minor,starts_on,ends_on) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING',
     [id,fundId,store,draft,input.revision,budget,p.startsOn,p.endsOn]);
    if(ins.rowCount!==1)return fail('M11_CRECE_MARKETING_CAMPAIGN_CONFLICT');
    return Object.freeze({campaignId:id,replayed:false,...flags});
   });
  },
  reserve:async(input:{fundId:string;campaignId:string;storeId:string;customerRef:string;checkoutRef:string;operationId:string;subsidyMinor:number})=>{
   const fundId=validUuid(input.fundId),campaignId=validUuid(input.campaignId),storeId=validUuid(input.storeId),
    customer=validUuid(input.customerRef),checkout=validUuid(input.checkoutRef),id=validUuid(input.operationId),amount=money(input.subsidyMinor,100000000);
   return tx(pool,async c=>{
    const f=await fund(c,fundId),p=await campaign(c,fundId,campaignId,storeId);
    const old=await c.query<Hold>(holdSql+'WHERE h.id=$1 OR (h.fund_id=$2 AND h.checkout_ref=$3)',[id,fundId,checkout]);
    if(old.rows.length){
     const h=old.rows[0]!;
     if(old.rows.length!==1||h.id!==id||h.fund_id!==fundId||h.campaign_id!==campaignId||h.customer_ref!==customer||h.checkout_ref!==checkout||h.subsidy_minor!==String(amount))
      return fail('M11_CRECE_MARKETING_OPERATION_CONFLICT');
     return receipt(h,true);
    }
    if(!p.open)return fail('M11_CRECE_MARKETING_CAMPAIGN_CLOSED');
    const t=await totals(c,fundId,campaignId,storeId,customer),n=BigInt(amount);
    if(BigInt(t.total)+n>BigInt(f.budget_minor))return fail('M11_CRECE_MARKETING_FUND_LIMIT');
    if(BigInt(t.campaign)+n>BigInt(p.budget_minor))return fail('M11_CRECE_MARKETING_CAMPAIGN_LIMIT');
    if(BigInt(t.store)+n>BigInt(f.store_cap_minor))return fail('M11_CRECE_MARKETING_STORE_LIMIT');
    if(BigInt(t.customer)+n>BigInt(f.customer_cap_minor))return fail('M11_CRECE_MARKETING_CUSTOMER_LIMIT');
    const ins=await c.query<Hold>(
     "WITH stamp AS (SELECT clock_timestamp() AS at) INSERT INTO tala_integration_v2.crece_marketing_lab_holds "+
     "(id,campaign_id,fund_id,customer_ref,checkout_ref,subsidy_minor,created_at,expires_at) "+
     "SELECT $1,$2,$3,$4,$5,$6,at,least(at+interval '15 minutes',(($7::date+1)::timestamp AT TIME ZONE 'America/Mexico_City')) "+
     "FROM stamp WHERE at<(($7::date+1)::timestamp AT TIME ZONE 'America/Mexico_City') "+
     "ON CONFLICT DO NOTHING RETURNING *,false AS expired,NULL::text AS outcome",
     [id,campaignId,fundId,customer,checkout,amount,p.ends_on]);
    return receipt(ins.rows[0]??fail('M11_CRECE_MARKETING_RESERVATION_CONFLICT'),false);
   });
  },
  finish:async(input:{fundId:string;campaignId:string;storeId:string;holdId:string;operationId:string;outcome:'released'|'simulated_spent'})=>{
   const fundId=validUuid(input.fundId),campaignId=validUuid(input.campaignId),storeId=validUuid(input.storeId),
    holdId=validUuid(input.holdId),op=validUuid(input.operationId);
   if(!['released','simulated_spent'].includes(input.outcome))return fail('M11_CRECE_MARKETING_OUTCOME_INVALID');
   return tx(pool,async c=>{
    await fund(c,fundId);await campaign(c,fundId,campaignId,storeId);
    const h=(await c.query<Hold>(holdSql+'WHERE h.id=$1 AND h.fund_id=$2 AND h.campaign_id=$3',[holdId,fundId,campaignId])).rows[0]
     ??fail('M11_CRECE_MARKETING_HOLD_NOT_FOUND');
    if(h.outcome){
     const old=await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_marketing_lab_outcomes WHERE hold_id=$1',[holdId]);
     if(h.outcome!==input.outcome||old.rows[0]?.operation_id!==op)return fail('M11_CRECE_MARKETING_OPERATION_CONFLICT');
     return receipt(h,true);
    }
    if(h.expired&&input.outcome==='simulated_spent')return fail('M11_CRECE_MARKETING_HOLD_EXPIRED');
    const ins=await c.query('INSERT INTO tala_integration_v2.crece_marketing_lab_outcomes (hold_id,operation_id,outcome) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[holdId,op,input.outcome]);
    if(ins.rowCount!==1)return fail('M11_CRECE_MARKETING_OPERATION_CONFLICT');
    return receipt({...h,outcome:input.outcome},false);
   });
  },
  readBudget:async(input:{fundId:string;campaignId:string;storeId:string;customerRef:string})=>{
   const fundId=validUuid(input.fundId),campaignId=validUuid(input.campaignId),storeId=validUuid(input.storeId),customer=validUuid(input.customerRef);
   return tx(pool,async c=>{
    const f=await fund(c,fundId);await campaign(c,fundId,campaignId,storeId);
    const t=await totals(c,fundId,campaignId,storeId,customer);
    return Object.freeze({budgetMinor:f.budget_minor,heldMinor:t.held,simulatedSpentMinor:t.spent,
     remainingMinor:String(BigInt(f.budget_minor)-BigInt(t.total)),campaignUsedMinor:t.campaign,
     storeUsedMinor:t.store,customerUsedMinor:t.customer,...flags});
   });
  }
 });
}
