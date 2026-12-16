/** M13 LAB2: synthetic lifecycle only. No Stripe calls, M8 writes or actual funds. */
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {whatsappTx,type WhatsAppLabConfig} from './db.ts';
import {hostedCheckoutLabRequest,connectAllocationLab,type CheckoutSnapshot,type ConnectAccount} from './stripe-checkout-contract.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
export function fixtureHash(s:CheckoutSnapshot){
 const request=hostedCheckoutLabRequest(s,'https://checkout.example.test');
 return sha(JSON.stringify([request.body,s.policyVersion,s.quote.fulfillment,s.quote.deliveryFeeMinor.toString(),s.quote.driverBaseMinor.toString(),s.quote.tipMinor.toString(),s.quote.lines.map(l=>[l.unitMinor.toString(),l.quantity])]));
}
export async function openSyntheticCheckout(config:WhatsAppLabConfig,input:{fixtureId:string,snapshot:CheckoutSnapshot,method:'checkout'|'standalone'}){
 const s=input.snapshot,digest=fixtureHash(s);
 if(!uuid.test(input.fixtureId)||!['checkout','standalone'].includes(input.method))throw Error('M13_FIXTURE_INVALID');
 const session=input.method==='checkout'?'cs_test_lab_'+sha(input.fixtureId).slice(0,40):null;
 return whatsappTx(config,async c=>{
  await c.query("INSERT INTO tala_whatsapp_v2.sim_checkout(fixture_id,order_id,payment_id,request_hash,method,session_id,total_minor,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'open',clock_timestamp()+interval '30 minutes') ON CONFLICT DO NOTHING",[input.fixtureId,s.orderId,s.paymentId,digest,input.method,session,s.totalMinor]);
  const r=await c.query<{fixture_id:string,order_id:string,payment_id:string,request_hash:string,method:string,session_id:string|null,state:string}>('SELECT fixture_id,order_id,payment_id,request_hash,method,session_id,state FROM tala_whatsapp_v2.sim_checkout WHERE fixture_id=$1 FOR UPDATE',[input.fixtureId]);
  const row=r.rows[0];
  if(!row||row.order_id!==s.orderId||row.payment_id!==s.paymentId||row.request_hash!==digest||row.method!==input.method)throw Error('M13_FIXTURE_CONFLICT');
  return {fixtureId:row.fixture_id,sessionId:row.session_id,state:row.state,synthetic:true as const,executable:false as const};
 });
}
type Event={id:string,fixtureId:string,sessionId:string,kind:'completed'|'expired',amountMinor:string,currency:'MXN',paid:boolean,synthetic:true};
function parseEvent(raw:Buffer):Event{
 if(raw.length>4096)throw Error('M13_SIM_EVENT_INVALID');
 const v=JSON.parse(raw.toString('utf8')) as Event;
 if(!v||typeof v!=='object'||Object.keys(v).length!==8||v.synthetic!==true||!/^evt_[A-Za-z0-9_]{8,128}$/.test(v.id)||!uuid.test(v.fixtureId)||!/^cs_test_lab_[a-f0-9]{40}$/.test(v.sessionId)||!['completed','expired'].includes(v.kind)||typeof v.amountMinor!=='string'||!/^[1-9][0-9]{0,7}$/.test(v.amountMinor)||v.currency!=='MXN'||typeof v.paid!=='boolean')throw Error('M13_SIM_EVENT_INVALID');
 return v;
}
/** Dedicated synthetic signature format. Not Stripe-Signature, never forwarded to M8. */
export async function ingestSyntheticCheckoutEvent(config:WhatsAppLabConfig,input:{raw:Buffer,signature:string,secret:Buffer}){
 if(!Buffer.isBuffer(input.secret)||input.secret.length<32||!Buffer.isBuffer(input.raw)||input.raw.length>4096||!/^lab-v1=[a-f0-9]{64}$/.test(input.signature))throw Error('M13_SIM_SIGNATURE_INVALID');
 const expected=createHmac('sha256',input.secret).update(input.raw).digest('hex');
 if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(input.signature.slice(7),'hex')))throw Error('M13_SIM_SIGNATURE_INVALID');
 const e=parseEvent(input.raw),fingerprint=sha(input.raw.toString('base64'));
 return whatsappTx(config,async c=>{
  const r=await c.query<{session_id:string,method:string,total_minor:string,state:string,active:boolean}>("SELECT session_id,method,total_minor::text,state,expires_at>clock_timestamp() AS active FROM tala_whatsapp_v2.sim_checkout WHERE fixture_id=$1 FOR UPDATE",[e.fixtureId]);
  const row=r.rows[0];
  if(!row||row.method!=='checkout'||row.session_id!==e.sessionId||row.total_minor!==e.amountMinor)throw Error('M13_SIM_EVENT_MISMATCH');
  const prior=await c.query<{fixture_id:string,fingerprint:string,outcome:string}>('SELECT fixture_id,fingerprint,outcome FROM tala_whatsapp_v2.sim_checkout_events WHERE event_id=$1',[e.id]);
  if(prior.rows[0]){
   if(prior.rows[0].fixture_id!==e.fixtureId||prior.rows[0].fingerprint!==fingerprint)throw Error('M13_SIM_EVENT_CONFLICT');
   return {outcome:prior.rows[0].outcome,replayed:true,synthetic:true as const};
  }
  let outcome='ignored';
  if(e.kind==='completed'&&e.paid&&row.state==='open')outcome=row.active?'paid_simulated':'review';
  else if(e.kind==='completed'&&e.paid&&row.state==='expired')outcome='review';
  else if(e.kind==='expired'&&!e.paid&&row.state==='open')outcome='expired';
  if(outcome!=='ignored')await c.query('UPDATE tala_whatsapp_v2.sim_checkout SET state=$2 WHERE fixture_id=$1',[e.fixtureId,outcome]);
  await c.query('INSERT INTO tala_whatsapp_v2.sim_checkout_events(event_id,fixture_id,fingerprint,outcome) VALUES($1,$2,$3,$4)',[e.id,e.fixtureId,fingerprint,outcome]);
  return {outcome,replayed:false,synthetic:true as const};
 });
}
/** Test-only host evidence. Not an authorization, journal or provider settlement. */
export async function simulateConnectRelease(config:WhatsAppLabConfig,input:{fixtureId:string,snapshot:CheckoutSnapshot,merchant:ConnectAccount,driver?:ConnectAccount,proof:{synthetic:true,fulfilled:true,ledgerChecked:true,approved:true}}){
 if(input.proof?.synthetic!==true||input.proof.fulfilled!==true||input.proof.ledgerChecked!==true||input.proof.approved!==true)throw Error('M13_SIM_RELEASE_DENIED');
 const allocation=connectAllocationLab(input.snapshot,input.merchant,input.driver);
 const digest=fixtureHash(input.snapshot);
 const proof=sha(JSON.stringify({digest,allocation,proof:input.proof}));
 return whatsappTx(config,async c=>{
  const r=await c.query<{state:string,request_hash:string}>('SELECT state,request_hash FROM tala_whatsapp_v2.sim_checkout WHERE fixture_id=$1 FOR UPDATE',[input.fixtureId]);
  if(r.rows[0]?.state!=='paid_simulated'||r.rows[0].request_hash!==digest)throw Error('M13_SIM_RELEASE_DENIED');
  const allocations=[allocation.merchant,...(allocation.driver?[allocation.driver]:[])];
  const old=await c.query<{role:string,destination:string,amount_minor:string,proof_hash:string}>('SELECT role,destination,amount_minor::text,proof_hash FROM tala_whatsapp_v2.sim_connect_release WHERE fixture_id=$1',[input.fixtureId]);
  if(old.rows.length){
   if(old.rows.length!==allocations.length||allocations.some(a=>!old.rows.some(o=>o.role===a.role&&o.destination===a.destination&&o.amount_minor===a.amountMinor&&o.proof_hash===proof)))throw Error('M13_SIM_RELEASE_CONFLICT');
   return {simulated:true as const,replayed:true,transferAuthorized:false as const};
  }
  for(const a of allocations)await c.query('INSERT INTO tala_whatsapp_v2.sim_connect_release(fixture_id,role,destination,amount_minor,proof_hash) VALUES($1,$2,$3,$4,$5)',[input.fixtureId,a.role,a.destination,a.amountMinor,proof]);
  return {simulated:true as const,replayed:false,transferAuthorized:false as const};
 });
}
