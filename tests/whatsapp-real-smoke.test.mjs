import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readSmokeConfig,initSmokeDb,acceptSmokeBatch,sendSmokeOne} from '../scripts/whatsapp-real-smoke.mjs';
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
