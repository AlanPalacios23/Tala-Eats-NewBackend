import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyMetaSmokeAccount} from '../scripts/whatsapp-smoke-preflight.mjs';
const cfg={wabaId:'12345678901',phoneNumberId:'12345678902',tester:'5212345678901',graphVersion:'v25.0',token:'synthetic'};
test('read-only preflight checks WABA membership and expected test display, never follows remote paging URLs',async()=>{
 let calls=0;
 const transport=async(url,opts)=>{
  calls++;assert.equal(url.origin,'https://graph.facebook.com');assert.equal(opts.redirect,'error');
  assert.equal(opts.method,undefined);
  if(calls===1)return {ok:true,json:async()=>({data:[],paging:{next:'https://untrusted.example/',cursors:{after:'safe'}}})};
  assert.equal(url.searchParams.get('after'),'safe');
  return {ok:true,json:async()=>({data:[{id:cfg.phoneNumberId,display_phone_number:'+1 (555) 173-8225'}]})};
 };
 assert.equal(await verifyMetaSmokeAccount(cfg,'15551738225',transport),true);
 assert.equal(calls,2);
 await assert.rejects(verifyMetaSmokeAccount(cfg,'15550000000',async()=>({ok:true,json:async()=>({data:[{id:cfg.phoneNumberId,display_phone_number:'+1 (555) 173-8225'}]})})),/SMOKE_PHONE_DISPLAY_MISMATCH/);
 await assert.rejects(verifyMetaSmokeAccount(cfg,'15551738225',async()=>({ok:true,json:async()=>({data:[]})})),/SMOKE_PHONE_NOT_IN_WABA/);
});

test('Meta denial exposes only numeric error diagnostics, not provider secrets',async()=>{
 const secret='EAAb_secret_do_not_log';
 await assert.rejects(verifyMetaSmokeAccount(cfg,'15551738225',async()=>({ok:false,status:400,json:async()=>({error:{code:190,error_subcode:463,message:secret}})})),e=>e.message==='SMOKE_META_READ_DENIED_HTTP_400_CODE_190_SUBCODE_463'&&!e.message.includes(secret));
 await assert.rejects(verifyMetaSmokeAccount(cfg,'15551738225',async()=>({ok:false,status:403,json:async()=>({error:{code:'malicious',error_subcode:secret}})})),e=>e.message==='SMOKE_META_READ_DENIED_HTTP_403_CODE_UNKNOWN_SUBCODE_UNKNOWN');
});
