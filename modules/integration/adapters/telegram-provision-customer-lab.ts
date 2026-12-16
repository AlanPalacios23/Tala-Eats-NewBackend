/** Projection for newly enrolled synthetic customers only.
 * Existing legacy identities must use the independent-session linking flow.
 * The generated M1 password is random, never returned, never stored in plaintext.
 */
import {randomBytes} from 'node:crypto';
import {hashPassword,newSessionToken,tokenHash} from '../../../src/modules/orders/lab-auth.ts';
import {requireTelegramCustomerConsentLab,linkTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {requireLabAccountRole,readAuthenticatedProfile} from '../../users/src/auth.js';
type Config=Parameters<typeof requireTelegramCustomerConsentLab>[0];
type Proof={initData:string;sessionToken:string};
export async function provisionTelegramEnrolledCustomerLab(config:Config,input:Proof){
 if(process.env.TALA_TELEGRAM_PROVISION_APPROVAL!=='I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY')throw Error('TELEGRAM_PROJECTION_DISABLED');
 const s=await requireTelegramCustomerConsentLab(config,input.initData);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const profile=await readAuthenticatedProfile(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper});
 if(profile.id!==actor.userId||!profile.email.endsWith('@example.test'))throw Error('TELEGRAM_PROJECTION_DENIED');
 const enrolled=await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1::bigint AND subject_hash=$2 AND m4_user_id=$3::uuid',[s.botId,s.subjectHash,profile.id]);
 if(enrolled.rowCount!==1)throw Error('TELEGRAM_PROJECTION_DENIED');
 const priorLink=await config.integrationPool.query<{m1_customer_id:string;revoked:boolean}>('SELECT l.m1_customer_id,EXISTS(SELECT 1 FROM tala_integration_v2.customer_link_revocations r WHERE r.m4_user_id=l.m4_user_id) AS revoked FROM tala_integration_v2.customer_identity_links l WHERE l.m4_user_id=$1::uuid',[profile.id]);
 if(priorLink.rows[0]?.revoked)throw Error('TELEGRAM_PROJECTION_DENIED');
 const c=await config.ordersPool.connect();let id:string;
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9131))',[profile.id]);
  const row=(await c.query<{id:string;email:string;role:string;is_active:boolean}>('SELECT a.id,a.email,a.role,a.is_active FROM tala_core_v2.telegram_demo_customer_projections p JOIN tala_core_v2.accounts a ON a.id=p.account_id WHERE p.m4_user_id=$1::uuid FOR UPDATE OF a',[profile.id])).rows[0];
  if(row){
   if(!row.is_active||row.role!=='customer'||row.email!==profile.email||priorLink.rows[0]&&priorLink.rows[0].m1_customer_id!==row.id)throw Error('TELEGRAM_PROJECTION_CONFLICT');
   id=row.id;
  }else{
   if(priorLink.rows[0])throw Error('TELEGRAM_EXISTING_ACCOUNT_REQUIRES_DUAL_LOGIN');
   const digest=await hashPassword(randomBytes(32).toString('base64url'));
   const inserted=await c.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,$2,$3,'customer') ON CONFLICT DO NOTHING RETURNING id",[profile.email,profile.displayName,digest]);
   if(!inserted.rows[0])throw Error('TELEGRAM_EXISTING_ACCOUNT_REQUIRES_DUAL_LOGIN');
   id=inserted.rows[0].id;
   await c.query('INSERT INTO tala_core_v2.telegram_demo_customer_projections(m4_user_id,account_id) VALUES($1::uuid,$2::uuid)',[profile.id,id]);
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 // Only a new, proven projection may receive an internal temporary M1 session.
 // Never return it to the UI, and delete it on completion or failure.
 await requireTelegramCustomerConsentLab(config,input.initData);
 await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const temporary=newSessionToken();
 await config.ordersPool.query("INSERT INTO tala_core_v2.sessions(token_hash,account_id,expires_at) VALUES($1,$2::uuid,clock_timestamp()+interval '60 seconds')",[tokenHash(temporary),id]);
 try{return await linkTelegramExistingAccountLab(config,{...input,m1SessionToken:temporary});}
 finally{await config.ordersPool.query('DELETE FROM tala_core_v2.sessions WHERE token_hash=$1',[tokenHash(temporary)]);}
}
