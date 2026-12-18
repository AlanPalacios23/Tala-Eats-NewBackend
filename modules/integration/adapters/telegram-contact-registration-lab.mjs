/** Trusted private polling host only. Fictional numbers by default; scoped own contacts by explicit approval.
 * No public route, no email verification, no account/session issuance.
 * The durable receipt is evidence for the future M4 registration port.
 */
import {createHmac,createHash,randomUUID} from 'node:crypto';
import {provisionNativeM4CustomerLab,withNativeM4SessionLab,internalNativeAlias} from '../m4-extension/telegram-native-customer-lab.mjs';
import {hashPassword} from '../../../src/modules/orders/lab-auth.ts';
import {randomBytes} from 'node:crypto';
import {POLICY_MANIFEST} from '../../../src/modules/telegram/onboarding.mjs';
import {createCustomerContactRequest,proveCustomerContact,decideCustomerContactBinding,privateOwnContactEnabled,enforceContactScope,PRIVATE_OWN_CONTACT_NOTICE} from '../../../src/modules/telegram/customer-phone-proof.mjs';
const deny=code=>{throw Error(code);};
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hash=(key,domain,value)=>createHmac('sha256',key).update(domain+'\0'+value).digest('hex');
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_CONTACT_REGISTRATION_ONLY')deny('TELEGRAM_CONTACT_REGISTRATION_DISABLED');
}
export function createTelegramContactRegistrationLab(config){
 const {integrationPool:pool,botToken,allowed,phoneKey}=config;
 guard();
 const realContacts=privateOwnContactEnabled(process.env);
 if(!/^[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}$/.test(botToken)||!(allowed instanceof Set)||allowed.size<1||allowed.size>20||!Buffer.isBuffer(phoneKey)||phoneKey.length!==32)deny('TELEGRAM_CONTACT_REGISTRATION_CONFIG');
 const botId=Number(botToken.split(':')[0]);
 if(!Number.isSafeInteger(botId))deny('TELEGRAM_CONTACT_REGISTRATION_CONFIG');
 const key=Buffer.from(phoneKey),admitted=new Set(allowed);
 function sender(update){
  const m=update?.message,f=m?.from;
  if(!Number.isSafeInteger(update?.update_id)||update.update_id<0||update.callback_query||!m||!Number.isSafeInteger(f?.id)||f.id<1||f.is_bot!==false||!admitted.has(String(f.id))||m.chat?.type!=='private'||m.chat.id!==f.id||m.forward_origin||m.forward_date||m.forward_from||m.forward_from_chat||m.is_automatic_forward||m.via_bot||m.sender_chat||m.business_connection_id||!Number.isSafeInteger(m.date)||Math.abs(Date.now()-m.date*1000)>300000)deny('TELEGRAM_CONTACT_REGISTRATION_DENIED');
  return f.id;
 }
 async function tx(update,work){
  return withSubject(sender(update),work);
 }
 async function withSubject(userId,work){
  guard();
  if(!Number.isSafeInteger(userId)||!admitted.has(String(userId)))deny('TELEGRAM_CONTACT_REGISTRATION_DENIED');
  const subjectHash=hash(key,'tala.customer.telegram.v1',botId+':'+userId);
  const consentSubject=createHmac('sha256',botToken).update('tala-pilot:'+userId).digest('hex');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='8000ms'");
   const d=(await c.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(d?.db!=='tala_integration_v2_test'||d.local!==true)deny('TELEGRAM_CONTACT_REGISTRATION_DB_ONLY');
   // Serialize all contact claims for a bot, including cross-subject phone collisions.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9443))',['telegram-contact:'+botId]);
   // Consent writes acquire the same state row exclusively. Do not trust chat text.
   const state=(await c.query('SELECT records FROM tala_integration_v2.telegram_pilot_state WHERE bot_id=$1 FOR SHARE',[botId])).rows[0];
   const event=(await c.query('SELECT state_revision::text AS revision,kind,policy_version,terms_hash,privacy_hash,accepted_at FROM tala_integration_v2.telegram_demo_consent_events WHERE bot_id=$1 AND subject_hash=$2 ORDER BY state_revision DESC LIMIT 1',[botId,consentSubject])).rows[0];
   const record=state?.records?.[consentSubject],onboarding=record?.session?.onboarding;
   const now=Date.now();
   if(!event||event.kind!=='accepted'||event.policy_version!==POLICY_MANIFEST.version||event.terms_hash!==POLICY_MANIFEST.termsHash||event.privacy_hash!==POLICY_MANIFEST.privacyHash||onboarding?.role!=='customer'||onboarding.version!==event.policy_version||onboarding.acceptedAt!==new Date(event.accepted_at).getTime()||!Number.isSafeInteger(record.at)||record.at>now||now-record.at>=604800000)deny('TELEGRAM_CURRENT_CONSENT_REQUIRED');
   const consent={role:'customer',accepted:true,version:event.policy_version,revision:event.revision,acceptedAt:onboarding.acceptedAt,termsHash:event.terms_hash,privacyHash:event.privacy_hash};
   const host={botId,userId,allowed:admitted,phoneKey:key,consent};
   const result=await work(c,host,subjectHash,sha(realContacts?{consent,notice:PRIVATE_OWN_CONTACT_NOTICE}:consent),now);
   await c.query('COMMIT');return result;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 function nativeGate(){
  guard();
  if(process.env.TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_NATIVE_IDENTITY_ONLY'||!config.usersPool||!config.ordersPool||!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)deny('TELEGRAM_NATIVE_IDENTITY_DISABLED');
 }
 async function binding(c,subject){
  const b=(await c.query(`SELECT b.registration_id FROM tala_integration_v2.telegram_contact_bindings b WHERE b.bot_id=$1 AND b.subject_hash=$2
   AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.telegram_contact_revocations r WHERE r.bot_id=b.bot_id AND r.subject_hash=b.subject_hash)`,[botId,subject])).rows[0];
  if(!b)deny('TELEGRAM_NATIVE_CONTACT_REQUIRED');return b.registration_id;
 }
 async function m1Project(id,name){
  const db=await config.ordersPool.connect();
  try{
   await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='8000ms'");
   const target=(await db.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(target?.db!=='tala_core_v2_test'||target.local!==true)deny('TELEGRAM_NATIVE_IDENTITY_DB_ONLY');
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9131))',[id]);
   let existing=(await db.query(`SELECT a.id,a.email,a.role,a.is_active FROM tala_core_v2.telegram_demo_customer_projections p JOIN tala_core_v2.accounts a ON a.id=p.account_id WHERE p.m4_user_id=$1 FOR UPDATE OF a`,[id])).rows[0];
   if(!existing){
    const passwordHash=await hashPassword(randomBytes(32).toString('base64url'));
    const added=(await db.query("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,$2,$3,'customer') ON CONFLICT DO NOTHING RETURNING id,email,role,is_active",[internalNativeAlias(id),name,passwordHash])).rows[0];
    if(!added)deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
    await db.query('INSERT INTO tala_core_v2.telegram_demo_customer_projections(m4_user_id,account_id) VALUES($1,$2)',[id,added.id]);existing=added;
   }
   if(existing.role!=='customer'||!existing.is_active||existing.email!==internalNativeAlias(id))deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
   await db.query('COMMIT');return existing.id;
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
 }
 async function nativeLink(c,id){
  const row=(await c.query(`SELECT l.m1_customer_id,l.proof_method,l.verified_email_match,l.telegram_registration_id,
    EXISTS(SELECT 1 FROM tala_integration_v2.customer_link_revocations r WHERE r.m4_user_id=l.m4_user_id) AS revoked
    FROM tala_integration_v2.customer_identity_links l WHERE l.m4_user_id=$1`,[id])).rows[0];
  if(row&&(row.revoked||row.proof_method!=='native_telegram_projection_lab'||row.verified_email_match!==false||row.telegram_registration_id!==id))deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
  return row;
 }
 const result=(id,replayed)=>({registrationId:id,contactRecorded:true,accountCreated:false,authenticated:false,smsVerified:false,testOnly:true,commercialReady:false,replayed});
 return Object.freeze({
  async begin(update){
   if(update?.message?.text!=='Registrar mi cuenta'||update.message.contact)deny('TELEGRAM_CONTACT_REGISTRATION_DENIED');
   return tx(update,async(c,host,subject,consentDigest,now)=>{
    const previous=(await c.query('SELECT request_id,consent_digest,issued_at_ms,expires_at_ms FROM tala_integration_v2.telegram_contact_requests WHERE bot_id=$1 AND subject_hash=$2',[botId,subject])).rows[0];
    const request=createCustomerContactRequest(host,now);
    if(realContacts)request.prompt.text=PRIVATE_OWN_CONTACT_NOTICE;
    if(previous&&previous.consent_digest===consentDigest&&Number(previous.expires_at_ms)>now)return {requestId:previous.request_id,prompt:request.prompt,testOnly:true};
    const id=randomUUID();
    await c.query(`INSERT INTO tala_integration_v2.telegram_contact_requests(bot_id,subject_hash,request_id,consent_revision,consent_digest,issued_at_ms,expires_at_ms)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(bot_id,subject_hash) DO UPDATE SET request_id=EXCLUDED.request_id,consent_revision=EXCLUDED.consent_revision,consent_digest=EXCLUDED.consent_digest,issued_at_ms=EXCLUDED.issued_at_ms,expires_at_ms=EXCLUDED.expires_at_ms`,[botId,subject,id,host.consent.revision,consentDigest,request.intent.issuedAt,request.intent.expiresAt]);
    return {requestId:id,prompt:request.prompt,testOnly:true};
   });
  },
  async consume(update){
   // Default synthetic pilot rejects non-fixture contacts even without a pending request.
   // Validate the private allowlisted sender first; the opted-in path still requires the
   // current consent-bound request and self-contact proof before any binding.
   if(!realContacts){sender(update);enforceContactScope(update?.message?.contact?.phone_number);}
   return tx(update,async(c,host,subject,consentDigest,now)=>{
    const prior=(await c.query('SELECT * FROM tala_integration_v2.telegram_contact_receipts WHERE bot_id=$1 AND update_id=$2',[botId,update.update_id])).rows[0];
    const pending=(await c.query('SELECT * FROM tala_integration_v2.telegram_contact_requests WHERE bot_id=$1 AND subject_hash=$2',[botId,subject])).rows[0];
    const r=prior??pending;
    if(!r||r.subject_hash!==subject||r.consent_digest!==consentDigest||String(r.consent_revision)!==host.consent.revision)deny('TELEGRAM_CONTACT_REQUEST_REQUIRED');
    const intent={botId,userId:host.userId,issuedAt:Number(r.issued_at_ms),expiresAt:Number(r.issued_at_ms)+300000,consent:host.consent};
    const proof=proveCustomerContact(update,host,intent,now);
    enforceContactScope(update.message.contact.phone_number,realContacts);
    const by=async(column,value)=>{
     const b=(await c.query(`SELECT b.registration_id AS "accountId",b.subject_hash AS "subjectHash",b.phone_hash AS "phoneHash",EXISTS(SELECT 1 FROM tala_integration_v2.telegram_contact_revocations v WHERE v.bot_id=b.bot_id AND v.subject_hash=b.subject_hash) AS revoked FROM tala_integration_v2.telegram_contact_bindings b WHERE b.bot_id=$1 AND b.${column}=$2`,[botId,value])).rows[0];
     return b;
    };
    const s=await by('subject_hash',subject),p=await by('phone_hash',proof.phoneHash);
    const decision=decideCustomerContactBinding(proof,s,p);
    if(decision==='recovery_required')deny('TELEGRAM_CONTACT_RECOVERY_REQUIRED');
    if(prior){
     if(prior.phone_hash!==proof.phoneHash||Number(prior.observed_at_ms)!==proof.observedAt||s?.accountId!==prior.registration_id)deny('TELEGRAM_CONTACT_REPLAY_CONFLICT');
     return result(prior.registration_id,true);
    }
    const id=s?.accountId??randomUUID();
    if(decision==='new_binding')await c.query('INSERT INTO tala_integration_v2.telegram_contact_bindings(bot_id,subject_hash,phone_hash,registration_id) VALUES($1,$2,$3,$4)',[botId,subject,proof.phoneHash,id]);
    await c.query('INSERT INTO tala_integration_v2.telegram_contact_receipts(bot_id,update_id,subject_hash,phone_hash,request_id,consent_revision,registration_id,issued_at_ms,observed_at_ms,consent_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[botId,proof.updateId,subject,proof.phoneHash,r.request_id,proof.consentRevision,id,intent.issuedAt,proof.observedAt,consentDigest]);
    const deleted=await c.query('DELETE FROM tala_integration_v2.telegram_contact_requests WHERE bot_id=$1 AND subject_hash=$2 AND request_id=$3',[botId,subject,r.request_id]);
    if(deleted.rowCount!==1)deny('TELEGRAM_CONTACT_REQUEST_REQUIRED');
    return result(id,false);
   });
  },
  /** Register only after a durable native contact receipt; never merge a
   * historical account on phone, alias, username or supplied identity. */
  async register(update){
   nativeGate();
   const proof=await this.consume(update);
   return tx(update,async(c,host,subject)=>{
    const id=await binding(c,subject);
    if(id!==proof.registrationId)deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
    const prior=await nativeLink(c,id);
    const name='Cliente Telegram';
    const user=await provisionNativeM4CustomerLab(config,id,name);
    const buyer=await m1Project(id,user.displayName);
    if(prior&&prior.m1_customer_id!==buyer)deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
    await c.query("INSERT INTO tala_integration_v2.customer_identity_links(m4_user_id,m1_customer_id,proof_method,verified_email_match,telegram_registration_id) VALUES($1,$2,'native_telegram_projection_lab',false,$1) ON CONFLICT DO NOTHING",[id,buyer]);
    const current=await nativeLink(c,id);
    if(current?.m1_customer_id!==buyer)deny('TELEGRAM_NATIVE_PROJECTION_CONFLICT');
    return {registered:true,displayName:user.displayName,accountLinked:true,authenticationMethod:'telegram',emailVerified:false,smsVerified:false,replayed:Boolean(prior),testOnly:true,commercialReady:false};
   });
  },
  /** A fresh trusted private message is the channel credential. No phone
   * number or UUID from text can select an account. The M4 token is scoped
   * to an awaited internal operation and never returned to the chat. */
  async withNoticeRecipient(userId,work){
   nativeGate();
   return withSubject(userId,async(c,_host,subject)=>{
    const customerId=await binding(c,subject);
    const link=await nativeLink(c,customerId);
    if(!link)deny('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');
    return work(c,customerId,link.m1_customer_id);
   });
  },
  async withCustomer(update,work){
   nativeGate();
   if(typeof work!=='function'||update?.message?.contact)deny('TELEGRAM_NATIVE_ACCOUNT_DENIED');
   return tx(update,async(c,host,subject)=>{
    const id=await binding(c,subject),link=await nativeLink(c,id);
    if(!link)deny('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');
    const db=(await config.ordersPool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
    if(db?.db!=='tala_core_v2_test'||db.local!==true)deny('TELEGRAM_NATIVE_IDENTITY_DB_ONLY');
    const active=(await config.ordersPool.query("SELECT 1 FROM tala_core_v2.telegram_demo_customer_projections p JOIN tala_core_v2.accounts a ON a.id=p.account_id WHERE p.m4_user_id=$1 AND a.id=$2 AND a.email=$3 AND a.role='customer' AND a.is_active",[id,link.m1_customer_id,internalNativeAlias(id)])).rowCount;
    if(active!==1)deny('TELEGRAM_NATIVE_ACCOUNT_DENIED');
    return withNativeM4SessionLab(config,id,work);
   });
  },
  async cancel(update){
   if(update?.message?.text!=='Cancelar registro'||update.message.contact)deny('TELEGRAM_CONTACT_REGISTRATION_DENIED');
   return tx(update,async(c,host,subject)=>{
    await c.query('DELETE FROM tala_integration_v2.telegram_contact_requests WHERE bot_id=$1 AND subject_hash=$2',[botId,subject]);
    return {cancelled:true,accountCreated:false,reply_markup:{remove_keyboard:true}};
   });
  },
  async revoke(update){
   if(update?.message?.text!=='Desvincular mi número'||update.message.contact)deny('TELEGRAM_CONTACT_REGISTRATION_DENIED');
   return tx(update,async(c,host,subject)=>{
    await c.query('DELETE FROM tala_integration_v2.telegram_contact_requests WHERE bot_id=$1 AND subject_hash=$2',[botId,subject]);
    await c.query('INSERT INTO tala_integration_v2.telegram_contact_revocations(bot_id,subject_hash) SELECT bot_id,subject_hash FROM tala_integration_v2.telegram_contact_bindings WHERE bot_id=$1 AND subject_hash=$2 ON CONFLICT DO NOTHING',[botId,subject]);
    const b=(await c.query('SELECT registration_id FROM tala_integration_v2.telegram_contact_bindings WHERE bot_id=$1 AND subject_hash=$2',[botId,subject])).rows[0];
    if(b){const link=(await c.query("SELECT 1 FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1 AND proof_method='native_telegram_projection_lab' AND telegram_registration_id=$1",[b.registration_id])).rowCount;if(link===1)await c.query("INSERT INTO tala_integration_v2.customer_link_revocations(m4_user_id,reason) VALUES($1,'owner_request') ON CONFLICT DO NOTHING",[b.registration_id]);}
    return {revoked:true,authenticated:false,accountCreated:false};
   });
  }
 });
}
