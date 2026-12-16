/** LAB-only hosted Checkout request contract. Does not create a second M8 PI.
 * An authenticated host must supply an immutable M1/M8-authorized order snapshot.
 * No HTTP client, API keys, card data or provider calls here. */
import {quoteOrder,type QuoteInput,PRICING_POLICY_VERSION,DINE_IN_PRICING_POLICY_VERSION} from '../orders/pricing.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const account=/^acct_[A-Za-z0-9]{4,128}$/;
// Keep coupon policy version aligned with the existing immutable M11 policy.
export const COUPON_CHECKOUT_POLICY='pilot-2026-12-v4-crece-platform-coupon-lab';
type CouponProof={percentBps:number;originalTotalMinor:string;discountMinor:string;platformNetMinor:string};
export type CheckoutSnapshot={orderId:string,paymentId:string,quote:QuoteInput,policyVersion:string,totalMinor:string,coupon?:CouponProof};
function gate(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
}
function checked(s:CheckoutSnapshot){
 const discounted=s.policyVersion===COUPON_CHECKOUT_POLICY;
 if(!uuid.test(s.orderId)||!uuid.test(s.paymentId)||(!discounted&&s.policyVersion!==(s.quote.fulfillment==='dine_in'?DINE_IN_PRICING_POLICY_VERSION:PRICING_POLICY_VERSION))||!/^[1-9][0-9]{0,8}$/.test(s.totalMinor)||(!discounted&&s.coupon!==undefined))throw Error('M13_CHECKOUT_INVALID');
 if(s.quote.fulfillment==='dine_in'&&process.env.TALA_DINE_IN_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY')throw Error('DINE_IN_HOSTED_DISABLED');
 const q=quoteOrder(s.quote);
 if(discounted){
  if(process.env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||(s.quote.fulfillment!=='pickup'&&(s.quote.fulfillment!=='delivery'||process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PLAN_ONLY')))throw Error('M13_HOSTED_COUPON_DISABLED');
  if(s.quote.fulfillment==='delivery'&&s.quote.deliveryFeeMinor!==s.quote.driverBaseMinor)throw Error('M13_DELIVERY_SPLIT_MISMATCH');
  const a=s.coupon;
  if(!a||!Number.isSafeInteger(a.percentBps)||a.percentBps<100||a.percentBps>5000||a.originalTotalMinor!==String(q.totalMinor))throw Error('M13_HOSTED_COUPON_INVALID');
  // Independent cents check: merchant allocation unchanged, no external subsidy.
  const discount=(q.itemsMinor*BigInt(a.percentBps)+5000n)/10000n,total=q.totalMinor-discount,platform=q.platformGrossMinor-discount;
  if(discount<=0n||total<=0n||total>99999999n||platform<0n||total!==q.merchantPayableMinor+q.driverPayableMinor+platform||a.discountMinor!==String(discount)||a.platformNetMinor!==String(platform)||s.totalMinor!==String(total))throw Error('M13_CHECKOUT_TOTAL_MISMATCH');
  return {...q,policyVersion:COUPON_CHECKOUT_POLICY,totalMinor:total,platformGrossMinor:platform};
 }
 if(q.totalMinor.toString()!==s.totalMinor||q.totalMinor>99999999n)throw Error('M13_CHECKOUT_TOTAL_MISMATCH');
 if(s.quote.fulfillment==='delivery'&&s.quote.deliveryFeeMinor!==s.quote.driverBaseMinor)throw Error('M13_DELIVERY_SPLIT_MISMATCH');
 return q;
}
export function hostedCheckoutLabRequest(s:CheckoutSnapshot,origin:string){
 gate();const q=checked(s);const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password)throw Error('M13_CHECKOUT_ORIGIN_INVALID');
 const group='te-order-'+s.orderId;
 const p=new URLSearchParams({mode:'payment','payment_method_types[0]':'card',currency:'mxn',
  'line_items[0][price_data][currency]':'mxn','line_items[0][price_data][unit_amount]':q.totalMinor.toString(),
  'line_items[0][price_data][product_data][name]':'TALA EATS — pedido de prueba',
  'line_items[0][quantity]':'1','adaptive_pricing[enabled]':'false',locale:'es',
  success_url:origin+'/checkout/resultado?session_id={CHECKOUT_SESSION_ID}',cancel_url:origin+'/checkout/cancelado',
  client_reference_id:s.orderId,'metadata[order_id]':s.orderId,'metadata[m8_payment_id]':s.paymentId,
  'payment_intent_data[metadata][m8_payment_id]':s.paymentId,'payment_intent_data[metadata][order_id]':s.orderId,
  'payment_intent_data[transfer_group]':group});
 return {url:'https://api.stripe.com/v1/checkout/sessions',method:'POST' as const,idempotencyKey:'te-checkout-'+s.paymentId,body:p.toString(),testOnly:true as const};
}
export function verifyCheckoutLabResponse(raw:unknown,s:CheckoutSnapshot){
 gate();checked(s);
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_CHECKOUT_RESPONSE_INVALID');
 const r=raw as Record<string,unknown>,metadata=r.metadata as Record<string,unknown>|undefined;
 if(r.object!=='checkout.session'||r.livemode!==false||typeof r.id!=='string'||!/^cs_test_[A-Za-z0-9_]{8,256}$/.test(r.id)||r.mode!=='payment'||r.currency!=='mxn'||r.amount_total!==Number(s.totalMinor)||r.client_reference_id!==s.orderId||metadata?.m8_payment_id!==s.paymentId||metadata?.order_id!==s.orderId||r.status!=='open'||r.payment_status!=='unpaid'||typeof r.url!=='string')throw Error('M13_CHECKOUT_RESPONSE_INVALID');
 const u=new URL(r.url);if(u.origin!=='https://checkout.stripe.com'||u.username||u.password||!u.pathname.includes('/'+r.id))throw Error('M13_CHECKOUT_RESPONSE_INVALID');
 return {sessionId:r.id,url:u.href,paid:false as const,testOnly:true as const};
}
export type ConnectAccount={id:string,country:string,transfersActive:boolean,payoutsEnabled:boolean};
export function connectAllocationLab(s:CheckoutSnapshot,merchant:ConnectAccount,driver?:ConnectAccount){
 gate();const q=checked(s);
 if(s.policyVersion===COUPON_CHECKOUT_POLICY)throw Error('M13_HOSTED_COUPON_ALLOCATION_DISABLED');
 const eligible=(a:ConnectAccount)=>account.test(a.id)&&a.country==='MX'&&a.transfersActive===true&&a.payoutsEnabled===true;
 if(!eligible(merchant)||s.quote.fulfillment==='delivery'&&(!driver||!eligible(driver)||driver.id===merchant.id)||s.quote.fulfillment!=='delivery'&&driver)throw Error('M13_CONNECT_ACCOUNT_NOT_READY');
 const allocations=[{role:'merchant' as const,destination:merchant.id,amountMinor:q.merchantPayableMinor.toString()}];
 const courier=driver?{role:'driver' as const,destination:driver.id,amountMinor:q.driverPayableMinor.toString()}:null;
 const sum=q.merchantPayableMinor+q.driverPayableMinor+q.platformGrossMinor;
 if(sum!==q.totalMinor)throw Error('M13_CONNECT_UNBALANCED');
 return {transferGroup:'te-order-'+s.orderId,merchant:allocations[0]!,driver:courier,platformGrossMinor:q.platformGrossMinor.toString(),stripeFeesExcluded:true,transferAuthorized:false as const,testOnly:true as const};
}
