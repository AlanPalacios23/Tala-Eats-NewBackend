/** Shared draft only; identity, catalog, quote and order engines remain existing.
 * Individual contributions are owned by M4 participants. Group totals are
 * advisory; no checkout or payment authority is created here.
 */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {normalizedCart,previewLinkedDineInQuote,resolveLinkedBuyer,type CatalogLabConfig,type LinkedCartLine} from './catalog-checkout-lab.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_GROUP_CART_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_CART_ONLY')return fail('DINE_IN_GROUP_CART_DISABLED');
}
type Scope={storeId:string;branchId:string};
type Contribution={customer_id:string;version:number;lines:LinkedCartLine[]};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function canonicalLines(scope:Scope,lines:LinkedCartLine[]){
 if(!Array.isArray(lines))return fail('DINE_IN_GROUP_CART_INVALID');
 return lines.length===0?[]:normalizedCart({...scope,lines}).lines.sort((a,b)=>a.variantId.localeCompare(b.variantId));
}
export function aggregateDineInGroupLines(scope:Scope,contributions:ReadonlyArray<ReadonlyArray<LinkedCartLine>>){
 const combined=new Map<string,LinkedCartLine>();
 for(const lines of contributions){
  for(const line of canonicalLines(scope,[...lines])){
   const old=combined.get(line.variantId);
   if(old&&old.expectedVariantVersion!==line.expectedVariantVersion)return fail('DINE_IN_GROUP_VARIANT_CHANGED');
   const quantity=(old?.quantity??0)+line.quantity;
   if(quantity>100)return fail('DINE_IN_GROUP_QUANTITY_LIMIT');
   combined.set(line.variantId,{...line,quantity});
  }
 }
 if(combined.size>50)return fail('DINE_IN_GROUP_VARIANT_LIMIT');
 return canonicalLines(scope,[...combined.values()]);
}
export function createDineInGroupCartLab(config:CatalogLabConfig){
 async function transaction<T>(credential:string,sessionId:string,operationId:string|null,work:(c:PoolClient,actor:string,scope:Scope,version:number)=>Promise<T>){
  guard();const id=validUuid(sessionId);
  const targets:[typeof config.integrationPool,string][]=[[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']];
  await Promise.all(targets.map(async([pool,name])=>{
   const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(row?.db!==name||row.local!==true)return fail('DINE_IN_DB_ONLY');
  }));
  const profile=await requireLabAccountRole(config.usersPool,{sessionToken:credential,secret:config.usersPasswordPepper,allowedRoles:['customer']});
  const actor=validUuid(profile.userId),c=await config.integrationPool.connect();
  try{
   await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='10000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
   if(operationId)await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,936))',[actor+':'+operationId]);
   const row=(await c.query<{store_id:string;branch_id:string;version:number}>(`SELECT s.store_id,s.branch_id,s.version FROM tala_integration_v2.dine_in_sessions s
    JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id
    JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id
    WHERE s.id=$1 AND p.customer_id=$2 AND s.closed_at IS NULL AND t.enabled
    FOR UPDATE OF t`,[id,actor])).rows[0];
   if(!row)return fail('DINE_IN_SESSION_UNAVAILABLE');
   // Re-read after acquiring the same table lock as close and checkout binding.
   const open=await c.query('SELECT 1 FROM tala_integration_v2.dine_in_sessions WHERE id=$1 AND closed_at IS NULL',[id]);
   if(!open.rowCount)return fail('DINE_IN_SESSION_UNAVAILABLE');
   await resolveLinkedBuyer(config,credential,c);
   const result=await work(c,actor,{storeId:row.store_id,branchId:row.branch_id},row.version);
   await c.query('COMMIT');return result;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 async function read(c:PoolClient,id:string){
  return (await c.query<Contribution>('SELECT customer_id,version,lines FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$1 ORDER BY customer_id',[id])).rows;
 }
 return Object.freeze({
  async replaceOwn(credential:string,input:{sessionId:string;operationId:string;expectedVersion:number;lines:LinkedCartLine[]}){
   const id=validUuid(input.sessionId),op=validUuid(input.operationId);
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>=2147483646)return fail('DINE_IN_GROUP_VERSION_INVALID');
   return transaction(credential,id,op,async(c,actor,scope)=>{
    const lines=canonicalLines(scope,input.lines),fingerprint=digest(['group-cart-replace:v1',id,input.expectedVersion,lines]);
    const prior=(await c.query<{request_digest:string;result:{sessionId:string;version:number;lines:LinkedCartLine[];checkoutAuthorized:false}}>('SELECT request_digest,result FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,op])).rows[0];
    if(prior){if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');return {...prior.result,replayed:true};}
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    if((own?.version??0)!==input.expectedVersion)return fail('DINE_IN_GROUP_VERSION_CONFLICT');
    const aggregate=aggregateDineInGroupLines(scope,[...all.filter(r=>r.customer_id!==actor).map(r=>r.lines),lines]);
    if(aggregate.length)await previewLinkedDineInQuote(config,{...scope,lines:aggregate});
    const version=input.expectedVersion+1;
    await c.query(`INSERT INTO tala_integration_v2.dine_in_group_cart_contributions(session_id,customer_id,version,lines)
     VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(session_id,customer_id) DO UPDATE SET version=EXCLUDED.version,lines=EXCLUDED.lines,updated_at=clock_timestamp()`,[id,actor,version,JSON.stringify(lines)]);
    const result={sessionId:id,version,lines,checkoutAuthorized:false as const};
    await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,op,fingerprint,JSON.stringify(result)]);
    return {...result,replayed:false};
   });
  },
  async preview(credential:string,sessionId:string){
   const id=validUuid(sessionId);
   return transaction(credential,id,null,async(c,actor,scope,version)=>{
    const all=await read(c,id),own=all.find(r=>r.customer_id===actor);
    const lines=aggregateDineInGroupLines(scope,all.map(r=>r.lines));
    const quote=lines.length?await previewLinkedDineInQuote(config,{...scope,lines}):null;
    const ownLines=own?.lines??[];
    const ownQuote=ownLines.length?await previewLinkedDineInQuote(config,{...scope,lines:ownLines}):null;
    return {sessionId:id,sessionVersion:version,ownVersion:own?.version??0,ownLines,ownQuote,quote,
     contributors:all.filter(r=>r.lines.length>0).length,
     draftDigest:digest(['group-cart-preview:v1',id,version,all.map(r=>[r.customer_id,r.version,r.lines]),quote]),
     checkoutAuthorized:false as const,stockReserved:false as const,testOnly:true as const,commercialReady:false as const};
   });
  }
 });
}
