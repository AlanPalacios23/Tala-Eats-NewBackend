/** Isolated M5 PostgreSQL transaction; no shared schema or production access. */
import type {Pool,PoolClient} from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import {randomInt} from 'node:crypto';
import {NotificationError} from './domain.js';

const RETRYABLE_SQLSTATES=new Set(['55P03','40P01','40001']);
const MAX_ATTEMPTS=5;
function retryable(error:unknown):boolean{
  if(!error||typeof error!=='object'||error instanceof NotificationError)return false;
  const code=(error as {code?:unknown}).code;
  return typeof code==='string'&&RETRYABLE_SQLSTATES.has(code);
}
/** Opt in only for DB-only callbacks whose complete transaction can be replayed.
 * Do not retry external delivery, ambiguous COMMIT outcomes or domain failures.
 */
export async function transaction<T>(pool:Pool,
  fn:(c:PoolClient)=>Promise<T>,readOnly=false,retryContention=false):Promise<T>{
  for(let attempt=1;;attempt++){
    const c=await pool.connect();
    let committing=false,discard=false,retry=false;
    try{
      await c.query(readOnly?'BEGIN READ ONLY':'BEGIN');
      await c.query("SET LOCAL statement_timeout='10000ms'");
      await c.query("SET LOCAL lock_timeout='3000ms'");
      const db=await c.query<{name:string}>('SELECT current_database() AS name');
      if(!['tala_notifications_v2_test','tala_notifications_v2_lab']
        .includes(db.rows[0]?.name??''))
        throw new NotificationError('NOTIFICATIONS_LAB_ONLY');
      const value=await fn(c);
      committing=true;
      await c.query('COMMIT');
      return value;
    }catch(error){
      try{await c.query('ROLLBACK');}catch{discard=true;}
      // Retry only a confirmed rollback and known transient SQLSTATE.
      retry=retryContention&&!readOnly&&!committing&&!discard&&
        attempt<MAX_ATTEMPTS&&retryable(error);
      if(!retry)throw error;
    }finally{c.release(discard);}
    // Release the connection before waiting, so queued requests can progress.
    await delay(Math.min(400,25*2**(attempt-1))+randomInt(0,50));
  }
}
