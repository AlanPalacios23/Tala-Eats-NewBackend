import {digitalPickupHeldEnabled,recordCompletedDigitalPickupHeldLab} from './completed-digital-pickup-finance-lab.js';
import {IntegrationError} from '../src/events.js';
import type {TrackingRouteOptions} from './telegram-tracking-lab.js';
/** Exactly one explicitly allowed tester can switch between preseeded lab identities.
 * No public registration, no dynamic membership/role grants, no dispatch or settlement.
 */
import {createHmac} from 'node:crypto';
import {newSessionToken,tokenHash} from '../../../src/modules/orders/lab-auth.ts';
import {requireTelegramRoleConsentLab} from './telegram-account-onboarding-lab.js';
import {linkTelegramOperatorLab,listTelegramOperatorOrdersLab,advanceTelegramMerchantLab,readTelegramDriverPresenceLab,changeTelegramDriverPresenceLab,finishTelegramDigitalPickupLab,telegramDigitalDeliveryEnabled,telegramDriverHeartbeatLab,listTelegramDigitalOffersLab,respondTelegramDigitalOfferLab,advanceTelegramDigitalDeliveryLab,finishTelegramDigitalDeliveryLab,recordTelegramDigitalLocationLab,readTelegramOperatorBalanceLab,telegramTrackingShareEnabled,shareTelegramDeliveryLocationLab,stopTelegramDeliveryLocationLab,readTelegramDriverRouteLab,telegramMerchantPhotoLab} from './telegram-operator-lab.js';
type Config=Parameters<typeof requireTelegramRoleConsentLab>[0]&Parameters<typeof listTelegramOperatorOrdersLab>[0];
type Role='merchant'|'driver';
type Action={role:Role;action:'queue'|'advance'|'presence'|'toggle'|'finish'|'deliveries'|'offers'|'accept-offer'|'decline-offer'|'heartbeat'|'delivery-advance'|'delivery-finish'|'location'|'balance'|'share-location'|'stop-location'|'delivery-route'|'photo-products'|'photo-upload';storeId?:string;productId?:string;pngBase64?:string;orderId?:string;expectedVersion?:string;target?:'confirmed'|'preparing'|'ready';online?:boolean;pin?:string;offerId?:string;deliveryTarget?:'picked_up'|'on_the_way';latitude?:number;longitude?:number;accuracyMeters?:number;sequence?:string;observedAt?:string;consent?:boolean};
export async function createTelegramDemoOperatorPort(config:Config&{financePool?:import('pg').Pool;trackingRoute?:TrackingRouteOptions;photoRoot?:string;restaurantsPool?:import('pg').Pool},key:Buffer){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_DEMO_OPERATOR_APPROVAL!=='I_APPROVE_SINGLE_TESTER_OPERATOR_FIXTURES_ONLY'||process.env.TALA_TELEGRAM_OPERATOR_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB'||config.allowed.size!==1||key.length!==32)throw Error('TELEGRAM_DEMO_OPERATOR_DISABLED');
 const d=await config.ordersPool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(d.rows[0]?.name!=='tala_core_v2_test'||d.rows[0].local!==true)throw Error('TELEGRAM_OPERATOR_LAB_DB_ONLY');
 const fixtures=await config.ordersPool.query<{id:string;role:Role}>("SELECT id,role FROM tala_core_v2.accounts WHERE email IN ('telegram-demo-merchant@example.test','telegram-demo-driver@example.test') AND is_active=true AND ((role='merchant' AND email='telegram-demo-merchant@example.test') OR (role='driver' AND email='telegram-demo-driver@example.test'))");
 if(fixtures.rows.length!==2)throw Error('TELEGRAM_DEMO_OPERATOR_FIXTURES_MISSING');
 const busy=new Set<Role>();
 const photoEnabled=()=>Boolean(config.photoRoot&&config.restaurantsPool&&process.env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL==='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY');
 return {get photoEnabled(){return photoEnabled();},async run(initData:string,input:Action){
  const role=input.role;
  if(!['merchant','driver'].includes(role)||busy.has(role))throw Error('TELEGRAM_DEMO_OPERATOR_DENIED');
  await requireTelegramRoleConsentLab(config,initData,role);
  if(busy.has(role))throw Error('TELEGRAM_DEMO_OPERATOR_BUSY');
  busy.add(role);
  let sessionToken:string|undefined;
  try{
   const actor=fixtures.rows.find(x=>x.role===role);if(!actor)throw Error('TELEGRAM_DEMO_OPERATOR_FIXTURES_MISSING');
   // Independent, short-lived M1 session and role-separated Telegram association.
   const c={...config,subjectKey:createHmac('sha256',key).update('operator:'+role).digest()};
   sessionToken=newSessionToken();
   await c.ordersPool.query("INSERT INTO tala_core_v2.sessions(token_hash,account_id,expires_at) VALUES($1,$2::uuid,clock_timestamp()+interval '60 seconds')",[tokenHash(sessionToken),actor.id]);
   const proof={initData,sessionToken};
   await linkTelegramOperatorLab(c,proof);
   await requireTelegramRoleConsentLab(config,initData,role);
   const commandKey='demo-'+createHmac('sha256',key).update(JSON.stringify([role,input.action,input.orderId??'',input.expectedVersion??'',input.target??'',input.deliveryTarget??'',input.online??null])).digest('hex');
   if(input.action==='balance'&&c.financePool)return await readTelegramOperatorBalanceLab({...c,financePool:c.financePool},proof);
   if(role==='merchant'&&photoEnabled()&&c.photoRoot&&c.restaurantsPool){
    if(input.action==='photo-products')return telegramMerchantPhotoLab({...c,photoRoot:c.photoRoot,restaurantsPool:c.restaurantsPool},proof,{action:'photo-products'});
    if(input.action==='photo-upload'&&input.storeId&&input.productId&&input.pngBase64)return telegramMerchantPhotoLab({...c,photoRoot:c.photoRoot,restaurantsPool:c.restaurantsPool},proof,{action:'photo-upload',storeId:input.storeId,productId:input.productId,pngBase64:input.pngBase64});
   }
   if(role==='merchant'&&input.action==='queue')return {...await listTelegramOperatorOrdersLab(c,proof,{details:true}),photoEnabled:photoEnabled(),balanceEnabled:Boolean(c.financePool&&process.env.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY')};
   if(role==='merchant'&&input.action==='advance'&&input.orderId&&input.expectedVersion&&input.target)return await advanceTelegramMerchantLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,target:input.target,commandKey});
   if(role==='merchant'&&input.action==='finish'&&input.orderId&&input.expectedVersion&&input.pin){
    const result=await finishTelegramDigitalPickupLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey,pin:input.pin});
    if(!c.financePool||!digitalPickupHeldEnabled())return result;
    // M1 handoff already committed: a finance failure must never reopen it
    // or ask the buyer for a fresh PIN. Outbox evidence remains durable.
    try{
     const posted=await recordCompletedDigitalPickupHeldLab({...c,financePool:c.financePool},{authenticated:true,canRecordHeldFinance:true},result.orderId);
     return {...result,heldAccounting:'recorded' as const,heldAccountingReplayed:posted.replayed};
    }catch(e){
     if(e instanceof IntegrationError&&e.code==='M11_PICKUP_HELD_POLICY_OUT_OF_SCOPE')return {...result,heldAccounting:'separate_policy_review' as const};
     console.error('TELEGRAM_PICKUP_HELD_RETRY_REQUIRED');
     return {...result,heldAccounting:'pending_retry' as const};
    }
   }
   if(role==='driver'&&input.action==='presence')return {...await readTelegramDriverPresenceLab(c,proof),digitalDeliveryEnabled:telegramDigitalDeliveryEnabled(),balanceEnabled:Boolean(c.financePool&&process.env.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY')};
   if(role==='driver'&&input.action==='deliveries')return {...await listTelegramOperatorOrdersLab(c,proof),digitalDeliveryEnabled:telegramDigitalDeliveryEnabled(),trackingShareEnabled:telegramTrackingShareEnabled()};
   if(role==='driver'&&input.action==='delivery-route'&&input.orderId)return await readTelegramDriverRouteLab(c,{...proof,orderId:input.orderId});
   if(role==='driver'&&input.action==='heartbeat')return await telegramDriverHeartbeatLab(c,proof);
   if(role==='driver'&&input.action==='offers')return await listTelegramDigitalOffersLab(c,proof);
   if(role==='driver'&&['accept-offer','decline-offer'].includes(input.action)&&input.offerId)return await respondTelegramDigitalOfferLab(c,{...proof,offerId:input.offerId,accept:input.action==='accept-offer'});
   if(role==='driver'&&input.action==='delivery-advance'&&input.orderId&&input.expectedVersion&&input.deliveryTarget)return await advanceTelegramDigitalDeliveryLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey,target:input.deliveryTarget});
   if(role==='driver'&&input.action==='delivery-finish'&&input.orderId&&input.expectedVersion&&input.pin)return await finishTelegramDigitalDeliveryLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey,pin:input.pin});
   if(role==='driver'&&input.action==='stop-location'&&input.orderId)return await stopTelegramDeliveryLocationLab(c,{...proof,orderId:input.orderId});
   if(role==='driver'&&input.action==='share-location'&&input.consent===true&&input.orderId&&typeof input.latitude==='number'&&typeof input.longitude==='number'&&typeof input.accuracyMeters==='number'&&input.sequence&&input.observedAt)return await shareTelegramDeliveryLocationLab(c,{...proof,orderId:input.orderId,latitude:input.latitude,longitude:input.longitude,accuracyMeters:input.accuracyMeters,sequence:input.sequence,observedAt:input.observedAt,consent:true});
   if(role==='driver'&&input.action==='location'&&input.orderId&&typeof input.latitude==='number'&&typeof input.longitude==='number'&&typeof input.accuracyMeters==='number'&&input.sequence&&input.observedAt)return await recordTelegramDigitalLocationLab(c,{...proof,orderId:input.orderId,latitude:input.latitude,longitude:input.longitude,accuracyMeters:input.accuracyMeters,sequence:input.sequence,observedAt:input.observedAt});
   if(role==='driver'&&input.action==='toggle'&&typeof input.online==='boolean'&&input.expectedVersion)return await changeTelegramDriverPresenceLab(c,{...proof,online:input.online,expectedVersion:input.expectedVersion,commandKey});
   throw Error('TELEGRAM_DEMO_OPERATOR_DENIED');
  }finally{try{if(sessionToken)await config.ordersPool.query('DELETE FROM tala_core_v2.sessions WHERE token_hash=$1',[tokenHash(sessionToken)]);}finally{busy.delete(role);}}
 }};
}
