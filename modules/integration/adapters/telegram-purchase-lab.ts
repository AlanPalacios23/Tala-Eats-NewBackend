import {persistOwnedHostedWindowLab} from './owned-checkout-plan-lab.js';
import {hostedWindowEnabled} from './hosted-window-lab.js';
/** Checkout initiation from the trusted server cart; hosted payment remains frozen.
 * Private synthetic test only. No provider calls and no payment URL.
 */
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {reserveHostedStripeTestLabPickup} from './stripe-test-checkout-lab.js';
import {prepareTelegramCheckoutPlanLab} from './telegram-checkout-plan-lab.js';
import type {LinkedPickupCart} from './catalog-checkout-lab.js';
type Config=Parameters<typeof prepareTelegramCheckoutPlanLab>[0];
type Review={id:string;status:string;expires:number;totalMinor:string};
type Input={initData:string;sessionToken:string;cart:LinkedPickupCart;review:Review;reviewId:string};
export function assertTelegramPurchasePreflight(config:Pick<Config,'returnOrigin'>,env=process.env){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_PURCHASE_APPROVAL!=='I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY'||env.TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL!=='I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY'||env.TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY')throw Error('TELEGRAM_PURCHASE_DISABLED');
 let origin:URL;try{origin=new URL(config.returnOrigin);}catch{throw Error('TELEGRAM_PURCHASE_RETURN_ORIGIN_INVALID');}
 if(origin.protocol!=='https:'||origin.origin!==config.returnOrigin||origin.username||origin.password)throw Error('TELEGRAM_PURCHASE_RETURN_ORIGIN_INVALID');
}
export async function prepareTelegramPickupPurchaseLab(config:Config,p:Input){
 // Reject missing downstream gates and malformed return origin before reserving stock or creating records.
 assertTelegramPurchasePreflight(config);
 await readTelegramExistingAccountLab(config,p);
 const r=p.review;
 if(!r||r.status!=='confirmed'||r.id!==p.reviewId||!/^[a-f0-9-]{36}$/i.test(r.id)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()||r.expires>Date.now()+300000||!/^[1-9]\d{0,8}$/.test(r.totalMinor))throw Error('TELEGRAM_PURCHASE_REVIEW_REQUIRED');
 // Both remaining pools must be local disposable databases before any write.
 for(const [pool,name] of [[config.paymentsPool,'tala_payments_v2_test'],[config.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const result=await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(result.rows[0]?.name!==name||result.rows[0]?.local!==true)throw Error('TELEGRAM_PURCHASE_LAB_DB_ONLY');
 }
 // Stable key derived exclusively from the server's confirmed review.
 const order=await reserveHostedStripeTestLabPickup(config,{m4SessionToken:p.sessionToken,cart:p.cart,idempotencyKey:'telegram-review-'+r.id,expectedTotalMinor:r.totalMinor,reviewExpires:r.expires});
 const plan=await prepareTelegramCheckoutPlanLab(config,{initData:p.initData,sessionToken:p.sessionToken,orderId:order.orderId,paymentId:order.paymentId});
 if(plan.snapshot.totalMinor!==r.totalMinor)throw Error('TELEGRAM_PURCHASE_TOTAL_CHANGED');
 const window=hostedWindowEnabled()?await persistOwnedHostedWindowLab(config,{sessionToken:p.sessionToken,orderId:order.orderId,paymentId:order.paymentId}):undefined;
 return Object.freeze({orderId:order.orderId,totalMinor:r.totalMinor,currency:'MXN',status:'awaiting_payment' as const,method:'hosted_checkout' as const,...(window?{checkoutExpiresAt:window.expiresAt}:{}),executable:false as const,providerSessionCreated:false as const,paymentConfirmed:false as const,testOnly:true as const,commercialReady:false as const});
}
