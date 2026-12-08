import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfficialReader,inspectOfficial} from '../scripts/whatsapp-official-preflight.mjs';
const cfg={businessId:'12345678901',appId:'12345678902',testPhoneId:'12345678903',expectedPhone:'525551234567'};
test('official reader only uses fixed Graph GET endpoints and does not follow paging URLs',async()=>{
 let calls=0;
 const read=createOfficialReader({version:'v25.0',token:'synthetic_token_123456789',fetcher:async(u,o)=>{
  assert.equal(u.origin,'https://graph.facebook.com');assert.equal(o.method,undefined);assert.equal(o.redirect,'error');assert.equal(u.searchParams.has('access_token'),false);
  calls++;return {ok:true,json:async()=>calls===1?{data:[{id:'12345678901'}],paging:{next:'https://evil.invalid/',cursors:{after:'page2'}}}:{data:[]}};
 }});
 assert.equal((await read(cfg.businessId,'owned_whatsapp_business_accounts','id')).length,1);assert.equal(calls,2);
 await assert.rejects(read(cfg.businessId,'messages','id'),/OFFICIAL_ENDPOINT_DENIED/);
});
test('exact official number, verified status and app subscription required; test ID excluded',async()=>{
 const phones=[{id:cfg.testPhoneId,display_phone_number:'+52 555 123 4567',code_verification_status:'VERIFIED'},{id:'12345678905',display_phone_number:'+52 555 123 4567',code_verification_status:'VERIFIED'}];
 const read=async(_,edge)=>edge==='owned_whatsapp_business_accounts'?[{id:'12345678904'}]:edge==='phone_numbers'?phones:[{whatsapp_business_api_data:{id:cfg.appId}}];
 const r=await inspectOfficial({...cfg,read});assert.equal(r.ready,true);assert.equal(r.target.phoneId,'12345678905');assert.equal(r.productionRuntimeReady,false);
 phones.push({...phones[1],id:'12345678906'});assert.equal((await inspectOfficial({...cfg,read})).reason,'AMBIGUOUS_NUMBER');
});
