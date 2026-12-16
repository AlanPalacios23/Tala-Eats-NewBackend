import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {transaction} from '../src/db.js';
import {NotificationError} from '../src/domain.js';

const url=process.env.NOTIFICATIONS_CI_URL??'';
const enabled=/\/tala_notifications_v2_test(?:$|\?)/.test(url);

test('M5 contention retries only opted-in transactions after rollback, with bounded attempts', {skip:!enabled,timeout:30000},async()=>{
  const pool=new pg.Pool({connectionString:url,max:1});
  const recipient=randomUUID();
  let attempts=0;
  try{
    const result=await transaction(pool,async c=>{
      attempts++;
      await c.query(`INSERT INTO tala_notifications_v2.preferences
        (recipient_id,app,channel,category,enabled)
        VALUES($1::uuid,'customer','email','marketing',true)`,[recipient]);
      if(attempts===1)await c.query("DO $$ BEGIN RAISE EXCEPTION 'QA contention' USING ERRCODE='55P03'; END $$");
      return 'ok';
    },false,true);
    assert.equal(result,'ok');assert.equal(attempts,2);
    const rows=await pool.query('SELECT count(*)::int AS n FROM tala_notifications_v2.preferences WHERE recipient_id=$1',[recipient]);
    assert.equal(rows.rows[0].n,1);
    let domainAttempts=0;
    await assert.rejects(transaction(pool,async()=>{
      domainAttempts++;throw new NotificationError('NOTIFICATIONS_DEVICE_LIMIT');
    },false,true),e=>e instanceof NotificationError&&e.code==='NOTIFICATIONS_DEVICE_LIMIT');
    assert.equal(domainAttempts,1);
    let exhausted=0;
    await assert.rejects(transaction(pool,async c=>{
      exhausted++;
      await c.query("DO $$ BEGIN RAISE EXCEPTION 'QA contention' USING ERRCODE='55P03'; END $$");
    },false,true),e=>(e as {code?:string}).code==='55P03');
    assert.equal(exhausted,5);
    let noOptIn=0;
    await assert.rejects(transaction(pool,async c=>{
      noOptIn++;
      await c.query("DO $$ BEGIN RAISE EXCEPTION 'QA contention' USING ERRCODE='55P03'; END $$");
    }),e=>(e as {code?:string}).code==='55P03');
    assert.equal(noOptIn,1);
  }finally{
    await pool.query('DELETE FROM tala_notifications_v2.preferences WHERE recipient_id=$1',[recipient]);
    await pool.end();
  }
});
