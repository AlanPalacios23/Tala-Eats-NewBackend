// Optional private pilot state, using the existing M11 test DB. No commercial writes.
import pg from 'pg';
import {createHmac} from 'node:crypto';
import {cleanOnboarding,POLICY_MANIFEST} from '../../../src/modules/telegram/onboarding.mjs';
import {cleanSession} from '../../../src/modules/telegram/pilot-state.mjs';
const DAY=86400000,TTL=7*DAY,MAX=256*1024;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export async function openTelegramPostgresState(env,{botId,token,allowed,clock=Date.now,onLost=()=>{}}){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_STATE_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY')throw Error('TELEGRAM_PG_STATE_LAB_ONLY');
 if(!Number.isSafeInteger(botId)||botId<1||typeof token!=='string'||!token||!(allowed instanceof Set)||allowed.size<1||allowed.size>20)throw Error('TELEGRAM_PG_STATE_CONFIG');
 const raw=env.TELEGRAM_STATE_DB_URL;
 let url;try{url=new URL(raw);}catch{throw Error('TELEGRAM_PG_STATE_CONFIG');}
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/tala_integration_v2_test'||url.search||url.hash||!url.username||!url.password)throw Error('TELEGRAM_PG_STATE_CONFIG');
 const pool=new pg.Pool({connectionString:raw,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,keepAlive:true,keepAliveInitialDelayMillis:5000});
 let client,alive=true,ready=false,closing=false,revision,records={};
 const lost=()=>{if(!alive)return;alive=false;if(ready&&!closing)onLost();};
 pool.on('error',lost);
 const key=id=>createHmac('sha256',token).update('tala-pilot:'+String(id)).digest('hex');
 const authorized=new Set([...allowed].map(key));
 const ensure=()=>{if(!alive)throw Error('TELEGRAM_PG_STATE_LOST');};
 async function close(){
  closing=true;alive=false;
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
 async function save(next,audit){
  ensure();
  const durable=JSON.stringify(prune(next,true));
  if(Buffer.byteLength(durable)>MAX)throw Error('TELEGRAM_STATE_SIZE');
  await client.query('BEGIN');
  try{
  const r=await client.query('UPDATE tala_integration_v2.telegram_pilot_state SET records=$1::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE bot_id=$2::bigint AND revision=$3::bigint RETURNING revision::text',[durable,botId,revision]);
  if(r.rowCount!==1)throw Error('TELEGRAM_PG_STATE_CONFLICT');
  const nextRevision=r.rows[0].revision;
  if(audit)await client.query('INSERT INTO tala_integration_v2.telegram_demo_consent_events(bot_id,subject_hash,state_revision,kind,policy_version,terms_hash,privacy_hash,accepted_at) VALUES($1::bigint,$2,$3::bigint,$4,$5,$6,$7,to_timestamp($8::double precision/1000))',[botId,audit.subject,nextRevision,audit.kind,POLICY_MANIFEST.version,POLICY_MANIFEST.termsHash,POLICY_MANIFEST.privacyHash,audit.acceptedAt]);
  await client.query('COMMIT');revision=nextRevision;records=next;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
 }
 try{
  client=await pool.connect();client.on('error',lost);client.on('end',lost);
  const d=await client.query("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(d.rows[0]?.name!=='tala_integration_v2_test'||d.rows[0]?.local!==true)throw Error('TELEGRAM_PG_STATE_DENIED');
  const lock=await client.query("SELECT pg_try_advisory_lock(hashtextextended($1,9201)) AS ok",['telegram-state:'+botId]);
  if(lock.rows[0]?.ok!==true)throw Error('TELEGRAM_PG_STATE_BUSY');
  await client.query('INSERT INTO tala_integration_v2.telegram_pilot_state(bot_id) VALUES($1::bigint) ON CONFLICT DO NOTHING',[botId]);
  const row=(await client.query('SELECT revision::text,records FROM tala_integration_v2.telegram_pilot_state WHERE bot_id=$1::bigint',[botId])).rows[0];
  revision=row.revision;records=prune(row.records,true);await save(records);ensure();ready=true;
 }catch(e){await close().catch(()=>{});throw Error(e?.message==='TELEGRAM_PG_STATE_BUSY'?'TELEGRAM_PG_STATE_BUSY':'TELEGRAM_PG_STATE_START_FAILED');}
 let busy=false;
 return {
  get(id){const {v}=record(id);return v&&clock()-v.at<=TTL?structuredClone(v.session):{};},
  seen(id,updateId){const {v}=record(id);return !!v?.seen.some(x=>x.id===updateId&&clock()-x.at<=DAY);},
  // Browser cart changes share the existing session, without fabricating Telegram update IDs.
  async commitCatalog(id,before,after){
   if(busy)throw Error('TELEGRAM_PG_STATE_CONCURRENT_COMMIT');
   const {k,v}=record(id),now=clock();
   if(!v||now-v.at>TTL||cleanOnboarding(v.session.onboarding)?.role!=='customer'||v.session.journey||JSON.stringify(v.session)!==JSON.stringify(before))throw Error('TELEGRAM_CATALOG_SESSION_CHANGED');
   const next=prune(records),session={...v.session};
   for(const field of ['catalogCart','catalogChoices','catalogReview','catalogCustomBasket']){
    if(after[field]===undefined)delete session[field];else session[field]=after[field];
   }
   next[k]={at:now,session:cleanSession(session),seen:v.seen.filter(x=>now-x.at<=DAY)};
   busy=true;try{await save(next);return true;}catch(e){lost();throw e;}finally{busy=false;}
  },
  async commit(id,updateId,session,{withdrawal=false}={}){
   if(busy)throw Error('TELEGRAM_PG_STATE_CONCURRENT_COMMIT');
   const {k,v}=record(id),now=clock();
   if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('TELEGRAM_UPDATE_INVALID');
   if(v?.seen.some(x=>x.id===updateId&&now-x.at<=DAY))return false;
   const next=prune(records);
   next[k]={at:now,session:cleanSession(session),seen:[...(v?.seen??[]).filter(x=>now-x.at<=DAY),{id:updateId,at:now}].slice(-512)};
   const before=cleanOnboarding(v&&now-v.at<=TTL?v.session.onboarding:null),after=cleanOnboarding(next[k].session.onboarding);
   if(withdrawal&&after)throw Error('TELEGRAM_CONSENT_TRANSITION_INVALID');
   if(after&&after.acceptedAt>now+1000)throw Error('TELEGRAM_CONSENT_TIMESTAMP_INVALID');
   const audit=after&&(!before||before.acceptedAt!==after.acceptedAt)?{subject:k,kind:'accepted',acceptedAt:after.acceptedAt}:withdrawal&&before&&!after?{subject:k,kind:'withdrawn',acceptedAt:before.acceptedAt}:null;
   busy=true;try{await save(next,audit);return true;}catch(e){lost();throw e;}finally{busy=false;}
  },close
 };
}
