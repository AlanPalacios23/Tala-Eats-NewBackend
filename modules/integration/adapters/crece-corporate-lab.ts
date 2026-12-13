/** Private corporate inquiry and quote rehearsal. M4 authenticates the
 * customer/merchant, M6 verifies owner and branch. No M1 order or stock write.
 */
import type {Pool,PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readStore,getBranchAvailability} from '../../restaurants/src/stores.js';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
import {IntegrationError,validUuid} from '../src/events.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,orderCreated:false as const,stockReserved:false as const,paymentConfirmed:false as const};
type Config={integrationPool:Pool;restaurantsPool:Pool;usersPool:Pool;usersPasswordPepper:Buffer};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_CRECE_COMMERCIAL_DISABLED');
}
async function auth(c:Config,sessionToken:string,role:'customer'|'merchant'){
 guard();
 if(!Buffer.isBuffer(c.usersPasswordPepper)||c.usersPasswordPepper.length<32) return fail('M11_CRECE_CONFIG_INVALID');
 const checks=await Promise.all([[c.usersPool,'tala_users_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test']].map(async ([pool,name])=>{
  const r=await (pool as Pool).query<{db:string}>('SELECT current_database() AS db');return r.rows[0]?.db===name;
 }));
 if(!checks.every(Boolean))return fail('M11_CRECE_LAB_ONLY');
 const a=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:[role]}).catch(()=>null);
 return a?validUuid(a.userId):fail('M11_CRECE_SESSION_OR_ROLE_DENIED');
}
async function tx<T>(pool:Pool,fn:(c:PoolClient)=>Promise<T>):Promise<T>{
 guard();const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='12000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')fail('M11_CRECE_LAB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
type Request={id:string;customer_id:string;store_id:string;branch_id:string;draft_id:string;revision:number;people:number;pickup_at:Date};
type Quote={operation_id:string;actor_id:string;unit_minor:string;items_minor:string;commission_minor:string;merchant_minor:string;service_minor:string;total_minor:string;expires_at:Date;expired:boolean};
async function request(c:PoolClient,id:string){
 return (await c.query<Request>('SELECT * FROM tala_integration_v2.crece_corporate_lab_requests WHERE id=$1 FOR UPDATE',[id])).rows[0]??fail('M11_CRECE_CORPORATE_NOT_FOUND');
}
async function quote(c:PoolClient,id:string){
 return (await c.query<Quote>('SELECT *,expires_at<=clock_timestamp() AS expired FROM tala_integration_v2.crece_corporate_lab_quotes WHERE request_id=$1',[id])).rows[0];
}
type Decision={operation_id:string;actor_id:string;decision:'accepted'|'declined'|'cancelled'};
async function decision(c:PoolClient,id:string){
 return (await c.query<Decision>('SELECT * FROM tala_integration_v2.crece_corporate_lab_decisions WHERE request_id=$1',[id])).rows[0];
}
async function state(c:PoolClient,r:Request,replayed=false){
 const q=await quote(c,r.id),d=await decision(c,r.id);
 return Object.freeze({requestId:r.id,storeId:r.store_id,branchId:r.branch_id,people:r.people,
  pickupAt:new Date(r.pickup_at).toISOString(),status:d?.decision??(q?(q.expired?'expired':'quoted'):'requested'),
  quote:q?{unitMinor:q.unit_minor,itemsMinor:q.items_minor,merchantCommissionMinor:q.commission_minor,
   merchantPayableMinor:q.merchant_minor,serviceFeeMinor:q.service_minor,totalMinor:q.total_minor,
   expiresAt:new Date(q.expires_at).toISOString(),currency:'MXN' as const}:null,replayed,...flags});
}
export function createCreceCorporateLab(config:Config){
 guard();
 return Object.freeze({
  submit:async(input:{sessionToken:string;operationId:string;storeId:string;branchId:string;draftId:string;revision:number;people:number;pickupAt:string})=>{
   const customer=await auth(config,input.sessionToken,'customer'),id=validUuid(input.operationId),
    store=validUuid(input.storeId),branch=validUuid(input.branchId),draft=validUuid(input.draftId);
   if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100||
      !Number.isSafeInteger(input.people)||input.people<5||input.people>1000||
      typeof input.pickupAt!=='string'||!Number.isFinite(Date.parse(input.pickupAt))||
      new Date(input.pickupAt).toISOString()!==input.pickupAt)return fail('M11_CRECE_CORPORATE_INPUT_INVALID');
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.corporate|'+id]);
    const old=(await c.query<Request>('SELECT * FROM tala_integration_v2.crece_corporate_lab_requests WHERE id=$1',[id])).rows[0];
    if(old){
     if(old.customer_id!==customer||old.store_id!==store||old.branch_id!==branch||old.draft_id!==draft||
      old.revision!==input.revision||old.people!==input.people||new Date(old.pickup_at).toISOString()!==input.pickupAt)
      return fail('M11_CRECE_CORPORATE_OPERATION_CONFLICT');
     return state(c,old,true);
    }
    const p=(await c.query<{revision:number;proposal:unknown}>(
     'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
     "WHERE d.id=$1 AND d.store_id=$2 AND d.feature_id='empresas' ORDER BY v.revision DESC LIMIT 1",[draft,store])).rows[0]??fail('M11_CRECE_DRAFT_NOT_FOUND');
    if(p.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
    const rule=normalizeCreceDraft('empresas',p.proposal);
    if(input.people<(rule.minPeople as number))return fail('M11_CRECE_CORPORATE_MIN_PEOPLE');
    const lead=Date.parse(input.pickupAt)-Date.now();
    if(lead<(rule.minimumNoticeHours as number)*3600000||lead>90*86400000)return fail('M11_CRECE_CORPORATE_NOTICE_INVALID');
    const available=await getBranchAvailability(config.restaurantsPool,{storeId:store,branchId:branch,at:new Date(input.pickupAt)}).catch(()=>null);
    if(!available?.pickupAvailable)return fail('M11_CRECE_CORPORATE_BRANCH_UNAVAILABLE');
    const row=(await c.query<Request>('INSERT INTO tala_integration_v2.crece_corporate_lab_requests (id,customer_id,store_id,branch_id,draft_id,revision,people,pickup_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
     [id,customer,store,branch,draft,input.revision,input.people,input.pickupAt])).rows[0]!;
    return state(c,row);
   });
  },
  offer:async(input:{sessionToken:string;requestId:string;operationId:string;unitMinor:number})=>{
   const actor=await auth(config,input.sessionToken,'merchant'),id=validUuid(input.requestId),op=validUuid(input.operationId);
   if(!Number.isSafeInteger(input.unitMinor)||input.unitMinor<100||input.unitMinor>1000000)return fail('M11_CRECE_CORPORATE_PRICE_INVALID');
   return tx(config.integrationPool,async c=>{
    const r=await request(c,id);
    const owned=await readStore(config.restaurantsPool,{actorId:actor},r.store_id).catch(()=>null);
    if(owned?.store.owner_id!==actor)return fail('M11_CRECE_OWNER_REQUIRED');
    const q=await quote(c,id);
    if(q){
     if(q.operation_id!==op||q.actor_id!==actor||q.unit_minor!==String(input.unitMinor))return fail('M11_CRECE_CORPORATE_OPERATION_CONFLICT');
     return state(c,r,true);
    }
    if(await decision(c,id))return fail('M11_CRECE_CORPORATE_TERMINAL');
    if(Date.parse(new Date(r.pickup_at).toISOString())<=Date.now()+3600000)return fail('M11_CRECE_CORPORATE_NOTICE_INVALID');
    const available=await getBranchAvailability(config.restaurantsPool,{storeId:r.store_id,branchId:r.branch_id,at:new Date(r.pickup_at)}).catch(()=>null);
    if(!available?.pickupAvailable)return fail('M11_CRECE_CORPORATE_BRANCH_UNAVAILABLE');
    const price=BigInt(input.unitMinor),items=price*BigInt(r.people);
    if(items>100000000n)return fail('M11_CRECE_CORPORATE_PRICE_INVALID');
    const v=quoteOrder({lines:[{unitMinor:price,quantity:r.people}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
    const ins=await c.query('INSERT INTO tala_integration_v2.crece_corporate_lab_quotes (request_id,operation_id,actor_id,unit_minor,items_minor,commission_minor,merchant_minor,service_minor,total_minor,expires_at) '+
     "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,least(clock_timestamp()+interval '24 hours',$10::timestamptz-interval '1 hour')) ON CONFLICT DO NOTHING",
     [id,op,actor,String(price),String(v.itemsMinor),String(v.merchantCommissionMinor),String(v.merchantPayableMinor),String(v.serviceFeeMinor),String(v.totalMinor),r.pickup_at]);
    if(ins.rowCount!==1)return fail('M11_CRECE_CORPORATE_OPERATION_CONFLICT');
    return state(c,r);
   });
  },
  respond:async(input:{sessionToken:string;requestId:string;operationId:string;decision:'accepted'|'declined'|'cancelled'})=>{
   const actor=await auth(config,input.sessionToken,'customer'),id=validUuid(input.requestId),op=validUuid(input.operationId);
   if(!['accepted','declined','cancelled'].includes(input.decision))return fail('M11_CRECE_CORPORATE_INPUT_INVALID');
   return tx(config.integrationPool,async c=>{
    const r=await request(c,id);
    if(r.customer_id!==actor)return fail('M11_CRECE_CORPORATE_ACCESS_DENIED');
    const d=await decision(c,id);
    if(d){
     if(d.operation_id!==op||d.actor_id!==actor||d.decision!==input.decision)return fail('M11_CRECE_CORPORATE_TERMINAL');
     return state(c,r,true);
    }
    const q=await quote(c,id);
    if(input.decision==='accepted'){
     if(!q||q.expired)return fail('M11_CRECE_CORPORATE_QUOTE_UNAVAILABLE');
     const available=await getBranchAvailability(config.restaurantsPool,{storeId:r.store_id,branchId:r.branch_id,at:new Date(r.pickup_at)}).catch(()=>null);
     if(!available?.pickupAvailable)return fail('M11_CRECE_CORPORATE_BRANCH_UNAVAILABLE');
    }
    const ins=await c.query("INSERT INTO tala_integration_v2.crece_corporate_lab_decisions (request_id,operation_id,actor_id,decision) SELECT $1,$2,$3,$4 WHERE $4<>'accepted' OR EXISTS(SELECT 1 FROM tala_integration_v2.crece_corporate_lab_quotes WHERE request_id=$1 AND expires_at>clock_timestamp()) ON CONFLICT DO NOTHING",[id,op,actor,input.decision]);
    if(ins.rowCount!==1)return fail('M11_CRECE_CORPORATE_OPERATION_CONFLICT');
    return state(c,r);
   });
  },
  read:async(input:{sessionToken:string;requestId:string;as:'customer'|'merchant'})=>{
   if(input.as!=='customer'&&input.as!=='merchant')return fail('M11_CRECE_CORPORATE_INPUT_INVALID');
   const actor=await auth(config,input.sessionToken,input.as),id=validUuid(input.requestId);
   return tx(config.integrationPool,async c=>{
    const r=await request(c,id);
    if(input.as==='customer'){if(r.customer_id!==actor)return fail('M11_CRECE_CORPORATE_ACCESS_DENIED');}
    else{
     const owned=await readStore(config.restaurantsPool,{actorId:actor},r.store_id).catch(()=>null);
     if(owned?.store.owner_id!==actor)return fail('M11_CRECE_OWNER_REQUIRED');
    }
    return state(c,r);
   });
  }
 });
}
