import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {createHmac} from 'node:crypto';
import {readSmokeConfig,initSmokeDb,acceptSmokeBatch,sendSmokeOne,smokeHandler} from '../scripts/whatsapp-real-smoke.mjs';
const cfg={wabaId:'12345678901',phoneNumberId:'12345678902',graphVersion:'v25.0',token:'synthetic_token_123456789',appSecret:'a'.repeat(32),verifyToken:'b'.repeat(32),tester:'5212345678901',expiresAt:Date.now()+3600000,port:18287};
test('smoke rejects default config',()=>assert.throws(()=>readSmokeConfig({}),/SMOKE_CONFIG_DENIED/));
test('smoke queues only allowlisted user, dedupes and sends to Graph via injected fake transport',async()=>{
 const db=new DatabaseSync(':memory:');initSmokeDb(db);
 const m={sender:cfg.tester,providerId:'wamid.demo',timestamp:String(Math.floor(Date.now()/1000)),text:'hola'};
 try{
  acceptSmokeBatch(db,cfg,[m,m,{...m,sender:'5211111111111',providerId:'wamid.other'}]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM inbox').get().n,1);
  let called=0;
  const transport=async(url,opts)=>{called++;assert.equal(url,'https://graph.facebook.com/v25.0/12345678902/messages');assert.equal(opts.redirect,'error');assert.equal(JSON.parse(opts.body).to,cfg.tester);return {ok:true,json:async()=>({messages:[{id:'wamid.test'}]})};};
  assert.equal(await sendSmokeOne(db,cfg,transport),'accepted');assert.equal(await sendSmokeOne(db,cfg,transport),'empty');assert.equal(called,1);
  acceptSmokeBatch(db,cfg,[{...m,providerId:'wamid.next',kind:'button',text:'food.nav_driver'}]);
  assert.equal(await sendSmokeOne(db,cfg,async()=>{throw Error('timeout');}),'uncertain');assert.equal(await sendSmokeOne(db,cfg,transport),'empty');
 }finally{db.close();}
});

test('smoke HTTP handshake, signed delivery, status-only and unauthorized rejection',async()=>{
 const db=new DatabaseSync(':memory:');initSmokeDb(db);
 const server=createServer(smokeHandler(db,cfg));
 try{
  await new Promise((ok,bad)=>server.listen(0,'127.0.0.1',ok).once('error',bad));
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/webhooks/whatsapp';
  assert.equal(await (await fetch(url+'?hub.mode=subscribe&hub.verify_token='+cfg.verifyToken+'&hub.challenge=42')).text(),'42');
  assert.equal((await fetch(url+'?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42')).status,403);
  const payload={object:'whatsapp_business_account',entry:[{id:cfg.wabaId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:cfg.phoneNumberId},messages:[{from:cfg.tester,id:'wamid.smoke',timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'hola'}}]}}]}]};
  const raw=JSON.stringify(payload);
  const send=(body,sig)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':sig},body});
  const sign=body=>'sha256='+createHmac('sha256',cfg.appSecret).update(body).digest('hex');
  assert.equal((await send(raw,'sha256='+'0'.repeat(64))).status,403);
  assert.equal((await send(raw,sign(raw))).status,200);
  assert.equal((await send(raw,sign(raw))).status,200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM inbox').get().n,1);
  delete payload.entry[0].changes[0].value.messages;
  payload.entry[0].changes[0].value.statuses=[{status:'delivered'}];
  const status=JSON.stringify(payload);
  assert.equal((await send(status,sign(status))).status,200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM inbox').get().n,1);
  initSmokeDb(db);
  assert.equal(await sendSmokeOne(db,cfg),'empty');
 }finally{await new Promise(ok=>server.close(ok));db.close();}
});
