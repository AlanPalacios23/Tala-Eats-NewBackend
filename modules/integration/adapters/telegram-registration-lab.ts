/** Private synthetic M4 enrollment, with independently verified email.
 * Only an internal test host may call these functions. Never via chat or public HTTP.
 */
import {createHmac} from 'node:crypto';
import {requireTelegramCustomerConsentLab} from './telegram-account-onboarding-lab.js';
import {registerCredentialedPendingUser,loginLabUser,logoutLabSession} from '../../users/src/auth.js';
import {canonicalEmail} from '../../users/src/domain.js';
import {readLabUser,issueLabEmailChallenge,verifyLabEmailChallenge} from '../../users/src/store.js';
type Config=Parameters<typeof requireTelegramCustomerConsentLab>[0]&{emailSecret:Buffer};
type Proof={initData:string};
function gate(config:Config){
 if(process.env.TALA_TELEGRAM_REGISTRATION_APPROVAL!=='I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY'||!Buffer.isBuffer(config.emailSecret)||config.emailSecret.length!==32)throw Error('TELEGRAM_REGISTRATION_DISABLED');
}
function syntheticEmail(input:string){
 const email=canonicalEmail(input);
 if(!email.endsWith('@example.test'))throw Error('TELEGRAM_SYNTHETIC_EMAIL_REQUIRED');
 return email;
}
async function enrollment(config:Config,p:Proof){
 gate(config);
 const subject=await requireTelegramCustomerConsentLab(config,p.initData);
 const r=await config.integrationPool.query<{m4_user_id:string}>('SELECT m4_user_id FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1::bigint AND subject_hash=$2',[subject.botId,subject.subjectHash]);
 if(!r.rows[0])throw Error('TELEGRAM_ENROLLMENT_REQUIRED');
 return r.rows[0].m4_user_id;
}
export async function registerTelegramPendingCustomerLab(config:Config,p:Proof&{email:string;displayName:string;password:string}){
 gate(config);const email=syntheticEmail(p.email);
 const s=await requireTelegramCustomerConsentLab(config,p.initData);
 const key=createHmac('sha256',config.subjectKey).update('registration:'+s.botId+':'+s.subjectHash).digest('hex');
 const c=await config.integrationPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9121))',['telegram-enroll:'+s.botId+':'+s.subjectHash]);
  const existing=(await c.query<{m4_user_id:string}>('SELECT m4_user_id FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1::bigint AND subject_hash=$2',[s.botId,s.subjectHash])).rows[0];
  if(existing){
   const prior=await readLabUser(config.usersPool,existing.m4_user_id);
   if(!prior||prior.email!==email)throw Error('TELEGRAM_ENROLLMENT_CONFLICT');
   const replay=await registerCredentialedPendingUser(config.usersPool,{email,displayName:p.displayName,password:p.password,secret:config.usersPasswordPepper,idempotencyKey:key});
   if(replay.user.id!==existing.m4_user_id||!replay.replayed)throw Error('TELEGRAM_ENROLLMENT_CONFLICT');
   await c.query('COMMIT');return {status:replay.user.status,registered:true as const,replayed:true as const,testOnly:true as const,commercialReady:false as const};
  }
  const u=await registerCredentialedPendingUser(config.usersPool,{email,displayName:p.displayName,password:p.password,secret:config.usersPasswordPepper,idempotencyKey:key});
  await c.query('INSERT INTO tala_integration_v2.telegram_demo_enrollments(bot_id,subject_hash,m4_user_id) VALUES($1::bigint,$2,$3::uuid)',[s.botId,s.subjectHash,u.user.id]);
  await c.query('COMMIT');
  return {status:u.user.status,registered:true as const,replayed:u.replayed,testOnly:true as const,commercialReady:false as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
/** Token is delivered only to an injected synthetic mail fixture. */
export async function issueTelegramEnrollmentChallengeLab(config:Config,p:Proof,offlineSink:(mail:{to:string;token:string})=>Promise<void>){
 const id=await enrollment(config,p);
 const u=await readLabUser(config.usersPool,id);
 if(!u||u.status!=='pending_verification')throw Error('TELEGRAM_ENROLLMENT_STATE_DENIED');
 const to=syntheticEmail(u.email);
 const challenge=await issueLabEmailChallenge(config.usersPool,{userId:id,secret:config.emailSecret});
 await offlineSink({to,token:challenge.token});
 return {sentToFixture:true as const,expiresInSeconds:challenge.expiresInSeconds,testOnly:true as const};
}
export async function verifyTelegramEnrollmentLab(config:Config,p:Proof&{token:string;idempotencyKey:string}){
 const id=await enrollment(config,p);
 const result=await verifyLabEmailChallenge(config.usersPool,{userId:id,actorId:id,token:p.token,secret:config.emailSecret,expectedVersion:1,idempotencyKey:p.idempotencyKey});
 return {status:result.user.status,emailVerified:result.user.status==='active',replayed:result.replayed,testOnly:true as const,commercialReady:false as const};
}
/** Only the trusted host receives an M4 session. No Telegram or M1 session issued here. */
export async function loginTelegramEnrolledCustomerLab(config:Config,p:Proof&{email:string;password:string}){
 const id=await enrollment(config,p);
 const u=await readLabUser(config.usersPool,id);
 if(!u||u.status!=='active'||u.email!==syntheticEmail(p.email))throw Error('TELEGRAM_ENROLLMENT_LOGIN_DENIED');
 const login=await loginLabUser(config.usersPool,{email:p.email,password:p.password,secret:config.usersPasswordPepper});
 try{
  if(login.userId!==id)throw Error('TELEGRAM_ENROLLMENT_LOGIN_DENIED');
  await requireTelegramCustomerConsentLab(config,p.initData);
  return Object.freeze({sessionToken:login.sessionToken,expiresInSeconds:login.expiresInSeconds,testOnly:true as const,commercialReady:false as const});
 }catch(e){await logoutLabSession(config.usersPool,{sessionToken:login.sessionToken,secret:config.usersPasswordPepper}).catch(()=>{});throw e;}
}
