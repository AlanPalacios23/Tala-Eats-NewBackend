/** M12 LAB2 worker. Never retries ambiguous external sends. No real network transport. */
import {createDecipheriv,createHmac,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboxConfig,InboundText} from './inbox.ts';
import {chooseLabReply,graphMessageRequest,serviceWindowOpen} from './replies.ts';
type Config=InboxConfig&{phoneNumberId:string,graphVersion:string,allowedSenders:readonly string[]};
type Request=ReturnType<typeof graphMessageRequest>;
export type LabTransport=(request:Request)=>Promise<{providerId:string}>;
function gate(c:Config){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
 process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||!Buffer.isBuffer(c.inboxKey)||c.inboxKey.length!==32||
 !/^[0-9]{8,20}$/.test(c.phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(c.graphVersion)||
 c.allowedSenders.length<1||c.allowedSenders.length>20||!c.allowedSenders.every(s=>/^[1-9][0-9]{7,14}$/.test(s)))throw Error('M12_LAB_ONLY');
}
async function tx<T>(config:Config,fn:(c:PoolClient)=>Promise<T>){
 gate(config);const c=await config.pool.connect();let discard=false;
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const db=await c.query<{name:string,local:boolean}>("SELECT current_database() AS name, inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!=='tala_core_v2_test'||db.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(error){try{await c.query('ROLLBACK');}catch{discard=true;}throw error;}
 finally{c.release(discard);}
}
function decode(config:Config,hash:string,bytes:Buffer):InboundText{
 const key=createHmac('sha256',config.inboxKey).update('m12/encryption/v1').digest();
 const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
 decipher.setAAD(Buffer.from(hash,'hex'));decipher.setAuthTag(bytes.subarray(12,28));
 const m:InboundText=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
 if(!m||typeof m.providerId!=='string'||typeof m.sender!=='string'||typeof m.timestamp!=='string'||typeof m.text!=='string')throw Error('M12_INBOX_CORRUPT');
 return m;
}
/** One persistent reply intent per authenticated inbound message. */
export async function enqueueLabReplies(config:Config){
 return tx(config,async c=>{
  const r=await c.query("INSERT INTO tala_whatsapp_v2.outbox(message_hash) SELECT i.message_hash FROM tala_whatsapp_v2.inbox i WHERE NOT EXISTS(SELECT 1 FROM tala_whatsapp_v2.outbox o WHERE o.message_hash=i.message_hash) ORDER BY i.received_at,i.message_hash LIMIT 100 ON CONFLICT DO NOTHING");
  return r.rowCount??0;
 });
}
/** An interrupted send is quarantined; a second worker never automatically reclaims it. */
export async function quarantineStaleLabSends(config:Config){
 return tx(config,async c=>(await c.query("UPDATE tala_whatsapp_v2.outbox SET state='uncertain' WHERE state='sending' AND claimed_at<clock_timestamp()-interval '5 minutes'")).rowCount??0);
}
export async function sendOneLabReply(config:Config,transport:LabTransport){
 const claim=await tx(config,async c=>{
  const r=await c.query<{message_hash:string,encrypted_payload:Buffer}>(
   "SELECT o.message_hash,i.encrypted_payload FROM tala_whatsapp_v2.outbox o JOIN tala_whatsapp_v2.inbox i USING(message_hash) WHERE o.state='queued' ORDER BY o.created_at,o.message_hash LIMIT 1 FOR UPDATE OF o SKIP LOCKED");
  const row=r.rows[0];if(!row)return null;
  const message=decode(config,row.message_hash,row.encrypted_payload);
  if(!config.allowedSenders.includes(message.sender)||!serviceWindowOpen(message.timestamp)){
   await c.query("UPDATE tala_whatsapp_v2.outbox SET state='expired' WHERE message_hash=$1",[row.message_hash]);
   return {state:'expired' as const};
  }
  const claimId=randomUUID();
  const request=graphMessageRequest(config.phoneNumberId,config.graphVersion,message.sender,chooseLabReply(message));
  await c.query("UPDATE tala_whatsapp_v2.outbox SET state='sending',claim_id=$2,claimed_at=clock_timestamp() WHERE message_hash=$1",[row.message_hash,claimId]);
  return {state:'sending' as const,hash:row.message_hash,claimId,request,timestamp:message.timestamp};
 });
 if(!claim||claim.state==='expired')return claim?.state??'empty';
 let providerHash:string|null=null;
 // Check the window again immediately before the simulated provider call.
 if(serviceWindowOpen(claim.timestamp)){
  try{
   const result=await transport(claim.request);
   if(!result||typeof result.providerId!=='string'||!/^wamid\.[A-Za-z0-9_+/=-]{1,240}$/.test(result.providerId))throw Error('M12_PROVIDER_RESULT_INVALID');
   providerHash=createHmac('sha256',config.inboxKey).update('m12/outbound/v1\0'+result.providerId).digest('hex');
  }catch{/* Unknown outcome: never resend automatically. */}
 }
 const state=providerHash?'accepted':'uncertain';
 return tx(config,async c=>{
  const r=await c.query("UPDATE tala_whatsapp_v2.outbox SET state=$3,provider_hash=$4 WHERE message_hash=$1 AND claim_id=$2 AND state='sending'",[claim.hash,claim.claimId,state,providerHash]);
  return r.rowCount===1?state:'uncertain';
 });
}
