/** RC25A: private merchant identity bridge. Dual session custody at enrollment;
 * subsequent M4-only read authorization resolves existing M1 membership and M6
 * ownership, never creates them. No production session exchange or mutation.
 */
import type {Pool,PoolClient} from 'pg';
import {readAuthenticatedProfile,requireLabAccountRole} from '../../users/src/auth.js';
import {resolveSession} from '../../../src/modules/orders/lab-auth.js';
import {readStore} from '../../restaurants/src/stores.js';
import {IntegrationError,validUuid} from '../src/events.js';
type Config={usersPool:Pool;ordersPool:Pool;restaurantsPool:Pool;integrationPool:Pool;usersPasswordPepper:Buffer};
type Scope={storeId:string;branchId:string};
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,mutationAuthorized:false as const,sessionIssued:false as const};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_COMMERCIAL_DISABLED');
}
async function verifyConfig(config:Config){
 guard();
 if(!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)fail('M11_AUTH_CONFIGURATION_INVALID');
 const dbs:[Pool,string][]=[[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.integrationPool,'tala_integration_v2_test']];
 const checks=await Promise.all(dbs.map(async([pool,name])=>(await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db===name));
 if(!checks.every(Boolean))fail('M11_LAB_ONLY');
}
async function tx<T>(config:Config,fn:(c:PoolClient)=>Promise<T>){
 guard();const c=await config.integrationPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='12000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')fail('M11_LAB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function merchant(config:Config,sessionToken:string){
 const auth=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['merchant']}).catch(()=>null);
 return auth?validUuid(auth.userId):fail('M11_MERCHANT_SESSION_REQUIRED');
}
async function lock(c:PoolClient,id:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['commercial.merchant.identity|'+id]);
}
async function linked(c:PoolClient,id:string){
 return (await c.query<{m1_merchant_id:string;revoked:boolean}>(
  'SELECT l.m1_merchant_id,EXISTS(SELECT 1 FROM tala_integration_v2.merchant_identity_revocations r WHERE r.m4_user_id=l.m4_user_id) AS revoked FROM tala_integration_v2.merchant_identity_links l WHERE l.m4_user_id=$1',[id])).rows[0];
}
async function verifyScope(config:Config,c:PoolClient,m4:string,m1:string,input:Scope){
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId);
 const store=await readStore(config.restaurantsPool,{actorId:m4},storeId).catch(()=>null);
 if(store?.store.owner_id!==m4)return fail('M11_MERCHANT_OWNER_REQUIRED');
 const branch=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.branches WHERE id=$1 AND store_id=$2',[branchId,storeId]);
 if(!branch.rowCount)return fail('M11_MERCHANT_BRANCH_NOT_LINKED');
 const link=(await c.query<{m1_restaurant_id:string}>('SELECT m1_restaurant_id FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2',[storeId,branchId])).rows[0];
 if(!link)return fail('M11_MERCHANT_BRANCH_NOT_LINKED');
 const membership=await config.ordersPool.query<{ok:boolean}>(
  "SELECT EXISTS(SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.restaurant_memberships m ON m.member_id=a.id JOIN tala_core_v2.restaurants r ON r.id=m.restaurant_id WHERE a.id=$1 AND a.role='merchant' AND a.is_active AND m.is_active AND r.id=$2) AS ok",
  [m1,link.m1_restaurant_id]);
 if(membership.rows[0]?.ok!==true)return fail('M11_MERCHANT_MEMBERSHIP_REQUIRED');
 return {storeId,branchId,m1RestaurantId:link.m1_restaurant_id};
}
export function createMerchantIdentityBridgeLab(config:Config){
 guard();
 return Object.freeze({
  link:async(input:Scope&{m4SessionToken:string;m1SessionToken:string})=>{
   await verifyConfig(config);
   const m4=await merchant(config,input.m4SessionToken);
   const [profile,m1]=await Promise.all([readAuthenticatedProfile(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper}).catch(()=>null),
    resolveSession(config.ordersPool,input.m1SessionToken).catch(()=>null)]);
   if(!profile||profile.id!==m4||!m1||m1.role!=='merchant')return fail('M11_MERCHANT_DUAL_SESSION_REQUIRED');
   if(profile.email.toLowerCase().trim()!==m1.email.toLowerCase().trim())return fail('M11_IDENTITY_EMAIL_MISMATCH');
   const id=validUuid(m1.id);
   return tx(config,async c=>{
    await lock(c,m4);
    const prior=await linked(c,m4);
    if(prior?.revoked)return fail('M11_IDENTITY_LINK_REVOKED');
    if(prior&&prior.m1_merchant_id!==id)return fail('M11_IDENTITY_LINK_CONFLICT');
    const scope=await verifyScope(config,c,m4,id,input);
    if(prior)return {linked:true as const,replayed:true,...scope,...flags};
    const inserted=await c.query('INSERT INTO tala_integration_v2.merchant_identity_links (m4_user_id,m1_merchant_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[m4,id]);
    if(inserted.rowCount!==1)return fail('M11_IDENTITY_LINK_CONFLICT');
    return {linked:true as const,replayed:false,...scope,...flags};
   });
  },
  resolveReadScope:async(input:Scope&{sessionToken:string})=>{
   await verifyConfig(config);const m4=await merchant(config,input.sessionToken);
   return tx(config,async c=>{
    await lock(c,m4);
    const binding=await linked(c,m4);
    if(!binding)return fail('M11_IDENTITY_LINK_NOT_FOUND');
    if(binding.revoked)return fail('M11_IDENTITY_LINK_REVOKED');
    const scope=await verifyScope(config,c,m4,binding.m1_merchant_id,input);
    return {authorizedReadScope:true as const,...scope,...flags};
   });
  },
  revoke:async(input:{sessionToken:string;operationId:string})=>{
   await verifyConfig(config);const m4=await merchant(config,input.sessionToken),op=validUuid(input.operationId);
   return tx(config,async c=>{
    await lock(c,m4);
    const binding=await linked(c,m4);
    if(!binding)return fail('M11_IDENTITY_LINK_NOT_FOUND');
    if(binding.revoked){
     const old=(await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.merchant_identity_revocations WHERE m4_user_id=$1',[m4])).rows[0];
     if(old?.operation_id!==op)return fail('M11_IDENTITY_LINK_REVOKED');
     return {revoked:true as const,replayed:true,...flags};
    }
    const ins=await c.query('INSERT INTO tala_integration_v2.merchant_identity_revocations (m4_user_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[m4,op]);
    if(ins.rowCount!==1)return fail('M11_IDENTITY_LINK_CONFLICT');
    return {revoked:true as const,replayed:false,...flags};
   });
  }
 });
}
