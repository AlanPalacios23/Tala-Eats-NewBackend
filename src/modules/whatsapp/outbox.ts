/** M12 LAB2 worker. Never retries ambiguous external sends. No real network transport. */
import {createDecipheriv,createHmac,randomUUID} from 'node:crypto';
import type {InboundText} from './inbox.ts';
import {graphMessageRequest,serviceWindowOpen} from './replies.ts';
import {whatsappTx as tx,type WhatsAppLabConfig as Config} from './db.ts';
import {readSemanticMemory} from './semantic-memory.ts';
import {modelContext,type ModelSuggestion,socialReplies} from './conversation-context.ts';
import {prepareContextReply} from './conversation.ts';
type Request=ReturnType<typeof graphMessageRequest>;
export type LabTransport=(request:Request)=>Promise<{providerId:string}>;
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
 // Read a bounded candidate and release the connection before model inference.
 let inferred:{hash:string,priorHash:string|null,suggestion:ModelSuggestion}|null=null;
 if(config.groqReadModel||config.metaPresence){
  const candidate=await tx(config,async c=>{
   const r=await c.query<{message_hash:string,encrypted_payload:Buffer}>("SELECT o.message_hash,i.encrypted_payload FROM tala_whatsapp_v2.outbox o JOIN tala_whatsapp_v2.inbox i USING(message_hash) WHERE o.state='queued' ORDER BY o.created_at,o.message_hash LIMIT 1");
   const row=r.rows[0];if(!row)return null;
   const message=decode(config,row.message_hash,row.encrypted_payload);
   if(!config.allowedSenders.includes(message.sender)||!serviceWindowOpen(message.timestamp))return null;
   const sender=createHmac('sha256',config.inboxKey).update('m12/sender/v1\0'+message.sender).digest('hex');
   const ctx=await c.query<{topic:string,last_message_hash:string,last_provider_second:string}>("SELECT topic,last_message_hash,last_provider_second::text FROM tala_whatsapp_v2.conversations WHERE sender_hash=$1 AND expires_at>clock_timestamp()",[sender]);
   const nav=await c.query<{selected_space:string}>("SELECT selected_space FROM tala_whatsapp_v2.bot_navigation WHERE sender_hash=$1 AND expires_at>clock_timestamp()",[sender]);
   const draft=await c.query("SELECT choices,lines,choices_until>clock_timestamp() AS choices_active,cart_until>clock_timestamp() AS cart_active FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1",[sender]);
   if(ctx.rows[0]&&BigInt(ctx.rows[0].last_provider_second)>BigInt(message.timestamp))return null;
   const recent=config.semanticMemoryEnabled===true?await readSemanticMemory(c,sender):undefined;
   return {hash:row.message_hash,message,priorHash:ctx.rows[0]?.last_message_hash??null,context:modelContext(ctx.rows[0]?.topic,nav.rows[0]?.selected_space,draft.rows[0],recent)};
  });
  if(candidate){
   if(config.metaPresence){try{await config.metaPresence(candidate.message);}catch{/* best effort */}}
   const result=config.groqReadModel?await config.groqReadModel(candidate.message,candidate.context.topic,candidate.context):null;
   const suggestion=typeof result==='string'?{kind:'command' as const,command:result}:result;
   if(suggestion&&(suggestion.kind==='command'&&/^(?:restaurantes|carrito|ayuda|buscar [\p{L}\p{N}][\p{L}\p{N} ,'-]{1,79}|quiero (?:[1-9]|10) del (?:primero|segundo|tercero|cuarto))$/u.test(suggestion.command)||suggestion.kind==='social'&&Object.hasOwn(socialReplies,suggestion.style)))inferred={hash:candidate.hash,priorHash:candidate.priorHash,suggestion};
  }
 }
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
  const reply=await prepareContextReply(c,config,row.message_hash,message,inferred?.hash===row.message_hash?{priorHash:inferred.priorHash,suggestion:inferred.suggestion}:undefined);
  if(!reply){
   await c.query("UPDATE tala_whatsapp_v2.outbox SET state='expired' WHERE message_hash=$1",[row.message_hash]);
   return {state:'expired' as const};
  }
  const request=graphMessageRequest(config.phoneNumberId,config.graphVersion,message.sender,reply);
  await c.query("UPDATE tala_whatsapp_v2.outbox SET state='sending',claim_id=$2,claimed_at=clock_timestamp() WHERE message_hash=$1",[row.message_hash,claimId]);
  return {state:'sending' as const,hash:row.message_hash,claimId,request,reply,sender:message.sender,timestamp:message.timestamp};
 });
 if(!claim||claim.state==='expired')return claim?.state??'empty';
 let providerHash:string|null=null;
 // Check the window again immediately before the simulated provider call.
 if(serviceWindowOpen(claim.timestamp)){
  try{
   const rendered=config.groqPresenter?await config.groqPresenter(claim.reply):claim.reply;
   const request=rendered===claim.reply?claim.request:graphMessageRequest(config.phoneNumberId,config.graphVersion,claim.sender,rendered);
   if(!serviceWindowOpen(claim.timestamp))throw Error('M12_WINDOW_EXPIRED');
   const result=await transport(request);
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
