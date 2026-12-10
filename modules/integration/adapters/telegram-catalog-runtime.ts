/** Reuse existing M6 and M11/M1 read contracts, never the WhatsApp transport. */
import pg from 'pg';
import {createTelegramCouponPreviewLab} from './telegram-coupon-preview-lab.js';
import {createTelegramModifierPreviewLab} from './telegram-modifier-preview-lab.js';
import {createSponsoredDirectoryLab} from './telegram-sponsored-directory-lab.js';
import {createTelegramRestaurantDirectoryLab} from './telegram-restaurant-directory-lab.js';
import {createLocalCatalogPhotoReader,createTelegramCatalogPresentationLab} from './telegram-catalog-presentation-lab.js';
import {createWhatsAppFoodCatalogLab} from './whatsapp-food-catalog-lab.js';
import {previewLinkedM6M1Pickup,type LinkedPickupCart} from './catalog-checkout-lab.js';
function labGuard(env:NodeJS.ProcessEnv){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('TELEGRAM_CATALOG_LAB_ONLY');
}
async function readonlyPool(raw:string|undefined,name:string){
 if(!raw)throw Error('TELEGRAM_CATALOG_DB_CONFIG');
 let url:URL;
 try{url=new URL(raw);}catch{throw Error('TELEGRAM_CATALOG_DB_CONFIG');}
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/'+name||url.search||url.hash||!url.username||!url.password)throw Error('TELEGRAM_CATALOG_DB_CONFIG');
 const pool=new pg.Pool({connectionString:raw,max:2,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});
 pool.on('error',()=>console.error('TELEGRAM_CATALOG_POOL_ERROR'));
 try{
  const result=await pool.query<{name:string;local:boolean;readonly:string}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('default_transaction_read_only') AS readonly");
  const row=result.rows[0];
  if(row?.name!==name||row.local!==true||row.readonly!=='on')throw Error('TELEGRAM_CATALOG_DB_DENIED');
  return pool;
 }catch{await pool.end().catch(()=>{});throw Error('TELEGRAM_CATALOG_CONNECT_FAILED');}
}
export async function openTelegramCatalogLab(env:NodeJS.ProcessEnv){
 labGuard(env);
 if(env.TALA_TELEGRAM_CATALOG_APPROVAL!=='I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY')throw Error('TELEGRAM_CATALOG_APPROVAL');
 const pools:pg.Pool[]=[];
 const close=async()=>{await Promise.allSettled(pools.map(p=>p.end()));};
 try{
  const restaurantsPool=await readonlyPool(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test');pools.push(restaurantsPool);
  const basePort=createWhatsAppFoodCatalogLab(restaurantsPool);
  const mediaRequested=Boolean(env.TELEGRAM_MEDIA_ROOT||env.TALA_TELEGRAM_MEDIA_APPROVAL);
  if(mediaRequested&&(!env.TELEGRAM_MEDIA_ROOT||env.TALA_TELEGRAM_MEDIA_APPROVAL!=='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'))throw Error('TELEGRAM_MEDIA_APPROVAL');
  const reader=mediaRequested?await createLocalCatalogPhotoReader(env.TELEGRAM_MEDIA_ROOT!):undefined;
  const sponsoredRequested=Boolean(env.TALA_TELEGRAM_SPONSORED_APPROVAL);
  if(sponsoredRequested&&env.TALA_TELEGRAM_SPONSORED_APPROVAL!=='I_APPROVE_SYNTHETIC_SPONSORED_DIRECTORY_ONLY')throw Error('TELEGRAM_SPONSORED_APPROVAL');
  const sponsoredPool=sponsoredRequested?await readonlyPool(env.TELEGRAM_INTEGRATION_QUOTE_DB_URL,'tala_integration_v2_test'):undefined;
  if(sponsoredPool)pools.push(sponsoredPool);
  const sponsorship=sponsoredPool?createSponsoredDirectoryLab(sponsoredPool):undefined;
  const port={...basePort,...createTelegramRestaurantDirectoryLab(restaurantsPool,basePort,sponsorship?()=>sponsorship.read():undefined),present:createTelegramCatalogPresentationLab(restaurantsPool,basePort,reader)};
  const requested=Boolean(env.TELEGRAM_ORDERS_QUOTE_DB_URL||env.TELEGRAM_INTEGRATION_QUOTE_DB_URL||env.TALA_TELEGRAM_QUOTE_APPROVAL);
  const modifierRequested=Boolean(env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL);
  if(modifierRequested&&(!requested||env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'))throw Error('TELEGRAM_MODIFIER_PREVIEW_APPROVAL');
  const couponRequested=Boolean(env.TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL);
  if(couponRequested&&(!requested||env.TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL!=='I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY'))throw Error('TELEGRAM_COUPON_PREVIEW_APPROVAL');
  if(!requested)return {port,close};
  if(env.TALA_TELEGRAM_QUOTE_APPROVAL!=='I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY')throw Error('TELEGRAM_QUOTE_APPROVAL');
  const ordersPool=await readonlyPool(env.TELEGRAM_ORDERS_QUOTE_DB_URL,'tala_core_v2_test');pools.push(ordersPool);
  const integrationPool=await readonlyPool(env.TELEGRAM_INTEGRATION_QUOTE_DB_URL,'tala_integration_v2_test');pools.push(integrationPool);
  const modifierPreview=modifierRequested?createTelegramModifierPreviewLab(ordersPool,basePort):undefined;
  const couponPreview=couponRequested?createTelegramCouponPreviewLab({restaurantsPool,ordersPool,integrationPool}):undefined;
  return {port:{...port,...(modifierPreview?{modifierPreview}:{}),...(couponPreview?{couponPreview}:{}),preview:(cart:LinkedPickupCart)=>previewLinkedM6M1Pickup({restaurantsPool,ordersPool,integrationPool},cart)},close};
 }catch(e){await close();throw e;}
}
