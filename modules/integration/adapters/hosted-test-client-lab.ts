/** Host-only Stripe Checkout TEST transport. Never accept URLs or amounts
 * from a browser. No card numbers, live keys, transfers or payment claims. */
import {hostedCheckoutLabRequest,verifyCheckoutLabResponse,type CheckoutSnapshot} from '../../../src/modules/whatsapp/stripe-checkout-contract.ts';
import {hostedWindowEnabled} from './hosted-window-lab.js';
import {hasHostedEvidenceConflict} from './hosted-evidence-conflict.js';
const sessionPattern=/^cs_test_[A-Za-z0-9_]{8,256}$/;
const piPattern=/^pi_[A-Za-z0-9]{4,128}$/;
export function assertHostedExecutor(){
 if(!hostedWindowEnabled()||process.env.TALA_HOSTED_EXECUTOR_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M13_HOSTED_EXECUTOR_DISABLED');
}
export function createHostedTestClient(options:{apiKey:string;transport?:typeof fetch}){
 assertHostedExecutor();
 if(!/^sk_test_[A-Za-z0-9_]{12,}$/.test(options.apiKey))throw Error('M13_TEST_KEY_REQUIRED');
 const transport=options.transport??fetch;
 if(!options.transport&&process.env.TALA_HOSTED_REMOTE_APPROVAL!=='I_APPROVE_REMOTE_STRIPE_TEST_SESSION_ONLY')throw Error('M13_HOSTED_REMOTE_DISABLED');
 async function request(method:'GET'|'POST',path:string,body?:string,key?:string,resource:'sessions'|'events'='sessions'){
  assertHostedExecutor();
  if(!options.transport&&process.env.TALA_HOSTED_REMOTE_APPROVAL!=='I_APPROVE_REMOTE_STRIPE_TEST_SESSION_ONLY')throw Error('M13_HOSTED_REMOTE_DISABLED');
  if(resource==='events'&&method!=='GET')throw Error('M13_HOSTED_REQUEST_INVALID');
  const response=await transport('https://api.stripe.com/v1/'+(resource==='events'?'events':'checkout/sessions')+path,{method,headers:{Authorization:'Bearer '+options.apiKey,'Stripe-Version':'2026-10-28.endive',...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body}),redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>{throw Error('M13_HOSTED_NETWORK_UNCERTAIN')});
  if(!response.ok||!response.body)throw Error('M13_HOSTED_NETWORK_UNCERTAIN');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let count=0;
  try{while(true){const p=await reader.read();if(p.done)break;count+=p.value.byteLength;if(count>65536){await reader.cancel();throw Error('M13_HOSTED_RESPONSE_INVALID');}chunks.push(p.value);}}finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}catch{throw Error('M13_HOSTED_RESPONSE_INVALID');}
 }
 return {
  /** Read-only diagnostic: never turn an API result into a signed webhook.
   * Return only matching references for official Stripe redelivery. Empty or
   * incomplete results cannot authorize cancellation or release. */
  async findRecoveryEvents(expected:{orderId:string;paymentId:string;totalMinor:string;expires:number;created:number;sessionId:string|null}){
   assertHostedExecutor();
   if(process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw Error('DINE_IN_HOSTED_RECOVERY_DISABLED');
   const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
   const evt=/^evt_[A-Za-z0-9]{4,128}$/;
   const now=Math.floor(Date.now()/1000);
   if(!uuid.test(expected.orderId)||!uuid.test(expected.paymentId)||!/^[1-9][0-9]{0,8}$/.test(expected.totalMinor)||!Number.isSafeInteger(expected.created)||expected.created<=0||expected.created>now||!Number.isSafeInteger(expected.expires)||expected.expires<=expected.created||(expected.sessionId!==null&&!sessionPattern.test(expected.sessionId)))throw Error('M13_HOSTED_RECOVERY_INVALID');
   const types=['checkout.session.completed','checkout.session.expired','payment_intent.succeeded'];
   const retainedFrom=Math.max(expected.created-300,now-29*86400),events:{eventId:string;type:string}[]=[];
   let after:string|undefined,hasMore=true;
   const sessionIds=new Set<string>(),paymentIntentIds=new Set<string>();
   for(let n=0;n<4&&hasMore;n++){
    const query=new URLSearchParams({limit:'5','created[gte]':String(retainedFrom),'created[lte]':String(now)});
    for(const type of types)query.append('types[]',type);
    if(after)query.set('starting_after',after);
    const raw=await request('GET','?'+query.toString(),undefined,undefined,'events');
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_HOSTED_RESPONSE_INVALID');
    const page=raw as {object?:unknown;data?:unknown;has_more?:unknown};
    if(page.object!=='list'||!Array.isArray(page.data)||page.data.length>5||typeof page.has_more!=='boolean'||(page.has_more&&!page.data.length))throw Error('M13_HOSTED_RESPONSE_INVALID');
    hasMore=page.has_more;
    for(const event of page.data){
     if(!event||event.object!=='event'||event.livemode!==false||!evt.test(event.id??'')||!types.includes(event.type)||!Number.isSafeInteger(event.created)||event.created<retainedFrom||event.created>now)throw Error('M13_HOSTED_RESPONSE_INVALID');
     const obj=event.data?.object,meta=obj?.metadata;
     if(!meta||meta.order_id!==expected.orderId||meta.m8_payment_id!==expected.paymentId)continue;
     if(obj.livemode!==false||obj.currency!=='mxn')throw Error('M13_HOSTED_EVENT_MISMATCH');
     if(event.type==='payment_intent.succeeded'){
      if(obj.object!=='payment_intent'||!piPattern.test(obj.id??'')||obj.status!=='succeeded'||obj.amount!==Number(expected.totalMinor)||obj.amount_received!==Number(expected.totalMinor))throw Error('M13_HOSTED_EVENT_MISMATCH');
      paymentIntentIds.add(obj.id);
     }else{
      if(obj.object!=='checkout.session'||!sessionPattern.test(obj.id??'')||(expected.sessionId&&obj.id!==expected.sessionId)||obj.client_reference_id!==expected.orderId||obj.mode!=='payment'||obj.amount_total!==Number(expected.totalMinor)||obj.expires_at!==expected.expires)throw Error('M13_HOSTED_EVENT_MISMATCH');
      if(event.type==='checkout.session.completed'&&(obj.status!=='complete'||obj.payment_status!=='paid'||!piPattern.test(obj.payment_intent??'')))throw Error('M13_HOSTED_EVENT_MISMATCH');
      if(event.type==='checkout.session.expired'&&(obj.status!=='expired'||obj.payment_status!=='unpaid'||obj.payment_intent!==null))throw Error('M13_HOSTED_EVENT_MISMATCH');
      sessionIds.add(obj.id);if(obj.payment_intent)paymentIntentIds.add(obj.payment_intent);
     }
     if(!events.some(e=>e.eventId===event.id))events.push({eventId:event.id,type:event.type});
    }
    const next=page.data.at(-1)?.id;
    if(hasMore&&(!next||next===after))throw Error('M13_HOSTED_RESPONSE_INVALID');
    after=next;
   }
   if(sessionIds.size>1||paymentIntentIds.size>1||hasHostedEvidenceConflict(events.map(e=>e.type)))throw Error('M13_HOSTED_EVENT_MISMATCH');
   return {events,scanComplete:!hasMore&&retainedFrom<=expected.created,requiresSignedRedelivery:true as const,paymentConfirmed:false as const,testOnly:true as const};
  },
  /** Recover a lost creation response via authenticated GET, never a fresh POST.
   * Require a complete bounded scan and exact immutable local references.
   * Terminal sessions remain subject to signed webhook reconciliation. */
  async findClaimedOpenSession(snapshot:CheckoutSnapshot,expires:number,claimedAt:number){
   assertHostedExecutor();
   if(process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw Error('DINE_IN_HOSTED_RECOVERY_DISABLED');
   const now=Math.floor(Date.now()/1000);
   if(!Number.isSafeInteger(claimedAt)||claimedAt<=0||claimedAt>now||!Number.isSafeInteger(expires)||expires<=now||expires-claimedAt>86400)throw Error('M13_HOSTED_RECOVERY_INVALID');
   let after:string|undefined,hasMore=true,found:string|undefined;
   const lower=Math.max(0,claimedAt-300);
   for(let index=0;index<4&&hasMore;index++){
    const params=new URLSearchParams({'created[gte]':String(lower),'created[lte]':String(now),limit:'5',...(after?{starting_after:after}:{})});
    const raw=await request('GET','?'+params.toString());
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_HOSTED_RESPONSE_INVALID');
    const page=raw as {object?:unknown;data?:unknown;has_more?:unknown};
    if(page.object!=='list'||!Array.isArray(page.data)||page.data.length>5||typeof page.has_more!=='boolean'||(page.has_more&&!page.data.length))throw Error('M13_HOSTED_RESPONSE_INVALID');
    hasMore=page.has_more;
    for(const session of page.data){
     if(!session||session.object!=='checkout.session'||session.livemode!==false||!sessionPattern.test(session.id??'')||!Number.isSafeInteger(session.created)||session.created<lower||session.created>now)throw Error('M13_HOSTED_RESPONSE_INVALID');
     const meta=session.metadata;
     if(meta?.order_id!==snapshot.orderId||meta?.m8_payment_id!==snapshot.paymentId)continue;
     if(session.client_reference_id!==snapshot.orderId||session.mode!=='payment'||session.currency!=='mxn'||session.amount_total!==Number(snapshot.totalMinor)||session.expires_at!==expires)throw Error('M13_HOSTED_EVENT_MISMATCH');
     if(found&&found!==session.id)throw Error('M13_HOSTED_SESSION_CONFLICT');
     // No URL or monetary state can be inferred for a terminal session.
     if(session.status!=='open'||session.payment_status!=='unpaid'||session.payment_intent!==null)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
     found=session.id;
    }
    const next=page.data.at(-1)?.id;
    if(hasMore&&(!next||next===after))throw Error('M13_HOSTED_RESPONSE_INVALID');
    after=next;
   }
   if(hasMore||!found)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
   return found;
  },
  async create(snapshot:CheckoutSnapshot,requestBody:string,expires:number){
   const body=new URLSearchParams(requestBody);
   const success=body.get('success_url');if(!success)throw Error('M13_HOSTED_REQUEST_INVALID');
   const expected=new URLSearchParams(hostedCheckoutLabRequest(snapshot,new URL(success).origin).body);expected.set('expires_at',String(expires));
   if(expected.toString()!==body.toString())throw Error('M13_HOSTED_REQUEST_INVALID');
   if(body.get('expires_at')!==String(expires)||expires-Math.floor(Date.now()/1000)<1800||body.get('metadata[m8_payment_id]')!==snapshot.paymentId||body.get('client_reference_id')!==snapshot.orderId||body.get('line_items[0][price_data][unit_amount]')!==snapshot.totalMinor)throw Error('M13_HOSTED_REQUEST_INVALID');
   const raw=await request('POST','',body.toString(),'te-checkout-'+snapshot.paymentId);
   const result=verifyCheckoutLabResponse(raw,snapshot);
   if((raw as Record<string,unknown>).expires_at!==expires)throw Error('M13_HOSTED_EXPIRY_MISMATCH');
   return result;
  },
  /** Only for an already persisted, owner-authorized Checkout session. */
  async readOpenLink(sessionId:string,snapshot:CheckoutSnapshot,expires:number){
   if(!sessionPattern.test(sessionId)||!Number.isSafeInteger(expires)||expires<=Math.floor(Date.now()/1000))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
   const raw=await request('GET','/'+encodeURIComponent(sessionId));
   const verified=verifyCheckoutLabResponse(raw,snapshot);
   const r=raw as Record<string,unknown>;
   if(verified.sessionId!==sessionId||r.expires_at!==expires||r.payment_intent!==null||expires<=Math.floor(Date.now()/1000))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
   const url=new URL(verified.url);
   if(!url.pathname.split('/').includes(sessionId))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
   return {url:url.href,sessionId,expiresAt:new Date(expires*1000).toISOString(),paymentConfirmed:false as const,testOnly:true as const};
  },
  async retrieve(sessionId:string,expected:{orderId:string;paymentId:string;totalMinor:string;expires:number}){
   if(!sessionPattern.test(sessionId))throw Error('M13_HOSTED_SESSION_INVALID');
   const raw=await request('GET','/'+encodeURIComponent(sessionId));
   if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_HOSTED_RESPONSE_INVALID');
   const r=raw as Record<string,unknown>,meta=r.metadata as Record<string,unknown>|undefined;
   if(r.object!=='checkout.session'||r.id!==sessionId||r.livemode!==false||r.mode!=='payment'||r.currency!=='mxn'||r.amount_total!==Number(expected.totalMinor)||r.client_reference_id!==expected.orderId||meta?.order_id!==expected.orderId||meta?.m8_payment_id!==expected.paymentId||r.expires_at!==expected.expires||!['open','complete','expired'].includes(String(r.status))||!['paid','unpaid'].includes(String(r.payment_status)))throw Error('M13_HOSTED_RESPONSE_INVALID');
   const intent=typeof r.payment_intent==='string'&&piPattern.test(r.payment_intent)?r.payment_intent:null;
   if(r.payment_intent!==null&&!intent)throw Error('M13_HOSTED_RESPONSE_INVALID');
   if(r.payment_status==='paid'&&(r.status!=='complete'||!intent))throw Error('M13_HOSTED_RESPONSE_INVALID');
   return {sessionId,status:String(r.status),paymentStatus:String(r.payment_status),intentId:intent,testOnly:true as const};
  }
 };
}
