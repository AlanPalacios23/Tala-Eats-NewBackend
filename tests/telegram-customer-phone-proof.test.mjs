import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalTelegramPhone,createCustomerContactRequest,proveCustomerContact,decideCustomerContactBinding,privateOwnContactEnabled,enforceContactScope,PRIVATE_OWN_CONTACT_APPROVAL,isTypedPhone} from '../src/modules/telegram/customer-phone-proof.mjs';
const now=1_800_000_000_000;
const host={botId:12345,userId:101,allowed:new Set(['101','102']),phoneKey:Buffer.alloc(32,7),consent:{role:'customer',accepted:true,version:'synthetic-v1',revision:'7',acceptedAt:now-1000,termsHash:'a'.repeat(64),privacyHash:'b'.repeat(64)}};
const phone='+12025550123'; // reserved fictional NANP 555-01xx
const update={update_id:123,message:{date:now/1000,chat:{id:101,type:'private'},from:{id:101,is_bot:false},contact:{user_id:101,phone_number:phone,first_name:'Synthetic',vcard:'not retained'}}};
const request=()=>createCustomerContactRequest(host,now);
const denied=fn=>assert.throws(fn,/TELEGRAM_CUSTOMER_CONTACT_DENIED/);
test('customer native contact request requires current consent and allowlist, never asks for typed phone',()=>{
 const {intent,prompt}=request();
 assert.equal(prompt.reply_markup.keyboard[0][0].request_contact,true);
 assert.equal(intent.expiresAt-now,300000);
 denied(()=>createCustomerContactRequest({...host,consent:{...host.consent,accepted:false}},now));
 denied(()=>createCustomerContactRequest({...host,consent:{...host.consent,role:'driver'}},now));
 denied(()=>createCustomerContactRequest({...host,allowed:new Set()},now));
});
test('own contact yields only scoped HMAC evidence, never SMS claim or raw contact',()=>{
 const p=proveCustomerContact(update,host,request().intent,now+500);
 assert.match(p.phoneHash,/^[a-f0-9]{64}$/);assert.match(p.subjectHash,/^[a-f0-9]{64}$/);
 assert.equal(p.proofKind,'telegram_self_contact');assert.equal(p.smsVerified,false);
 assert.doesNotMatch(JSON.stringify(p),/12025550123|Synthetic|vcard|phone_number/);
 assert.equal(proveCustomerContact({...update,message:{...update.message,contact:{...update.message.contact,phone_number:'1 (202) 555-0123'}}},host,request().intent,now+500).phoneHash,p.phoneHash);
 assert.notEqual(proveCustomerContact(update,{...host,phoneKey:Buffer.alloc(32,8)},request().intent,now+500).phoneHash,p.phoneHash);
});
test('reject contacts of third parties, anonymous contacts, forwarding, text and nonprivate updates',()=>{
 for(const patch of [{contact:{...update.message.contact,user_id:102}},{contact:{phone_number:phone}},{chat:{id:101,type:'group'}},{chat:{id:102,type:'private'}},{from:{id:102,is_bot:false}},{from:{id:101,is_bot:true}},{forward_origin:{type:'user'}},{text:phone},{via_bot:{id:22}},{date:now/1000-2}]){
  denied(()=>proveCustomerContact({...update,message:{...update.message,...patch}},host,request().intent,now+500));
 }
 denied(()=>proveCustomerContact({update_id:1,callback_query:{},message:update.message},host,request().intent,now+500));
});
test('request cannot cross identity, expiry, or changed consent',()=>{
 const {intent}=request();
 denied(()=>proveCustomerContact(update,host,null,now+500));
 denied(()=>proveCustomerContact(update,host,intent,now+300000));
 denied(()=>proveCustomerContact(update,host,{...intent,botId:999},now+500));
 denied(()=>proveCustomerContact(update,host,{...intent,userId:102},now+500));
 denied(()=>proveCustomerContact(update,{...host,consent:{...host.consent,revision:'8'}},intent,now+500));
 denied(()=>proveCustomerContact(update,{...host,consent:{...host.consent,privacyHash:'c'.repeat(64)}},intent,now+500));
});
test('canonical phone syntax avoids guessing local countries and malformed inputs',()=>{
 assert.equal(canonicalTelegramPhone('1 (202) 555-0123'),phone);
 for(const x of ['02025550123','+','1234567','+1234567890123456','+1+2025550123','+12025550123\n','+12025550123 ext 1',null,123456789])denied(()=>canonicalTelegramPhone(x));
});
test('phone collision, change, revoked and partial links never merge or authenticate an account',()=>{
 const p=proveCustomerContact(update,host,request().intent,now+500);
 const row={accountId:'account-a',subjectHash:p.subjectHash,phoneHash:p.phoneHash,revoked:false};
 assert.equal(decideCustomerContactBinding(p,null,null),'new_binding');
 assert.equal(decideCustomerContactBinding(p,row,row),'same_binding');
 assert.equal(decideCustomerContactBinding(p,null,row),'recovery_required');
 assert.equal(decideCustomerContactBinding(p,row,null),'recovery_required');
 assert.equal(decideCustomerContactBinding(p,row,{...row,accountId:'account-b'}),'recovery_required');
 assert.equal(decideCustomerContactBinding(p,row,{...row,revoked:true}),'recovery_required');
 assert.equal(decideCustomerContactBinding(p,{...row,phoneHash:'f'.repeat(64)},row),'recovery_required');
});

test('private own-contact mode is opt-in, TEST-only and still requires own-contact evidence',()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 assert.equal(privateOwnContactEnabled(env),false);
 const enabled={...env,TALA_TELEGRAM_PRIVATE_REAL_CONTACT_APPROVAL:PRIVATE_OWN_CONTACT_APPROVAL};
 assert.equal(privateOwnContactEnabled(enabled),true);
 for(const [k,v] of Object.entries(env))assert.throws(()=>privateOwnContactEnabled({...enabled,[k]:v==='false'?'true':'production'}),/TELEGRAM_PRIVATE_OWN_CONTACT_DISABLED/);
 assert.throws(()=>privateOwnContactEnabled({...enabled,TALA_TELEGRAM_PRIVATE_REAL_CONTACT_APPROVAL:'yes'}));
 const nonFixture='+10000000000'; // deliberately unassigned NANP area code; syntax fixture only
 assert.throws(()=>enforceContactScope(nonFixture),/TELEGRAM_CONTACT_SYNTHETIC_ONLY/);
 assert.doesNotThrow(()=>enforceContactScope(phone));
 assert.doesNotThrow(()=>enforceContactScope(nonFixture,true));
 const own={...update,message:{...update.message,contact:{...update.message.contact,phone_number:nonFixture}}};
 const p=proveCustomerContact(own,host,request().intent,now+500);
 assert.match(p.phoneHash,/^[a-f0-9]{64}$/);
 assert.equal(p.smsVerified,false);
 assert.ok(!JSON.stringify(p).includes(nonFixture));
 assert.throws(()=>proveCustomerContact({...own,message:{...own.message,contact:{...own.message.contact,user_id:102}}},host,request().intent,now+500));
 assert.equal(isTypedPhone(nonFixture),true);
 assert.equal(isTypedPhone('1234'),false);
 assert.equal(isTypedPhone('quiero tacos'),false);
});
