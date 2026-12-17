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


import {nativeMemoryReply} from '../../../src/modules/telegram/native-memory-privacy.mjs';
import {makeNativeDiscoveryContext,tableContextScope} from '../../../src/modules/telegram/native-discovery-context.mjs';
import {nativeTasteIntent,nativeTastePlan} from '../../../src/modules/telegram/native-taste-preference.mjs';
import {nativeFoodDiscoveryReply} from '../../../src/modules/telegram/native-food-discovery.mjs';
test('P2.5 PostgreSQL native memory lifecycle: restart, separate customers, opt-out, replay and withdrawal',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-memory-fixture',allowed:new Set(['123456789','987654321'])};
 const first=123456789,second=987654321;
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const cart=[{...a,quantity:2}],calls=[];
 const port={search:async q=>{calls.push(q);return [a];},present:async()=>({description:'Verificada'})};
 const pool=new pg.Pool({connectionString:url,max:1});
 let state=await openTelegramPostgresState(env,cfg);
 const snapshot=async()=> (await pool.query('SELECT records FROM tala_integration_v2.telegram_pilot_state WHERE bot_id=$1::bigint',[cfg.botId])).rows[0].records;
 try{
  const s={role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}};
  s.nativeTastePreference=nativeTastePlan(nativeTasteIntent('Recuerda que me gustan los tacos'),null).update;
  await nativeFoodDiscoveryReply('Ando con antojo de tacos para dos personas con 300 pesos',s.nativeFoodBasket,port,'pickup');
  s.nativeFoodBasket.discoveryContext.rawMessage='PRIVATE_P2_SENTINEL';
  assert.equal(await state.commit(first,1,s),true);
  const other={role:'customer',onboarding,nativeTastePreference:nativeTastePlan(nativeTasteIntent('Guarda mi preferencia por pizza'),null).update,nativeTableContext:makeNativeDiscoveryContext({query:'pizza',quantity:3,budgetMinor:50000},tableContextScope(a.variantId))};
  await state.commit(second,2,other);
  assert.throws(()=>state.get(99),/UNAUTHORIZED/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  const restored=state.get(first);
  assert.equal(restored.nativeTastePreference.query,'tacos');
  assert.equal(restored.nativeFoodBasket.discoveryContext.budgetMinor,30000);
  assert.deepEqual(restored.nativeFoodBasket.catalogCart,cart);
  assert.equal(restored.nativeFoodBasket.catalogChoices,undefined);
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
  assert.equal(state.get(second).nativeTableContext.budgetMinor,50000);
  assert.doesNotMatch(JSON.stringify(await snapshot()),/PRIVATE_P2_SENTINEL/);
  const changed=await nativeFoodDiscoveryReply('Mejor para tres personas con 400 pesos',restored.nativeFoodBasket,port,'pickup');
  assert.match(changed.text,/Presupuesto: \$400\.00/);
  assert.deepEqual(calls,['tacos','tacos']);
  nativeMemoryReply('disable',restored,'pickup');
  await state.commit(first,3,restored);
  assert.equal(await state.commit(first,1,s),false);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  const disabled=state.get(first);
  assert.equal(disabled.nativeMemoryDisabled,true);
  assert.equal(disabled.nativeTastePreference,undefined);
  assert.equal(disabled.nativeFoodBasket.discoveryContext,undefined);
  assert.deepEqual(disabled.nativeFoodBasket.catalogCart,cart);
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
  const durable=Object.values(await snapshot()).find(x=>x.session.nativeMemoryDisabled===true).session;
  assert.equal(durable.nativeTastePreference,undefined);
  assert.equal(durable.nativeFoodBasket.discoveryContext,undefined);
  assert.deepEqual(durable.nativeFoodBasket.catalogCart,cart);
  const reply=await nativeFoodDiscoveryReply('Y de pizza',disabled.nativeFoodBasket,port,'pickup',undefined,false);
  assert.match(reply.text,/Ya no tengo vigente/);
  nativeMemoryReply('enable',disabled,'pickup');await state.commit(first,4,disabled);
  assert.equal(state.get(first).nativeTastePreference,undefined);
  await state.commit(first,5,{}, {withdrawal:true});
  assert.deepEqual(state.get(first),{});
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
 }finally{await Promise.allSettled([state.close(),pool.end()]);}
});
test('P2.5 PostgreSQL state drops expired or wrong-service optional context on commit and restore',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-expiry-fixture',allowed:new Set(['123456789'])};
 let state=await openTelegramPostgresState(env,cfg);
 try{
  const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
  const s={role:'customer',onboarding,nativeFoodMode:'delivery',nativeTastePreference:{query:'tacos',expires:1},nativeFoodBasket:{catalogCart:[],discoveryContext:makeNativeDiscoveryContext({query:'tacos',quantity:2,budgetMinor:30000},'pickup')}};
  await state.commit(123456789,1,s);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(123456789).nativeTastePreference,undefined);
  assert.equal(state.get(123456789).nativeFoodBasket.discoveryContext,undefined);
  assert.equal(state.get(123456789).nativeFoodMode,'delivery');
  assert.deepEqual(state.get(123456789).nativeFoodBasket.catalogCart,[]);
 }finally{await state.close();}
});
