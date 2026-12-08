/** M12 private, encrypted, idempotent inbox. No user/account is created. */
import {createCipheriv,createHmac,randomBytes} from 'node:crypto';
import type {Pool} from 'pg';
import type {NativeOrder} from './native-order.ts';
import type {ModifierFlowResult} from './flow-reply.ts';
import type {DeliveryPoint} from './delivery-quote.ts';
export type InboundText={providerId:string,sender:string,timestamp:string,text:string,kind?:'button'|'order'|'flow'|'location',order?:NativeOrder,flow?:ModifierFlowResult,location?:DeliveryPoint};
export type InboxConfig={pool:Pool,inboxKey:Buffer};
export async function persistInbound(config:InboxConfig,messages:readonly InboundText[]){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    !Buffer.isBuffer(config.inboxKey)||config.inboxKey.length!==32||
    messages.length<1||messages.length>100)throw Error('M12_LAB_ONLY');
 const hmac=(label:string,data:string)=>createHmac('sha256',config.inboxKey)
  .update(label+'\0'+data).digest('hex');
 const encryptionKey=createHmac('sha256',config.inboxKey).update('m12/encryption/v1').digest();
 const rows=messages.map(m=>{
  const id=hmac('m12/id/v1',m.providerId);
  const payload=JSON.stringify({providerId:m.providerId,sender:m.sender,timestamp:m.timestamp,text:m.text,...(m.kind?{kind:m.kind}:{}),...(m.order?{order:m.order}:{}),...(m.flow?{flow:m.flow}:{}),...(m.location?{location:m.location}:{})});
  const digest=hmac('m12/payload/v1',payload);
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,iv);
  cipher.setAAD(Buffer.from(id,'hex'));
  const ciphertext=Buffer.concat([cipher.update(payload,'utf8'),cipher.final()]);
  return {id,digest,blob:Buffer.concat([iv,cipher.getAuthTag(),ciphertext])};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 const c=await config.pool.connect();let discard=false;
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const check=await c.query<{name:string,local:boolean}>(
   'SELECT current_database() AS name, inet_server_addr() = inet \'127.0.0.1\' AS local');
  if(check.rows[0]?.name!=='tala_core_v2_test'||check.rows[0]?.local!==true)
   throw Error('M12_LAB_DB_ONLY');
  for(const row of rows){
   const inserted=await c.query(
    'INSERT INTO tala_whatsapp_v2.inbox(message_hash,payload_hash,encrypted_payload) VALUES($1,$2,$3) ON CONFLICT(message_hash) DO NOTHING',
    [row.id,row.digest,row.blob]);
   if(inserted.rowCount!==1){
    const old=await c.query<{payload_hash:string}>('SELECT payload_hash FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[row.id]);
    if(old.rows[0]?.payload_hash!==row.digest)throw Error('M12_MESSAGE_ID_CONFLICT');
   }
  }
  await c.query('COMMIT');
 }catch(error){try{await c.query('ROLLBACK');}catch{discard=true;}throw error;}
 finally{c.release(discard);}
}
