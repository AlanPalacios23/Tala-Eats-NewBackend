import type {createPrivateStreetMapLab,StreetRouteMap} from './private-street-map-lab.js';
import {projectRouteDiagram,type RouteDiagram} from './route-diagram-lab.js';
import {listPlaces} from '../../locations/src/places.js';
import type {PrivateLocationCipher} from '../../locations/src/crypto.js';
import type {createLocalOsrmRouteLab} from './local-osrm-route-lab.js';
/** Read-only, internal tracking bridge; requires both signed Telegram identity and current M4 session. */
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {issueLabDigitalPickupPin} from '../m1-extension/digital-pickup.js';
import {verifyStripeDelivery,issueLinkedStripeTestDeliveryPin} from './stripe-test-dispatch-lab.js';
import {telegramTrackingShareEnabled,telegramDigitalDeliveryEnabled,requireVerifiedOrder} from './telegram-operator-lab.js';
import type {Pool} from 'pg';
import {readOrderTimeline,readBuyerReceipt} from '../../../src/modules/orders/orders-read.ts';
import {validUuid} from '../src/events.js';
type Config=Parameters<typeof readTelegramCustomerLinkLab>[0];
export async function readTelegramOrderTrackingLab(config:Config,input:{initData:string,sessionToken:string,orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();
 let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const timeline=await readOrderTimeline(config.ordersPool,buyer,'customer',validUuid(input.orderId));
 // Never expose an address, GPS, handoff PIN or another user's record here.
 return Object.freeze({orderId:timeline.orderId,status:timeline.status,version:timeline.version,testOnly:true as const,commercialReady:false as const});
}

/** Existing receipt contract, no card or internal finance data. */
export async function readTelegramBuyerReceiptLab(config:Config,input:{initData:string;sessionToken:string;orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const receipt=await readBuyerReceipt(config.ordersPool,buyer,validUuid(input.orderId));
 if(receipt.paymentMethod!=='stripe')throw Error('TELEGRAM_CARD_ONLY');
 return {...receipt,testOnly:true as const,commercialReady:false as const};
}
export async function issueTelegramDigitalPickupPinLab(config:Config&{restaurantsPool:Pool;paymentsPool:Pool},input:{initData:string;sessionToken:string;orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const orderId=validUuid(input.orderId);
 await readOrderTimeline(config.ordersPool,buyer,'customer',orderId);
 await requireVerifiedOrder(config,orderId);
 return issueLabDigitalPickupPin(config.ordersPool,buyer,orderId);
}

/** Bounded own-order history for the private Telegram lab. */
export async function listTelegramBuyerReceiptsLab(config:Config,input:{initData:string;sessionToken:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const rows=await config.ordersPool.query<{id:string}>("SELECT id FROM tala_core_v2.orders WHERE buyer_id=$1::uuid AND payment_method='stripe' ORDER BY created_at DESC,id DESC LIMIT 10",[buyer]);
 const receipts=[];
 for(const row of rows.rows)receipts.push(await readTelegramBuyerReceiptLab(config,{...input,orderId:row.id}));
 return {orders:receipts,testOnly:true as const,commercialReady:false as const};
}

export async function issueTelegramDigitalDeliveryPinLab(config:Config&{restaurantsPool:Pool;paymentsPool:Pool},input:{initData:string;sessionToken:string;orderId:string}){
 if(!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DIGITAL_DELIVERY_DISABLED');
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 return issueLinkedStripeTestDeliveryPin(config,{sessionToken:input.sessionToken,orderId:validUuid(input.orderId)});
}

/** Only the owning buyer may see a coarse, recent fix explicitly shared for
 * this order. Never expose the driver's general location or precise coordinates.
 */
export type TrackingRouteOptions={locationsPool:Pool;cipher:PrivateLocationCipher;route:ReturnType<typeof createLocalOsrmRouteLab>;streetMap?:ReturnType<typeof createPrivateStreetMapLab>};
export async function readTelegramSharedDeliveryTrackingLab(config:Config&{restaurantsPool:Pool;paymentsPool:Pool;trackingRoute?:TrackingRouteOptions},input:{initData:string;sessionToken:string;orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const orderId=validUuid(input.orderId),timeline=await readOrderTimeline(config.ordersPool,buyer,'customer',orderId);
 const base={orderId,status:timeline.status,version:timeline.version,history:timeline.history,testOnly:true as const,commercialReady:false as const,etaMinutes:null as number|null,routeDistanceMeters:null as number|null,routeSource:null as 'osrm_local_lab'|null,routeDiagram:null as RouteDiagram|StreetRouteMap|null};
 if(!telegramTrackingShareEnabled()||timeline.status!=='on_the_way')return {...base,location:null};
 await verifyStripeDelivery(config,orderId,['on_the_way']);
 const share=(await config.integrationPool.query<{driver_id:string;sequence:string}>(`SELECT s.driver_id,s.sequence::text FROM tala_integration_v2.telegram_order_location_shares s
 WHERE s.order_id=$1::uuid AND s.bot_id=$2::bigint AND s.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.telegram_operator_revocations r WHERE r.bot_id=s.bot_id AND r.subject_hash=s.subject_hash)`,[orderId,config.botToken.split(':')[0]!])).rows[0];
 if(!share)return {...base,location:null};
 const row=(await config.ordersPool.query<{lat:number;lon:number;age:number}>(`SELECT round(l.latitude_micro/10000.0)::int AS lat,round(l.longitude_micro/10000.0)::int AS lon,
 greatest(0,extract(epoch from clock_timestamp()-l.observed_at))::int AS age
 FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments a ON a.order_id=o.id
 JOIN tala_core_v2.driver_profiles p ON p.account_id=a.driver_id JOIN tala_core_v2.accounts u ON u.id=a.driver_id
 JOIN tala_core_v2.driver_latest_locations l ON l.driver_id=a.driver_id
 WHERE o.id=$1::uuid AND o.buyer_id=$2::uuid AND o.status='on_the_way' AND o.payment_method='stripe' AND o.payment_status='paid'
 AND a.driver_id=$3::uuid AND p.approved AND p.is_online AND u.is_active AND u.role='driver'
 AND l.sequence=$4::bigint AND l.observed_at>clock_timestamp()-interval '90 seconds'`,[orderId,buyer,share.driver_id,share.sequence])).rows[0];
 const location=row?{latitude:row.lat/100,longitude:row.lon/100,ageSeconds:row.age,approximate:true as const}:null;
 const opts=config.trackingRoute;
 if(!location||!opts||process.env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY')return {...base,location};
 // Use only the same version of the buyer's own saved destination as checkout.
 // If it was removed or changed, do not infer coordinates from the address.
 const ref=(await config.integrationPool.query<{place_id:string;place_version:number;m4_customer_id:string}>(`SELECT r.place_id,r.place_version,i.m4_customer_id FROM tala_integration_v2.covered_delivery_place_refs r JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=r.intent_id WHERE i.m1_order_id=$1::uuid AND i.m1_buyer_id=$2::uuid AND i.state='verified'`,[orderId,buyer])).rows[0];
 if(!ref)return {...base,location};
 try{
  const db=(await opts.locationsPool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!=='tala_locations_v2_test'||db.local!==true)return {...base,location};
  const place=(await listPlaces(opts.locationsPool,opts.cipher,{actorId:ref.m4_customer_id})).find(p=>p.id===ref.place_id&&p.version===ref.place_version);
  if(!place)return {...base,location};
  const route=await opts.route({origin:{latitude:location.latitude,longitude:location.longitude},destination:place.data.point});
  const diagram=opts.streetMap?await opts.streetMap(route.geometry)??projectRouteDiagram(route.geometry):projectRouteDiagram(route.geometry);
  // Recheck consent, expiry, assignment and payment state after network delay.
  const active=await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.telegram_order_location_shares s WHERE s.order_id=$1 AND s.bot_id=$2::bigint AND s.driver_id=$3 AND s.sequence=$4::bigint AND s.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.telegram_operator_revocations r WHERE r.bot_id=s.bot_id AND r.subject_hash=s.subject_hash)",[orderId,config.botToken.split(':')[0]!,share.driver_id,share.sequence]);
  const current=await readOrderTimeline(config.ordersPool,buyer,'customer',orderId);
  if(!active.rowCount||current.status!=='on_the_way')return {...base,status:current.status,version:current.version,history:current.history,location:null};
  await verifyStripeDelivery(config,orderId,['on_the_way']);
  const fresh=(await config.ordersPool.query<{age:number}>(`SELECT greatest(0,extract(epoch from clock_timestamp()-l.observed_at))::int AS age FROM tala_core_v2.driver_latest_locations l JOIN tala_core_v2.order_driver_assignments a ON a.driver_id=l.driver_id JOIN tala_core_v2.driver_profiles p ON p.account_id=l.driver_id JOIN tala_core_v2.accounts u ON u.id=l.driver_id WHERE a.order_id=$1 AND l.driver_id=$2 AND l.sequence=$3::bigint AND l.observed_at>clock_timestamp()-interval '90 seconds' AND p.approved AND p.is_online AND u.is_active AND u.role='driver'`,[orderId,share.driver_id,share.sequence])).rows[0];
  const linked=await readTelegramCustomerLinkLab(config,input);
  if(!fresh||!linked.linked||linked.revoked)return {...base,location:null};
  return {...base,location:{...location,ageSeconds:fresh.age},routeDiagram:diagram,etaMinutes:Math.max(1,Math.ceil(route.durationSeconds/60)),routeDistanceMeters:route.distanceMeters,routeSource:route.source};
 }catch{return {...base,location:null};}

}
