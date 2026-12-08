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
