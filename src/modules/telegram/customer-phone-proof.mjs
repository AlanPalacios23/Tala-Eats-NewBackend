/** P0.1: native Telegram contact evidence, NOT account creation or SMS proof.
 * Host-only helper. Never pass arbitrary HTTP/client JSON as a trusted update.
 * Private polling only; an explicit scoped tester approval is required for non-fictional contacts.
 * The future M4/M11 adapter must atomically consume the pending request,
 * bind the immutable account, and enforce unique phone/subject constraints.
 */
import {createHmac} from 'node:crypto';
const TTL=300000;
export const PRIVATE_OWN_CONTACT_APPROVAL='I_APPROVE_PRIVATE_TESTER_OWN_CONTACT_HMAC_ONLY';
export const PRIVATE_OWN_CONTACT_NOTICE='Para vincular tu cuenta de prueba, puedes compartir voluntariamente tu propio número mediante el botón. Esta es una excepción limitada al piloto privado: conservamos una huella seudonimizada (HMAC) y la evidencia de vinculación en el laboratorio, no el número en claro. No es una verificación por SMS ni activa compras reales. Puedes cancelar o desvincular tu número; la eliminación definitiva requiere el procedimiento de privacidad.';
export function privateOwnContactEnabled(env){
 const approval=env.TALA_TELEGRAM_PRIVATE_REAL_CONTACT_APPROVAL;
 if(approval===undefined)return false;
 if(approval!==PRIVATE_OWN_CONTACT_APPROVAL||env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_PRIVATE_OWN_CONTACT_DISABLED');
 return true;
}
export function enforceContactScope(raw,privateOwnContact=false){
 const phone=canonicalTelegramPhone(raw);
 if(privateOwnContact!==true&&!/^\+1[2-9]\d{2}55501\d{2}$/.test(phone))throw Error('TELEGRAM_CONTACT_SYNTHETIC_ONLY');
}
export function isTypedPhone(raw){return typeof raw==='string'&&/^\+?[0-9][0-9 ()-]{7,39}$/.test(raw.trim())&&raw.replace(/\D/g,'').length>=8;}

const positive=n=>Number.isSafeInteger(n)&&n>0;
const revision=v=>typeof v==='string'&&/^[1-9]\d{0,18}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function deny(){throw Error('TELEGRAM_CUSTOMER_CONTACT_DENIED');}
function checkConsent(c,now){
 if(c?.role!=='customer'||c.accepted!==true||typeof c.version!=='string'||!/^[a-zA-Z0-9_.:-]{1,96}$/.test(c.version)||!revision(c.revision)||!positive(c.acceptedAt)||c.acceptedAt>now||!digest(c.termsHash)||!digest(c.privacyHash))deny();
}
function checkHost(c,now){
 if(!positive(now)||!positive(c?.botId)||!positive(c?.userId)||!(c.allowed instanceof Set)||!c.allowed.has(String(c.userId))||!Buffer.isBuffer(c.phoneKey)||c.phoneKey.length!==32)deny();
 checkConsent(c.consent,now);
}
function sameConsent(p,c){return p.version===c.version&&p.revision===c.revision&&p.acceptedAt===c.acceptedAt&&p.termsHash===c.termsHash&&p.privacyHash===c.privacyHash;}
/** No country guessing or legacy mobile-prefix rewrites. Accept canonical
 * international number as supplied by Telegram, with optional leading +.
 * This is syntax normalization, not proof of assignment or carrier validity.
 */
export function canonicalTelegramPhone(raw){
 if(typeof raw!=='string'||raw.length>40||!/^\+?[0-9][0-9 ()-]*$/.test(raw))deny();
 const digits=raw.replace(/[+ ()-]/g,'');
 if(!/^[1-9]\d{7,14}$/.test(digits))deny();
 return '+'+digits;
}
const hash=(key,domain,value)=>createHmac('sha256',key).update(domain+'\0'+value).digest('hex');
/** Only after current customer consent from the trusted server. Store the
 * intent before sending the prompt; never serialize it into callback data.
 */
export function createCustomerContactRequest(host,now=Date.now()){
 checkHost(host,now);
 const intent=Object.freeze({botId:host.botId,userId:host.userId,issuedAt:now,expiresAt:now+TTL,consent:Object.freeze({...host.consent})});
 return {intent,prompt:{text:'Para vincular tu cuenta, comparte tu propio número de teléfono desde el botón. Puedes cancelar si no deseas compartirlo.',reply_markup:{keyboard:[[{text:'Compartir mi número',request_contact:true}],[{text:'Cancelar registro'}]],resize_keyboard:true,one_time_keyboard:true}}};
}
/** Evidence only; no raw phone, names, vCard, or user ID in the result.
 * The pending intent and current consent must come from trusted storage.
 * contact.user_id is optional in Telegram but required for this flow.
 */
export function proveCustomerContact(update,host,intent,now=Date.now()){
 checkHost(host,now);
 if(!intent||intent.botId!==host.botId||intent.userId!==host.userId||!positive(intent.issuedAt)||intent.issuedAt>now||intent.expiresAt!==intent.issuedAt+TTL||now>=intent.expiresAt||!intent.consent||!sameConsent(intent.consent,host.consent))deny();
 const m=update?.message,f=m?.from,c=m?.contact;
 if(!Number.isSafeInteger(update?.update_id)||update.update_id<0||update.callback_query||!m||m.chat?.type!=='private'||m.chat.id!==host.userId||f?.id!==host.userId||f.is_bot!==false||c?.user_id!==host.userId||!positive(m.date)||m.date*1000<Math.floor(intent.issuedAt/1000)*1000||m.date*1000>now+15000||m.forward_origin||m.forward_date||m.forward_from||m.forward_from_chat||m.is_automatic_forward||m.via_bot||m.sender_chat||m.business_connection_id||m.text!==undefined)deny();
 const phone=canonicalTelegramPhone(c.phone_number);
 return Object.freeze({botId:host.botId,subjectHash:hash(host.phoneKey,'tala.customer.telegram.v1',host.botId+':'+host.userId),phoneHash:hash(host.phoneKey,'tala.customer.phone.v1',phone),updateId:update.update_id,observedAt:m.date*1000,consentRevision:host.consent.revision,proofKind:'telegram_self_contact',smsVerified:false});
}
/** Pure decision for the future unique-key transaction. Never use phone as
 * sole login credential. Caller must read both unique keys under locking.
 * A collision or change requires separately authenticated recovery.
 */
export function decideCustomerContactBinding(proof,bySubject,byPhone){
 if(!digest(proof?.subjectHash)||!digest(proof?.phoneHash)||proof.proofKind!=='telegram_self_contact')deny();
 if(!bySubject&&!byPhone)return 'new_binding';
 if(bySubject&&byPhone&&bySubject.accountId===byPhone.accountId&&bySubject.subjectHash===proof.subjectHash&&bySubject.phoneHash===proof.phoneHash&&byPhone.subjectHash===proof.subjectHash&&byPhone.phoneHash===proof.phoneHash&&bySubject.revoked!==true&&byPhone.revoked!==true)return 'same_binding';
 return 'recovery_required';
}
