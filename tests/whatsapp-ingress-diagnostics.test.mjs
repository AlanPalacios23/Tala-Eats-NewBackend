import test from 'node:test';
import assert from 'node:assert/strict';
import {parseInbound} from '../src/modules/whatsapp/webhook.ts';
test('ingress diagnostics classify signed event payloads without admitting alternate senders or revealing data',()=>{
 const seen=[],cfg={wabaId:'12345678901',phoneNumberId:'12345678902',allowedSenders:['521234567890'],diagnostic:e=>seen.push(e)};
 const p={object:'whatsapp_business_account',entry:[{id:cfg.wabaId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:cfg.phoneNumberId},messages:[{id:'wamid.synthetic',timestamp:'1796660000',type:'text',from:'5211234567890',text:{body:'private body'}}]}}]}]};
 const parse=()=>parseInbound(Buffer.from(JSON.stringify(p)),cfg);
 assert.deepEqual(parse(),[]);
 assert.deepEqual(seen.splice(0),['SENDER_MX_PREFIX_VARIANT']);
 p.entry[0].changes[0].value.messages[0].from='521234567890';
 assert.equal(parse().length,1);
 assert.deepEqual(seen.splice(0),['INBOUND_ACCEPTED']);
 p.entry[0].changes[0].value.messages[0].from='525555555555';
 assert.deepEqual(parse(),[]);
 assert.deepEqual(seen.splice(0),['SENDER_NOT_ALLOWED']);
 p.entry[0].id='12345678903';
 assert.throws(parse);
 assert.deepEqual(seen.splice(0),['WABA_MISMATCH']);
});
