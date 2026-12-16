import {simulateTelegramCanonicalDeliveryPaymentLab} from './telegram-offline-payment-lab.js';
/** Private in-process browser session for synthetic, loopback-only acceptance.
 * M4 credentials are never returned to browser or stored in chat state.
 */
import {randomBytes,createHash} from 'node:crypto';
import {requireTelegramCustomerConsentLab} from './telegram-account-onboarding-lab.js';
import {registerTelegramPendingCustomerLab,issueTelegramEnrollmentChallengeLab,verifyTelegramEnrollmentLab,loginTelegramEnrolledCustomerLab} from './telegram-registration-lab.js';
import {provisionTelegramEnrolledCustomerLab} from './telegram-provision-customer-lab.js';
import {readTelegramCustomerSpaceLab} from './telegram-customer-space-lab.js';
import {listTelegramDeliveryPlacesLab,previewTelegramDeliveryLab,confirmTelegramDeliveryEstimateLab,previewTelegramCanonicalDeliveryLab} from './telegram-delivery-estimate-lab.js';
import type {LinkedPickupCart} from './catalog-checkout-lab.js';
import {prepareTelegramPickupPurchaseLab} from './telegram-purchase-lab.js';
import {readTelegramBuyerReceiptLab,readTelegramOrderTrackingLab} from './telegram-tracking-lab.js';
import {logoutLabSession} from '../../users/src/auth.js';
type Config=Parameters<typeof registerTelegramPendingCustomerLab>[0];
type DeliveryOptions=Pick<Parameters<typeof previewTelegramDeliveryLab>[0],'locationsPool'|'restaurantsPool'|'cipher'|'reviewKey'|'tariff'|'syntheticRoute'>;
type PurchaseOptions=Pick<Parameters<typeof prepareTelegramPickupPurchaseLab>[0],'paymentsPool'|'restaurantsPool'|'returnOrigin'>;
type Review={id:string;status:string;expires:number;totalMinor:string};
type Subject=Awaited<ReturnType<typeof requireTelegramCustomerConsentLab>>;
type Session={subject:string;token:string;expires:number};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function createTelegramCustomerAccessLab(config:Config,offlineSink:(mail:{to:string;token:string})=>Promise<void>,delivery?:DeliveryOptions,purchase?:PurchaseOptions,deliveryPaymentKey?:Buffer){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_BROWSER_APPROVAL!=='I_APPROVE_SYNTHETIC_LOOPBACK_CUSTOMER_ACCESS_ONLY')throw Error('TELEGRAM_BROWSER_LAB_ONLY');
 if(typeof offlineSink!=='function')throw Error('TELEGRAM_BROWSER_FIXTURE_REQUIRED');
 const sessions=new Map<string,Session>(),limits=new Map<string,{count:number;until:number}>(),busy=new Set<string>();
 let closed=false;
 const revoke=async(s:Session)=>logoutLabSession(config.usersPool,{sessionToken:s.token,secret:config.usersPasswordPepper});
 async function clear(key:string){const s=sessions.get(key);sessions.delete(key);if(s)await revoke(s);}
 async function prune(now:number){for(const [key,s] of sessions)if(s.expires<=now)await clear(key);}
 function subjectKey(s:Subject){return s.botId+':'+s.subjectHash;}
 function value(p:Record<string,unknown>,k:string,max:number){const v=p[k];if(typeof v!=='string'||!v||v.length>max)throw Error('TELEGRAM_BROWSER_INPUT_INVALID');return v;}
 async function run(input:{action:string;initData:string;body:Record<string,unknown>;handle?:string;cart?:LinkedPickupCart;review?:Review}){
  if(closed)throw Error('TELEGRAM_BROWSER_CLOSED');
  const subject=subjectKey(await requireTelegramCustomerConsentLab(config,input.initData));
  const now=Date.now();
  const l=limits.get(subject);
  if(l&&l.until>now){if(l.count>=40)throw Error('TELEGRAM_BROWSER_RATE_LIMITED');l.count++;}else limits.set(subject,{count:1,until:now+60000});
  if(busy.has(subject))throw Error('TELEGRAM_BROWSER_BUSY');
  busy.add(subject);
  try{
   await prune(now);
   const p={initData:input.initData},b=input.body;
   if(input.action==='register'){
    const r=await registerTelegramPendingCustomerLab(config,{...p,email:value(b,'email',254),displayName:value(b,'displayName',100),password:value(b,'password',256)});
    return {data:r};
   }
   if(input.action==='challenge')return {data:await issueTelegramEnrollmentChallengeLab(config,p,offlineSink)};
   if(input.action==='verify')return {data:await verifyTelegramEnrollmentLab(config,{...p,token:value(b,'verificationCode',43),idempotencyKey:value(b,'commandKey',100)})};
   if(input.action==='login'){
    const login=await loginTelegramEnrolledCustomerLab(config,{...p,email:value(b,'email',254),password:value(b,'password',256)});
    try{
     const profile=await provisionTelegramEnrolledCustomerLab(config,{...p,sessionToken:login.sessionToken});
     for(const [key,s] of sessions)if(s.subject===subject)await clear(key);
     if(sessions.size>=20)throw Error('TELEGRAM_BROWSER_SESSION_LIMIT');
     const handle=randomBytes(32).toString('hex');
     sessions.set(hash(handle),{subject,token:login.sessionToken,expires:now+900000});
     return {data:{authenticated:true,profile},handle};
    }catch(e){await logoutLabSession(config.usersPool,{sessionToken:login.sessionToken,secret:config.usersPasswordPepper}).catch(()=>{});throw e;}
   }
   const handle=input.handle;
   if(typeof handle!=='string'||!/^[a-f0-9]{64}$/.test(handle))throw Error('TELEGRAM_BROWSER_SESSION_REQUIRED');
   const key=hash(handle),session=sessions.get(key);
   if(!session||session.subject!==subject)throw Error('TELEGRAM_BROWSER_SESSION_REQUIRED');
   if(input.action==='logout'){await clear(key);return {data:{authenticated:false},clear:true};}
   if(input.action==='profile')return {data:await readTelegramCustomerSpaceLab(config,{...p,sessionToken:session.token})};
   if(delivery&&input.action==='delivery-list')return {data:{places:await listTelegramDeliveryPlacesLab({...config,...delivery},{...p,sessionToken:session.token})}};
   if(delivery&&(input.action==='delivery-quote'||input.action==='delivery-confirm')){
    if(!input.cart)throw Error('TELEGRAM_CART_REQUIRED');
    const quote={...p,sessionToken:session.token,placeId:value(b,'placeId',36),cart:input.cart,tipMinor:value(b,'tipMinor',6)};
    if(input.action==='delivery-quote')return {data:await previewTelegramDeliveryLab({...config,...delivery},quote)};
    const review=b.review;
    if(!review||typeof review!=='object'||Array.isArray(review))throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
    const v=review as Record<string,unknown>;
    if(typeof v.expires!=='number')throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
    return {data:await confirmTelegramDeliveryEstimateLab({...config,...delivery},{...quote,review:{fingerprint:value(v,'fingerprint',64),expires:v.expires,signature:value(v,'signature',64)}})};
   }
   if(delivery&&purchase&&deliveryPaymentKey?.length===32&&['delivery-purchase-quote','delivery-purchase-simulate'].includes(input.action)){
    if(!input.cart)throw Error('TELEGRAM_CART_REQUIRED');
    const quote={...p,sessionToken:session.token,placeId:value(b,'placeId',36),cart:input.cart};
    if(input.action==='delivery-purchase-quote')return {data:await previewTelegramCanonicalDeliveryLab({...config,...delivery},quote)};
    const r=b.review;
    if(!r||typeof r!=='object'||Array.isArray(r))throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
    const v=r as Record<string,unknown>;
    if(typeof v.expires!=='number')throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
    return {data:await simulateTelegramCanonicalDeliveryPaymentLab({...config,...delivery,...purchase},{...quote,review:{fingerprint:value(v,'fingerprint',64),expires:v.expires,signature:value(v,'signature',64)}},deliveryPaymentKey)};
   }
   if(purchase&&input.action==='purchase-start'){
    if(!input.cart||!input.review)throw Error('TELEGRAM_PURCHASE_REVIEW_REQUIRED');
    return {data:await prepareTelegramPickupPurchaseLab({...config,...purchase},{...p,sessionToken:session.token,cart:input.cart,review:input.review,reviewId:value(b,'reviewId',36)})};
   }
   if(purchase&&(input.action==='purchase-status'||input.action==='purchase-receipt')){
    const proof={...p,sessionToken:session.token,orderId:value(b,'orderId',36)};
    await readTelegramCustomerSpaceLab(config,proof);
    return {data:input.action==='purchase-status'?await readTelegramOrderTrackingLab(config,proof):await readTelegramBuyerReceiptLab(config,proof)};
   }
   throw Error('TELEGRAM_BROWSER_ACTION_DENIED');
  }finally{busy.delete(subject);}
 }
 return {run,async close(){closed=true;await Promise.allSettled([...sessions.keys()].map(clear));limits.clear();}};
}
