/** Internal M4 native Telegram credential. Only callable by the trusted
 * M11 contact-registration host after durable consent/subject checks.
 * The caller must not accept registrationId or proof from chat/HTTP.
 * No email proof, password credential, MFA bypass or externally visible token.
 */
import {createHmac,createHash,randomBytes} from 'node:crypto';
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const fail=()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');};
function gate(config){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_NATIVE_IDENTITY_ONLY'||!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)fail();
}
export const internalNativeAlias=id=>{if(!uuid(id))fail();return 'tg.'+id+'@users.invalid';};
async function tx(config,work){
 gate(config);const c=await config.usersPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='8000ms'");
  const d=(await c.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!=='tala_users_v2_test'||d.local!==true)fail();
  const result=await work(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function owned(c,id){
 const row=(await c.query(`SELECT a.id,a.status,a.display_name,a.email_normalized,a.email_verified_at,a.telegram_registration_id,r.role,
 EXISTS(SELECT 1 FROM tala_users_v2.user_totp t WHERE t.account_id=a.id AND t.enabled_at IS NOT NULL) AS has_mfa
 FROM tala_users_v2.accounts a JOIN tala_users_v2.account_roles r ON r.account_id=a.id WHERE a.id=$1 FOR UPDATE OF a`,[id])).rows[0];
 if(!row||row.status!=='active'||row.role!=='customer'||row.telegram_registration_id!==id||row.email_normalized!==internalNativeAlias(id)||row.email_verified_at!==null||row.has_mfa)fail();
 return row;
}
export async function provisionNativeM4CustomerLab(config,id,displayName){
 if(!uuid(id)||typeof displayName!=='string'||displayName.length<2||displayName.length>80||Buffer.byteLength(displayName)>180||!/^\p{L}[\p{L}\p{N} .'-]+$/u.test(displayName))fail();
 return tx(config,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9444))',[id]);
  const inserted=await c.query("INSERT INTO tala_users_v2.accounts(id,email_normalized,display_name,status,telegram_registration_id) VALUES($1,$2,$3,'active',$1) ON CONFLICT DO NOTHING RETURNING id",[id,internalNativeAlias(id),displayName]);
  const row=await owned(c,id);
  if(inserted.rowCount===1)await c.query("INSERT INTO tala_users_v2.account_audit(account_id,event_key,request_hash,action,from_status,to_status) VALUES($1,$2,$3,'telegram_native_registered',NULL,'active')",[id,sha(['telegram-native-registration:v1',id]),sha(['telegram-native-registration:v1',id,row.display_name])]);
  return {id,displayName:row.display_name,created:inserted.rowCount===1};
 });
}
/** Short M4 bearer scoped to an awaited server-side operation, revoked in finally.
 * No token is serialized in chat or sent to Telegram. Existing M4 session
 * readers and authorization checks are reused.
 */
export async function withNativeM4SessionLab(config,id,work){
 if(!uuid(id)||typeof work!=='function')fail();
 const token=randomBytes(32).toString('base64url');
 const digest=createHmac('sha256',config.usersPasswordPepper).update('tala.users.session.v1\0').update(token).digest('hex');
 await tx(config,async c=>{
  await owned(c,id);
  await c.query("WITH t AS (SELECT clock_timestamp() AS at) INSERT INTO tala_users_v2.sessions(token_digest,account_id,created_at,expires_at,mfa_verified,auth_source) SELECT $1,$2,t.at,t.at+interval '5 minutes',false,'telegram' FROM t",[digest,id]);
 });
 try{return await work(token);}
 finally{await tx(config,c=>c.query('UPDATE tala_users_v2.sessions SET revoked_at=clock_timestamp() WHERE token_digest=$1 AND revoked_at IS NULL',[digest]));}
}
