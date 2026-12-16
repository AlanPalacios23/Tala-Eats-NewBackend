import test from 'node:test';
import assert from 'node:assert/strict';
import {randomInt} from 'node:crypto';
import {openTelegramPostgresState} from '../adapters/telegram-pg-state.mjs';
const url=process.env.INTEGRATION_CI_URL;
test('Telegram PostgreSQL private state: restart, duplicate prevention, isolation and single writer',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-test-token',allowed:new Set(['123456789','987654321'])};
 await assert.rejects(openTelegramPostgresState({...env,TALA_TELEGRAM_STATE_APPROVAL:''},cfg),/LAB_ONLY/);
 let state=await openTelegramPostgresState(env,cfg);
 try{
  await assert.rejects(openTelegramPostgresState(env,cfg),/STATE_BUSY/);
  const s={role:'customer',food:{food:'tacos',without:'cebolla'},rawText:'not persisted'};
  assert.equal(await state.commit(123456789,1,s),true);
  assert.equal(await state.commit(123456789,1,{}),false);
  assert.equal(state.get(123456789).food.without,'cebolla');
  assert.deepEqual(state.get(987654321),{});
  assert.throws(()=>state.get(99),/UNAUTHORIZED/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.seen(123456789,1),true);
  assert.equal(state.get(123456789).food.food,'tacos');
  assert.equal(state.get(123456789).rawText,undefined);
 }finally{await state.close();}
});

import pg from 'pg';
import {POLICY_MANIFEST} from '../../../src/modules/telegram/onboarding.mjs';
test('Telegram PostgreSQL: explicit consent audit is atomic, versioned, append-only and restart safe',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 let now=Date.now();const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-audit-token',allowed:new Set(['123456789','987654321']),clock:()=>now};
 const pool=new pg.Pool({connectionString:url,max:1});
 let state=await openTelegramPostgresState(env,cfg);
 const records=async()=> (await pool.query('SELECT kind,policy_version,terms_hash,privacy_hash,subject_hash,state_revision FROM tala_integration_v2.telegram_demo_consent_events WHERE bot_id=$1::bigint ORDER BY state_revision',[cfg.botId])).rows;
 try{
  const consent={version:POLICY_MANIFEST.version,acceptedAt:now};
  assert.equal(await state.commit(123456789,1,{onboarding:consent}),true);
  assert.equal(await state.commit(123456789,1,{onboarding:consent}),false);
  await state.commit(123456789,2,{onboarding:{...consent,role:'customer'}});
  const first=await records();assert.equal(first.length,1);
  assert.equal(first[0].kind,'accepted');assert.equal(first[0].terms_hash,POLICY_MANIFEST.termsHash);assert.equal(first[0].privacy_hash,POLICY_MANIFEST.privacyHash);
  assert.match(first[0].subject_hash,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(first),/synthetic-audit-token|123456789/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(123456789).onboarding.role,'customer');
  assert.equal((await records()).length,1);
  await state.commit(123456789,3,{}, {withdrawal:true});
  assert.deepEqual((await records()).map(x=>x.kind),['accepted','withdrawn']);
  assert.equal(state.get(123456789).onboarding,undefined);
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.telegram_demo_consent_events WHERE bot_id=$1::bigint',[cfg.botId]),/IMMUTABLE/);
  now+=1000;
  await state.commit(987654321,4,{onboarding:{version:POLICY_MANIFEST.version,acceptedAt:now}});
  now+=8*86400000;
  await state.commit(123456789,5,{});
  assert.deepEqual((await records()).map(x=>x.kind),['accepted','withdrawn','accepted']);
  assert.deepEqual(state.get(987654321),{});
 }finally{await Promise.all([state.close(),pool.end()]);}
});

test('Telegram PostgreSQL lease loss fences the old worker and a new worker recovers durable state',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-lease-recovery-token',allowed:new Set(['123456789'])};
 const pool=new pg.Pool({connectionString:url,max:1});
 let lostCount=0,notifyLost;
 const lost=new Promise(resolve=>{notifyLost=resolve;});
 let state,replacement,timer;
 try{
  state=await openTelegramPostgresState(env,{...cfg,onLost:()=>{lostCount++;notifyLost();}});
  await state.commit(123456789,1,{food:{food:'tacos',without:'cebolla'}});
  const key='telegram-state:'+cfg.botId;
  const lock=(await pool.query("SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted AND objsubid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND ((classid::bigint << 32) | objid::bigint)=hashtextextended($1,9201)",[key])).rows;
  assert.equal(lock.length,1);
  assert.equal((await pool.query('SELECT pg_terminate_backend($1) AS ok',[lock[0].pid])).rows[0].ok,true);
  await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('LEASE_LOSS_CALLBACK_TIMEOUT')),5000);})]);
  assert.equal(lostCount,1);
  assert.throws(()=>state.get(123456789),/STATE_LOST/);
  await assert.rejects(state.commit(123456789,2,{}),/STATE_LOST/);
  await state.close();
  replacement=await openTelegramPostgresState(env,{...cfg,onLost:()=>{lostCount++;}});
  assert.equal(replacement.seen(123456789,1),true);
  assert.equal(replacement.get(123456789).food.without,'cebolla');
  assert.equal(await replacement.commit(123456789,1,{}),false);
  assert.equal(await replacement.commit(123456789,2,{}),true);
  await replacement.close();replacement=undefined;
  assert.equal(lostCount,1,'intentional close must not raise a fatal lease-loss alert');
 }finally{clearTimeout(timer);await Promise.allSettled([state?.close(),replacement?.close(),pool.end()]);}
});
