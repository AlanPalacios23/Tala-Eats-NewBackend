import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import pg from 'pg';
import {WHATSAPP_PATH,signatureValid,parseInbound,createWhatsAppLabHandler} from '../src/modules/whatsapp/webhook.ts';
const cfg={appSecret:randomBytes(32).toString('hex'),verifyToken:randomBytes(32).toString('hex'),
 wabaId:'12345678901',phoneNumberId:'12345678902',allowedSenders:['5212345678901'],inboxKey:randomBytes(32)};
const payload=(id='wamid.'+randomUUID().replaceAll('-',''),text='Hola, quiero ordenar')=>({
 object:'whatsapp_business_account',entry:[{id:cfg.wabaId,changes:[{field:'messages',
 value:{messaging_product:'whatsapp',metadata:{phone_number_id:cfg.phoneNumberId},
 messages:[{id,from:cfg.allowedSenders[0],timestamp:'1796660000',type:'text',text:{body:text}}]}}]}]});
const raw=x=>Buffer.from(JSON.stringify(x));
const sig=x=>'sha256='+createHmac('sha256',cfg.appSecret).update(x).digest('hex');
test('M12 raw HMAC rejects tampering, malformed and missing signatures',()=>{
 const b=raw(payload());assert.equal(signatureValid(b,sig(b),cfg.appSecret),true);
 assert.equal(signatureValid(Buffer.concat([b,Buffer.from(' ')]),sig(b),cfg.appSecret),false);
 assert.equal(signatureValid(b,undefined,cfg.appSecret),false);
 assert.equal(signatureValid(b,'sha256=00',cfg.appSecret),false);
});
test('M12 strict WABA / phone scope and sender allowlist; no status as text',()=>{
 const p=payload();assert.equal(parseInbound(raw(p),cfg).length,1);
 p.entry[0].id='999999999';assert.throws(()=>parseInbound(raw(p),cfg));p.entry[0].id=cfg.wabaId;
 const v=p.entry[0].changes[0].value;v.metadata.phone_number_id='999999999';
 assert.throws(()=>parseInbound(raw(p),cfg));v.metadata.phone_number_id=cfg.phoneNumberId;
 v.messages[0].from='5211111111111';assert.deepEqual(parseInbound(raw(p),cfg),[]);
 delete v.messages;v.statuses=[{status:'delivered'}];assert.deepEqual(parseInbound(raw(p),cfg),[]);
 assert.throws(()=>parseInbound(Buffer.from('{'),cfg));
});
test('M12 refuses unsafe runtime without mounting public webhook',()=>{
 const previous=process.env.NODE_ENV;process.env.NODE_ENV='production';
 try{assert.throws(()=>createWhatsAppLabHandler({...cfg,pool:{}}),/M12_LAB_CONFIG_DENIED/);}
 finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});
const url=process.env.PG_CI_URL??'';
const enabled=/\/tala_core_v2_test$/.test(url);
test('M12 loopback handshake, durable encrypted inbox, parallel duplicates and conflict', {skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const prev={node:process.env.NODE_ENV,runtime:process.env.CORE_V2_INTEGRATION_RUNTIME,public:process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED};
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const server=createServer(createWhatsAppLabHandler({...cfg,pool}));
 try{
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const endpoint='http://127.0.0.1:'+server.address().port+WHATSAPP_PATH;
  const query='?hub.mode=subscribe&hub.challenge=123456&hub.verify_token=';
  assert.equal(await (await fetch(endpoint+query+cfg.verifyToken)).text(),'123456');
  assert.equal((await fetch(endpoint+query+'wrong')).status,403);
  const p=payload(),b=raw(p),post=(bytes,signature)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':signature},body:bytes});
  assert.equal((await post(b,'sha256='+'0'.repeat(64))).status,403);
  const responses=await Promise.all(Array.from({length:12},()=>post(b,sig(b))));
  assert.ok(responses.every(x=>x.status===200));
  const provider=p.entry[0].changes[0].value.messages[0].id;
  const hash=createHmac('sha256',cfg.inboxKey).update('m12/id/v1\0'+provider).digest('hex');
  const rows=await pool.query('SELECT encrypted_payload FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash]);
  assert.equal(rows.rowCount,1);
  assert.equal(rows.rows[0].encrypted_payload.includes(Buffer.from(cfg.allowedSenders[0])),false);
  assert.equal(rows.rows[0].encrypted_payload.includes(Buffer.from('Hola, quiero ordenar')),false);
  const changed=raw(payload(provider,'Cambio de contenido'));
  assert.equal((await post(changed,sig(changed))).status,503);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash])).rows[0].n,1);
 }finally{
  await new Promise(resolve=>server.close(resolve));await pool.end();
  for(const [key,value] of [['NODE_ENV',prev.node],['CORE_V2_INTEGRATION_RUNTIME',prev.runtime],['CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED',prev.public]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});
