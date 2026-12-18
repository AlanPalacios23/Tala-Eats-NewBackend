/** Private synthetic chat registration host. Optional loopback Stripe TEST receiver,
 * non-fictional own contacts require a separate reviewed private tester approval.
 */
import pg from 'pg';
import {inspectCreceWalletHost} from './crece-wallet-host-preflight.mjs';
import {nativeDeliveryMaintenanceRequested,nativeDeliveryRecoveryRequested} from './dine-in-http-boundary.mjs';
import {createNativeCreceCatalogChat,creceCatalogChatApproved} from '../../../src/modules/telegram/native-crece-catalog-chat.mjs';
import {createNativeFoodEntry} from '../../../src/modules/telegram/native-food-entry.mjs';
import {createTelegramContactRegistrationLab} from './telegram-contact-registration-lab.mjs';
import {readAuthenticatedProfile} from '../../users/src/auth.ts';
import {isTypedPhone,privateOwnContactEnabled} from '../../../src/modules/telegram/customer-phone-proof.mjs';
import {normalizeCustomerText,accountIntent} from '../../../src/modules/telegram/customer-intents.mjs';
export function nativeIdentityAction(raw){
 if(typeof raw!=='string'||raw.length>500||/[\u0000-\u001f\u007f]/.test(raw))return null;
 if(isTypedPhone(raw))return 'typed-phone';
 const t=normalizeCustomerText(raw);
 if(t==='cancelar registro')return 'Cancelar registro';
 if(t==='desvincular mi numero')return 'Desvincular mi número';
 if(!accountIntent(t))return null;
 return /(?:crear|registrar|registrarme|darme de alta|hacerme una cuenta)/.test(t)?'Registrar mi cuenta':'Mi cuenta';
}
const menu={keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true};
export function createNativeIdentityChatHandler(config,port=createTelegramContactRegistrationLab(config)){
 return async function handle(update){
  const m=update?.message;
  if(!m||m.chat?.type!=='private'||m.chat.id!==m.from?.id||m.from.is_bot!==false||!config.allowed.has(String(m.from.id))||(!m.contact&&!nativeIdentityAction(m.text)))return null;
  const action=m.contact?null:nativeIdentityAction(m.text);
  const command=action?{...update,message:{...m,text:action}}:update;
  try{
   if(action==='typed-phone')return {text:'Por seguridad no puedo vincular números escritos en el chat. Usa Registrar mi cuenta y comparte tu propio contacto desde el botón.',reply_markup:menu};
   if(m.contact){
    const registered=await port.register(update);
    if(!registered.registered)throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');
    return {text:'¡Listo! Tu cuenta de prueba está vinculada a Telegram. Ya puedes identificarte aquí sin contraseña ni correo. No se habilitan compras reales.',reply_markup:config.foodEnabled?{keyboard:[[{text:'Ver restaurantes para recoger'}],[{text:'Pedir a domicilio'}],[{text:'Ver menú'}]],resize_keyboard:true,one_time_keyboard:true}:{remove_keyboard:true}};
   }
   if(action==='Registrar mi cuenta')return (await port.begin(command)).prompt;
   if(action==='Cancelar registro'){await port.cancel(command);return {text:'Registro cancelado. No necesitas compartir tu número.',reply_markup:{remove_keyboard:true}};}
   if(action==='Desvincular mi número'){await port.revoke(command);return {text:'Tu vínculo de prueba fue revocado. Para recuperarlo necesitarás una revisión independiente.',reply_markup:{remove_keyboard:true}};}
   return await port.withCustomer(update,async token=>{
    const profile=await readAuthenticatedProfile(config.usersPool,{sessionToken:token,secret:config.usersPasswordPepper});
    return {text:'Tu cuenta de prueba está activa. Te identificamos por tu chat privado de Telegram.',reply_markup:{remove_keyboard:true}};
   });
  }catch(e){
   const code=e?.message;
   if(code==='TELEGRAM_CURRENT_CONSENT_REQUIRED')return {text:'Antes de registrarte, acepta los términos y el aviso de privacidad del piloto y elige el perfil de cliente.'};
   if(code==='TELEGRAM_NATIVE_CONTACT_REQUIRED'||code==='TELEGRAM_NATIVE_ACCOUNT_REQUIRED')return {text:'Aún no tienes una cuenta vinculada. Puedes iniciar el registro desde aquí.',reply_markup:menu};
   if(code==='TELEGRAM_CONTACT_RECOVERY_REQUIRED')return {text:'No podemos vincular ese contacto automáticamente. Necesitamos revisar la titularidad de la cuenta; no se creó otra cuenta.',reply_markup:{remove_keyboard:true}};
   if(code==='TELEGRAM_CONTACT_SYNTHETIC_ONLY')return {text:'Esta prueba solo admite números ficticios. No guardamos tu contacto ni activamos una cuenta comercial.',reply_markup:{remove_keyboard:true}};
   return {text:'No pude completar esta operación de prueba. No compartas contraseñas ni números escritos en el chat. Intenta nuevamente desde el botón de registro.',reply_markup:menu};
  }
 };
}
export async function openTelegramNativeIdentityLab(env,{token,allowed,botUsername}){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_CHAT_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_CHAT_ONLY'||env.TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_CONTACT_REGISTRATION_ONLY'||env.TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_NATIVE_IDENTITY_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_PHONE_KEY??'')||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_M4_PEPPER??''))throw Error('TELEGRAM_NATIVE_CHAT_DISABLED');
 privateOwnContactEnabled(env);
 const walletPreflight=inspectCreceWalletHost(env);
 nativeDeliveryMaintenanceRequested(env,env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_MENU_ONLY'&&env.TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_CONFIGURED_CHECKOUT_ONLY');
 const deliveryRecoveryEnabled=nativeDeliveryRecoveryRequested(env,env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_MENU_ONLY'&&env.TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_CONFIGURED_CHECKOUT_ONLY');
 const pools=[];
 let settlement=null,operator,creceCatalogChat;
 const close=async()=>{await operator?.close?.();await settlement?.close();await Promise.allSettled(pools.map(p=>p.end()));};
 async function connect(raw,name){
  const u=new URL(raw??'');
  if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/'+name||u.username!=='tala_telegram_lab'||!u.password||u.search||u.hash)throw Error('TELEGRAM_NATIVE_CHAT_DB_ONLY');
  const p=new pg.Pool({connectionString:u.href,max:4,connectionTimeoutMillis:3000,statement_timeout:10000});
  pools.push(p);p.on('error',()=>console.error('TELEGRAM_NATIVE_CHAT_POOL_ERROR'));
  const d=(await p.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_CHAT_DB_ONLY');return p;
 }
 try{
  const config={integrationPool:await connect(env.TELEGRAM_STATE_DB_URL,'tala_integration_v2_test'),usersPool:await connect(env.TELEGRAM_DEMO_USERS_DB_URL,'tala_users_v2_test'),ordersPool:await connect(env.TELEGRAM_ORDERS_QUOTE_DB_URL,'tala_core_v2_test'),botToken:token,allowed,foodEnabled:Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL),phoneKey:Buffer.from(env.TELEGRAM_NATIVE_PHONE_KEY,'hex'),usersPasswordPepper:Buffer.from(env.TELEGRAM_NATIVE_M4_PEPPER,'hex')};
  const registration=createTelegramContactRegistrationLab(config);
  let customReview;
  const durableCustom=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL);
  if(durableCustom&&(env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_EVIDENCE_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_REVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_REVIEW_ONLY'||env.TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'))throw Error('TELEGRAM_NATIVE_CUSTOM_EVIDENCE_DISABLED');
  if(env.TALA_TELEGRAM_NATIVE_FOOD_REVIEW_APPROVAL||env.TELEGRAM_NATIVE_FOOD_REVIEW_KEY){
   if(env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_REVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_REVIEW_ONLY'||env.TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY'||env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_FOOD_REVIEW_KEY??''))throw Error('TELEGRAM_NATIVE_FOOD_REVIEW_DISABLED');
   const restaurantsPool=await connect(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test');
   const {createTelegramCustomizedCheckoutLab}=await import('./telegram-customized-checkout-lab.ts');
   const {requireLabAccountRole}=await import('../../users/src/auth.ts');
   const reviewConfig={...config,restaurantsPool,reviewKey:Buffer.from(env.TELEGRAM_NATIVE_FOOD_REVIEW_KEY,'hex')};
   const reviews=createTelegramCustomizedCheckoutLab(reviewConfig);
   const persist=durableCustom?(await import('./telegram-custom-checkout-evidence-lab.ts')).recordNativeFoodCustomReviewLab:null;
   const actor=async sessionToken=>(await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']})).userId;
   customReview={preview:async(token,input)=>reviews.preview(await actor(token),input),confirm:async(token,input,review)=>persist?persist(reviewConfig,token,input,review):reviews.confirm(await actor(token),input,review)};
  }
  const {nativeFoodDistanceConfig}=await import('./telegram-native-food-distance-config.mjs');
  const deliveryTariff=nativeFoodDistanceConfig(env);
  let deliveryPreview,deliveryConfig;
  if(deliveryTariff||env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL||env.TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL||env.TELEGRAM_NATIVE_FOOD_LOCATION_KEY||env.TELEGRAM_NATIVE_FOOD_DELIVERY_REVIEW_KEY){
   if(env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY'||env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_FOOD_LOCATION_KEY??'')||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_FOOD_DELIVERY_REVIEW_KEY??''))throw Error('TELEGRAM_NATIVE_DELIVERY_DISABLED');
   const locationsPool=await connect(env.TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL,'tala_locations_v2_test');
   const restaurantsPool=await connect(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test');
   const {PrivateLocationCipher}=await import('../../locations/src/crypto.ts');
   const {createNativeFoodDeliveryPreviewLab}=await import('./telegram-native-food-delivery-preview-lab.ts');
   deliveryConfig={...config,locationsPool,restaurantsPool,deliveryTariff,locationCipher:new PrivateLocationCipher(Buffer.from(env.TELEGRAM_NATIVE_FOOD_LOCATION_KEY,'hex')),reviewKey:Buffer.from(env.TELEGRAM_NATIVE_FOOD_DELIVERY_REVIEW_KEY,'hex')};
   deliveryPreview=createNativeFoodDeliveryPreviewLab(deliveryConfig);
  }
  const pickupRequested=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL);
  const customCheckoutRequested=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_APPROVAL);
  if(customCheckoutRequested&&(env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_ONLY'||!pickupRequested||!durableCustom||!customReview||env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'||env.TALA_HOSTED_CUSTOM_LINK_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_LINK_ONLY'||env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'||env.TALA_HOSTED_CUSTOM_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY'||env.TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY'||env.TALA_HOSTED_CUSTOM_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_DURABLE_INBOX_ONLY'))throw Error('TELEGRAM_NATIVE_CUSTOM_CHAT_CHECKOUT_DISABLED');
  if(env.TALA_TELEGRAM_NATIVE_FOOD_COUPON_CHAT_APPROVAL&&(env.TALA_TELEGRAM_NATIVE_FOOD_COUPON_CHAT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_COUPON_CHAT_ONLY'||!customCheckoutRequested||env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'||env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL!=='I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY'))throw Error('TELEGRAM_NATIVE_COUPON_CHAT_DISABLED');
  const deliveryRequested=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHAT_CHECKOUT_APPROVAL);
  if(deliveryRequested&&(env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHAT_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHAT_CHECKOUT_ONLY'||!deliveryPreview||!deliveryTariff||!deliveryRecoveryEnabled||
   env.TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_LINK_ONLY'||
   env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHECKOUT_PLAN_ONLY'||
   env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_ONLY'||
   env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_RECOVERY_ONLY'||
   env.TALA_HOSTED_NATIVE_DELIVERY_COMMITTED_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COMMITTED_RECOVERY_ONLY'))throw Error('TELEGRAM_NATIVE_DELIVERY_CHAT_CHECKOUT_DISABLED');
  const customDeliveryRequested=Boolean(env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_CHAT_APPROVAL);
  if(customDeliveryRequested&&(env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_CHAT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_CHAT_ONLY'||!deliveryRequested||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY'||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY'))throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_CHAT_DISABLED');
  if(env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_COUPON_CHAT_APPROVAL){
   const required={
    TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_COUPON_CHAT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_CHAT_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY',
    TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_HOLD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_HOLD_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_BIND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_BIND_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_NONISSUANCE_ONLY',
    TALA_HOSTED_COUPON_CONTRACT_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY',
    TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PLAN_ONLY',
    TALA_HOSTED_NATIVE_DELIVERY_COUPON_ISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_ISSUANCE_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_SETTLEMENT_ONLY',
    TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_TERMINAL_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_OPERATION_ONLY',
    TALA_NATIVE_DELIVERY_COUPON_REFUND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REFUND_ONLY',
    TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL:'I_APPROVE_SYNTHETIC_FULL_COUPON_REFUND_ONLY',
    TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_FULL_REFUND_ONLY',
    CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'
   };
   if(!customDeliveryRequested||Object.entries(required).some(([k,v])=>env[k]!==v))throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHAT_DISABLED');
  }
  const dispatchRequested=Boolean(env.TALA_HOSTED_NATIVE_DELIVERY_DISPATCH_APPROVAL);
  if(dispatchRequested){const {nativeDispatchCohort}=await import('./native-delivery-dispatch-worker-lab.ts');nativeDispatchCohort(env,deliveryRequested&&deliveryRecoveryEnabled);}
  const deliveryHeldRequested=Boolean(env.TALA_HOSTED_NATIVE_DELIVERY_HELD_WORKER_APPROVAL);
  if(deliveryHeldRequested){
   const {nativeDeliveryHeldWorkerRequested}=await import('./native-delivery-held-worker-lab.ts');
   nativeDeliveryHeldWorkerRequested(env,deliveryRequested&&deliveryRecoveryEnabled);
  }
  const orderReadRequested=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL);
  const foodNoticesRequested=Boolean(env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL);
  let notifyFoodOrders=null;
  if(foodNoticesRequested){
   const {nativeFoodNoticesRequested}=await import('./native-food-telegram-notices.mjs');
   nativeFoodNoticesRequested(env,orderReadRequested&&(pickupRequested||deliveryRequested));
  }
  if(orderReadRequested&&(env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY'||(!pickupRequested&&!deliveryRequested)||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'))throw Error('TELEGRAM_NATIVE_FOOD_ORDER_READ_DISABLED');
  let menu=null,tableChat=null,pickupCheckout,deliveryCheckout,orderRead,handoffPin;
  if(env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL){
   if(env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_MENU_ONLY')throw Error('TELEGRAM_DINE_IN_MENU_DISABLED');
   const {createTelegramDineInMenuLab}=await import('./telegram-dine-in-menu-lab.ts');
   const {createLocalCatalogPhotoReader}=await import('./telegram-catalog-presentation-lab.ts');
   const {nativeMenuIntent,nativeMenuReply}=await import('../../../src/modules/telegram/native-menu.mjs');
   const restaurantsPool=await connect(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test');
   if(env.TELEGRAM_MEDIA_ROOT||env.TALA_TELEGRAM_MEDIA_APPROVAL){
    if(!env.TELEGRAM_MEDIA_ROOT||env.TALA_TELEGRAM_MEDIA_APPROVAL!=='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY')throw Error('TELEGRAM_MEDIA_APPROVAL');
   }
   const reader=env.TELEGRAM_MEDIA_ROOT?await createLocalCatalogPhotoReader(env.TELEGRAM_MEDIA_ROOT):undefined;
   const checkoutEnabled=Boolean(env.TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL);
   let checkout=null,recoverCheckout=null;
   const menuConfig={...config,restaurantsPool};
   if(checkoutEnabled){
    if(env.TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_CONFIGURED_CHECKOUT_ONLY'||env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY')throw Error('TELEGRAM_CONFIGURED_CHECKOUT_DISABLED');
    menuConfig.paymentsPool=await connect(env.TELEGRAM_DEMO_PAYMENTS_DB_URL,'tala_payments_v2_test');
    const {createHostedTestClient}=await import('./hosted-test-client-lab.ts');
    const {persistOwnedHostedWindowLab,prepareOwnedCheckoutPlanLab}=await import('./owned-checkout-plan-lab.ts');
    const {createDineInHostedSessionLab,recoverNativeDineInHostedLinkLab}=await import('./telegram-hosted-session-lab.ts');
    const client=createHostedTestClient({apiKey:env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY});
    const returnOrigin=new URL(env.TELEGRAM_CHECKOUT_RETURN_ORIGIN);
    if(returnOrigin.protocol!=='https:'||returnOrigin.username||returnOrigin.password||returnOrigin.pathname!=='/'||returnOrigin.search||returnOrigin.hash)throw Error('TELEGRAM_CHECKOUT_RETURN_ORIGIN_INVALID');
    const planConfig={...menuConfig,returnOrigin:returnOrigin.origin};
    if(orderReadRequested){
     const {readNativeFoodOrderLab,issueNativeFoodHandoffPinLab}=await import('./telegram-native-food-order-read-lab.ts');
     orderRead=(sessionToken,mode,reference)=>readNativeFoodOrderLab(planConfig,sessionToken,mode,reference);
     if(env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL)handoffPin=(sessionToken,mode,reference)=>issueNativeFoodHandoffPinLab(planConfig,sessionToken,mode,reference);
     if(foodNoticesRequested){
      const {createNativeFoodTelegramNotifier}=await import('./native-food-telegram-notices.mjs');
      notifyFoodOrders=createNativeFoodTelegramNotifier(planConfig,registration,allowed);
     }
    }
    const financePool=await connect(env.TELEGRAM_DEMO_FINANCE_DB_URL,'tala_finance_v2_test');
    if(env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL){
     const {openReviewedFoodOperatorPort}=await import('./telegram-independent-operator-runtime.mjs');
     let trackingRoute;
     if(deliveryConfig&&env.TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL){const {createLocalOsrmRouteLab}=await import('./local-osrm-route-lab.ts');trackingRoute={locationsPool:deliveryConfig.locationsPool,cipher:deliveryConfig.locationCipher,route:createLocalOsrmRouteLab({port:Number(env.TELEGRAM_NATIVE_FOOD_ROAD_OSRM_PORT)})};}
     let creceOwnerGateway;
     if(env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==undefined){
      const kid=env.TELEGRAM_CRECE_M9_KEY_ID,signing=env.TELEGRAM_CRECE_M9_SIGNING_KEY,pseudonym=env.TELEGRAM_CRECE_M9_PSEUDONYM_KEY;
      if(env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||!env.TELEGRAM_MINIAPP_URL||!/^[a-zA-Z0-9_-]{1,32}$/.test(kid??'')||!/^[a-f0-9]{64}$/.test(signing??'')||!/^[a-f0-9]{64}$/.test(pseudonym??'')||signing===pseudonym)throw Error('TELEGRAM_CRECE_CONFIG_DENIED');
      const securityPool=await connect(env.TELEGRAM_CRECE_M9_DB_URL,'tala_security_v2_test');
      const {createCreceEnrollmentLab}=await import('./crece-enrollment-gateway-lab.ts');
      let creceAnalyticsPool;
      if(env.TELEGRAM_CRECE_REPORTS_APPROVAL!==undefined){
       if(env.TELEGRAM_CRECE_REPORTS_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_REPORTS_READ_ONLY')throw Error('TELEGRAM_CRECE_REPORTS_CONFIG_DENIED');
       creceAnalyticsPool=await connect(env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_DB_URL,'tala_analytics_v2_test');
      }
      creceOwnerGateway=createCreceEnrollmentLab({...planConfig,...(creceAnalyticsPool?{analyticsPool:creceAnalyticsPool}:{}),...(walletPreflight.configurationValid?{financePool}:{}),security:{pool:securityPool,keyring:{[kid]:Buffer.from(signing,'hex')},pseudonymKey:Buffer.from(pseudonym,'hex')},grantKeyId:kid});
     }
     if(creceCatalogChatApproved(env)&&creceOwnerGateway)creceCatalogChat=createNativeCreceCatalogChat({env,registration,gate:creceOwnerGateway,allowed,botUsername});
     operator=await openReviewedFoodOperatorPort(env,{...planConfig,trackingRoute,financePool,photoRoot:env.TELEGRAM_MEDIA_ROOT,...(creceOwnerGateway?{creceOwnerGateway}:{}),...(creceCatalogChat?{creceCatalogBotUsername:botUsername}:{}),creceWalletAttached:walletPreflight.configurationValid});
    }
    const {openTableSettlement}=await import('./dine-in-telegram-settlement.mjs');
    const qrKey=env.TALA_TELEGRAM_DINE_IN_QR_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_QR_ONLY'&&/^[a-f0-9]{64}$/.test(env.TELEGRAM_DINE_IN_QR_KEY??'')?Buffer.from(env.TELEGRAM_DINE_IN_QR_KEY,'hex'):undefined;
    let deliveryConsumers;
    if(deliveryHeldRequested){
     const kid=env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_KID;
     const secrets=[env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_ORDERS_KEY,env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_LOGISTICS_KEY,env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_PAYMENTS_KEY];
     if(!/^[a-z][a-z0-9_-]{2,31}$/.test(kid??'')||secrets.some(k=>!/^[a-f0-9]{64}$/.test(k??''))||new Set(secrets).size!==3)throw Error('M11_NATIVE_DELIVERY_HELD_KEYS');
     const notificationPool=await connect(env.TELEGRAM_NATIVE_DELIVERY_NOTIFICATIONS_DB_URL,'tala_notifications_v2_test');
     const analyticsPool=await connect(env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_DB_URL,'tala_analytics_v2_test');
     deliveryConsumers={...menuConfig,financePool,notificationPool,analyticsPool,kid,keys:{orders:{[kid]:Buffer.from(secrets[0],'hex')},logistics:{[kid]:Buffer.from(secrets[1],'hex')},payments:{[kid]:Buffer.from(secrets[2],'hex')}}};
    }
    settlement=await openTableSettlement({...menuConfig,financePool,qrKey,botUsername,deliveryConsumers},client,{
     secret:env.TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET,apiKey:env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY,
     port:Number(env.TALA_DINE_IN_STRIPE_TEST_PORT),staffPort:Number(env.TALA_DINE_IN_STAFF_PORT)
    });
    if(deliveryRequested){
     const {reserveHostedNativeFoodDeliveryLab}=await import('./stripe-test-checkout-lab.ts');
     const {recoverOwnedNativeDeliveryLab}=await import('./owned-checkout-plan-lab.ts');
     const {issueNativeDeliveryHostedLinkLab}=await import('./telegram-hosted-session-lab.ts');
     const cfg={...deliveryConfig,...planConfig,financePool};
     const host={authenticated:true,canReserveNativeDelivery:true,canCreateHostedTest:true,canReconcileHostedTest:true};
     deliveryCheckout={
      recover:sessionToken=>recoverOwnedNativeDeliveryLab(cfg,sessionToken,true),
      prepare:async(sessionToken,input)=>{
       if((input.delivery.choices?.length||input.delivery.couponCode)&&!customDeliveryRequested)throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_CHAT_DISABLED');
       if(input.delivery.couponCode&&env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_COUPON_CHAT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_CHAT_ONLY')throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHAT_DISABLED');
       const reserved=await reserveHostedNativeFoodDeliveryLab(cfg,host,{...input,sessionToken});
       if(reserved.orderStatus!=='awaiting_payment'||reserved.providerSessionCreated!==false||reserved.paymentConfirmed!==false||reserved.totalMinor!==input.expectedTotalMinor)throw Error('TELEGRAM_NATIVE_DELIVERY_PENDING_MISMATCH');
       await persistOwnedHostedWindowLab(cfg,{sessionToken,orderId:reserved.orderId,paymentId:reserved.paymentId,fulfillment:'delivery'});
       const pending=await recoverOwnedNativeDeliveryLab(cfg,sessionToken);
       if(!pending||pending.intentId!==reserved.intentId||pending.orderId!==reserved.orderId||pending.paymentId!==reserved.paymentId||pending.totalMinor!==reserved.totalMinor||Boolean(pending.customDelivery)!==Boolean(input.delivery.choices?.length||input.delivery.couponCode)||Boolean(pending.couponDelivery)!==Boolean(input.delivery.couponCode))throw Error('TELEGRAM_NATIVE_DELIVERY_PENDING_MISMATCH');
       return pending;
      },
      issue:(sessionToken,orderId)=>issueNativeDeliveryHostedLinkLab(cfg,client,host,{sessionToken,orderId,webhookSecret:env.TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET})
     };
    }
    if(pickupRequested){
     if(env.TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECOVERY_ONLY')throw Error('TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_DISABLED');
     const {createNativeFoodPickupPreparationLab}=await import('./telegram-native-food-pickup-preparation-lab.ts');
     const {issueNativeFoodPickupHostedLinkLab}=await import('./telegram-hosted-session-lab.ts');
     const pickup=createNativeFoodPickupPreparationLab(planConfig);
     pickupCheckout={prepare:(token,input)=>pickup.prepare(token,input),recover:token=>pickup.recover(token),issue:(sessionToken,orderId)=>issueNativeFoodPickupHostedLinkLab(planConfig,client,{authenticated:true,canCreateHostedTest:true},{sessionToken,orderId})};
     if(customCheckoutRequested){
      const {prepareOwnedCustomHostedPickupLab,recoverOwnedCustomHostedPickupLab}=await import('./owned-checkout-plan-lab.ts');
      const {issueCustomHostedPickupLinkLab}=await import('./telegram-hosted-session-lab.ts');
      const {createTelegramCustomCheckoutEvidenceLab}=await import('./telegram-custom-checkout-evidence-lab.ts');
      const {requireLabAccountRole}=await import('../../users/src/auth.ts');
      const customConfig={...planConfig,financePool,reviewKey:Buffer.from(env.TELEGRAM_NATIVE_FOOD_REVIEW_KEY,'hex')};
      const evidence=createTelegramCustomCheckoutEvidenceLab(customConfig);
      const host={authenticated:true,canCreateHostedTest:true,canReconcileHostedTest:true};
      pickupCheckout.recover=async token=>{
       const plain=await pickup.recover(token),custom=await recoverOwnedCustomHostedPickupLab(customConfig,token,env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL==='I_APPROVE_ISOLATED_HOSTED_CUSTOM_WINDOW_RECOVERY_ONLY');
       if(plain&&custom)throw Error('TELEGRAM_NATIVE_PICKUP_MULTIPLE_PENDING');
       return custom??plain;
      };
      pickupCheckout.prepareCustom=async(sessionToken,input)=>{
       if(input?.confirmed!==true||!/^\d{1,9}$/.test(input.totalMinor??''))throw Error('TELEGRAM_NATIVE_CUSTOM_REVIEW_REQUIRED');
       const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
       const saved=await evidence.read(actor.userId,input.evidenceId);
       if(!saved||saved.expired||saved.snapshot.finalTotalMinor!==input.totalMinor)throw Error('TELEGRAM_NATIVE_CUSTOM_REVIEW_REQUIRED');
       const pending=await prepareOwnedCustomHostedPickupLab(customConfig,{sessionToken,evidenceId:input.evidenceId});
       return {...pending,status:'awaiting_payment',customPickup:true,testOnly:true,commercialReady:false,paymentConfirmed:false};
      };
      pickupCheckout.issueCustom=(sessionToken,orderId)=>issueCustomHostedPickupLinkLab(customConfig,client,host,{sessionToken,orderId,webhookSecret:env.TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET});
     }
    }
    const prepare=async(group,sessionToken,sessionId,request)=>{
     if(request.plain){
      const {bindReviewedGroupCheckoutLab,prepareDineInPendingCheckoutLab}=await import('./stripe-test-checkout-lab.ts');
      const bound=await bindReviewedGroupCheckoutLab(menuConfig,{...request,m4SessionToken:sessionToken,sessionId});
      return prepareDineInPendingCheckoutLab(menuConfig,{...bound.plan,m4SessionToken:sessionToken});
     }
     const input={...request,sessionId,hosted:true};
     const bound=await group.bindConfiguredOrderPlan(sessionToken,input);
     if(!['started','reserved','order_created','payment_created'].includes(bound.state)||bound.plan.reviewExpires<=Date.now())throw Error('DINE_IN_INTENT_NOT_PREPARABLE');
     let orderId=bound.orderId,paymentId=bound.paymentId;
     if(bound.state==='started'||bound.state==='reserved'){
      await group.reserveConfiguredOrderPlan(sessionToken,input);
      orderId=(await group.commitConfiguredPendingOrder(sessionToken,input)).orderId;
     }
     if(!paymentId)paymentId=(await group.prepareConfiguredLocalPayment(sessionToken,input)).paymentId;
     if(!orderId||!paymentId)throw Error('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
     return {intentId:bound.intentId,orderId,paymentId};
    };
    recoverCheckout=async(sessionToken,sessionId)=>{
     const actor=await (await import('../../users/src/auth.ts')).requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
     const db=await config.integrationPool.connect();let row;
     try{
      const buyer=await (await import('./catalog-checkout-lab.ts')).resolveLinkedBuyer(menuConfig,sessionToken,db);
      const found=await db.query(`SELECT i.m1_order_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id) JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id) WHERE i.m4_customer_id=$1 AND i.m1_buyer_id=$2 AND b.customer_id=$1 AND b.session_id=$3 AND i.state='payment_created' LIMIT 2`,[actor.userId,buyer,sessionId]);
      if(found.rowCount!==1)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
      row=found.rows[0];
     }finally{db.release();}
     return recoverNativeDineInHostedLinkLab(planConfig,client,{authenticated:true,canReadHostedTestLink:true},{sessionToken,orderId:row.m1_order_id,paymentId:row.m8_payment_id});
    };
    checkout=async(group,sessionToken,sessionId,request)=>{
     const {intentId,orderId,paymentId}=await prepare(group,sessionToken,sessionId,request);
     const p={sessionToken,orderId,paymentId,fulfillment:'dine_in'};
     const window=await persistOwnedHostedWindowLab(planConfig,p);
     const issued=await createDineInHostedSessionLab(planConfig,client,{authenticated:true,canCreateHostedTest:true},p);
     if(issued.status!=='open')throw Error('M13_HOSTED_LINK_UNAVAILABLE');
     const verified=await prepareOwnedCheckoutPlanLab(planConfig,p);
     if(verified.intentId!==intentId)throw Error('M13_HOSTED_WINDOW_CONFLICT');
     return client.readOpenLink(issued.sessionId,verified.snapshot,Math.floor(Date.parse(window.expiresAt)/1000));
    };
   }
   const scoped=createTelegramDineInMenuLab(menuConfig,reader);
   const {selectionIntent,nativeSelectionReply}=await import('../../../src/modules/telegram/native-menu-selection.mjs');
   const {configuredReviewIntent,nativeConfiguredReviewReply,tableReceiptReply}=await import('../../../src/modules/telegram/native-configured-review.mjs');
   const groupEnabled=Boolean(env.TALA_TELEGRAM_DINE_IN_CART_APPROVAL);
   if(groupEnabled&&(env.TALA_TELEGRAM_DINE_IN_CART_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_CART_ONLY'||env.TALA_DINE_IN_GROUP_CART_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_GROUP_CART_ONLY'||env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'))throw Error('TELEGRAM_DINE_IN_CART_DISABLED');
   const customDraft=Boolean(env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL);
   if(customDraft&&(!groupEnabled||env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CUSTOM_DRAFT_ONLY'))throw Error('TELEGRAM_DINE_IN_CUSTOM_DRAFT_DISABLED');
   const configuredReview=customDraft&&env.TALA_DINE_IN_GROUP_REVIEW_APPROVAL==='I_APPROVE_ISOLATED_DINE_IN_GROUP_REVIEW_ONLY';
   if(checkoutEnabled&&!configuredReview)throw Error('TELEGRAM_CONFIGURED_CHECKOUT_DISABLED');
   const group=groupEnabled?(await import('./dine-in-group-cart-lab.ts')).createDineInGroupCartLab(menuConfig):null;
   const modifierFactory=groupEnabled?(await import('./telegram-modifier-preview-lab.ts')).createTelegramModifierPreviewLab:null;
   if(env.TALA_TELEGRAM_DINE_IN_QR_APPROVAL){
    if(env.TALA_TELEGRAM_DINE_IN_QR_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_QR_ONLY'||env.TALA_DINE_IN_TABLES_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_TABLES_ONLY'||!/^[a-f0-9]{64}$/.test(env.TELEGRAM_DINE_IN_QR_KEY??''))throw Error('TELEGRAM_DINE_IN_QR_DISABLED');
    const {createDineInExistingIdentityService}=await import('./dine-in-existing-identity.ts');
    const {createNativeTableChat}=await import('../../../src/modules/telegram/native-table-chat.mjs');
    const tables=createDineInExistingIdentityService({...menuConfig,qrKey:Buffer.from(env.TELEGRAM_DINE_IN_QR_KEY,'hex'),requireAdmissionProof:true});
    tableChat=createNativeTableChat({tables,registration,allowed});
   }
   const {nativeMemoryIntent,nativeMemoryReply}=await import('../../../src/modules/telegram/native-memory-privacy.mjs');
   const {tableContextScope}=await import('../../../src/modules/telegram/native-discovery-context.mjs');
   menu={hostedTest:Boolean(checkout),matches:update=>Boolean(!update?.message?.contact&&(nativeMenuIntent(update?.message?.text)||selectionIntent(update?.message?.text)||configuredReviewIntent(update?.message?.text))),async handle(update,session,assistant){
    try{return await registration.withCustomer(update,async sessionToken=>{
     // Account-authenticated privacy controls must work even without an active table.
     const memoryAction=nativeMemoryIntent(update.message.text);
     if(memoryAction){
      let scope=null;
      if(memoryAction==='view'){
       try{const current=await scoped.forCustomer(sessionToken);scope=tableContextScope(current.visit.sessionId);}catch{}
      }
      return nativeMemoryReply(memoryAction,session,scope);
     }
     const receiptRequest=configuredReviewIntent(update.message.text);
     if(receiptRequest?.kind==='receipt')
      return tableReceiptReply(settlement?await settlement.order(sessionToken,null,undefined,receiptRequest.reference):null);
     const base=await scoped.forCustomer(sessionToken);
     const port=group?{...base,cartPreview:()=>group.preview(sessionToken,base.visit.sessionId),readOwnDraft:()=>group.readOwnDraft(sessionToken,base.visit.sessionId),cartReplace:input=>group.replaceOwn(sessionToken,{...input,sessionId:base.visit.sessionId}),describeModifiers:ref=>modifierFactory(config.ordersPool,base,'dine_in').describe(ref),previewModifiers:input=>modifierFactory(config.ordersPool,base,'dine_in').preview(input),...(customDraft?{previewConfigured:()=>group.previewConfiguredDraft(sessionToken,base.visit.sessionId),saveCustomization:input=>group.saveOwnCustomization(sessionToken,{...input,sessionId:base.visit.sessionId}),removeCustomization:input=>group.removeOwnCustomization(sessionToken,{...input,sessionId:base.visit.sessionId})}:{})}:base;
     const sessionId=base.visit.sessionId;
     const chatPort=configuredReview?{
      ...port,
      ...(checkout?{
       checkoutReview:input=>checkout(group,sessionToken,sessionId,input),
       recoverCheckout:()=>recoverCheckout(sessionToken,sessionId),
       order:confirmId=>settlement.order(sessionToken,sessionId,confirmId),
       restore:()=>settlement.restore(group,sessionToken,sessionId)
      }:{}),
      previewReview:mode=>group.previewChatReview(sessionToken,sessionId,mode),
      freezeReview:input=>(input.plain?group.freezeReview:group.freezeConfiguredReview)(sessionToken,{...input,sessionId}),
      readActiveReview:()=>group.readChatReview(sessionToken,sessionId),
      approveReview:input=>(input.plain?group.approveReview:group.approveConfiguredReview)(sessionToken,{...input,sessionId})
     }:port;
     if(configuredReviewIntent(update.message.text))return await nativeConfiguredReviewReply(update.message.text,session,chatPort);
     return selectionIntent(update.message.text)?nativeSelectionReply(update.message.text,session,chatPort,update.update_id):nativeMenuReply(update.message.text,session,chatPort,assistant);
    });}
    catch(e){
     delete session.nativeTableContext;delete session.nativeMenuPage;delete session.nativeMenuSelection;delete session.nativeCartEdit;delete session.nativeConfiguredReview;
     if(e?.message==='DINE_IN_MENU_VISIT_REQUIRED')return {text:'Para ver el menú de tu restaurante, primero vincula tu cuenta a una mesa activa mediante su QR.'};
     if(e?.message==='DINE_IN_MENU_MULTIPLE_VISITS')return {text:'Tienes más de una mesa activa. No puedo elegir por ti; pide al personal que confirme tu mesa.'};
     if(e?.message==='TELEGRAM_NATIVE_CONTACT_REQUIRED'||e?.message==='TELEGRAM_NATIVE_ACCOUNT_REQUIRED')return {text:'Primero vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
     return {text:'No pude verificar el menú de tu mesa. No voy a mostrar precios ni productos de otra sucursal.'};
    }
   }};
  }
  if(pickupRequested&&(!pickupCheckout||!settlement||!env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL))throw Error('TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_DISABLED');
  if(env.TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL){
   const {nativePickupHeldWorkerRequested}=await import('./native-pickup-held-worker-lab.ts');
   nativePickupHeldWorkerRequested(env,Boolean(settlement&&pickupCheckout));
  }
  if(customCheckoutRequested&&(!pickupCheckout?.prepareCustom||!pickupCheckout?.issueCustom))throw Error('TELEGRAM_NATIVE_CUSTOM_CHAT_CHECKOUT_DISABLED');
  if(deliveryRequested&&(!deliveryCheckout||!settlement||!env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL))throw Error('TELEGRAM_NATIVE_DELIVERY_CHAT_CHECKOUT_DISABLED');
  if(dispatchRequested&&(!settlement||!deliveryCheckout))throw Error('M11_NATIVE_DISPATCH_DISABLED');
  if(deliveryHeldRequested&&(!settlement||!deliveryCheckout))throw Error('M11_NATIVE_DELIVERY_HELD_WORKER_DISABLED');
  if(orderReadRequested&&(!orderRead||!settlement||!env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL))throw Error('TELEGRAM_NATIVE_FOOD_ORDER_READ_DISABLED');
  if(env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL!==undefined&&typeof operator?.runCreceOwner!=='function')throw Error('TELEGRAM_CRECE_CONFIG_DENIED');
  if(env.TALA_CRECE_PUBLICATION_APPROVAL!==undefined&&!creceCatalogChat)throw Error('TELEGRAM_CRECE_CATALOG_CONFIG_DENIED');
  if(walletPreflight.requested&&operator?.creceWalletEnabled?.()!==true)throw Error('TELEGRAM_CRECE_WALLET_CONFIG_DENIED');
  if(env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL&&(!operator||!env.TELEGRAM_MINIAPP_URL||!deliveryCheckout||!pickupCheckout))throw Error('TELEGRAM_INDEPENDENT_FOOD_OPERATOR_DISABLED');
  const foodEntry=env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL?createNativeFoodEntry({env,registration,allowed,customReview,deliveryPreview,pickupCheckout,deliveryCheckout,orderRead,handoffPin}):null;
  if(foodNoticesRequested&&(!notifyFoodOrders||!settlement))throw Error('TELEGRAM_NATIVE_FOOD_NOTICES_DISABLED');
  const tableNotices=settlement?(await import('./dine-in-telegram-notices.mjs')).createDineInTelegramNotifier(config,registration,allowed):null;
  // Preserve the existing host callback; Food and table scopes remain independent.
  const notifyTableOrders=tableNotices||notifyFoodOrders?async send=>{if(tableNotices)await tableNotices(send);if(notifyFoodOrders)await notifyFoodOrders(send);}:null;
  return {foodEntry,operator,creceCatalogChat,notifyTableOrders,handle:createNativeIdentityChatHandler(config,registration),matches:update=>Boolean(update?.message?.contact||nativeIdentityAction(update?.message?.text)),menu,tableChat,close};
 }catch(e){await close();throw e;}
}
