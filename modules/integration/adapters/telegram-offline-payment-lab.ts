import {confirmTelegramCanonicalDeliveryLab} from './telegram-delivery-estimate-lab.js';
/** Synthetic certification only. No network, Stripe credentials or commercial evidence.
 * Keep these databases disposable. This is NOT a remote Stripe TEST payment.
 */
import {createHmac} from 'node:crypto';
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {startStripeTestLabPickup,reconcileStripeTestLabPickup,startCoveredStripeTestLabDelivery,reconcileStripeTestLabDelivery,prepareCustomizedStripeTestLabPickup,reconcileCouponStripeTestLabPickup} from './stripe-test-checkout-lab.js';
import {createM8StripeTestClient,ingestM8StripeTestWebhook,issueM8TestIntent,readM8TestPayment} from './m8-test-boundary.js';
import {readAuthenticatedProfile} from '../../users/src/auth.js';
import {createTelegramCustomCheckoutEvidenceLab} from './telegram-custom-checkout-evidence-lab.js';
import type {LinkedPickupCart} from './catalog-checkout-lab.js';
import type {Pool} from 'pg';
import {couponSettlementGuard} from './crece-coupon-consumption-lab.js';
type Config=Parameters<typeof startStripeTestLabPickup>[0]&Parameters<typeof readTelegramExistingAccountLab>[0];
type Input={initData:string;sessionToken:string;cart:LinkedPickupCart;review:{id:string;status:string;expires:number;totalMinor:string}};
type DeliveryConfig=Parameters<typeof confirmTelegramCanonicalDeliveryLab>[0];
type DeliveryInput={placeId:string;review:{fingerprint:string;expires:number;signature:string}};
export async function simulateTelegramPaymentLab(config:Config,p:Input,key:Buffer){return simulate(config,p,key);}
export async function simulateTelegramCanonicalDeliveryPaymentLab(config:Config&DeliveryConfig,p:Omit<Input,'review'>&DeliveryInput,key:Buffer){
 const q=await confirmTelegramCanonicalDeliveryLab(config,p);
 // Distinct signed review instances may purchase the same cart; replay of one signature keeps the same key.
 const id=q.review.signature.slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
 return simulate(config,{...p,review:{id,status:'confirmed',expires:q.review.expires,totalMinor:q.totals.totalMinor}},key,{config,placeId:q.placeId,expectedPlaceVersion:q.placeVersion,...(q.source==='canonical_distance_lab_tariff'&&q.tariffVersion!==undefined&&q.distanceMeters!==undefined?{expectedDistance:{tariffVersion:q.tariffVersion,distanceMeters:q.distanceMeters}}:{})});
}
async function simulate(config:Config,p:Input,key:Buffer,delivery?:{config:Config&DeliveryConfig;placeId:string;expectedPlaceVersion:number;expectedDistance?:{tariffVersion:string;distanceMeters:number}}){
 offlineGuard(key);
 await readTelegramExistingAccountLab(config,p);

 const review=p.review;
 if(!review||review.status!=='confirmed'||!/^[0-9a-f-]{36}$/i.test(review.id)||!Number.isSafeInteger(review.expires)||review.expires<=Date.now()||review.expires>Date.now()+300000||!/^[1-9]\d{0,8}$/.test(review.totalMinor))throw Error('TELEGRAM_PURCHASE_REVIEW_REQUIRED');

 await offlineDatabases(config);
 const client=await offlineClient(config);

 const input={m4SessionToken:p.sessionToken,cart:p.cart,idempotencyKey:'telegram-review-'+review.id,expectedTotalMinor:review.totalMinor,reviewExpires:review.expires};
 const order=delivery?await startCoveredStripeTestLabDelivery({...delivery.config,locationCipher:delivery.config.cipher},client,{...input,placeId:delivery.placeId,expectedPlaceVersion:delivery.expectedPlaceVersion,...(delivery.expectedDistance?{expectedDistance:delivery.expectedDistance}:{})}):await startStripeTestLabPickup(config,client,input);

 return finishOffline(config,order,review.totalMinor,key,Boolean(delivery));
}
type OfflineConfig=Parameters<typeof startStripeTestLabPickup>[0];
function offlineGuard(key:Buffer){ if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL!=='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'||key.length!==32)throw Error('TELEGRAM_OFFLINE_PAYMENT_DISABLED');
}
async function offlineDatabases(config:OfflineConfig){ for(const [pool,name] of [[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('TELEGRAM_OFFLINE_PAYMENT_DB_ONLY');
 }
}
const offlinePi=(id:string)=>'pi_TalaOffline'+id.replace(/-/g,'');
async function offlineClient(config:OfflineConfig){
 return createM8StripeTestClient({apiKey:'sk_test_TALA_OFFLINE_CERTIFICATION_ONLY',transport:async(endpoint,init)=>{
  const url=new URL(String(endpoint));let id:string;
  if(url.pathname==='/v1/payment_intents'&&init?.method==='POST'){
   const params=new URLSearchParams(String(init.body??''));id=params.get('metadata[m8_payment_id]')??'';
  }else if(init?.method==='GET'&&/^\/v1\/payment_intents\/pi_TalaOffline[0-9a-f]{32}$/.test(url.pathname)){
   const s=url.pathname.slice(-32);id=[s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
  }else return new Response('{}',{status:400});
  if(url.origin!=='https://api.stripe.com'||!/^[0-9a-f-]{36}$/.test(id))return new Response('{}',{status:400});
  const row=(await config.paymentsPool.query<{amount_cents:string;state:string}>('SELECT amount_cents::text,state FROM tala_payments_v2.payments WHERE id=$1::uuid',[id])).rows[0];
  if(!row)return new Response('{}',{status:404});
  return new Response(JSON.stringify({id:offlinePi(id),object:'payment_intent',livemode:false,amount:Number(row.amount_cents),currency:'mxn',metadata:{m8_payment_id:id},status:row.state==='succeeded'?'succeeded':'requires_payment_method',client_secret:null}),{status:200});
 }});
}
async function finishOffline(config:OfflineConfig,order:{intentId:string;orderId:string;paymentId:string;intentIdStripe:string},totalMinor:string,key:Buffer,delivery=false,couponFinance?:Pool){
 if(order.intentIdStripe!==offlinePi(order.paymentId))throw Error('TELEGRAM_OFFLINE_PAYMENT_REFERENCE_INVALID');
 const secret='whsec_'+createHmac('sha256',key).update('offline-webhook').digest('hex');
 const event={id:'evt_TalaOffline'+order.paymentId.replace(/-/g,''),type:'payment_intent.succeeded',livemode:false,data:{object:{id:order.intentIdStripe,object:'payment_intent',livemode:false,amount:Number(totalMinor),amount_received:Number(totalMinor),currency:'mxn',status:'succeeded',metadata:{m8_payment_id:order.paymentId}}}};
 const raw=Buffer.from(JSON.stringify(event)),ts=String(Math.floor(Date.now()/1000));
 const signature='t='+ts+',v1='+createHmac('sha256',secret).update(ts).update('.').update(raw).digest('hex');
 await ingestM8StripeTestWebhook(config.paymentsPool,secret,raw,signature);
 const reconcile=delivery?reconcileStripeTestLabDelivery:reconcileStripeTestLabPickup;
 const authority={authenticated:true,canReconcileStripeTest:true};
 const result=couponFinance?await reconcileCouponStripeTestLabPickup({...config,financePool:couponFinance},authority,order.intentId):await reconcile(config,authority,order.intentId);
 if(result.status!=='received')throw Error('TELEGRAM_OFFLINE_PAYMENT_NOT_RECONCILED');
 return {orderId:order.orderId,totalMinor:totalMinor,currency:'MXN',status:result.status,offlineSimulation:true,testOnly:true,commercialReady:false,providerSessionCreated:false,remotePaymentVerified:false,...('couponAccounting' in result&&result.couponAccounting?{couponAccounting:result.couponAccounting}:{})};
}

/** Host-only certification of a persisted customized pickup, using the exact M8
 * synthetic transport and signed webhook shared with ordinary checkout.
 * No external provider traffic; coupon orders require the independent held-accounting approval. */
export async function simulateCustomizedPickupPaymentLab(config:OfflineConfig&{reviewKey:Buffer;financePool?:Pool},p:{m4SessionToken:string;evidenceId:string},key:Buffer){
 offlineGuard(key);await offlineDatabases(config);
 if(process.env.TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY')throw Error('M11_CUSTOM_ORDER_DISABLED');
 const user=await readAuthenticatedProfile(config.usersPool,{sessionToken:p.m4SessionToken,secret:config.usersPasswordPepper});
 if(!user)throw Error('M11_CUSTOM_ORDER_IDENTITY_REQUIRED');
 const receipt=await createTelegramCustomCheckoutEvidenceLab(config).read(user.id,p.evidenceId);
 if(!receipt||receipt.expired)throw Error('M11_CUSTOM_ORDER_EVIDENCE_REQUIRED');
 const couponFinance=receipt.snapshot.coupon?config.financePool:undefined;
 if(receipt.snapshot.coupon){
  couponSettlementGuard();if(!couponFinance)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
  const db=(await couponFinance.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.name!=='tala_finance_v2_test'||db.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
 }
 const total=receipt.snapshot.finalTotalMinor;
 if(!/^[1-9]\d{0,8}$/.test(total))throw Error('TELEGRAM_PURCHASE_REVIEW_REQUIRED');
 const order=await prepareCustomizedStripeTestLabPickup(config,p);
 const actor={actorId:user.id,canCreatePayments:true,canReadPayments:true};
 const payment=await readM8TestPayment(config.paymentsPool,actor,order.paymentId);
 if(payment.orderRef!==order.orderId||payment.customerRef!==user.id||payment.currency!=='MXN'||String(payment.amountCents)!==total||!((payment.provider==='simulated_lab'&&payment.state==='pending')||(payment.provider==='stripe_test'&&['pending','succeeded'].includes(payment.state))))throw Error('TELEGRAM_OFFLINE_PAYMENT_REFERENCE_INVALID');
 const provider=await issueM8TestIntent(config.paymentsPool,await offlineClient(config),actor,order.paymentId);
 if(provider.provider!=='stripe_test'||provider.livemode!==false||provider.paymentId!==order.paymentId||provider.intentId!==offlinePi(order.paymentId))throw Error('TELEGRAM_OFFLINE_PAYMENT_REFERENCE_INVALID');
 return {...await finishOffline(config,{...order,intentIdStripe:provider.intentId},total,key,false,couponFinance),customizationEvidenceId:receipt.evidenceId};
}
