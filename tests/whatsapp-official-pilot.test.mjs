import test from 'node:test';
import assert from 'node:assert/strict';
import {readPilotConfig,verifyOfficialPilot,OFFICIAL_APPROVAL,TEST_APPROVAL} from '../scripts/whatsapp-official-pilot.mjs';
import {createMetaTestTransport} from '../src/modules/whatsapp/meta-transport.ts';
const env={TALA_WHATSAPP_SMOKE_APPROVAL:OFFICIAL_APPROVAL,TALA_WHATSAPP_SMOKE_UNTIL:new Date(Date.now()+3600000).toISOString(),META_WABA_ID:'12345678901',META_PHONE_NUMBER_ID:'12345678902',META_GRAPH_VERSION:'v25.0',META_ACCESS_TOKEN:'synthetic_token_123456789',META_APP_SECRET:'a'.repeat(32),META_VERIFY_TOKEN:'b'.repeat(32),META_TEST_RECIPIENT:'5215551112222',META_TEST_DISPLAY_PHONE:'525553334444',TALA_OFFICIAL_TEST_PHONE_ID:'12345678903',TALA_OFFICIAL_TEST_WABA_ID:'12345678904',TALA_META_APP_ID:'12345678905'};
test('official admission requires separate WABA, phone and tester, explicit approval',()=>{
 assert.equal(readPilotConfig(env).mode,'official-private-pilot');
 assert.throws(()=>readPilotConfig({...env,META_PHONE_NUMBER_ID:env.TALA_OFFICIAL_TEST_PHONE_ID}),/OFFICIAL_PILOT_TARGET_DENIED/);
 assert.throws(()=>readPilotConfig({...env,META_WABA_ID:env.TALA_OFFICIAL_TEST_WABA_ID}),/OFFICIAL_PILOT_TARGET_DENIED/);
 assert.throws(()=>readPilotConfig({...env,META_TEST_DISPLAY_PHONE:'525551112222'}),/OFFICIAL_PILOT_TARGET_DENIED/);
 assert.equal(readPilotConfig({...env,TALA_WHATSAPP_SMOKE_APPROVAL:TEST_APPROVAL}).mode,'test-number');
});
test('official checks actual number verification, WABA membership and app subscription',async()=>{
 const cfg=readPilotConfig(env);let subscribed=true;
 const fetcher=async u=>new Response(JSON.stringify({data:u.pathname.endsWith('/phone_numbers')?[{id:cfg.phoneNumberId,display_phone_number:'+52 555 333 4444',code_verification_status:'VERIFIED',verified_name:'DEMO'}]:subscribed?[{whatsapp_business_api_data:{id:env.TALA_META_APP_ID}}]:[]}));
 assert.equal(await verifyOfficialPilot(cfg,env,fetcher),true);
 subscribed=false;await assert.rejects(verifyOfficialPilot(cfg,env,fetcher),/OFFICIAL_PILOT_NOT_VERIFIED/);
});
test('official transport remains explicitly gated and exact-recipient only',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_SMOKE_APPROVAL'],old=keys.map(k=>process.env[k]);const cfg=readPilotConfig(env);
 try{
 keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false',OFFICIAL_APPROVAL][i]);
 const options={phoneNumberId:cfg.phoneNumberId,graphVersion:cfg.graphVersion,recipient:cfg.tester,token:cfg.token,expiresAt:cfg.expiresAt};
 assert.throws(()=>createMetaTestTransport(options),/META_TEST_TRANSPORT_DENIED/);
 const send=createMetaTestTransport({...options,mode:'official-private-pilot'},async()=>new Response(JSON.stringify({messages:[{id:'wamid.synthetic'}]})));
 const req={url:'https://graph.facebook.com/v25.0/'+cfg.phoneNumberId+'/messages',method:'POST',body:{messaging_product:'whatsapp',type:'text',to:'5210000000000'}};
 await assert.rejects(send(req),/META_TEST_REQUEST_DENIED/);
 assert.equal((await send({...req,body:{...req.body,to:cfg.tester}})).providerId,'wamid.synthetic');
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});
