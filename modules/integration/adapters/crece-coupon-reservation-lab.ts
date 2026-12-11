/** Internal LAB rehearsal only. Never mount as a public or merchant route.
 * Rule version is pinned to a persisted coupon proposal. Checkout references
 * are synthetic until M1 identity/checkout and payment integration is approved.
 */
import type {Pool,PoolClient} from 'pg';
import {IntegrationError,validUuid} from '../src/events.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
function guard(){
 if(process.env.NODE_ENV==='production'||
    process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  fail('M11_CRECE_COMMERCIAL_DISABLED');
}
async function tx<T>(pool:Pool,fn:(c:PoolClient)=>Promise<T>):Promise<T>{
 guard();
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const db=await c.query<{db:string}>('SELECT current_database() AS db');
  if(db.rows[0]?.db!=='tala_integration_v2_test')fail('M11_CRECE_LAB_ONLY');
  const value=await fn(c);await c.query('COMMIT');return value;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 finally{c.release();}
}
async function lock(c:PoolClient,key:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
}
type Rule={id:string;store_id:string;draft_id:string;revision:number;code:string;
 percent_bps:number;max_uses:number;expires_on:string;expired:boolean};
const flags={commercialReady:false as const,published:false as const,redeemed:false as const};
async function ruleFor(c:PoolClient,storeId:string,ruleId:string){
 const result=await c.query<Rule>(
  "SELECT *,expires_on::text AS expires_on,expires_on<(clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date AS expired "+
  'FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1::uuid AND store_id=$2::uuid FOR UPDATE',
  [ruleId,storeId]);
 return result.rows[0]??fail('M11_CRECE_COUPON_RULE_NOT_FOUND');
}
type Hold={id:string;rule_id:string;checkout_ref:string;operation_id:string;expires_at:Date;
 expired:boolean;released:boolean};
const holdSelect="SELECT h.*,h.expires_at<=clock_timestamp() AS expired,"+
 "EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases r WHERE r.hold_id=h.id) AS released "+
 "FROM tala_integration_v2.crece_coupon_lab_holds h ";
function receipt(h:Hold,replayed:boolean){
 return Object.freeze({holdId:h.id,ruleId:h.rule_id,checkoutRef:h.checkout_ref,
  expiresAt:new Date(h.expires_at).toISOString(),replayed,
  status:h.released?'released' as const:h.expired?'expired' as const:'held' as const,...flags});
}
export function createCreceCouponReservationLab(pool:Pool){
 guard();
 return Object.freeze({
  /** Freeze ONE current draft revision for a rehearsal, no automatic publication. */
  registerRule:async(input:{storeId:string;draftId:string;revision:number})=>{
   const storeId=validUuid(input.storeId),draftId=validUuid(input.draftId);
   if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100)
    fail('M11_CRECE_DRAFT_VERSION_INVALID');
   return tx(pool,async c=>{
    await lock(c,'crece.coupon.rule|'+draftId);
    const old=await c.query<Rule>(
     'SELECT * FROM tala_integration_v2.crece_coupon_lab_rules WHERE draft_id=$1::uuid',[draftId]);
    if(old.rows[0]){
     if(old.rows[0].store_id!==storeId||old.rows[0].revision!==input.revision)
      fail('M11_CRECE_COUPON_RULE_CONFLICT');
     return Object.freeze({ruleId:old.rows[0].id,replayed:true,...flags});
    }
    const draft=await c.query<{revision:number;proposal:unknown}>(
     'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d '+
     'JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
     "WHERE d.id=$1::uuid AND d.store_id=$2::uuid AND d.feature_id='cupones' "+
     'ORDER BY v.revision DESC LIMIT 1',[draftId,storeId]);
    const version=draft.rows[0]??fail('M11_CRECE_DRAFT_NOT_FOUND');
    if(version.revision!==input.revision)fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
    const p=normalizeCreceDraft('cupones',version.proposal);
    const inserted=await c.query<{id:string}>(
     'INSERT INTO tala_integration_v2.crece_coupon_lab_rules '+
     '(store_id,draft_id,revision,code,percent_bps,max_uses,expires_on) '+
     'VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7::date) ON CONFLICT DO NOTHING RETURNING id',
     [storeId,draftId,input.revision,p.code,p.percentBps,p.maxUses,p.expiresOn]);
    const id=inserted.rows[0]?.id??fail('M11_CRECE_COUPON_RULE_CONFLICT');
    return Object.freeze({ruleId:id,replayed:false,...flags});
   });
  },
  reserve:async(input:{storeId:string;ruleId:string;checkoutRef:string;operationId:string;expectedRule?:{revision:number;code:string;percentBps:number;expiresOn:string;reviewExpires:number}})=>{
   const storeId=validUuid(input.storeId),ruleId=validUuid(input.ruleId);
   const checkout=validUuid(input.checkoutRef),op=validUuid(input.operationId);
   return tx(pool,async c=>{
    await lock(c,'crece.coupon.hold.op|'+op);
    if(input.expectedRule)await c.query('LOCK TABLE tala_integration_v2.crece_feature_draft_versions IN SHARE MODE');
    const rule=await ruleFor(c,storeId,ruleId);
    if(input.expectedRule){
     const e=input.expectedRule;
     const latest=(await c.query<{revision:number}>('SELECT revision FROM tala_integration_v2.crece_feature_draft_versions WHERE draft_id=$1 ORDER BY revision DESC LIMIT 1',[rule.draft_id])).rows[0];
     if(!latest||latest.revision!==rule.revision||e.revision!==rule.revision||e.code!==rule.code||e.percentBps!==rule.percent_bps||e.expiresOn!==rule.expires_on)fail('M11_CRECE_COUPON_RULE_CHANGED');
     if(!Number.isSafeInteger(e.reviewExpires)||e.reviewExpires<=Date.now()||e.reviewExpires>Date.now()+300000)fail('M11_CRECE_COUPON_REVIEW_EXPIRED');
    }
    const old=await c.query<Hold>(holdSelect+'WHERE h.operation_id=$1::uuid',[op]);
    if(old.rows[0]){
     if(old.rows[0].rule_id!==ruleId||old.rows[0].checkout_ref!==checkout)
      fail('M11_CRECE_COUPON_OPERATION_CONFLICT');
     return receipt(old.rows[0],true);
    }
    const existing=await c.query(holdSelect+'WHERE h.rule_id=$1::uuid AND h.checkout_ref=$2::uuid',[ruleId,checkout]);
    if(existing.rows.length)fail('M11_CRECE_COUPON_CHECKOUT_CONFLICT');
    if(rule.expired)fail('M11_CRECE_COUPON_EXPIRED');
    const count=await c.query<{n:number}>(
     'SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_holds h '+
     'WHERE h.rule_id=$1::uuid AND (h.expires_at>clock_timestamp() OR EXISTS(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications a WHERE a.hold_id=h.id)) AND NOT EXISTS('+
     'SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases r WHERE r.hold_id=h.id)',[ruleId]);
    if((count.rows[0]?.n??rule.max_uses)>=rule.max_uses)
     fail('M11_CRECE_COUPON_LIMIT_REACHED');
    // Use one DB clock value for both timestamps, never a client-supplied clock.
    const inserted=await c.query<Hold>(
     'WITH stamp AS (SELECT clock_timestamp() AS at) '+
     'INSERT INTO tala_integration_v2.crece_coupon_lab_holds '+
     '(rule_id,checkout_ref,operation_id,created_at,expires_at) '+
     "SELECT $1::uuid,$2::uuid,$3::uuid,at,least(at+interval '15 minutes',"+
     "(($4::date+1)::timestamp AT TIME ZONE 'America/Mexico_City')) FROM stamp "+
     "WHERE at<(($4::date+1)::timestamp AT TIME ZONE 'America/Mexico_City') AND ($5::timestamptz IS NULL OR at<$5::timestamptz) "+
     'RETURNING *,false AS expired,false AS released',[ruleId,checkout,op,rule.expires_on,input.expectedRule?new Date(input.expectedRule.reviewExpires):null]);
    return receipt(inserted.rows[0]??fail('M11_CRECE_COUPON_EXPIRED'),false);
   });
  },
  release:async(input:{storeId:string;ruleId:string;holdId:string;operationId:string})=>{
   const storeId=validUuid(input.storeId),ruleId=validUuid(input.ruleId);
   const holdId=validUuid(input.holdId),op=validUuid(input.operationId);
   return tx(pool,async c=>{
    await lock(c,'crece.coupon.release.op|'+op);
    await ruleFor(c,storeId,ruleId);
    const hold=await c.query<Hold>(holdSelect+'WHERE h.rule_id=$1::uuid AND h.id=$2::uuid',[ruleId,holdId]);
    const row=hold.rows[0]??fail('M11_CRECE_COUPON_HOLD_NOT_FOUND');
    if((await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1',[holdId])).rowCount)fail('M11_CRECE_COUPON_APPLICATION_BOUND');
    const previous=await c.query<{hold_id:string;operation_id:string}>(
     'SELECT hold_id,operation_id FROM tala_integration_v2.crece_coupon_lab_releases '+
     'WHERE hold_id=$1::uuid OR operation_id=$2::uuid',[holdId,op]);
    if(previous.rows.length){
     if(previous.rows.length!==1||previous.rows[0]?.hold_id!==holdId||
        previous.rows[0]?.operation_id!==op)fail('M11_CRECE_COUPON_OPERATION_CONFLICT');
     return receipt({...row,released:true},true);
    }
    await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases '+
     '(hold_id,operation_id) VALUES($1::uuid,$2::uuid)',[holdId,op]);
    return receipt({...row,released:true},false);
   });
  }
 });
}
