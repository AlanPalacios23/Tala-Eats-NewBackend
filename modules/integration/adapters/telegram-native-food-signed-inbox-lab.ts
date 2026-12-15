/** Host-only durable signed evidence for native pickup. Reuse the existing
 * claim-backed encrypted inbox; distinct encryption domain and order scope.
 * No HTTP listener, synthetic signing, Checkout issuance or stock mutation. */
import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes} from 'node:crypto';
import type {Pool} from 'pg';
import {validUuid} from '../src/events.js';
import {assertHostedExecutor} from './hosted-test-client-lab.js';
import {verifyM8TestSignature,verifyReceivedM8TestSignature} from './m8-test-boundary.js';
import {hasHostedEvidenceConflict} from './hosted-evidence-conflict.js';
type Host={authenticated?:boolean;canReconcileHostedTest?:boolean};
type Signed={raw:Buffer;signature:string;receivedAt:number};
type Evidence={kind:'expired';sessionEvent:Signed}|{kind:'paid';sessionEvent:Signed;intentEvent:Signed};
const kinds=['checkout.session.completed','checkout.session.expired','payment_intent.succeeded'] as const;
type Kind=typeof kinds[number];
const prefix=/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const customPrefix=/^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const deliveryPrefix=/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function guard(host:Host,custom=false,delivery=false){
 assertHostedExecutor();
 if(delivery){
  if(process.env.TALA_HOSTED_NATIVE_DELIVERY_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_DURABLE_INBOX_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||process.env.TALA_DINE_IN_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('NATIVE_DELIVERY_INBOX_DISABLED');
  return;
 }
 if(custom){
  if(process.env.TALA_HOSTED_CUSTOM_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_DURABLE_INBOX_ONLY'||process.env.TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||process.env.TALA_DINE_IN_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('M11_CUSTOM_HOSTED_INBOX_DISABLED');
  return;
 }
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_DURABLE_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_DURABLE_EVIDENCE_ONLY'||process.env.TALA_DINE_IN_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('TELEGRAM_NATIVE_INBOX_DISABLED');
}
function parse(raw:Buffer){
 if(!Buffer.isBuffer(raw)||raw.length<2||raw.length>65536)throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
 const event=JSON.parse(raw.toString('utf8')),obj=event?.data?.object;
 if(event?.livemode!==false||obj?.livemode!==false||typeof event.id!=='string'||!/^evt_[A-Za-z0-9]{4,128}$/.test(event.id)||!kinds.includes(event.type))throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
 const kind=event.type as Kind;
 if((kind==='payment_intent.succeeded'&&(obj.object!=='payment_intent'||obj.status!=='succeeded'))||(kind==='checkout.session.completed'&&(obj.object!=='checkout.session'||obj.status!=='complete'||obj.payment_status!=='paid'))||(kind==='checkout.session.expired'&&(obj.object!=='checkout.session'||obj.status!=='expired'||obj.payment_status!=='unpaid'||obj.payment_intent!==null)))throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
 return {eventId:event.id as string,kind,paymentId:validUuid(obj.metadata?.m8_payment_id),orderId:validUuid(obj.metadata?.order_id)};
}
export function createNativeFoodSignedInboxLab(pool:Pool,host:Host,secret:string){return createPickupInbox(pool,host,secret,false);}
export function createCustomHostedSignedInboxLab(pool:Pool,host:Host,secret:string){return createPickupInbox(pool,host,secret,true);}
export function createNativeDeliverySignedInboxLab(pool:Pool,host:Host,secret:string){return createPickupInbox(pool,host,secret,false,true);}
function createPickupInbox(pool:Pool,host:Host,secret:string,custom:boolean,delivery=false){
 guard(host,custom,delivery);
 if(typeof secret!=='string'||!/^whsec_[A-Za-z0-9_]{16,}$/.test(secret))throw Error('TELEGRAM_NATIVE_INBOX_SECRET');
 const domain=delivery?'native-food-delivery':custom?'custom-review':'native-food-pickup';
 const key=Buffer.from(hkdfSync('sha256',secret,'tala-eats',domain+'-inbox-v1',32));
 const hash=(raw:Buffer)=>createHash('sha256').update(raw).digest('hex');
 const aad=(intentId:string,kind:string,eventId:string)=>Buffer.from([domain,intentId,kind,eventId].join('|'));
 async function local(){
  guard(host,custom,delivery);
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!=='tala_integration_v2_test'||d.local!==true)throw Error('TELEGRAM_NATIVE_INBOX_DB_ONLY');
 }
 async function scope(intentId:string|null,paymentId:string|null,orderId:string|null){
  const rows=(await pool.query<{intent_id:string;idempotency_key:string;m1_order_id:string;m8_payment_id:string;state:string}>(`
   SELECT i.intent_id,i.idempotency_key,i.m1_order_id,i.m8_payment_id,i.state
   FROM tala_integration_v2.stripe_test_checkout_intents i
   JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
   JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
   WHERE ($1::uuid IS NULL OR i.intent_id=$1) AND ($2::uuid IS NULL OR i.m8_payment_id=$2) AND ($3::uuid IS NULL OR i.m1_order_id=$3)
   AND i.idempotency_key LIKE $4 AND i.state IN ('payment_created','verified','expired')
   AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)
   AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
   LIMIT 2`,[intentId,paymentId,orderId,domain+'-%'])).rows;
  if(rows.length!==1||!(delivery?deliveryPrefix:custom?customPrefix:prefix).test(rows[0]!.idempotency_key))throw Error('TELEGRAM_NATIVE_INBOX_SCOPE');
  return rows[0]!;
 }
 return {
  async receive(raw:Buffer,signature:string){
   await local();
   if(typeof signature!=='string'||signature.length>4096)throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
   if(!Buffer.isBuffer(raw)||raw.length>65536)throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
   const receivedAt=Date.now();
   await verifyM8TestSignature(secret,raw,signature);
   await verifyReceivedM8TestSignature(secret,raw,signature,receivedAt);
   const e=parse(raw),row=await scope(null,e.paymentId,e.orderId);
   if(row.state!=='payment_created')return {intentId:row.intent_id,recorded:false,terminal:true};
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
   cipher.setAAD(aad(row.intent_id,e.kind,e.eventId));
   const body=Buffer.concat([cipher.update(JSON.stringify({body:raw.toString('base64'),signature,receivedAt})),cipher.final()]);
   const sealed=Buffer.concat([iv,cipher.getAuthTag(),body]),digest=hash(raw);
   const stamp=Number(signature.split(',').find(field=>field.startsWith('t='))?.slice(2));
   if(!Number.isSafeInteger(stamp))throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
   const stored=await pool.query(`INSERT INTO tala_integration_v2.table_signed_inbox(intent_id,kind,event_id,sealed,expires_at,received_at_ms,body_sha256)
     VALUES($1,$2,$3,$4,to_timestamp($5)+interval '5 minutes',$6,$7) ON CONFLICT(intent_id,kind) DO NOTHING`,[row.intent_id,e.kind,e.eventId,sealed,stamp,receivedAt,digest]);
   if(stored.rowCount!==1){
    const prior=(await pool.query<{event_id:string;body_sha256:string}>('SELECT event_id,body_sha256 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1 AND kind=$2',[row.intent_id,e.kind])).rows[0];
    if(!prior||prior.event_id!==e.eventId||prior.body_sha256!==digest)throw Error('TELEGRAM_NATIVE_INBOX_CONFLICT');
   }
   return {intentId:row.intent_id,recorded:stored.rowCount===1,terminal:false};
  },
  async read(intentId:string):Promise<Evidence|null>{
   await local();
   const row=await scope(validUuid(intentId),null,null);
   if(row.state!=='payment_created')return null;
   const rows=(await pool.query<{kind:Kind;event_id:string;sealed:Buffer;received_at_ms:string|null;body_sha256:string|null}>('SELECT kind,event_id,sealed,received_at_ms,body_sha256 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1',[row.intent_id])).rows;
   if(hasHostedEvidenceConflict(rows.map(r=>r.kind)))throw Error('TELEGRAM_NATIVE_INBOX_CONFLICT');
   const events=new Map<Kind,Signed>();
   for(const r of rows){
    const cipher=createDecipheriv('aes-256-gcm',key,r.sealed.subarray(0,12));cipher.setAAD(aad(row.intent_id,r.kind,r.event_id));cipher.setAuthTag(r.sealed.subarray(12,28));
    const d=JSON.parse(Buffer.concat([cipher.update(r.sealed.subarray(28)),cipher.final()]).toString('utf8'));
    const raw=Buffer.from(d.body,'base64'),receivedAt=Number(r.received_at_ms),e=parse(raw);
    if(r.received_at_ms===null||!Number.isSafeInteger(receivedAt)||receivedAt!==d.receivedAt||receivedAt>Date.now()||hash(raw)!==r.body_sha256||e.kind!==r.kind||e.eventId!==r.event_id||e.orderId!==row.m1_order_id||e.paymentId!==row.m8_payment_id||typeof d.signature!=='string')throw Error('TELEGRAM_NATIVE_INBOX_RECEIPT_INVALID');
    await verifyReceivedM8TestSignature(secret,raw,d.signature,receivedAt);
    events.set(r.kind,{raw,signature:d.signature,receivedAt});
   }
   const expired=events.get('checkout.session.expired'),sessionEvent=events.get('checkout.session.completed'),intentEvent=events.get('payment_intent.succeeded');
   if(expired)return {kind:'expired',sessionEvent:expired};
   return sessionEvent&&intentEvent?{kind:'paid',sessionEvent,intentEvent}:null;
  }
 };
}

/** Route a signed terminal event by durable order/payment ownership, not by
 * browser paths or untrusted metadata alone. No second HTTP listener.
 * Null means unrelated; known native events must never be acknowledged by
 * the table handler when the native consumer is disabled or scope is invalid. */
export async function receiveNativeFoodWebhookIfScopedLab(pool:Pool,host:Host,secret:string,raw:Buffer,signature:string,inbox?:ReturnType<typeof createNativeFoodSignedInboxLab>){
 return receiveScopedPickup(pool,host,secret,raw,signature,false,inbox);
}
export async function receiveCustomHostedWebhookIfScopedLab(pool:Pool,host:Host,secret:string,raw:Buffer,signature:string,inbox?:ReturnType<typeof createCustomHostedSignedInboxLab>){
 return receiveScopedPickup(pool,host,secret,raw,signature,true,inbox);
}
export async function receiveNativeDeliveryWebhookIfScopedLab(pool:Pool,host:Host,secret:string,raw:Buffer,signature:string,inbox?:ReturnType<typeof createNativeDeliverySignedInboxLab>){
 return receiveScopedPickup(pool,host,secret,raw,signature,false,inbox,true);
}
async function receiveScopedPickup(pool:Pool,host:Host,secret:string,raw:Buffer,signature:string,custom:boolean,inbox?:ReturnType<typeof createPickupInbox>,delivery=false){
 assertHostedExecutor();
 if(host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('TELEGRAM_NATIVE_INBOX_DISABLED');
 if(!Buffer.isBuffer(raw)||raw.length<2||raw.length>65536||typeof signature!=='string'||signature.length>4096)throw Error('TELEGRAM_NATIVE_INBOX_EVENT_INVALID');
 await verifyM8TestSignature(secret,raw,signature);
 const event=JSON.parse(raw.toString('utf8'));
 if(!kinds.includes(event?.type))return null;
 const obj=event?.data?.object;
 const payment=obj?.metadata?.m8_payment_id,order=obj?.metadata?.order_id;
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
 const paymentId=typeof payment==='string'&&uuid.test(payment)?payment:null;
 const orderId=typeof order==='string'&&uuid.test(order)?order:null;
 if(!paymentId&&!orderId)return null;
 const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(d?.db!=='tala_integration_v2_test'||d.local!==true)throw Error('TELEGRAM_NATIVE_INBOX_DB_ONLY');
 const rows=(await pool.query<{intent_id:string}>(`
  SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents
  WHERE idempotency_key ~ $3
  AND (($1::uuid IS NOT NULL AND m8_payment_id=$1) OR ($2::uuid IS NOT NULL AND m1_order_id=$2))
  LIMIT 2`,[paymentId,orderId,(delivery?deliveryPrefix:custom?customPrefix:prefix).source])).rows;
 if(!rows.length)return null;
 if(rows.length!==1||!paymentId||!orderId)throw Error('TELEGRAM_NATIVE_INBOX_SCOPE');
 if(!inbox)throw Error(delivery?'NATIVE_DELIVERY_INBOX_DISABLED':custom?'M11_CUSTOM_HOSTED_INBOX_DISABLED':'TELEGRAM_NATIVE_INBOX_DISABLED');
 const result=await inbox.receive(raw,signature);
 if(result.intentId!==rows[0]!.intent_id)throw Error('TELEGRAM_NATIVE_INBOX_SCOPE');
 return result;
}
