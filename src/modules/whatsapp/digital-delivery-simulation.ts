/** Synthetic lifecycle only; actor IDs are trusted test host fixtures, not credentials.
 * No real dispatch, location tracking, M1 order mutation, payment or transport. */
import {createHmac,randomInt,timingSafeEqual} from 'node:crypto';
import type {PoolClient} from 'pg';
import {whatsappTx,type WhatsAppLabConfig} from './db.ts';
import {fixtureHash,simulateConnectRelease} from './stripe-simulation.ts';
import type {CheckoutSnapshot} from './stripe-checkout-contract.ts';
import {transitionOrder,type OrderStatus} from '../orders/order-machine.ts';
import {deliveryStatusText} from './delivery-status.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function ids(...values:string[]){if(!values.every(v=>typeof v==='string'&&uuid.test(v)))throw Error('M14_FIXTURE_INVALID');}
type Row={buyer_id:string,merchant_id:string,driver_id:string|null,offered_driver:string|null,offer_active:boolean,status:OrderStatus,version:number,pin_hash:string|null,pin_active:boolean,pin_failures:number,pin_issued:boolean};
async function locked(c:PoolClient,fixture:string){
 const p=await c.query<{state:string}>('SELECT state FROM tala_whatsapp_v2.sim_checkout WHERE fixture_id=$1 FOR UPDATE',[fixture]);
 if(p.rows[0]?.state!=='paid_simulated')throw Error('M14_PAYMENT_UNVERIFIED');
 const r=await c.query<Row>("SELECT *,offer_until>clock_timestamp() AS offer_active,pin_until>clock_timestamp() AS pin_active FROM tala_whatsapp_v2.sim_delivery WHERE fixture_id=$1 FOR UPDATE",[fixture]);
 if(!r.rows[0])throw Error('M14_DELIVERY_NOT_FOUND');
 return r.rows[0];
}
async function event(c:PoolClient,fixture:string,version:number,status:OrderStatus){
 await c.query('INSERT INTO tala_whatsapp_v2.sim_delivery_events(fixture_id,version,status) VALUES($1,$2,$3)',[fixture,version,status]);
}
export async function startDigitalDeliveryLab(config:WhatsAppLabConfig,input:{fixtureId:string,snapshot:CheckoutSnapshot,buyerId:string,merchantId:string}){
 ids(input.fixtureId,input.buyerId,input.merchantId);
 if(input.buyerId===input.merchantId||input.snapshot.quote.fulfillment!=='delivery')throw Error('M14_FIXTURE_INVALID');
 const digest=fixtureHash(input.snapshot);
 return whatsappTx(config,async c=>{
  const p=await c.query<{state:string,request_hash:string}>('SELECT state,request_hash FROM tala_whatsapp_v2.sim_checkout WHERE fixture_id=$1 FOR UPDATE',[input.fixtureId]);
  if(p.rows[0]?.state!=='paid_simulated'||p.rows[0]?.request_hash!==digest)throw Error('M14_PAYMENT_UNVERIFIED');
  const n=await c.query("INSERT INTO tala_whatsapp_v2.sim_delivery(fixture_id,buyer_id,merchant_id,status) VALUES($1,$2,$3,'received') ON CONFLICT DO NOTHING",[input.fixtureId,input.buyerId,input.merchantId]);
  const row=await locked(c,input.fixtureId);
  if(row.buyer_id!==input.buyerId||row.merchant_id!==input.merchantId)throw Error('M14_FIXTURE_CONFLICT');
  if(n.rowCount===1)await event(c,input.fixtureId,1,'received');
  return {status:row.status,synthetic:true as const,replayed:n.rowCount===0};
 });
}
export async function offerDigitalDeliveryLab(config:WhatsAppLabConfig,input:{fixtureId:string,driverId:string,online:true,approved:true}){
 ids(input.fixtureId,input.driverId);
 if(input.online!==true||input.approved!==true)throw Error('M14_DRIVER_DENIED');
 return whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  if(row.status!=='ready'||row.offer_active||[row.buyer_id,row.merchant_id].includes(input.driverId))throw Error('M14_OFFER_DENIED');
  const busy=await c.query("SELECT 1 FROM tala_whatsapp_v2.sim_delivery WHERE driver_id=$1 AND status IN ('assigned','picked_up','on_the_way')",[input.driverId]);
  if(busy.rowCount)throw Error('M14_DRIVER_BUSY');
  await c.query("UPDATE tala_whatsapp_v2.sim_delivery SET offered_driver=$2,offer_until=clock_timestamp()+interval '60 seconds' WHERE fixture_id=$1",[input.fixtureId,input.driverId]);
  return {offered:true,expiresInSeconds:60,synthetic:true as const};
 });
}
export async function advanceDigitalDeliveryLab(config:WhatsAppLabConfig,input:{fixtureId:string,actorId:string,expectedVersion:number,target:'confirmed'|'preparing'|'ready'|'assigned'|'picked_up'|'on_the_way'}){
 ids(input.fixtureId,input.actorId);
 return whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  if(row.version!==input.expectedVersion)throw Error('M14_VERSION_CONFLICT');
  const target=input.target;
  if(!['confirmed','preparing','ready','assigned','picked_up','on_the_way'].includes(target))throw Error('M14_TRANSITION_DENIED');
  const actor=target==='assigned'?'system':['confirmed','preparing','ready'].includes(target)?'merchant':'driver';
  if(actor==='merchant'&&row.merchant_id!==input.actorId||actor==='driver'&&row.driver_id!==input.actorId||target==='assigned'&&(!row.offer_active||row.offered_driver!==input.actorId))throw Error('M14_ACTOR_DENIED');
  transitionOrder({current:row.status,target,fulfillment:'delivery',paymentMethod:'stripe',actor,paymentVerified:true});
  const next=row.version+1;
  await c.query("UPDATE tala_whatsapp_v2.sim_delivery SET status=$2,version=$3,driver_id=CASE WHEN $2='assigned' THEN $4::uuid ELSE driver_id END,offered_driver=NULL,offer_until=NULL WHERE fixture_id=$1",[input.fixtureId,target,next,input.actorId]);
  await event(c,input.fixtureId,next,target);
  return {status:target,version:next,synthetic:true as const};
 });
}
const pinHash=(config:WhatsAppLabConfig,fixture:string,pin:string)=>createHmac('sha256',config.inboxKey).update('m14/pin/v1|'+fixture+'|'+pin).digest('hex');
export async function issueDigitalPinLab(config:WhatsAppLabConfig,input:{fixtureId:string,buyerId:string}){
 ids(input.fixtureId,input.buyerId);
 return whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  if(row.buyer_id!==input.buyerId||row.status!=='on_the_way'||row.pin_issued)throw Error('M14_PIN_DENIED');
  const pin=String(randomInt(10000000,100000000));
  await c.query("UPDATE tala_whatsapp_v2.sim_delivery SET pin_hash=$2,pin_until=clock_timestamp()+interval '10 minutes',pin_issued=true WHERE fixture_id=$1",[input.fixtureId,pinHash(config,input.fixtureId,pin)]);
  return {pin,expiresInSeconds:600,synthetic:true as const};
 });
}
export async function finishDigitalDeliveryLab(config:WhatsAppLabConfig,input:{fixtureId:string,driverId:string,pin:string}){
 ids(input.fixtureId,input.driverId);
 if(!/^\d{8}$/.test(input.pin))throw Error('M14_PIN_INVALID');
 return whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  if(row.driver_id!==input.driverId||row.status!=='on_the_way'||!row.pin_hash||!row.pin_active||row.pin_failures>=5)throw Error('M14_PIN_DENIED');
  if(!timingSafeEqual(Buffer.from(row.pin_hash,'hex'),Buffer.from(pinHash(config,input.fixtureId,input.pin),'hex'))){
   await c.query('UPDATE tala_whatsapp_v2.sim_delivery SET pin_failures=pin_failures+1 WHERE fixture_id=$1',[input.fixtureId]);
   return {status:'invalid_pin' as const,synthetic:true as const};
  }
  transitionOrder({current:row.status,target:'delivered',fulfillment:'delivery',paymentMethod:'stripe',actor:'driver',paymentVerified:true,deliveryPinVerified:true});
  await c.query("UPDATE tala_whatsapp_v2.sim_delivery SET status='delivered',version=version+1,pin_hash=NULL,pin_until=NULL WHERE fixture_id=$1",[input.fixtureId]);
  await event(c,input.fixtureId,row.version+1,'delivered');
  return {status:'delivered' as const,synthetic:true as const};
 });
}
export async function readDigitalDeliveryLab(config:WhatsAppLabConfig,input:{fixtureId:string,buyerId:string}){
 ids(input.fixtureId,input.buyerId);
 return whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  if(row.buyer_id!==input.buyerId)throw Error('M14_ACTOR_DENIED');
  const r=await c.query<{version:number,status:string}>('SELECT version,status FROM tala_whatsapp_v2.sim_delivery_events WHERE fixture_id=$1 ORDER BY version',[input.fixtureId]);
  return {status:row.status,history:r.rows.map(e=>({version:e.version,status:e.status,message:deliveryStatusText(e.status)})),synthetic:true as const};
 });
}

/** Host-only synthetic release; delivered is a terminal fixture status.
 * M13 additionally rechecks payment and frozen quote in its own transaction. */
export async function releaseDeliveredFixtureLab(config:WhatsAppLabConfig,input:Parameters<typeof simulateConnectRelease>[1]){
 const allowed=await whatsappTx(config,async c=>{
  const row=await locked(c,input.fixtureId);
  return row.status==='delivered';
 });
 if(!allowed||input.snapshot.quote.fulfillment!=='delivery')throw Error('M14_DELIVERY_NOT_COMPLETED');
 return simulateConnectRelease(config,input);
}
