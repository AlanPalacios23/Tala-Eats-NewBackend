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
export async function prepareTelegramPickupPurchaseLab(config:Config,p:Input){
 if(process.env.TALA_TELEGRAM_PURCHASE_APPROVAL!=='I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY')throw Error('TELEGRAM_PURCHASE_DISABLED');
 await readTelegramExistingAccountLab(config,p);
 const r=p.review;
 if(!r||r.status!=='confirmed'||r.id!==p.reviewId||!/^[a-f0-9-]{36}$/i.test(r.id)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()||r.expires>Date.now()+300000||!/^[1-9]\d{0,8}$/.test(r.totalMinor))throw Error('TELEGRAM_PURCHASE_REVIEW_REQUIRED');
 // Stable key derived exclusively from the server's confirmed review.
 const order=await reserveHostedStripeTestLabPickup(config,{m4SessionToken:p.sessionToken,cart:p.cart,idempotencyKey:'telegram-review-'+r.id,expectedTotalMinor:r.totalMinor,reviewExpires:r.expires});
 const plan=await prepareTelegramCheckoutPlanLab(config,{initData:p.initData,sessionToken:p.sessionToken,orderId:order.orderId,paymentId:order.paymentId});
 if(plan.snapshot.totalMinor!==r.totalMinor)throw Error('TELEGRAM_PURCHASE_TOTAL_CHANGED');
 return Object.freeze({orderId:order.orderId,totalMinor:r.totalMinor,currency:'MXN',status:'awaiting_payment' as const,method:'hosted_checkout' as const,executable:false as const,providerSessionCreated:false as const,paymentConfirmed:false as const,testOnly:true as const,commercialReady:false as const});
}
