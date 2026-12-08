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
  await assert.rejects(openTelegramPostgresState(env,cfg),/START_FAILED/);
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
