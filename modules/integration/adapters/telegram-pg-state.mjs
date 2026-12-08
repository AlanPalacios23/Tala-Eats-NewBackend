// Optional private pilot state, using the existing M11 test DB. No commercial writes.
import pg from 'pg';
import {createHmac} from 'node:crypto';
import {cleanSession} from '../../../src/modules/telegram/pilot-state.mjs';
const DAY=86400000,TTL=7*DAY,MAX=256*1024;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export async function openTelegramPostgresState(env,{botId,token,allowed,clock=Date.now}){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_STATE_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY')throw Error('TELEGRAM_PG_STATE_LAB_ONLY');
 if(!Number.isSafeInteger(botId)||botId<1||typeof token!=='string'||!token||!(allowed instanceof Set)||allowed.size<1||allowed.size>20)throw Error('TELEGRAM_PG_STATE_CONFIG');
 const raw=env.TELEGRAM_STATE_DB_URL;
 let url;try{url=new URL(raw);}catch{throw Error('TELEGRAM_PG_STATE_CONFIG');}
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/tala_integration_v2_test'||url.search||url.hash||!url.username||!url.password)throw Error('TELEGRAM_PG_STATE_CONFIG');
 const pool=new pg.Pool({connectionString:raw,max:1,connectionTimeoutMillis:3000,statement_timeout:5000});
 let client,alive=true,revision,records={};
 const lost=()=>{alive=false;};
 pool.on('error',lost);
 const key=id=>createHmac('sha256',token).update('tala-pilot:'+String(id)).digest('hex');
 const authorized=new Set([...allowed].map(key));
 const ensure=()=>{if(!alive)throw Error('TELEGRAM_PG_STATE_LOST');};
 async function close(){
  alive=false;
  if(client){client.release(true);client=undefined;}
  await pool.end();
 }
 const record=id=>{ensure();const k=key(id);if(!authorized.has(k))throw Error('TELEGRAM_STATE_UNAUTHORIZED');return {k,v:records[k]};};
 const prune=(source,restore=false)=>{
  if(!plain(source)||Object.keys(source).length>20)throw Error('TELEGRAM_STATE_INVALID');
  const now=clock(),out={};
  for(const [k,v] of Object.entries(source)){
   if(!authorized.has(k))continue;
   if(!plain(v)||!Number.isSafeInteger(v.at)||v.at>now+60000||!Array.isArray(v.seen)||v.seen.length>512||v.seen.some(x=>!Number.isSafeInteger(x.id)||x.id<0||!Number.isSafeInteger(x.at)||x.at>now+60000))throw Error('TELEGRAM_STATE_INVALID');
   if(now-v.at>TTL)continue;
   out[k]={at:v.at,session:cleanSession(v.session,restore),seen:v.seen.filter(x=>now-x.at<=DAY)};
  }
  return out;
 };
 async function save(next){
  ensure();
  const durable=JSON.stringify(prune(next,true));
  if(Buffer.byteLength(durable)>MAX)throw Error('TELEGRAM_STATE_SIZE');
  const r=await client.query('UPDATE tala_integration_v2.telegram_pilot_state SET records=$1::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE bot_id=$2::bigint AND revision=$3::bigint RETURNING revision::text',[durable,botId,revision]);
  if(r.rowCount!==1){alive=false;throw Error('TELEGRAM_PG_STATE_CONFLICT');}
  revision=r.rows[0].revision;
  records=next;
 }
 try{
  client=await pool.connect();client.on('error',lost);
  const d=await client.query("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(d.rows[0]?.name!=='tala_integration_v2_test'||d.rows[0]?.local!==true)throw Error('TELEGRAM_PG_STATE_DENIED');
  const lock=await client.query("SELECT pg_try_advisory_lock(hashtextextended($1,9201)) AS ok",['telegram-state:'+botId]);
  if(lock.rows[0]?.ok!==true)throw Error('TELEGRAM_PG_STATE_BUSY');
  await client.query('INSERT INTO tala_integration_v2.telegram_pilot_state(bot_id) VALUES($1::bigint) ON CONFLICT DO NOTHING',[botId]);
  const row=(await client.query('SELECT revision::text,records FROM tala_integration_v2.telegram_pilot_state WHERE bot_id=$1::bigint',[botId])).rows[0];
  revision=row.revision;records=prune(row.records,true);await save(records);
 }catch{await close().catch(()=>{});throw Error('TELEGRAM_PG_STATE_START_FAILED');}
 let busy=false;
 return {
  get(id){const {v}=record(id);return v&&clock()-v.at<=TTL?structuredClone(v.session):{};},
  seen(id,updateId){const {v}=record(id);return !!v?.seen.some(x=>x.id===updateId&&clock()-x.at<=DAY);},
  async commit(id,updateId,session){
   if(busy)throw Error('TELEGRAM_PG_STATE_CONCURRENT_COMMIT');
   const {k,v}=record(id),now=clock();
   if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('TELEGRAM_UPDATE_INVALID');
   if(v?.seen.some(x=>x.id===updateId&&now-x.at<=DAY))return false;
   const next=prune(records);
   next[k]={at:now,session:cleanSession(session),seen:[...(v?.seen??[]).filter(x=>now-x.at<=DAY),{id:updateId,at:now}].slice(-512)};
   busy=true;try{await save(next);return true;}catch(e){alive=false;throw e;}finally{busy=false;}
  },close
 };
}
