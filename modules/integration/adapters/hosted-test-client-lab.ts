/** Host-only Stripe Checkout TEST transport. Never accept URLs or amounts
 * from a browser. No card numbers, live keys, transfers or payment claims. */
import {hostedCheckoutLabRequest,verifyCheckoutLabResponse,type CheckoutSnapshot} from '../../../src/modules/whatsapp/stripe-checkout-contract.ts';
import {hostedWindowEnabled} from './hosted-window-lab.js';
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
 async function request(method:'GET'|'POST',path:string,body?:string,key?:string){
  assertHostedExecutor();
  if(!options.transport&&process.env.TALA_HOSTED_REMOTE_APPROVAL!=='I_APPROVE_REMOTE_STRIPE_TEST_SESSION_ONLY')throw Error('M13_HOSTED_REMOTE_DISABLED');
  const response=await transport('https://api.stripe.com/v1/checkout/sessions'+path,{method,headers:{Authorization:'Bearer '+options.apiKey,'Stripe-Version':'2026-10-28.endive',...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body}),redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>{throw Error('M13_HOSTED_NETWORK_UNCERTAIN')});
  if(!response.ok||!response.body)throw Error('M13_HOSTED_NETWORK_UNCERTAIN');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let count=0;
  try{while(true){const p=await reader.read();if(p.done)break;count+=p.value.byteLength;if(count>65536){await reader.cancel();throw Error('M13_HOSTED_RESPONSE_INVALID');}chunks.push(p.value);}}finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}catch{throw Error('M13_HOSTED_RESPONSE_INVALID');}
 }
 return {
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
