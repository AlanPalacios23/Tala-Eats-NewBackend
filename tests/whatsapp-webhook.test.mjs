import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import pg from 'pg';
import {buildReplyPayload,chooseLabReply,graphMessageRequest,serviceWindowOpen} from '../src/modules/whatsapp/replies.ts';
import {persistInbound} from '../src/modules/whatsapp/inbox.ts';
import {enqueueLabReplies,sendOneLabReply,quarantineStaleLabSends} from '../src/modules/whatsapp/outbox.ts';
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
  await pool.query('DELETE FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash]);
 }finally{
  await new Promise(resolve=>server.close(resolve));await pool.end();
  for(const [key,value] of [['NODE_ENV',prev.node],['CORE_V2_INTEGRATION_RUNTIME',prev.runtime],['CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED',prev.public]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});

test('M12 reply payloads validate buttons, destination and Graph endpoint',()=>{
 const reply=chooseLabReply({text:'hola'});
 const request=graphMessageRequest(cfg.phoneNumberId,'v25.0',cfg.allowedSenders[0],reply);
 assert.equal(request.url,'https://graph.facebook.com/v25.0/'+cfg.phoneNumberId+'/messages');
 assert.equal(request.body.type,'interactive');
 assert.equal(request.body.interactive.action.buttons.length,3);
 assert.throws(()=>buildReplyPayload('https://invalid',reply));
 assert.throws(()=>buildReplyPayload(cfg.allowedSenders[0],{...reply,buttons:[...reply.buttons,reply.buttons[0]]}));
 const text=chooseLabReply({text:'food.orders',kind:'button'});
 assert.equal(text.type,'text');assert.match(text.body,/identidad/);
 const p=payload();const m=p.entry[0].changes[0].value.messages[0];
 m.type='interactive';m.interactive={type:'button_reply',button_reply:{id:'food.orders',title:'Mis pedidos'}};
 assert.equal(parseInbound(raw(p),cfg)[0].kind,'button');
});
test('M12 service window rejects future, invalid and expired timestamps',()=>{
 const now=1796660000000;
 assert.equal(serviceWindowOpen('1796660000',now),true);
 assert.equal(serviceWindowOpen(String(now/1000-86399),now),true);
 assert.equal(serviceWindowOpen(String(now/1000-86400),now),false);
 assert.equal(serviceWindowOpen('1796660001',now),false);
 assert.equal(serviceWindowOpen('bad',now),false);
});
test('M12 durable reply queue claims once, quarantines uncertainty and expires old messages',{skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const config={...cfg,pool,graphVersion:'v25.0'};
 const m=(age=0)=>({providerId:'wamid.'+randomUUID().replaceAll('-',''),sender:cfg.allowedSenders[0],timestamp:String(Math.floor(Date.now()/1000)-age),text:'hola'});
 const calls=[];
 const transport=async req=>{calls.push(req);return {providerId:'wamid.'+randomUUID().replaceAll('-','')}};
 try{
  const first=m();await persistInbound(config,[first,first]);
  assert.equal(await enqueueLabReplies(config),1);
  assert.equal(await enqueueLabReplies(config),0);
  const results=await Promise.all(Array.from({length:8},()=>sendOneLabReply(config,transport)));
  assert.equal(results.filter(x=>x==='accepted').length,1);assert.equal(calls.length,1);
  assert.equal(calls[0].body.to,first.sender);
  await persistInbound(config,[m()]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,async()=>{throw Error('simulated timeout')}),'uncertain');
  assert.equal(await sendOneLabReply(config,transport),'empty');assert.equal(calls.length,1);
  await persistInbound(config,[m(86401)]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'expired');assert.equal(calls.length,1);
  const crash=m();await persistInbound(config,[crash]);await enqueueLabReplies(config);
  await pool.query("UPDATE tala_whatsapp_v2.outbox SET state='sending',claim_id=gen_random_uuid(),claimed_at=clock_timestamp()-interval '6 minutes' WHERE state='queued'");
  assert.equal(await quarantineStaleLabSends(config),1);
  assert.equal(await sendOneLabReply(config,transport),'empty');
  const counts=await pool.query('SELECT state,count(*)::int AS n FROM tala_whatsapp_v2.outbox GROUP BY state ORDER BY state');
  assert.deepEqual(counts.rows,[{state:'accepted',n:1},{state:'expired',n:1},{state:'uncertain',n:2}]);
 }finally{
  await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});
 }
});
