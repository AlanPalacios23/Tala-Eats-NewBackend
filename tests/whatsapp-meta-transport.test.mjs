import test from 'node:test';
import assert from 'node:assert/strict';
import {createMetaTestTransport} from '../src/modules/whatsapp/meta-transport.ts';
import {graphMessageRequest} from '../src/modules/whatsapp/replies.ts';
test('canonical bot transport requires explicit test admission and exact recipient/endpoint',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_SMOKE_APPROVAL'],old=keys.map(k=>process.env[k]);
 const cfg={phoneNumberId:'12345678902',graphVersion:'v25.0',recipient:'5212345678901',token:'synthetic_token_123456789',expiresAt:Date.now()+60000};
 let calls=0;
 const send=async(url,options)=>{calls++;assert.equal(url,'https://graph.facebook.com/v25.0/12345678902/messages');assert.equal(options.redirect,'error');assert.equal(JSON.parse(options.body).to,'52'+cfg.recipient.slice(3));return {ok:true,json:async()=>({messages:[{id:'wamid.synthetic'}]})};};
 try{
  delete process.env.TALA_WHATSAPP_SMOKE_APPROVAL;
  assert.throws(()=>createMetaTestTransport(cfg,send));
  keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE'][i]);
  const transport=createMetaTestTransport(cfg,send);
  const request=graphMessageRequest(cfg.phoneNumberId,cfg.graphVersion,cfg.recipient,{type:'text',body:'Hola'});
  assert.deepEqual(await transport(request),{providerId:'wamid.synthetic'});
  await assert.rejects(transport({...request,url:'https://example.invalid'}));
  await assert.rejects(transport({...request,body:{...request.body,to:'5212345678902'}}));
  await assert.rejects(transport({...request,body:{...request.body,to:'52'+cfg.recipient.slice(3)}}));
  assert.equal(calls,1);
  delete process.env.TALA_WHATSAPP_SMOKE_APPROVAL;
  await assert.rejects(transport(request));assert.equal(calls,1);
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});

test('test transport maps only the admitted Mexican wa_id and reports numeric provider rejection',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_SMOKE_APPROVAL'],old=keys.map(k=>process.env[k]);
 try{
  keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE'][i]);
  for(const [recipient,expected] of [['5215551234567','525551234567'],['525551234567','525551234567'],['14155551234','14155551234']]){
   const seen=[],cfg={phoneNumberId:'12345678902',graphVersion:'v25.0',recipient,token:'synthetic_token_123456789',expiresAt:Date.now()+60000,diagnostic:e=>seen.push(e)};
   const transport=createMetaTestTransport(cfg,async(url,options)=>{assert.equal(JSON.parse(options.body).to,expected);return {ok:false,status:400,json:async()=>({error:{code:131030,message:'private data'}})};});
   await assert.rejects(transport(graphMessageRequest(cfg.phoneNumberId,cfg.graphVersion,recipient,{type:'text',body:'Hola'})),/META_TEST_SEND_UNVERIFIED/);
   assert.deepEqual(seen,['META_SEND_HTTP_400_CODE_131030_SUBCODE_UNKNOWN']);
  }
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});
