import {telegramCustomerNoticesLab} from './telegram-customer-notifications-lab.js';
import {pickupHeldRetryEnabled,runPickupHeldRetryLab} from './pickup-held-retry-lab.js';
import {createPrivateStreetMapLab} from './private-street-map-lab.js';
import {createLocalOsrmRouteLab} from './local-osrm-route-lab.js';
import type {TrackingRouteOptions} from './telegram-tracking-lab.js';
import {telegramDigitalDeliveryEnabled} from './telegram-operator-lab.js';
/** Private invite-only lab: no user-entered credentials, real emails or public registration.
 * Telegram initData is the proof; generated test credentials stay server-side.
 */
import {createHmac,randomUUID} from 'node:crypto';
import pg from 'pg';
import {requireTelegramCustomerConsentLab} from './telegram-account-onboarding-lab.js';
import {registerTelegramPendingCustomerLab,issueTelegramEnrollmentChallengeLab,verifyTelegramEnrollmentLab,loginTelegramEnrolledCustomerLab} from './telegram-registration-lab.js';
import {provisionTelegramEnrolledCustomerLab} from './telegram-provision-customer-lab.js';
import {readTelegramCustomerSpaceLab} from './telegram-customer-space-lab.js';
import {prepareTelegramPickupPurchaseLab,assertTelegramPurchasePreflight} from './telegram-purchase-lab.js';
import {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {listTelegramDeliveryPlacesLab,previewTelegramCanonicalDeliveryLab,type TelegramCanonicalDeliveryConfig} from './telegram-delivery-estimate-lab.js';
import {simulateTelegramPaymentLab,simulateTelegramCanonicalDeliveryPaymentLab} from './telegram-offline-payment-lab.js';
import {createTelegramDemoOperatorPort} from './telegram-demo-operator-runtime.js';
import {listTelegramBuyerReceiptsLab,issueTelegramDigitalPickupPinLab,issueTelegramDigitalDeliveryPinLab,readTelegramSharedDeliveryTrackingLab} from './telegram-tracking-lab.js';
import type {LinkedPickupCart} from './catalog-checkout-lab.js';
import {logoutLabSession} from '../../users/src/auth.js';
import {createTelegramAuthenticatedCustomCheckoutLab} from './telegram-authenticated-custom-checkout-lab.js';
import type {Pool} from 'pg';
type Config=Parameters<typeof registerTelegramPendingCustomerLab>[0]&{notificationPool?:Pool};
type PurchaseOptions=Pick<Parameters<typeof prepareTelegramPickupPurchaseLab>[0],'paymentsPool'|'restaurantsPool'|'returnOrigin'>;
type ConfirmedSelection={cart:LinkedPickupCart;review:{id:string;status:string;expires:number;totalMinor:string}};
type DeliveryOptions=Pick<TelegramCanonicalDeliveryConfig,'locationsPool'|'cipher'|'reviewKey'|'deliveryTariff'>;
type DeliveryRequest={cart?:LinkedPickupCart;placeId?:string;review?:{fingerprint:string;expires:number;signature:string}};
type CustomOptions={reviewKey:Buffer;financePool:Pool};
type CustomBridge=ReturnType<typeof createTelegramAuthenticatedCustomCheckoutLab>;
type CustomRequest={input:Parameters<CustomBridge['preview']>[1];review?:Parameters<CustomBridge['confirm']>[2];operationId?:string;evidenceId?:string};
export function createTelegramDemoAccountPort(config:Config,credentialKey:Buffer,purchase?:PurchaseOptions,offline=false,delivery?:DeliveryOptions,trackingRoute?:TrackingRouteOptions,custom?:CustomOptions){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY'||credentialKey.length!==32)throw Error('TELEGRAM_DEMO_ACCOUNT_DISABLED');
 const busy=new Set<string>(),rate=new Map<string,number>();
 if(purchase)assertTelegramPurchasePreflight(purchase);
 if(offline&&(!purchase||process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL!=='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'))throw Error('TELEGRAM_OFFLINE_PAYMENT_DISABLED');
 if(custom&&(!purchase||!offline||custom.reviewKey.length!==32||process.env.TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY'||process.env.TALA_TELEGRAM_CUSTOM_UI_APPROVAL!=='I_APPROVE_SYNTHETIC_SINGLE_PRODUCT_CHECKOUT_ONLY'))throw Error('TELEGRAM_CUSTOM_UI_DISABLED');
 const noticesReady=()=>Boolean(config.notificationPool&&process.env.TALA_TELEGRAM_CUSTOMER_NOTICES_APPROVAL==='I_APPROVE_PRIVATE_CUSTOMER_M5_INBOX_ONLY');
 const customReady=()=>Boolean(custom&&purchase&&offline&&process.env.TALA_TELEGRAM_CUSTOM_UI_APPROVAL==='I_APPROVE_SYNTHETIC_SINGLE_PRODUCT_CHECKOUT_ONLY');
 const deliveryReady=()=>Boolean(delivery&&purchase&&offline&&process.env.TALA_TELEGRAM_DELIVERY_APPROVAL==='I_APPROVE_SYNTHETIC_DELIVERY_QUOTE_ONLY'&&process.env.TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL==='I_APPROVE_SYNTHETIC_CANONICAL_DELIVERY_ONLY');
 return {get customerNoticesEnabled(){return noticesReady();},get customCheckoutEnabled(){return customReady();},get deliveryPurchaseEnabled(){return deliveryReady();},purchaseEnabled:Boolean(purchase),offlinePaymentEnabled:offline,get digitalDeliveryEnabled(){return Boolean(purchase&&offline&&telegramDigitalDeliveryEnabled());},async run(initData:string,action:'open'|'profile'|'dashboard'|'prepare-order'|'simulate-payment'|'orders'|'pickup-pin'|'delivery-pin'|'delivery-places'|'delivery-quote'|'delivery-simulate'|'tracking'|'custom-quote'|'custom-confirm'|'custom-simulate'|'custom-recovery'|'notifications'|'notification-read'|'notifications-read-all',selection?:()=>ConfirmedSelection,orderId?:string,deliveryRequest?:DeliveryRequest,customRequest?:CustomRequest){
  if(action!=='open'&&action!=='profile'&&action!=='dashboard'&&action!=='orders'&&action!=='prepare-order'&&action!=='simulate-payment'&&action!=='pickup-pin'&&action!=='delivery-pin'&&action!=='tracking'&&!['delivery-places','delivery-quote','delivery-simulate','custom-quote','custom-confirm','custom-simulate','custom-recovery','notifications','notification-read','notifications-read-all'].includes(action))throw Error('TELEGRAM_DEMO_ACCOUNT_ACTION_DENIED');
  if(action.startsWith('custom-')&&(!customReady()||(action!=='custom-recovery'&&!customRequest)))throw Error('TELEGRAM_CUSTOM_UI_DISABLED');
  if((action==='prepare-order'&&(offline||!purchase||!selection))||(action==='simulate-payment'&&(!offline||!purchase||!selection)))throw Error('TELEGRAM_DEMO_PURCHASE_DISABLED');
  const subject=await requireTelegramCustomerConsentLab(config,initData);
  const key=subject.botId+':'+subject.subjectHash;
  if(busy.has(key)||(rate.get(key)??0)>Date.now())throw Error('TELEGRAM_DEMO_ACCOUNT_BUSY');
  busy.add(key);rate.set(key,Date.now()+1500);
  try{
   const email='telegram-demo-'+createHmac('sha256',credentialKey).update('email:'+key).digest('hex').slice(0,32)+'@example.test';
   const password='Demo#9a-'+createHmac('sha256',credentialKey).update('password:'+key).digest('base64url');
   const p={initData,email,password,displayName:'Cliente DEMO'};
   if(action==='open'){
    const registration=await registerTelegramPendingCustomerLab(config,p);
    if(registration.status==='pending_verification'){
     let code='';
     await issueTelegramEnrollmentChallengeLab(config,p,async mail=>{if(mail.to!==email)throw Error('TELEGRAM_DEMO_MAIL_MISMATCH');code=mail.token;});
     if(!code)throw Error('TELEGRAM_DEMO_MAIL_MISSING');
     await verifyTelegramEnrollmentLab(config,{initData,token:code,idempotencyKey:randomUUID()});
    }else if(registration.status!=='active')throw Error('TELEGRAM_DEMO_ACCOUNT_DENIED');
   }else{
    const enrolled=await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1::bigint AND subject_hash=$2',[subject.botId,subject.subjectHash]);
    if(!enrolled.rowCount){if(action!=='profile'&&action!=='dashboard')throw Error('TELEGRAM_DEMO_ACCOUNT_REQUIRED');return {registered:false,testOnly:true,commercialReady:false};}
   }
   const login=await loginTelegramEnrolledCustomerLab(config,p);
   try{
    const proof={initData,sessionToken:login.sessionToken};
    if(action==='open')await provisionTelegramEnrolledCustomerLab(config,proof);
    const space=await readTelegramCustomerSpaceLab(config,proof);
    // A different purchase route must not hide an unfinished custom intent.
    if(custom&&purchase&&['prepare-order','simulate-payment','delivery-simulate'].includes(action)){
     await createTelegramAuthenticatedCustomCheckoutLab({...config,...purchase,...custom},credentialKey).assertNoUnresolvedCustom(proof);
    }
    if(action.startsWith('custom-')){
     if(!custom||!purchase||!customReady())throw Error('TELEGRAM_CUSTOM_UI_DISABLED');
     const bridge=createTelegramAuthenticatedCustomCheckoutLab({...config,...purchase,...custom},credentialKey);
     if(action==='custom-recovery')return {recovery:await bridge.recoverLatest(proof),testOnly:true,commercialReady:false};
     if(!customRequest)throw Error('TELEGRAM_CUSTOM_UI_DISABLED');
     if(action==='custom-quote')return await bridge.preview(proof,customRequest.input);
     if(!customRequest.review||!customRequest.operationId)throw Error('TELEGRAM_CUSTOM_UI_REVIEW_REQUIRED');
     const confirmed=await bridge.confirm(proof,customRequest.input,customRequest.review,customRequest.operationId);
     if(action==='custom-confirm')return confirmed;
     if(action!=='custom-simulate'||confirmed.evidenceId!==customRequest.evidenceId||confirmed.expired)throw Error('TELEGRAM_CUSTOM_UI_REVIEW_REQUIRED');
     return await bridge.simulate(proof,confirmed.evidenceId);
    }
    if(action==='notifications'||action==='notification-read'||action==='notifications-read-all'){
     if(!config.notificationPool)throw Error('TELEGRAM_CUSTOMER_NOTICES_DISABLED');
     return await telegramCustomerNoticesLab({...config,notificationPool:config.notificationPool},proof,action==='notifications'?'list':action==='notification-read'?'read':'read-all',action==='notification-read'?orderId:undefined);
    }
    if(action==='orders')return await listTelegramBuyerReceiptsLab(config,proof);
    if(action==='dashboard'){const history=purchase?await listTelegramBuyerReceiptsLab(config,proof):{orders:[]};return {registered:true,displayName:space.profile.displayName,identityVerified:space.profile.identityVerified,accountLinked:space.profile.accountLinked,customerNoticesEnabled:noticesReady(),orders:history.orders,customRecoveryEnabled:customReady(),testOnly:true,commercialReady:false};}
    if(['delivery-places','delivery-quote','delivery-simulate'].includes(action)){
     if(!deliveryReady()||!delivery||!purchase)throw Error('TELEGRAM_DELIVERY_PURCHASE_DISABLED');
     const c={...config,...purchase,...delivery};
     if(action==='delivery-places')return {places:await listTelegramDeliveryPlacesLab(c,proof),testOnly:true,commercialReady:false};
     if(!deliveryRequest?.cart||typeof deliveryRequest.placeId!=='string')throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
     const input={...proof,cart:deliveryRequest.cart,placeId:deliveryRequest.placeId};
     if(action==='delivery-quote')return await previewTelegramCanonicalDeliveryLab(c,input);
     if(!deliveryRequest.review)throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
     return await simulateTelegramCanonicalDeliveryPaymentLab(c,{...input,review:deliveryRequest.review},credentialKey);
    }
    if(action==='tracking'){if(!purchase||!orderId)throw Error('TELEGRAM_TRACKING_DISABLED');return await readTelegramSharedDeliveryTrackingLab({...config,...purchase,...(trackingRoute?{trackingRoute}:{})},{...proof,orderId});}
    if(action==='delivery-pin'){if(!offline||!purchase||!orderId||!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DIGITAL_PIN_DISABLED');return await issueTelegramDigitalDeliveryPinLab({...config,...purchase},{...proof,orderId});}
    if(action==='pickup-pin'){if(!offline||!purchase||!orderId)throw Error('TELEGRAM_DIGITAL_PIN_DISABLED');return await issueTelegramDigitalPickupPinLab({...config,...purchase},{...proof,orderId});}
    if(action==='simulate-payment'&&purchase&&selection){const {cart,review}=selection();return await simulateTelegramPaymentLab({...config,...purchase},{...proof,cart,review},credentialKey);}
    if(action==='prepare-order'&&purchase&&selection){const {cart,review}=selection();return await prepareTelegramPickupPurchaseLab({...config,...purchase},{...proof,cart,review,reviewId:review.id});}
    return {registered:true,displayName:space.profile.displayName,identityVerified:space.profile.identityVerified,accountLinked:space.profile.accountLinked,customerNoticesEnabled:noticesReady(),testOnly:true,commercialReady:false};
   }finally{await logoutLabSession(config.usersPool,{sessionToken:login.sessionToken,secret:config.usersPasswordPepper});}
  }finally{busy.delete(key);}
 }};
}
export async function openTelegramDemoAccountLab(env:NodeJS.ProcessEnv,{token,allowed,returnOrigin}:{token:string;allowed:Set<string>;returnOrigin?:string}){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_DEMO_ACCOUNT_KEY??''))throw Error('TELEGRAM_DEMO_ACCOUNT_DISABLED');
 const pools:pg.Pool[]=[];
 let retryController:AbortController|undefined,retryTask:Promise<unknown>|undefined;
 const close=async()=>{retryController?.abort();await retryTask;await Promise.allSettled(pools.map(p=>p.end()));};
 async function connect(raw:string|undefined,name:string){
  const u=new URL(raw??'');if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/'+name||u.search||u.hash||u.username!=='tala_telegram_lab'||!u.password)throw Error('TELEGRAM_DEMO_ACCOUNT_DB_INVALID');
  const p=new pg.Pool({connectionString:u.href,max:3,connectionTimeoutMillis:3000,statement_timeout:10000});pools.push(p);
  p.on('error',()=>console.error('TELEGRAM_DEMO_ACCOUNT_POOL_ERROR'));
  const d=(await p.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('TELEGRAM_DEMO_ACCOUNT_DB_INVALID');
  return p;
 }
 try{
  const integrationPool=await connect(env.TELEGRAM_STATE_DB_URL,'tala_integration_v2_test');
  const usersPool=await connect(env.TELEGRAM_DEMO_USERS_DB_URL,'tala_users_v2_test');
  const ordersPool=await connect(env.TELEGRAM_ORDERS_QUOTE_DB_URL,'tala_core_v2_test');
  const derive=(label:string)=>createHmac('sha256',Buffer.from(env.TELEGRAM_DEMO_ACCOUNT_KEY!,'hex')).update(label).digest();
  const noticesRequested=Boolean(env.TELEGRAM_DEMO_NOTIFICATIONS_DB_URL||env.TALA_TELEGRAM_CUSTOMER_NOTICES_APPROVAL);
  if(noticesRequested&&env.TALA_TELEGRAM_CUSTOMER_NOTICES_APPROVAL!=='I_APPROVE_PRIVATE_CUSTOMER_M5_INBOX_ONLY')throw Error('TELEGRAM_CUSTOMER_NOTICES_DISABLED');
  const notificationPool=noticesRequested?await connect(env.TELEGRAM_DEMO_NOTIFICATIONS_DB_URL,'tala_notifications_v2_test'):undefined;
  const config={integrationPool,usersPool,ordersPool,...(notificationPool?{notificationPool}:{}),botToken:token,allowed,subjectKey:derive('subject'),usersPasswordPepper:derive('password-pepper'),emailSecret:derive('mail')};
  const purchaseRequested=Boolean(env.TELEGRAM_DEMO_PAYMENTS_DB_URL||env.TALA_TELEGRAM_PURCHASE_APPROVAL);
  let purchase:PurchaseOptions|undefined;
  if(purchaseRequested){
   if(!returnOrigin)throw Error('TELEGRAM_PURCHASE_RETURN_ORIGIN_INVALID');
   assertTelegramPurchasePreflight({returnOrigin},env);
   purchase={returnOrigin,paymentsPool:await connect(env.TELEGRAM_DEMO_PAYMENTS_DB_URL,'tala_payments_v2_test'),restaurantsPool:await connect(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test')};
  }
  const offline=env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL==='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY';
  const deliveryRequested=Boolean(env.TELEGRAM_DEMO_LOCATIONS_DB_URL||env.TELEGRAM_DEMO_LOCATION_KEY||env.TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL);
  if(deliveryRequested&&(!purchase||!offline||env.TALA_TELEGRAM_DELIVERY_APPROVAL!=='I_APPROVE_SYNTHETIC_DELIVERY_QUOTE_ONLY'||env.TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL!=='I_APPROVE_SYNTHETIC_CANONICAL_DELIVERY_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_DEMO_LOCATION_KEY??'')))throw Error('TELEGRAM_DELIVERY_PURCHASE_DISABLED');
  const delivery=deliveryRequested?{locationsPool:await connect(env.TELEGRAM_DEMO_LOCATIONS_DB_URL,'tala_locations_v2_test'),cipher:new PrivateLocationCipher(Buffer.from(env.TELEGRAM_DEMO_LOCATION_KEY!,'hex')),reviewKey:derive('delivery-review')}:undefined;
  const routeRequested=Boolean(env.TELEGRAM_DEMO_OSRM_PORT);
  if(routeRequested&&(!delivery||env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY'))throw Error('TELEGRAM_ROUTE_DISABLED');
  const tilesRequested=Boolean(env.TELEGRAM_DEMO_TILE_PORT);
  if(tilesRequested&&(!routeRequested||env.TALA_LOCAL_TILE_APPROVAL!=='I_APPROVE_PRIVATE_OSM_TILE_PREVIEW_ONLY'))throw Error('TELEGRAM_TILE_DISABLED');
  const trackingRoute=routeRequested&&delivery?{locationsPool:delivery.locationsPool,cipher:delivery.cipher,route:createLocalOsrmRouteLab({port:Number(env.TELEGRAM_DEMO_OSRM_PORT)}),...(tilesRequested?{streetMap:createPrivateStreetMapLab(Number(env.TELEGRAM_DEMO_TILE_PORT))}:{})}:undefined;
  const operatorRequested=Boolean(env.TALA_TELEGRAM_DEMO_OPERATOR_APPROVAL);
  if(operatorRequested&&(!purchase||!offline))throw Error('TELEGRAM_DEMO_OPERATOR_PREREQUISITES');
  const financeRequested=Boolean(env.TELEGRAM_DEMO_FINANCE_DB_URL||env.TALA_TELEGRAM_FINANCE_APPROVAL);
  if(financeRequested&&(!operatorRequested||env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'))throw Error('TELEGRAM_FINANCE_DISABLED');
  const financePool=financeRequested?await connect(env.TELEGRAM_DEMO_FINANCE_DB_URL,'tala_finance_v2_test'):undefined;
  const photoRequested=Boolean(env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL);
  if(photoRequested&&(!operatorRequested||!purchase||!env.TELEGRAM_MEDIA_ROOT||env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL!=='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY'||env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL!=='I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'||env.TALA_TELEGRAM_MEDIA_APPROVAL!=='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'))throw Error('TELEGRAM_MERCHANT_PHOTO_DISABLED');
  const operator=operatorRequested&&purchase?await createTelegramDemoOperatorPort({...config,...purchase,...(financePool?{financePool}:{}),...(trackingRoute?{trackingRoute}:{}),...(photoRequested?{photoRoot:env.TELEGRAM_MEDIA_ROOT!}:{})},derive('operator')):null;
  const customRequested=Boolean(env.TALA_TELEGRAM_CUSTOM_UI_APPROVAL);
  if(customRequested&&(!financePool||!purchase||!offline||env.TALA_TELEGRAM_CUSTOM_UI_APPROVAL!=='I_APPROVE_SYNTHETIC_SINGLE_PRODUCT_CHECKOUT_ONLY'||env.TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY'))throw Error('TELEGRAM_CUSTOM_UI_DISABLED');
  const custom=customRequested&&financePool?{financePool,reviewKey:derive('custom-review')}:undefined;
  if(env.TALA_TELEGRAM_PICKUP_RETRY_APPROVAL){
   if(!pickupHeldRetryEnabled()||!operator||!purchase||!financePool||!offline||allowed.size!==1)throw Error('TELEGRAM_PICKUP_RETRY_DISABLED');
   const actors=await ordersPool.query<{id:string}>("SELECT id FROM tala_core_v2.accounts WHERE email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active");
   if(actors.rowCount!==1)throw Error('TELEGRAM_PICKUP_RETRY_SCOPE_INVALID');
   retryController=new AbortController();
   retryTask=runPickupHeldRetryLab({...config,...purchase,financePool},actors.rows[0]!.id,{signal:retryController.signal,intervalMs:30000,onCycle:r=>{if(r.posted||r.retry)console.info('TELEGRAM_PICKUP_HELD_TICK '+JSON.stringify(r));},onFailure:()=>console.error('TELEGRAM_PICKUP_HELD_TICK_FAILED')}).catch(()=>console.error('TELEGRAM_PICKUP_HELD_RETRY_STOPPED'));
  }
  return {port:createTelegramDemoAccountPort(config,derive('credential'),purchase,offline,delivery,trackingRoute,custom),operator,close};
 }catch(e){await close();throw e;}
}
