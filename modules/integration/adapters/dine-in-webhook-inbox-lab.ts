/** Host-only encrypted inbox for the original Stripe TEST envelopes.
 * Authenticate at arrival, persist before ACK, verify again at recorded receipt
 * time. No synthetic signature, no freshness exception at the HTTP boundary. */
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import type {Pool} from 'pg';
import {verifyM8TestSignature,ingestArchivedM8StripeTestWebhook} from './m8-test-boundary.js';
import {validUuid} from '../src/events.js';
import {assertHostedExecutor} from './hosted-test-client-lab.js';
type Signed={raw:Buffer;signature:string};
type Row={event_id:string;intent_id:string;event_kind:string;body_hash:string;received_ms:string;envelope:Buffer};
type Config={integrationPool:Pool;paymentsPool:Pool;secret:string;key:Buffer};
const allowed=new Set(['checkout.session.completed','checkout.session.expired','payment_intent.succeeded','refund.created','refund.updated','refund.failed']);
const receipt=new WeakMap<Signed,number>();
export function authenticatedReceiptTime(event:Signed){return receipt.get(event);}
function gate(){
 assertHostedExecutor();
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_WEBHOOK_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_WEBHOOK_INBOX_ONLY')throw Error('DINE_IN_WEBHOOK_INBOX_DISABLED');
}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('DINE_IN_WEBHOOK_EVENT_INVALID');return v as Record<string,unknown>;}
const hash=(raw:Buffer)=>createHash('sha256').update(raw).digest('hex');
const aad=(r:Pick<Row,'event_id'|'intent_id'|'event_kind'|'body_hash'|'received_ms'>)=>Buffer.from(JSON.stringify([r.event_id,r.intent_id,r.event_kind,r.body_hash,String(r.received_ms)]));
export function createDineInWebhookInboxLab(c:Config){
 gate();
 if(!Buffer.isBuffer(c.key)||c.key.length!==32||!/^whsec_[A-Za-z0-9_]{12,}$/.test(c.secret))throw Error('DINE_IN_WEBHOOK_INBOX_CONFIG');
 const key=Buffer.from(c.key);
 async function local(){
  gate();
  for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.paymentsPool,'tala_payments_v2_test']] as const){
   const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(d?.db!==name||d.local!==true)throw Error('DINE_IN_WEBHOOK_INBOX_DB_ONLY');
  }
 }
 async function decode(row:Row):Promise<Signed>{
  const time=Number(row.received_ms);
  if(!Number.isSafeInteger(time)||time>Date.now()||row.envelope.length<29)throw Error('DINE_IN_WEBHOOK_INBOX_CORRUPT');
  const dec=createDecipheriv('aes-256-gcm',key,row.envelope.subarray(0,12));
  dec.setAAD(aad(row));dec.setAuthTag(row.envelope.subarray(12,28));
  const data=obj(JSON.parse(Buffer.concat([dec.update(row.envelope.subarray(28)),dec.final()]).toString('utf8')));
  if(typeof data.raw!=='string'||typeof data.signature!=='string')throw Error('DINE_IN_WEBHOOK_INBOX_CORRUPT');
  const raw=Buffer.from(data.raw,'base64');
  if(hash(raw)!==row.body_hash)throw Error('DINE_IN_WEBHOOK_INBOX_CORRUPT');
  await verifyM8TestSignature(c.secret,raw,data.signature,time);
  const signed={raw,signature:data.signature};receipt.set(signed,time);return signed;
 }
 return {
  async accept(raw:Buffer,signature:string){
   gate();
   const time=Date.now();
   await verifyM8TestSignature(c.secret,raw,signature,time);
   const event=obj(JSON.parse(raw.toString('utf8')));
   if(event.livemode!==false||typeof event.id!=='string'||!/^evt_[A-Za-z0-9]{4,128}$/.test(event.id)||typeof event.type!=='string')throw Error('DINE_IN_WEBHOOK_EVENT_INVALID');
   if(!allowed.has(event.type))return {accepted:false,ignored:true};
   const o=obj(obj(event.data).object),meta=obj(o.metadata);
   if(o.livemode===true||(!event.type.startsWith('refund.')&&o.livemode!==false))throw Error('DINE_IN_WEBHOOK_EVENT_INVALID');
   await local();
   let paymentId:string,orderId:string|null=null;
   if(event.type.startsWith('refund.')){
    const r=(await c.paymentsPool.query<{payment_id:string}>('SELECT payment_id FROM tala_payments_v2.refunds WHERE id=$1',[validUuid(String(meta.m8_refund_id))])).rows[0];
    if(!r)throw Error('DINE_IN_WEBHOOK_NOT_BOUND');paymentId=r.payment_id;
   }else{paymentId=validUuid(String(meta.m8_payment_id));orderId=validUuid(String(meta.order_id));}
   const rows=await c.integrationPool.query<{intent_id:string}>(`SELECT i.intent_id FROM tala_integration_v2.stripe_test_checkout_intents i
    JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
    JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
    WHERE i.m8_payment_id=$1 AND ($2::uuid IS NULL OR i.m1_order_id=$2)`,[paymentId,orderId]);
   if(rows.rowCount!==1||!rows.rows[0])throw Error('DINE_IN_WEBHOOK_NOT_BOUND');
   const r={event_id:event.id,intent_id:rows.rows[0].intent_id,event_kind:event.type,body_hash:hash(raw),received_ms:String(time)};
   const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
   cipher.setAAD(aad(r));const encrypted=Buffer.concat([cipher.update(JSON.stringify({raw:raw.toString('base64'),signature}),'utf8'),cipher.final()]);
   const envelope=Buffer.concat([nonce,cipher.getAuthTag(),encrypted]);
   const inserted=await c.integrationPool.query('INSERT INTO tala_integration_v2.dine_in_webhook_inbox(event_id,intent_id,event_kind,body_hash,received_ms,envelope) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(event_id) DO NOTHING',[r.event_id,r.intent_id,r.event_kind,r.body_hash,r.received_ms,envelope]);
   if(!inserted.rowCount){
    const prior=(await c.integrationPool.query<Row>('SELECT * FROM tala_integration_v2.dine_in_webhook_inbox WHERE event_id=$1',[r.event_id])).rows[0];
    if(!prior||prior.intent_id!==r.intent_id||prior.event_kind!==r.event_kind||prior.body_hash!==r.body_hash)throw Error('DINE_IN_WEBHOOK_REPLAY_CONFLICT');
   }
   return {accepted:true,ignored:false,replayed:!inserted.rowCount};
  },
  async readEvidence(candidate:{intentId:string}){
   await local();const id=validUuid(candidate.intentId);
   const rows=(await c.integrationPool.query<Row>("SELECT * FROM tala_integration_v2.dine_in_webhook_inbox WHERE intent_id=$1 AND event_kind IN ('checkout.session.completed','checkout.session.expired','payment_intent.succeeded') ORDER BY received_at,event_id LIMIT 21",[id])).rows;
   if(rows.length>20)throw Error('DINE_IN_WEBHOOK_REVIEW_REQUIRED');
   const complete=rows.filter(r=>r.event_kind==='checkout.session.completed'),expired=rows.filter(r=>r.event_kind==='checkout.session.expired'),paid=rows.filter(r=>r.event_kind==='payment_intent.succeeded');
   if(complete.length>1||expired.length>1||paid.length>1||expired.length&&(complete.length||paid.length))throw Error('DINE_IN_WEBHOOK_REVIEW_REQUIRED');
   if(complete[0]&&paid[0])return {kind:'paid' as const,sessionEvent:await decode(complete[0]),intentEvent:await decode(paid[0])};
   if(expired[0])return {kind:'expired' as const,sessionEvent:await decode(expired[0])};
   return null;
  },
  async replayRefunds(afterEventId?:string,limit=25){
   await local();if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('DINE_IN_WEBHOOK_INBOX_LIMIT');
   const rows=(await c.integrationPool.query<Row>("SELECT * FROM tala_integration_v2.dine_in_webhook_inbox WHERE event_kind LIKE 'refund.%' AND ($1::text IS NULL OR event_id>$1) ORDER BY event_id LIMIT $2",[afterEventId??null,limit+1])).rows;
   let applied=0,failed=0,cursor:string|null=null;
   for(const r of rows.slice(0,limit)){
    try{const event=await decode(r);await ingestArchivedM8StripeTestWebhook(c.paymentsPool,c.secret,event.raw,event.signature,Number(r.received_ms));applied++;}catch{failed++;}
    cursor=r.event_id;
   }
   return {applied,failed,nextCursor:rows.length>limit?cursor:null};
  }
 };
}
