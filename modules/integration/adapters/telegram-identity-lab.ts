/** INTERNAL host-only link. A Telegram role selection never grants M4/M1 authority. */
import {createHmac} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {validUuid} from '../src/events.js';
type Config=Omit<CatalogLabConfig,'restaurantsPool'>&{botToken:string;allowed:Set<string>;subjectKey:Buffer};
type Proof={initData:string;sessionToken:string};
function gate(c:Config){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_IDENTITY_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB')throw Error('TELEGRAM_IDENTITY_LAB_ONLY');
 if(!/^[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}$/.test(c.botToken)||!Buffer.isBuffer(c.subjectKey)||c.subjectKey.length!==32||!(c.allowed instanceof Set)||c.allowed.size<1||c.allowed.size>20)throw Error('TELEGRAM_IDENTITY_CONFIG');
}
async function db(pool:Pool|PoolClient,name:string){
 const result=await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(result.rows[0]?.name!==name||result.rows[0]?.local!==true)throw Error('TELEGRAM_IDENTITY_DB_ONLY');
}
async function subject(config:Config,input:Proof){
 gate(config);
 const verified=verifyInitData(input.initData,{token:config.botToken,allowed:config.allowed});
 const botId=config.botToken.split(':')[0]!;
 const hash=createHmac('sha256',config.subjectKey).update('telegram-customer:v1:'+botId+':'+verified.id).digest('hex');
 await Promise.all([db(config.usersPool,'tala_users_v2_test'),db(config.ordersPool,'tala_core_v2_test')]);
 const role=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 return {botId,hash,m4:validUuid(role.userId)};
}
async function operate(config:Config,input:Proof,mode:'link'|'read'|'revoke'){
 const proof=await subject(config,input);
 const c=await config.integrationPool.connect();
 try{
  await c.query(mode==='read'?'BEGIN READ ONLY':'BEGIN');
  await c.query("SET LOCAL statement_timeout='5000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await db(c,'tala_integration_v2_test');
  const buyer=await resolveLinkedBuyer(config,input.sessionToken,c);
  const current=await c.query<{m4_user_id:string}>('SELECT m4_user_id FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1::uuid AND m1_customer_id=$2::uuid',[proof.m4,buyer]);
  if(current.rowCount!==1)throw Error('TELEGRAM_IDENTITY_MISMATCH');
  if(mode==='link')await c.query('INSERT INTO tala_integration_v2.telegram_customer_links(bot_id,subject_hash,m4_user_id) VALUES($1::bigint,$2,$3::uuid) ON CONFLICT DO NOTHING',[proof.botId,proof.hash,proof.m4]);
  const result=await c.query<{m4_user_id:string;revoked:boolean}>('SELECT l.m4_user_id,EXISTS(SELECT 1 FROM tala_integration_v2.telegram_customer_revocations r WHERE r.bot_id=l.bot_id AND r.subject_hash=l.subject_hash) AS revoked FROM tala_integration_v2.telegram_customer_links l WHERE l.bot_id=$1::bigint AND l.subject_hash=$2',[proof.botId,proof.hash]);
  const link=result.rows[0];
  if(!link||link.m4_user_id!==proof.m4||link.revoked&&mode!=='revoke')throw Error('TELEGRAM_IDENTITY_LINK_DENIED');
  if(mode==='revoke')await c.query('INSERT INTO tala_integration_v2.telegram_customer_revocations(bot_id,subject_hash) VALUES($1::bigint,$2) ON CONFLICT DO NOTHING',[proof.botId,proof.hash]);
  await c.query('COMMIT');
  return Object.freeze({linked:mode!=='revoke',revoked:mode==='revoke',testOnly:true as const,paymentAuthorized:false as const,commercialReady:false as const});
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export const linkTelegramCustomerLab=(config:Config,input:Proof)=>operate(config,input,'link');
export const readTelegramCustomerLinkLab=(config:Config,input:Proof)=>operate(config,input,'read');
export const revokeTelegramCustomerLab=(config:Config,input:Proof)=>operate(config,input,'revoke');
