/** Real M6/M7 read gates; routing is a synthetic host fixture, never an ETA. */
import type {Pool} from 'pg';
import {getBranchAvailability} from '../../restaurants/src/stores.js';
import {checkCoverageV2} from '../../locations/src/polygon-zones.js';
import {distanceMeters} from '../../locations/src/domain.js';
import {parseDeliveryPoint,type DeliveryPoint,type DeliveryPort,type DeliveryRoute} from '../../../src/modules/whatsapp/delivery-quote.ts';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {readOrderTimeline} from '../../../src/modules/orders/orders-read.ts';
import {whatsappTx,type WhatsAppLabConfig} from '../../../src/modules/whatsapp/db.ts';
function gate(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M14_LAB_ONLY');
}
async function check(pool:Pool,name:string){
 gate();
 const r=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('M14_LAB_DB_ONLY');
}
export function createDeliveryRouteLab(config:{restaurantsPool:Pool,locationsPool:Pool,tariff:DeliveryPort['tariff'],syntheticRoute:(input:{origin:DeliveryPoint,destination:DeliveryPoint})=>Promise<DeliveryRoute|null>}):DeliveryPort{
 return {tariff:Object.freeze({...config.tariff}),async route(input){
  await Promise.all([check(config.restaurantsPool,'tala_restaurants_v2_test'),check(config.locationsPool,'tala_locations_v2_test')]);
  const destination=parseDeliveryPoint(input.destination);
  const r=await config.restaurantsPool.query<{latitude:number|null,longitude:number|null}>("SELECT b.latitude::float8,b.longitude::float8 FROM tala_restaurants_v2.branches b JOIN tala_restaurants_v2.stores s ON s.id=b.store_id WHERE s.id=$1::uuid AND b.id=$2::uuid AND s.kind='restaurant' AND b.city='tala' AND b.is_active",[input.storeId,input.branchId]);
  const row=r.rows[0];if(!row||row.latitude===null||row.longitude===null)return null;
  const availability=await getBranchAvailability(config.restaurantsPool,input);
  if(!availability.deliveryAvailable)return null;
  const origin=parseDeliveryPoint(row);
  const coverage=await Promise.all([checkCoverageV2(config.locationsPool,{city:'tala',point:origin}),checkCoverageV2(config.locationsPool,{city:'tala',point:destination})]);
  if(coverage.some(x=>!x.covered))return null;
  const route=await config.syntheticRoute({origin,destination});
  if(!route||route.source!=='synthetic_lab'||!Number.isSafeInteger(route.distanceMeters)||route.distanceMeters<Math.floor(distanceMeters(origin,destination)))return null;
  return route;
 }};
}
export async function readAuthenticatedDeliveryTrackingLab(config:CatalogLabConfig&{whatsapp:WhatsAppLabConfig},input:{sessionToken:string,senderHash:string,orderId:string}){
 gate();
 if(!/^[a-f0-9]{64}$/.test(input.senderHash))throw Error('M14_LINK_REQUIRED');
 await Promise.all([check(config.usersPool,'tala_users_v2_test'),check(config.ordersPool,'tala_core_v2_test'),check(config.integrationPool,'tala_integration_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const linked=await whatsappTx(config.whatsapp,async c=>(await c.query('SELECT 1 FROM tala_whatsapp_v2.customer_links WHERE sender_hash=$1 AND m4_customer_id=$2::uuid AND revoked_at IS NULL',[input.senderHash,actor.userId])).rowCount===1);
 if(!linked)throw Error('M14_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const timeline=await readOrderTimeline(config.ordersPool,buyer,'customer',input.orderId);
 if(!timeline)throw Error('M14_ORDER_NOT_FOUND');
 return {orderId:timeline.orderId,status:timeline.status,version:timeline.version,history:timeline.history,testOnly:true as const};
}
