/** Shared M10 transaction boundary. Callbacks must be database-only. */
import type {Pool,PoolClient} from 'pg';
import {randomInt} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {AnalyticsError} from './contract.js';

const LAB_DBS=['tala_analytics_v2_test','tala_analytics_v2_lab'];
const RETRYABLE=new Set(['55P03','40P01','40001']);
const MAX_ATTEMPTS=5;
export async function analyticsTransaction<T>(pool:Pool,readOnly:boolean,
 fn:(c:PoolClient)=>Promise<T>):Promise<T>{
 for(let attempt=1;;attempt++){
  const c=await pool.connect();
  let committing=false,discard=false;
  try{
   await c.query(readOnly?'BEGIN READ ONLY':'BEGIN');
   await c.query("SET LOCAL statement_timeout='12000ms'");
   await c.query("SET LOCAL lock_timeout='3000ms'");
   const db=await c.query<{dbname:string}>('SELECT current_database() AS dbname');
   if(!LAB_DBS.includes(db.rows[0]?.dbname??''))
    throw new AnalyticsError('M10_LAB_ONLY');
   const value=await fn(c);
   committing=true;
   await c.query('COMMIT');
   return value;
  }catch(error){
   try{await c.query('ROLLBACK');}catch{discard=true;}
   const code=error&&typeof error==='object'?(error as {code?:unknown}).code:undefined;
   // A verified rollback makes DB-only callbacks safe to replay. Never
   // retry uncertain COMMIT outcomes, validation errors or permissions.
   if(committing||discard||attempt>=MAX_ATTEMPTS||
      error instanceof AnalyticsError||typeof code!=='string'||!RETRYABLE.has(code))throw error;
  }finally{c.release(discard);}
  await delay(Math.min(400,25*2**(attempt-1))+randomInt(0,50));
 }
}
