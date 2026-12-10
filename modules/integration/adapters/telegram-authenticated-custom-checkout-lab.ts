/** Host-only authenticated Telegram custom checkout composition.
 * Input is the trusted server cart, NOT an arbitrary browser payload.
 * This adapter is not a public HTTP route and never creates remote payments. */
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {readAuthenticatedProfile} from '../../users/src/auth.js';
import {createTelegramCustomizedCheckoutLab} from './telegram-customized-checkout-lab.js';
import {createTelegramCustomCheckoutEvidenceLab} from './telegram-custom-checkout-evidence-lab.js';
import {simulateCustomizedPickupPaymentLab} from './telegram-offline-payment-lab.js';
type Config=Parameters<typeof readTelegramExistingAccountLab>[0]&Parameters<typeof simulateCustomizedPickupPaymentLab>[0];
type Proof={initData:string;sessionToken:string};
type Input=Parameters<ReturnType<typeof createTelegramCustomizedCheckoutLab>['preview']>[1];
type Review=Parameters<ReturnType<typeof createTelegramCustomizedCheckoutLab>['confirm']>[2];
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY')throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_DISABLED');
}
export function createTelegramAuthenticatedCustomCheckoutLab(config:Config,key:Buffer){
 const reviews=createTelegramCustomizedCheckoutLab(config),evidence=createTelegramCustomCheckoutEvidenceLab(config);
 async function actor(p:Proof){
  guard();if(!Buffer.isBuffer(key)||key.length!==32)throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_CONFIG');
  await readTelegramExistingAccountLab(config,p);
  const u=await readAuthenticatedProfile(config.usersPool,{sessionToken:p.sessionToken,secret:config.usersPasswordPepper});
  if(!u)throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_IDENTITY_REQUIRED');
  return u.id;
 }
 return {
  async preview(p:Proof,input:Input){
   const q=await reviews.preview(await actor(p),input);
   return {review:q.review,lines:q.lines.map(l=>({name:l.name,quantity:l.quantity,unitMinor:l.unitMinor,labels:l.labels})),itemsMinor:q.totals.itemsMinor,serviceFeeMinor:q.totals.serviceFeeMinor,discountMinor:q.coupon?.discountMinor??'0',totalMinor:q.finalTotalMinor,currency:'MXN' as const,testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
  },
  async confirm(p:Proof,input:Input,review:Review,operationId:string){
   const r=await evidence.record(await actor(p),operationId,input,review);
   return {evidenceId:r.evidenceId,expiresAt:r.expiresAt,expired:r.expired,totalMinor:r.snapshot.finalTotalMinor,currency:'MXN' as const,replayed:r.replayed,testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
  },
  async simulate(p:Proof,evidenceId:string){
   await actor(p);
   const r=await simulateCustomizedPickupPaymentLab(config,{m4SessionToken:p.sessionToken,evidenceId},key);
   return {orderId:r.orderId,totalMinor:r.totalMinor,currency:r.currency,status:r.status,offlineSimulation:true as const,testOnly:true as const,commercialReady:false as const,remotePaymentVerified:false as const,providerSessionCreated:false as const};
  }
 };
}
