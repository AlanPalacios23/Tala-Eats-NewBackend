/** Durable host-only session creation, no URL delivered to Telegram.
 * Keep the existing M8 hosted-payment freeze until signed payment binding
 * and stock compensation are certified. Never interpret Session creation as payment. */
import {createHash} from 'node:crypto';
import {prepareOwnedCheckoutPlanLab,type CheckoutPlanLabConfig} from './owned-checkout-plan-lab.js';
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
type Config=CheckoutPlanLabConfig&Parameters<typeof readTelegramCustomerLinkLab>[0];
type Client=ReturnType<typeof createHostedTestClient>;
type Input={initData:string;sessionToken:string;orderId:string;paymentId:string};
export async function createTelegramHostedSessionLab(c:Config,client:Client,host:{authenticated?:boolean;canCreateHostedTest?:boolean},p:Input){
 assertHostedExecutor();
 if(host?.authenticated!==true||host.canCreateHostedTest!==true)throw Error('M13_HOSTED_HOST_DENIED');
 const link=await readTelegramCustomerLinkLab(c,p);if(!link.linked||link.revoked)throw Error('TELEGRAM_CHECKOUT_LINK_REQUIRED');
 const plan=await prepareOwnedCheckoutPlanLab(c,p),db=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await db.query<{locked:boolean}>("SELECT pg_try_advisory_lock(hashtextextended($1,8531)) AS locked",[plan.intentId])).rows[0]?.locked===true;
  if(!locked)throw Error('M13_HOSTED_BUSY');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id FROM tala_integration_v2.hosted_checkout_windows w LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=w.intent_id WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,p.paymentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_WINDOW_REQUIRED');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const fingerprint=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(fingerprint!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  if(row.session_id){
   const status=await client.retrieve(row.session_id,{orderId:p.orderId,paymentId:p.paymentId,totalMinor:plan.snapshot.totalMinor,expires:row.expires});
   return {sessionId:status.sessionId,status:status.status,paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:true as const,commercialReady:false as const,testOnly:true as const};
  }
  // Claim persists even if the remote response is lost. A retry must use
  // the original digest and Stripe key, never a new session or expiry.
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1) ON CONFLICT DO NOTHING",[plan.intentId]);
  const result=await client.create(plan.snapshot,body.toString(),row.expires);
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,result.sessionId]);
  const saved=(await db.query<{session_id:string}>("SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1",[plan.intentId])).rows[0];
  if(saved?.session_id!==result.sessionId)throw Error('M13_HOSTED_SESSION_CONFLICT');
  return {sessionId:result.sessionId,status:'open',paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:false as const,commercialReady:false as const,testOnly:true as const};
 }finally{if(locked)try{await db.query("SELECT pg_advisory_unlock(hashtextextended($1,8531))",[plan.intentId]);}catch{destroy=true;}db.release(destroy);}
}
