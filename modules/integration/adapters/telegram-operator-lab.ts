import {listPlaces} from '../../locations/src/places.js';
import {projectRouteDiagram,type RouteDiagram} from './route-diagram-lab.js';
import type {StreetRouteMap} from './private-street-map-lab.js';
import type {TrackingRouteOptions} from './telegram-tracking-lab.js';
// @ts-expect-error M3 owns its native ESM implementation without TS declarations.
import {readMerchantFinancialBalance,readDriverHeldBalance} from '../../finance/src/store.mjs';
/** Internal operator bridge. Signed Telegram identity + active M1 session;
 * role selection in chat never authorizes this adapter. No public endpoint. */
import {createHmac} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
import {resolveSession} from '../../../src/modules/orders/lab-auth.ts';
import {frozenOrderModifierLabels,readOrderTimeline} from '../../../src/modules/orders/orders-read.ts';
import {verifyStripeDelivery} from './stripe-test-dispatch-lab.js';
import {listDriverDispatchOffers,acceptDispatchOffer,declineDispatchOffer} from '../../../src/modules/logistics/tala-dispatch-engine.ts';
import {advanceDelivery,finishVerifiedStripeTestDelivery} from '../../../src/modules/orders/handoff.ts';
import {getDriverLogistics,changeDriverPresence,heartbeatDriver,recordDriverLocation} from '../../../src/modules/logistics/driver-operations.ts';
import {finishLabDigitalPickup} from '../m1-extension/digital-pickup.js';
import {advanceMerchantOrder} from '../../../src/modules/orders/merchant-orders.ts';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {validUuid} from '../src/events.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {requireTelegramRoleConsentLab} from './telegram-account-onboarding-lab.js';
import {createMerchantIdentityBridgeLab} from './merchant-identity-bridge-lab.js';
import {createDriverIdentityBridgeLab} from './driver-identity-bridge-lab.js';
import {createTelegramCatalogPhotoUploadLab} from './telegram-catalog-photo-upload-lab.js';
type Config={integrationPool:Pool;ordersPool:Pool;botToken:string;allowed:Set<string>;subjectKey:Buffer};
type Proof={initData:string;sessionToken:string};
type Role='merchant'|'driver';
async function check(pool:Pool|PoolClient,name:string){
 const r=await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('TELEGRAM_OPERATOR_LAB_DB_ONLY');
}
async function subject(c:Config,p:Proof){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_OPERATOR_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB')throw Error('TELEGRAM_OPERATOR_DISABLED');
 if(!/^[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}$/.test(c.botToken)||!Buffer.isBuffer(c.subjectKey)||c.subjectKey.length!==32||!(c.allowed instanceof Set)||c.allowed.size<1||c.allowed.size>20)throw Error('TELEGRAM_OPERATOR_CONFIG');
 const user=verifyInitData(p.initData,{token:c.botToken,allowed:c.allowed});
 const botId=c.botToken.split(':')[0]!;
 const hash=createHmac('sha256',c.subjectKey).update('telegram-operator:v1:'+botId+':'+user.id).digest('hex');
 await check(c.ordersPool,'tala_core_v2_test');
 const actor=await resolveSession(c.ordersPool,p.sessionToken);
 if(!actor||(actor.role!=='merchant'&&actor.role!=='driver'))throw Error('TELEGRAM_OPERATOR_ROLE_DENIED');
 const role:Role=actor.role,id=validUuid(actor.id);
 const permitted=role==='merchant'?
 await c.ordersPool.query('SELECT 1 FROM tala_core_v2.restaurant_memberships WHERE member_id=$1::uuid AND is_active=true LIMIT 1',[id]):
 await c.ordersPool.query('SELECT 1 FROM tala_core_v2.driver_profiles WHERE account_id=$1::uuid AND approved=true',[id]);
 if(!permitted.rowCount)throw Error('TELEGRAM_OPERATOR_ROLE_DENIED');
 return {botId,hash,id,role};
}
async function association(config:Config,p:Proof,mode:'link'|'read'|'revoke'){
 const s=await subject(config,p),c=await config.integrationPool.connect();
 try{
  await c.query(mode==='read'?'BEGIN READ ONLY':'BEGIN');
  await c.query("SET LOCAL statement_timeout='5000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await check(c,'tala_integration_v2_test');
  if(mode==='link')await c.query('INSERT INTO tala_integration_v2.telegram_operator_links(bot_id,subject_hash,m1_account_id,role) VALUES($1::bigint,$2,$3::uuid,$4) ON CONFLICT DO NOTHING',[s.botId,s.hash,s.id,s.role]);
  const r=await c.query<{m1_account_id:string;role:Role;revoked:boolean}>('SELECT l.m1_account_id,l.role,EXISTS(SELECT 1 FROM tala_integration_v2.telegram_operator_revocations r WHERE r.bot_id=l.bot_id AND r.subject_hash=l.subject_hash) AS revoked FROM tala_integration_v2.telegram_operator_links l WHERE l.bot_id=$1::bigint AND l.subject_hash=$2',[s.botId,s.hash]);
  const row=r.rows[0];
  if(!row||row.m1_account_id!==s.id||row.role!==s.role||row.revoked&&mode!=='revoke')throw Error('TELEGRAM_OPERATOR_LINK_DENIED');
  if(mode==='revoke')await c.query('INSERT INTO tala_integration_v2.telegram_operator_revocations(bot_id,subject_hash) VALUES($1::bigint,$2) ON CONFLICT DO NOTHING',[s.botId,s.hash]);
  await c.query('COMMIT');return s;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function linkTelegramOperatorLab(c:Config,p:Proof){
 const s=await association(c,p,'link');return {linked:true as const,role:s.role,testOnly:true as const,commercialReady:false as const};
}
export async function revokeTelegramOperatorLab(c:Config,p:Proof){
 await association(c,p,'revoke');return {revoked:true as const,testOnly:true as const};
}
/** Host-only independent operator enrollment/readiness. Both domain sessions
 * must already exist and the host must have verified custody. No browser route,
 * session exchange, automatic role grant, staff grant or commercial action.
 * The older single-tester runtime is deliberately not changed by this port.
 */
type IndependentConfig=Config&{usersPool:Pool;restaurantsPool:Pool;usersPasswordPepper:Buffer};
type IndependentProof=Proof&{m4SessionToken:string}&(
 {role:'merchant';storeId:string;branchId:string}|{role:'driver'});
async function independentOperatorScope(c:IndependentConfig,p:IndependentProof){
 if(p.role!=='merchant'&&p.role!=='driver')throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');
 await requireTelegramRoleConsentLab(c,p.initData,p.role);
 const s=await subject(c,p);
 if(s.role!==p.role)throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');
 await check(c.restaurantsPool,'tala_restaurants_v2_test');
 const m4=await requireLabAccountRole(c.usersPool,{sessionToken:p.m4SessionToken,secret:c.usersPasswordPepper,allowedRoles:[p.role==='merchant'?'merchant':'courier']});
 const actor=validUuid(m4.userId);
 // Verify existing domain link and revocation before linking Telegram. The
 // explicit role branches avoid dynamic SQL derived from external input.
 if(p.role==='merchant'){
  const scope=await createMerchantIdentityBridgeLab(c).resolveReadScope({sessionToken:p.m4SessionToken,storeId:p.storeId,branchId:p.branchId});
  const link=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.merchant_identity_links l WHERE l.m4_user_id=$1 AND l.m1_merchant_id=$2 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.merchant_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)",[actor,s.id]);
  if(link.rowCount!==1)throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');
  return {role:'merchant' as const,storeId:scope.storeId,branchId:scope.branchId};
 }
 await createDriverIdentityBridgeLab(c).readLogistics({sessionToken:p.m4SessionToken});
 const link=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.driver_identity_links l WHERE l.m4_user_id=$1 AND l.m1_driver_id=$2 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.driver_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)",[actor,s.id]);
 if(link.rowCount!==1)throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');
 return {role:'driver' as const};
}
export async function readTelegramIndependentOperatorLab(c:IndependentConfig,p:IndependentProof){
 const scope=await independentOperatorScope(c,p);
 const s=await association(c,p,'read');
 if(s.role!==scope.role)throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');
 return Object.freeze({...scope,linked:true as const,testOnly:true as const,commercialReady:false as const,mutationAuthorized:false as const,sessionIssued:false as const});
}
export async function linkTelegramIndependentOperatorLab(c:IndependentConfig,p:IndependentProof){
 await independentOperatorScope(c,p);
 await linkTelegramOperatorLab(c,p);
 // A concurrently revoked domain link must not produce an authorized result.
 return readTelegramIndependentOperatorLab(c,p);
}
type MerchantConfig=Config&{restaurantsPool:Pool;paymentsPool:Pool};
type NativeFoodScope={storeId?:string;branchId?:string};
async function nativeFoodOrderInScope(c:MerchantConfig,orderId:string,scope:NativeFoodScope){
 const row=await c.integrationPool.query(`SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i
 JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id)
 WHERE i.m1_order_id=$1 AND i.state='verified'
 AND i.idempotency_key ~ '^(native-food-pickup-|native-food-delivery-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}
export async function requireVerifiedOrder(c:Pick<MerchantConfig,'ordersPool'|'restaurantsPool'|'paymentsPool'|'integrationPool'>,orderId:string){
 await Promise.all([check(c.restaurantsPool,'tala_restaurants_v2_test'),check(c.paymentsPool,'tala_payments_v2_test')]);
 const o=(await c.ordersPool.query<{buyer_id:string;restaurant_id:string;total_minor:string;payment_status:string;payment_method:string}>('SELECT buyer_id,restaurant_id,total_minor::text,payment_status,payment_method FROM tala_core_v2.orders WHERE id=$1::uuid',[orderId])).rows[0];
 if(!o||o.payment_method!=='stripe'||o.payment_status!=='paid')throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const i=(await c.integrationPool.query<{intent_id:string;m4_customer_id:string;m8_payment_id:string}>("SELECT i.intent_id,i.m4_customer_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1::uuid AND i.m1_buyer_id=$2::uuid AND b.m1_restaurant_id=$3::uuid AND i.state='verified'",[orderId,o.buyer_id,o.restaurant_id])).rows[0];
 if(!i)throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const hold=await inspectM6StockHold(c.restaurantsPool,i.intent_id);
 if(hold?.state!=='confirmed'||hold.orderId!==orderId)throw Error('TELEGRAM_CONFIRMED_HOLD_REQUIRED');
 const payment=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
 if(payment.provider!=='stripe_test'||payment.state!=='succeeded'||payment.orderRef!==orderId||payment.customerRef!==i.m4_customer_id||payment.currency!=='MXN'||String(payment.amountCents)!==o.total_minor||!payment.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===payment.amountCents)||payment.stripeTestFacts.some(x=>x.refundId!==null)||payment.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const {requireCommittedNativeCustomDeliveryLab}=await import('./native-custom-delivery-evidence-lab.js');
 await requireCommittedNativeCustomDeliveryLab(c,orderId,i.intent_id);
}
export async function readTelegramOperatorOrderLab(c:MerchantConfig,p:Proof&{orderId:string}){
 const s=await association(c,p,'read');
 const orderId=validUuid(p.orderId);
 const row=await readOrderTimeline(c.ordersPool,s.id,s.role,orderId);
 await requireVerifiedOrder(c,orderId);
 return {orderId:row.orderId,status:row.status,version:row.version,role:s.role,testOnly:true as const,commercialReady:false as const};
}
export async function advanceTelegramMerchantLab(c:MerchantConfig,p:Proof&{orderId:string;target:'confirmed'|'preparing'|'ready';expectedVersion:string;commandKey:string}){
 const s=await association(c,p,'read');
 if(s.role!=='merchant'||!['confirmed','preparing','ready'].includes(p.target)||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_MERCHANT_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,s.id,'merchant',orderId);
 await requireVerifiedOrder(c,orderId);
 const result=await advanceMerchantOrder(c.ordersPool,{orderId,actorId:s.id,target:p.target,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey});
 return {...result,version:String(result.version),testOnly:true as const,commercialReady:false as const};
}

/** Presence only. Existing dispatch offers are cash-only, so never refresh
 * dispatch heartbeat, accept an offer, or present dispatch eligibility here. */
async function driverSubject(c:Config,p:Proof){
 const s=await association(c,p,'read');
 if(s.role!=='driver')throw Error('TELEGRAM_DRIVER_ROLE_REQUIRED');
 return s.id;
}
export async function readTelegramDriverPresenceLab(c:Config,p:Proof){
 const id=await driverSubject(c,p),view=await getDriverLogistics(c.ordersPool,id);
 return Object.freeze({online:view.online,presenceVersion:view.presenceVersion,activeDeliveries:view.activeDeliveries,capacity:view.capacity,dispatchEnabled:false as const,testOnly:true as const,commercialReady:false as const});
}
export async function changeTelegramDriverPresenceLab(c:Config,p:Proof&{online:boolean;expectedVersion:string;commandKey:string}){
 const id=await driverSubject(c,p);
 if(typeof p.online!=='boolean'||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_DRIVER_PRESENCE_INVALID');
 const result=await changeDriverPresence(c.ordersPool,id,{online:p.online,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey});
 return Object.freeze({...result,dispatchEnabled:false as const,testOnly:true as const,commercialReady:false as const});
}

/** Bounded operator queue. Never reveals unpaid orders, customer details,
 * exact address or coordinates. Each row must pass canonical M6/M8 evidence. */
export async function listTelegramOperatorOrdersLab(c:MerchantConfig,p:Proof,{details=false,nativeScope}:{details?:boolean;nativeScope?:NativeFoodScope}={}){
 const s=await association(c,p,'read');
 const rows=await c.ordersPool.query<{id:string}>(`SELECT o.id
 FROM tala_core_v2.orders o
 WHERE o.payment_method='stripe' AND o.payment_status='paid'
 AND (NOT $3::boolean OR o.fulfillment IN ('pickup','delivery'))
 AND (
  ($2::text='merchant' AND o.status IN ('received','confirmed','preparing','ready') AND EXISTS(
   SELECT 1 FROM tala_core_v2.restaurant_memberships m
   WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$1::uuid AND m.is_active=true))
  OR ($2::text='driver' AND o.status IN ('assigned','picked_up','on_the_way') AND EXISTS(
   SELECT 1 FROM tala_core_v2.order_driver_assignments d
   JOIN tala_core_v2.driver_profiles p ON p.account_id=d.driver_id
   JOIN tala_core_v2.accounts a ON a.id=d.driver_id
   WHERE d.order_id=o.id AND d.driver_id=$1::uuid AND p.approved AND a.is_active AND a.role='driver'))
 ) ORDER BY o.created_at DESC,o.id LIMIT $4`,[s.id,s.role,Boolean(nativeScope),nativeScope?51:10]);
 const orders=[];
 for(const row of rows.rows){
  if(nativeScope&&!(await nativeFoodOrderInScope(c,row.id,nativeScope)))continue;
  if(orders.length===10)break;
  const timeline=await readOrderTimeline(c.ordersPool,s.id,s.role,row.id);
  await requireVerifiedOrder(c,row.id);
  if(s.role==='merchant'&&!['received','confirmed','preparing','ready'].includes(timeline.status)||s.role==='driver'&&!['assigned','picked_up','on_the_way'].includes(timeline.status))continue;
  let detail:{restaurant:string;fulfillment:string;lines:{name:string;quantity:number;modifierLabels?:string[]}[]}|undefined;
  if(details&&s.role==='merchant'){
   const result=await c.ordersPool.query<{restaurant:string;fulfillment:string;price_snapshot:Record<string,unknown>;lines:{productId:string;name:string;quantity:number;unitMinor:string}[]}>(
    "SELECT r.name AS restaurant,o.fulfillment,o.price_snapshot,COALESCE((SELECT jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.product_name_snapshot,'quantity',l.quantity,'unitMinor',l.unit_minor::text) ORDER BY l.line_number) FROM tala_core_v2.order_lines l WHERE l.order_id=o.id),'[]'::jsonb) AS lines FROM tala_core_v2.orders o JOIN tala_core_v2.restaurants r ON r.id=o.restaurant_id WHERE o.id=$1::uuid AND o.version=$3::bigint AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2::uuid AND m.is_active)",[row.id,s.id,timeline.version]);
   const raw=result.rows[0];if(!raw)continue;
   detail={restaurant:raw.restaurant,fulfillment:raw.fulfillment,lines:raw.lines.map(l=>{const modifierLabels=frozenOrderModifierLabels(raw.price_snapshot,l);return {name:l.name,quantity:l.quantity,...(modifierLabels?.length?{modifierLabels}:{})};})};
  }
  orders.push(Object.freeze({orderId:timeline.orderId,status:timeline.status,version:timeline.version,...(detail??{})}));
 }
 return Object.freeze({role:s.role,orders:Object.freeze(orders),testOnly:true as const,commercialReady:false as const});
}

export async function finishTelegramDigitalPickupLab(c:MerchantConfig,p:Proof&{orderId:string;expectedVersion:string;commandKey:string;pin:string}){
 const s=await association(c,p,'read');
 if(s.role!=='merchant'||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_MERCHANT_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,s.id,'merchant',orderId);
 await requireVerifiedOrder(c,orderId);
 const result=await finishLabDigitalPickup(c.ordersPool,{orderId,actorId:s.id,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey},p.pin);
 return {...result,version:String(result.version),testOnly:true as const,commercialReady:false as const,settlementPerformed:false as const};
}

/** Opt-in synthetic delivery operations only; no automatic dispatch or cash. */
export function telegramDigitalDeliveryEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED==='true'&&process.env.TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL==='I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY';
}
async function digitalDriver(c:MerchantConfig,p:Proof){
 if(!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DIGITAL_DELIVERY_DISABLED');
 return driverSubject(c,p);
}
const driverFlags={testOnly:true as const,commercialReady:false as const,cashCollected:false as const};
export async function telegramDriverHeartbeatLab(c:MerchantConfig,p:Proof){
 const id=await digitalDriver(c,p);return {...await heartbeatDriver(c.ordersPool,id),...driverFlags};
}
export async function listTelegramDigitalOffersLab(c:MerchantConfig,p:Proof){
 const id=await digitalDriver(c,p);
 const rows=await listDriverDispatchOffers(c.ordersPool,id),offers=[];
 for(const row of rows){
  if(row.paymentMethod!=='stripe')continue;
  await verifyStripeDelivery(c,validUuid(row.orderId),['ready']);
  offers.push({offerId:validUuid(row.offerId),orderId:validUuid(row.orderId),restaurant:String(row.restaurantName),expiresAt:new Date(row.expiresAt).toISOString()});
 }
 return {offers,...driverFlags};
}
export async function respondTelegramDigitalOfferLab(c:MerchantConfig,p:Proof&{offerId:string;accept:boolean}){
 const id=await digitalDriver(c,p),offerId=validUuid(p.offerId);
 if(typeof p.accept!=='boolean')throw Error('TELEGRAM_DRIVER_OFFER_INVALID');
 const row=(await c.ordersPool.query<{order_id:string}>("SELECT f.order_id FROM tala_core_v2.dispatch_offers f JOIN tala_core_v2.orders o ON o.id=f.order_id WHERE f.id=$1::uuid AND f.driver_id=$2::uuid AND o.payment_method='stripe'",[offerId,id])).rows[0];
 if(!row)throw Error('TELEGRAM_DRIVER_OFFER_DENIED');
 await verifyStripeDelivery(c,row.order_id,['ready','assigned','picked_up','on_the_way','delivered']);
 const result=p.accept?await acceptDispatchOffer(c.ordersPool,id,offerId):await declineDispatchOffer(c.ordersPool,id,offerId);
 return {...result,...driverFlags};
}
type DigitalCommand=Proof&{orderId:string;expectedVersion:string;commandKey:string};
async function deliveryCommand(c:MerchantConfig,p:DigitalCommand){
 const id=await digitalDriver(c,p),orderId=validUuid(p.orderId);
 if(typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_DRIVER_VERSION_INVALID');
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way','delivered']);
 return {orderId,actorId:id,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey};
}
export async function advanceTelegramDigitalDeliveryLab(c:MerchantConfig,p:DigitalCommand&{target:'picked_up'|'on_the_way'}){
 if(!['picked_up','on_the_way'].includes(p.target))throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const cmd=await deliveryCommand(c,p),result=await advanceDelivery(c.ordersPool,cmd,p.target);
 return {...result,version:String(result.version),...driverFlags};
}
/** Report only: preserve custody, order state, payment and stock. The
 * authenticated assigned driver can record a bounded reason for human review.
 * No cancellation, refund, reassignment, notification or delivery is implied. */
export async function reportTelegramDigitalDeliveryIncidentLab(c:MerchantConfig,p:DigitalCommand&{reason:'customer_unreachable'|'unsafe_destination'|'vehicle_issue'|'damaged_order'|'other'}){
 if(process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_REPORT_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_DELIVERY_INCIDENT_DISABLED');
 const reasons=['customer_unreachable','unsafe_destination','vehicle_issue','damaged_order','other'];
 if(!reasons.includes(p.reason))throw Error('TELEGRAM_DELIVERY_INCIDENT_REASON_INVALID');
 const cmd=await deliveryCommand(c,p),key=validUuid(p.commandKey);
 const binding=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id WHERE i.m1_order_id=$1 AND i.state='verified' AND i.idempotency_key ~ '^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' ",[cmd.orderId]);
 if(binding.rowCount!==1)throw Error('TELEGRAM_DELIVERY_INCIDENT_SCOPE');
 const eventKey=createHmac('sha256','native-delivery-incident:v1').update(cmd.orderId+'|'+key).digest('hex');
 const db=await c.ordersPool.connect();
 try{
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3000ms'");
  const order=(await db.query<{status:string;version:string;fulfillment:string;payment_method:string;payment_status:string}>("SELECT status,version::text,fulfillment,payment_method,payment_status FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE",[cmd.orderId])).rows[0];
  if(!order||order.fulfillment!=='delivery'||order.payment_method!=='stripe'||order.payment_status!=='paid'||!['picked_up','on_the_way'].includes(order.status))throw Error('TELEGRAM_DELIVERY_INCIDENT_STATE');
  const assignment=await db.query("SELECT 1 FROM tala_core_v2.order_driver_assignments WHERE order_id=$1 AND driver_id=$2 FOR UPDATE",[cmd.orderId,cmd.actorId]);
  if(assignment.rowCount!==1)throw Error('TELEGRAM_DELIVERY_INCIDENT_DRIVER_DENIED');
  const previous=(await db.query<{actor_id:string;data:{reason:string;expectedVersion:string;status:string}}>("SELECT actor_id,data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2",[cmd.orderId,eventKey])).rows[0];
  if(previous){
   if(previous.actor_id!==cmd.actorId||previous.data.reason!==p.reason||previous.data.expectedVersion!==String(cmd.expectedVersion))throw Error('TELEGRAM_DELIVERY_INCIDENT_IDEMPOTENCY_CONFLICT');
   await db.query('COMMIT');
   return {orderId:cmd.orderId,incidentId:key,status:previous.data.status,reviewRequired:true as const,replayed:true,...driverFlags};
  }
  if(order.version!==String(cmd.expectedVersion))throw Error('ORDER_VERSION_CONFLICT');
  await db.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,$3,$3,'driver',$4,$5::jsonb)",[cmd.orderId,eventKey,order.status,cmd.actorId,JSON.stringify({type:'native_delivery_incident_reported',incidentId:key,reason:p.reason,expectedVersion:order.version,status:order.status,reviewRequired:true,testOnly:true})]);
  await db.query('COMMIT');
  return {orderId:cmd.orderId,incidentId:key,status:order.status,reviewRequired:true as const,replayed:false,...driverFlags};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}

export async function finishTelegramDigitalDeliveryLab(c:MerchantConfig,p:DigitalCommand&{pin:string}){
 if(typeof p.pin!=='string'||!/^\d{8}$/.test(p.pin))throw Error('TELEGRAM_PIN_INVALID');
 const cmd=await deliveryCommand(c,p),result=await finishVerifiedStripeTestDelivery(c.ordersPool,cmd,p.pin);
 return {...result,version:String(result.version),...driverFlags};
}
export async function recordTelegramDigitalLocationLab(c:MerchantConfig,p:Proof&{orderId:string;latitude:number;longitude:number;accuracyMeters:number;sequence:string;observedAt:string}){
 const id=await digitalDriver(c,p),orderId=validUuid(p.orderId);
 if(typeof p.sequence!=='string'||!/^[1-9]\d{0,17}$/.test(p.sequence))throw Error('TELEGRAM_LOCATION_SEQUENCE_INVALID');
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way']);
 const result=await recordDriverLocation(c.ordersPool,id,{latitude:p.latitude,longitude:p.longitude,accuracyMeters:p.accuracyMeters,sequence:BigInt(p.sequence),observedAt:p.observedAt});
 return {...result,...driverFlags};
}

/** Read-only held accounting, never available or withdrawable funds. */
export async function readTelegramOperatorBalanceLab(c:Config&{financePool:Pool},p:Proof){
 if(process.env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY')throw Error('TELEGRAM_FINANCE_DISABLED');
 const actor=await association(c,p,'read');
 await check(c.financePool,'tala_finance_v2_test');
 if(actor.role==='driver'){
  const balance:{pendingHeldMinor:string}=await readDriverHeldBalance(c.financePool,actor.id);
  if(!/^(0|[1-9]\d*)$/.test(balance.pendingHeldMinor))throw Error('TELEGRAM_FINANCE_INVALID');
  await association(c,p,'read');
  return {role:'driver' as const,pendingMinor:balance.pendingHeldMinor,availableMinor:'0',currency:'MXN',withdrawable:false,testOnly:true,commercialReady:false};
 }
 const memberships=await c.ordersPool.query<{id:string;name:string}>(`SELECT r.id,r.name FROM tala_core_v2.restaurant_memberships m JOIN tala_core_v2.restaurants r ON r.id=m.restaurant_id WHERE m.member_id=$1::uuid AND m.is_active ORDER BY r.id LIMIT 21`,[actor.id]);
 if(memberships.rows.length>20)throw Error('TELEGRAM_FINANCE_SCOPE_LIMIT');
 const stores=[];
 for(const row of memberships.rows){
  const b:{pendingMinor:string}=await readMerchantFinancialBalance(c.financePool,row.id);
  if(!/^(0|[1-9]\d*)$/.test(b.pendingMinor))throw Error('TELEGRAM_FINANCE_INVALID');
  stores.push({restaurant:row.name,pendingMinor:b.pendingMinor,availableMinor:'0'});
 }
 // Recheck the exact actor after the cross-module reads, not just the chat role.
 await association(c,p,'read');
 return {role:'merchant' as const,stores,pendingMinor:String(stores.reduce((n,b)=>n+BigInt(b.pendingMinor),0n)),availableMinor:'0',currency:'MXN',withdrawable:false,testOnly:true,commercialReady:false};
}

/** Explicit, short-lived order-scoped sharing; never exposes general driver GPS.
 * Only the last accepted M2 sequence is shared, not a location history.
 */
export function telegramTrackingShareEnabled(){
 return telegramDigitalDeliveryEnabled()&&process.env.TALA_TELEGRAM_TRACKING_APPROVAL==='I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY';
}
export async function shareTelegramDeliveryLocationLab(c:MerchantConfig,p:Parameters<typeof recordTelegramDigitalLocationLab>[1]&{consent:true}){
 if(!telegramTrackingShareEnabled()||p.consent!==true)throw Error('TELEGRAM_LOCATION_SHARE_DISABLED');
 const actor=await association(c,p,'read');if(actor.role!=='driver')throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const id=actor.id,orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['on_the_way']);
 const result=await recordTelegramDigitalLocationLab(c,p);
 await association(c,p,'read');
 await verifyStripeDelivery(c,orderId,['on_the_way']);
 await c.integrationPool.query(`INSERT INTO tala_integration_v2.telegram_order_location_shares(order_id,driver_id,bot_id,subject_hash,sequence,expires_at)
 VALUES($1::uuid,$2::uuid,$3::bigint,$4,$5::bigint,clock_timestamp()+interval '90 seconds')
 ON CONFLICT(order_id) DO UPDATE SET driver_id=EXCLUDED.driver_id,bot_id=EXCLUDED.bot_id,subject_hash=EXCLUDED.subject_hash,sequence=EXCLUDED.sequence,expires_at=EXCLUDED.expires_at
 WHERE telegram_order_location_shares.sequence<EXCLUDED.sequence OR telegram_order_location_shares.driver_id<>EXCLUDED.driver_id`,[orderId,id,actor.botId,actor.hash,result.sequence]);
 return {...result,shared:true as const,expiresInSeconds:90};
}
export async function stopTelegramDeliveryLocationLab(c:MerchantConfig,p:Proof&{orderId:string}){
 const id=await driverSubject(c,p),orderId=validUuid(p.orderId);
 await c.integrationPool.query('DELETE FROM tala_integration_v2.telegram_order_location_shares WHERE order_id=$1::uuid AND driver_id=$2::uuid',[orderId,id]);
 return {shared:false as const,testOnly:true as const,commercialReady:false as const};
}

/** Driver-only destination projection. Never expose destinations on offers or
 * after delivery, never disclose another driver's location, no raw route points. */
export async function readTelegramDriverRouteLab(c:MerchantConfig&{trackingRoute?:TrackingRouteOptions},p:Proof&{orderId:string}){
 const actor=await association(c,p,'read');
 if(actor.role!=='driver'||!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 const read=async()=>{
  await association(c,p,'read');
  await readOrderTimeline(c.ordersPool,actor.id,'driver',orderId);
  await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way']);
  const row=(await c.ordersPool.query<{status:string;delivery_address:string}>(`SELECT o.status,o.delivery_address FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments a ON a.order_id=o.id WHERE o.id=$1 AND a.driver_id=$2 AND o.status IN ('assigned','picked_up','on_the_way') AND o.payment_method='stripe' AND o.payment_status='paid'`,[orderId,actor.id])).rows[0];
  if(!row)throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
  return row;
 };
 const row=await read(),base={orderId,status:row.status,destination:row.delivery_address,etaMinutes:null as number|null,routeDistanceMeters:null as number|null,routeDiagram:null as RouteDiagram|StreetRouteMap|null,testOnly:true as const,commercialReady:false as const};
 const opts=c.trackingRoute;
 if(!opts||row.status!=='on_the_way'||!telegramTrackingShareEnabled()||process.env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY')return base;
 const share=async()=>(await c.integrationPool.query<{sequence:string}>("SELECT sequence::text FROM tala_integration_v2.telegram_order_location_shares WHERE order_id=$1 AND driver_id=$2 AND bot_id=$3::bigint AND subject_hash=$4 AND expires_at>clock_timestamp()",[orderId,actor.id,actor.botId,actor.hash])).rows[0];
 const fix=async(sequence:string)=>(await c.ordersPool.query<{lat:number;lon:number}>("SELECT round(latitude_micro/10000.0)::int AS lat,round(longitude_micro/10000.0)::int AS lon FROM tala_core_v2.driver_latest_locations WHERE driver_id=$1 AND sequence=$2::bigint AND observed_at>clock_timestamp()-interval '90 seconds'",[actor.id,sequence])).rows[0];
 const active=await share();if(!active)return base;const location=await fix(active.sequence);if(!location)return base;
 try{
  await check(opts.locationsPool,'tala_locations_v2_test');
  const ref=(await c.integrationPool.query<{place_id:string;place_version:number;m4_customer_id:string}>("SELECT r.place_id,r.place_version,i.m4_customer_id FROM tala_integration_v2.covered_delivery_place_refs r JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=r.intent_id WHERE i.m1_order_id=$1 AND i.state='verified'",[orderId])).rows[0];
  if(!ref)return base;
  const place=(await listPlaces(opts.locationsPool,opts.cipher,{actorId:ref.m4_customer_id})).find(x=>x.id===ref.place_id&&x.version===ref.place_version);
  if(!place)return base;
  const route=await opts.route({origin:{latitude:location.lat/100,longitude:location.lon/100},destination:place.data.point});
  const diagram=opts.streetMap?await opts.streetMap(route.geometry)??projectRouteDiagram(route.geometry):projectRouteDiagram(route.geometry);
  const current=await share();if(current?.sequence!==active.sequence||!await fix(active.sequence))return base;
  const rechecked=await read();if(rechecked.status!=='on_the_way')return {...base,status:rechecked.status};
  return {...base,etaMinutes:Math.max(1,Math.ceil(route.durationSeconds/60)),routeDistanceMeters:route.distanceMeters,routeDiagram:diagram};
 }catch{
  // An ended assignment must not leave a destination visible after the call.
  await read();return base;
 }
}


/** Require the SAME pre-existing identity in M1 membership and M6 staff.
 * A store mapping does not itself grant a staff permission. No dynamic grants. */
export async function telegramMerchantPhotoLab(c:Config&{restaurantsPool:Pool;photoRoot:string},p:Proof,input:{action:'photo-products'}|{action:'photo-upload';storeId:string;productId:string;pngBase64:string}){
 if(process.env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL!=='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY')throw Error('TELEGRAM_MERCHANT_PHOTO_DISABLED');
 const s=await association(c,p,'read');if(s.role!=='merchant')throw Error('TELEGRAM_OPERATOR_ROLE_DENIED');
 await check(c.restaurantsPool,'tala_restaurants_v2_test');
 const memberships=await c.ordersPool.query<{restaurant_id:string}>('SELECT restaurant_id FROM tala_core_v2.restaurant_memberships WHERE member_id=$1 AND is_active ORDER BY restaurant_id LIMIT 21',[s.id]);
 if(memberships.rows.length>20)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
 const stores=await c.integrationPool.query<{store_id:string}>('SELECT DISTINCT m6_store_id AS store_id FROM tala_integration_v2.branch_catalog_links WHERE m1_restaurant_id=ANY($1::uuid[]) ORDER BY m6_store_id LIMIT 21',[memberships.rows.map(x=>x.restaurant_id)]);
 if(stores.rows.length>20)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
 const allowed=stores.rows.map(x=>x.store_id);
 if(input.action==='photo-products'){
  const q=await c.restaurantsPool.query<{store_id:string;product_id:string;store_name:string;name:string;has_photo:boolean}>(`SELECT p.store_id,p.id AS product_id,s.display_name AS store_name,p.name,
  EXISTS(SELECT 1 FROM tala_restaurants_v2.product_photos ph WHERE ph.store_id=p.store_id AND ph.product_id=p.id AND ph.status='ready' AND ph.is_primary) AS has_photo
  FROM tala_restaurants_v2.products p JOIN tala_restaurants_v2.stores s ON s.id=p.store_id JOIN tala_restaurants_v2.store_staff m ON m.store_id=p.store_id AND m.actor_id=$1 AND m.role IN ('owner','manager','editor')
  WHERE p.store_id=ANY($2::uuid[]) AND p.archived_at IS NULL ORDER BY s.display_name,p.name,p.id LIMIT 101`,[s.id,allowed]);
  if(q.rows.length>100)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
  return {products:q.rows.map(x=>({storeId:x.store_id,productId:x.product_id,store:x.store_name,name:x.name,hasPhoto:x.has_photo})),testOnly:true as const,commercialReady:false as const};
 }
 const storeId=validUuid(input.storeId),productId=validUuid(input.productId);
 if(!allowed.includes(storeId)||typeof input.pngBase64!=='string'||input.pngBase64.length>174764||!(/^[A-Za-z0-9+/]+={0,2}$/.test(input.pngBase64)))throw Error('TELEGRAM_MERCHANT_PHOTO_DENIED');
 const bytes=Buffer.from(input.pngBase64,'base64');if(bytes.toString('base64')!==input.pngBase64)throw Error('TELEGRAM_MERCHANT_PHOTO_DENIED');
 const upload=await createTelegramCatalogPhotoUploadLab(c.restaurantsPool,c.photoRoot);
 return upload({actorId:s.id},{storeId,productId,contentType:'image/png',bytes,makePrimary:true});
}

 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)
 AND ($2::uuid IS NULL OR (i.store_id=$2 AND i.branch_id=$3))`,[validUuid(orderId),scope.storeId??null,scope.branchId??null]);
 return row.rowCount===1;
}
export async function requireVerifiedOrder(c:Pick<MerchantConfig,'ordersPool'|'restaurantsPool'|'paymentsPool'|'integrationPool'>,orderId:string){
 await Promise.all([check(c.restaurantsPool,'tala_restaurants_v2_test'),check(c.paymentsPool,'tala_payments_v2_test')]);
 const o=(await c.ordersPool.query<{buyer_id:string;restaurant_id:string;total_minor:string;payment_status:string;payment_method:string}>('SELECT buyer_id,restaurant_id,total_minor::text,payment_status,payment_method FROM tala_core_v2.orders WHERE id=$1::uuid',[orderId])).rows[0];
 if(!o||o.payment_method!=='stripe'||o.payment_status!=='paid')throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const i=(await c.integrationPool.query<{intent_id:string;m4_customer_id:string;m8_payment_id:string}>("SELECT i.intent_id,i.m4_customer_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1::uuid AND i.m1_buyer_id=$2::uuid AND b.m1_restaurant_id=$3::uuid AND i.state='verified'",[orderId,o.buyer_id,o.restaurant_id])).rows[0];
 if(!i)throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const hold=await inspectM6StockHold(c.restaurantsPool,i.intent_id);
 if(hold?.state!=='confirmed'||hold.orderId!==orderId)throw Error('TELEGRAM_CONFIRMED_HOLD_REQUIRED');
 const payment=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
 if(payment.provider!=='stripe_test'||payment.state!=='succeeded'||payment.orderRef!==orderId||payment.customerRef!==i.m4_customer_id||payment.currency!=='MXN'||String(payment.amountCents)!==o.total_minor||!payment.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===payment.amountCents)||payment.stripeTestFacts.some(x=>x.refundId!==null)||payment.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const {requireCommittedNativeCustomDeliveryLab}=await import('./native-custom-delivery-evidence-lab.js');
 await requireCommittedNativeCustomDeliveryLab(c,orderId,i.intent_id);
}
export async function readTelegramOperatorOrderLab(c:MerchantConfig,p:Proof&{orderId:string}){
 const s=await association(c,p,'read');
 const orderId=validUuid(p.orderId);
 const row=await readOrderTimeline(c.ordersPool,s.id,s.role,orderId);
 await requireVerifiedOrder(c,orderId);
 return {orderId:row.orderId,status:row.status,version:row.version,role:s.role,testOnly:true as const,commercialReady:false as const};
}
export async function advanceTelegramMerchantLab(c:MerchantConfig,p:Proof&{orderId:string;target:'confirmed'|'preparing'|'ready';expectedVersion:string;commandKey:string}){
 const s=await association(c,p,'read');
 if(s.role!=='merchant'||!['confirmed','preparing','ready'].includes(p.target)||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_MERCHANT_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,s.id,'merchant',orderId);
 await requireVerifiedOrder(c,orderId);
 const result=await advanceMerchantOrder(c.ordersPool,{orderId,actorId:s.id,target:p.target,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey});
 return {...result,version:String(result.version),testOnly:true as const,commercialReady:false as const};
}

/** Presence only. Existing dispatch offers are cash-only, so never refresh
 * dispatch heartbeat, accept an offer, or present dispatch eligibility here. */
async function driverSubject(c:Config,p:Proof){
 const s=await association(c,p,'read');
 if(s.role!=='driver')throw Error('TELEGRAM_DRIVER_ROLE_REQUIRED');
 return s.id;
}
export async function readTelegramDriverPresenceLab(c:Config,p:Proof){
 const id=await driverSubject(c,p),view=await getDriverLogistics(c.ordersPool,id);
 return Object.freeze({online:view.online,presenceVersion:view.presenceVersion,activeDeliveries:view.activeDeliveries,capacity:view.capacity,dispatchEnabled:false as const,testOnly:true as const,commercialReady:false as const});
}
export async function changeTelegramDriverPresenceLab(c:Config,p:Proof&{online:boolean;expectedVersion:string;commandKey:string}){
 const id=await driverSubject(c,p);
 if(typeof p.online!=='boolean'||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_DRIVER_PRESENCE_INVALID');
 const result=await changeDriverPresence(c.ordersPool,id,{online:p.online,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey});
 return Object.freeze({...result,dispatchEnabled:false as const,testOnly:true as const,commercialReady:false as const});
}

/** Bounded operator queue. Never reveals unpaid orders, customer details,
 * exact address or coordinates. Each row must pass canonical M6/M8 evidence. */
export async function listTelegramOperatorOrdersLab(c:MerchantConfig,p:Proof,{details=false}={}){
 const s=await association(c,p,'read');
 const rows=await c.ordersPool.query<{id:string}>(`SELECT o.id
 FROM tala_core_v2.orders o
 WHERE o.payment_method='stripe' AND o.payment_status='paid'
 AND (
  ($2::text='merchant' AND o.status IN ('received','confirmed','preparing','ready') AND EXISTS(
   SELECT 1 FROM tala_core_v2.restaurant_memberships m
   WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$1::uuid AND m.is_active=true))
  OR ($2::text='driver' AND o.status IN ('assigned','picked_up','on_the_way') AND EXISTS(
   SELECT 1 FROM tala_core_v2.order_driver_assignments d
   JOIN tala_core_v2.driver_profiles p ON p.account_id=d.driver_id
   JOIN tala_core_v2.accounts a ON a.id=d.driver_id
   WHERE d.order_id=o.id AND d.driver_id=$1::uuid AND p.approved AND a.is_active AND a.role='driver'))
 ) ORDER BY o.created_at DESC,o.id LIMIT 10`,[s.id,s.role]);
 const orders=[];
 for(const row of rows.rows){
  const timeline=await readOrderTimeline(c.ordersPool,s.id,s.role,row.id);
  await requireVerifiedOrder(c,row.id);
  if(s.role==='merchant'&&!['received','confirmed','preparing','ready'].includes(timeline.status)||s.role==='driver'&&!['assigned','picked_up','on_the_way'].includes(timeline.status))continue;
  let detail:{restaurant:string;fulfillment:string;lines:{name:string;quantity:number;modifierLabels?:string[]}[]}|undefined;
  if(details&&s.role==='merchant'){
   const result=await c.ordersPool.query<{restaurant:string;fulfillment:string;price_snapshot:Record<string,unknown>;lines:{productId:string;name:string;quantity:number;unitMinor:string}[]}>(
    "SELECT r.name AS restaurant,o.fulfillment,o.price_snapshot,COALESCE((SELECT jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.product_name_snapshot,'quantity',l.quantity,'unitMinor',l.unit_minor::text) ORDER BY l.line_number) FROM tala_core_v2.order_lines l WHERE l.order_id=o.id),'[]'::jsonb) AS lines FROM tala_core_v2.orders o JOIN tala_core_v2.restaurants r ON r.id=o.restaurant_id WHERE o.id=$1::uuid AND o.version=$3::bigint AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2::uuid AND m.is_active)",[row.id,s.id,timeline.version]);
   const raw=result.rows[0];if(!raw)continue;
   detail={restaurant:raw.restaurant,fulfillment:raw.fulfillment,lines:raw.lines.map(l=>{const modifierLabels=frozenOrderModifierLabels(raw.price_snapshot,l);return {name:l.name,quantity:l.quantity,...(modifierLabels?.length?{modifierLabels}:{})};})};
  }
  orders.push(Object.freeze({orderId:timeline.orderId,status:timeline.status,version:timeline.version,...(detail??{})}));
 }
 return Object.freeze({role:s.role,orders:Object.freeze(orders),testOnly:true as const,commercialReady:false as const});
}

export async function finishTelegramDigitalPickupLab(c:MerchantConfig,p:Proof&{orderId:string;expectedVersion:string;commandKey:string;pin:string}){
 const s=await association(c,p,'read');
 if(s.role!=='merchant'||typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_MERCHANT_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,s.id,'merchant',orderId);
 await requireVerifiedOrder(c,orderId);
 const result=await finishLabDigitalPickup(c.ordersPool,{orderId,actorId:s.id,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey},p.pin);
 return {...result,version:String(result.version),testOnly:true as const,commercialReady:false as const,settlementPerformed:false as const};
}

/** Opt-in synthetic delivery operations only; no automatic dispatch or cash. */
export function telegramDigitalDeliveryEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED==='true'&&process.env.TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL==='I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY';
}
async function digitalDriver(c:MerchantConfig,p:Proof){
 if(!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DIGITAL_DELIVERY_DISABLED');
 return driverSubject(c,p);
}
const driverFlags={testOnly:true as const,commercialReady:false as const,cashCollected:false as const};
export async function telegramDriverHeartbeatLab(c:MerchantConfig,p:Proof){
 const id=await digitalDriver(c,p);return {...await heartbeatDriver(c.ordersPool,id),...driverFlags};
}
export async function listTelegramDigitalOffersLab(c:MerchantConfig,p:Proof){
 const id=await digitalDriver(c,p);
 const rows=await listDriverDispatchOffers(c.ordersPool,id),offers=[];
 for(const row of rows){
  if(row.paymentMethod!=='stripe')continue;
  await verifyStripeDelivery(c,validUuid(row.orderId),['ready']);
  offers.push({offerId:validUuid(row.offerId),orderId:validUuid(row.orderId),restaurant:String(row.restaurantName),expiresAt:new Date(row.expiresAt).toISOString()});
 }
 return {offers,...driverFlags};
}
export async function respondTelegramDigitalOfferLab(c:MerchantConfig,p:Proof&{offerId:string;accept:boolean}){
 const id=await digitalDriver(c,p),offerId=validUuid(p.offerId);
 if(typeof p.accept!=='boolean')throw Error('TELEGRAM_DRIVER_OFFER_INVALID');
 const row=(await c.ordersPool.query<{order_id:string}>("SELECT f.order_id FROM tala_core_v2.dispatch_offers f JOIN tala_core_v2.orders o ON o.id=f.order_id WHERE f.id=$1::uuid AND f.driver_id=$2::uuid AND o.payment_method='stripe'",[offerId,id])).rows[0];
 if(!row)throw Error('TELEGRAM_DRIVER_OFFER_DENIED');
 await verifyStripeDelivery(c,row.order_id,['ready','assigned','picked_up','on_the_way','delivered']);
 const result=p.accept?await acceptDispatchOffer(c.ordersPool,id,offerId):await declineDispatchOffer(c.ordersPool,id,offerId);
 return {...result,...driverFlags};
}
type DigitalCommand=Proof&{orderId:string;expectedVersion:string;commandKey:string};
async function deliveryCommand(c:MerchantConfig,p:DigitalCommand){
 const id=await digitalDriver(c,p),orderId=validUuid(p.orderId);
 if(typeof p.expectedVersion!=='string'||!/^[1-9]\d{0,17}$/.test(p.expectedVersion))throw Error('TELEGRAM_DRIVER_VERSION_INVALID');
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way','delivered']);
 return {orderId,actorId:id,expectedVersion:BigInt(p.expectedVersion),commandKey:p.commandKey};
}
export async function advanceTelegramDigitalDeliveryLab(c:MerchantConfig,p:DigitalCommand&{target:'picked_up'|'on_the_way'}){
 if(!['picked_up','on_the_way'].includes(p.target))throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const cmd=await deliveryCommand(c,p),result=await advanceDelivery(c.ordersPool,cmd,p.target);
 return {...result,version:String(result.version),...driverFlags};
}
/** Report only: preserve custody, order state, payment and stock. The
 * authenticated assigned driver can record a bounded reason for human review.
 * No cancellation, refund, reassignment, notification or delivery is implied. */
export async function reportTelegramDigitalDeliveryIncidentLab(c:MerchantConfig,p:DigitalCommand&{reason:'customer_unreachable'|'unsafe_destination'|'vehicle_issue'|'damaged_order'|'other'}){
 if(process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_REPORT_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_DELIVERY_INCIDENT_DISABLED');
 const reasons=['customer_unreachable','unsafe_destination','vehicle_issue','damaged_order','other'];
 if(!reasons.includes(p.reason))throw Error('TELEGRAM_DELIVERY_INCIDENT_REASON_INVALID');
 const cmd=await deliveryCommand(c,p),key=validUuid(p.commandKey);
 const binding=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id WHERE i.m1_order_id=$1 AND i.state='verified' AND i.idempotency_key ~ '^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' ",[cmd.orderId]);
 if(binding.rowCount!==1)throw Error('TELEGRAM_DELIVERY_INCIDENT_SCOPE');
 const eventKey=createHmac('sha256','native-delivery-incident:v1').update(cmd.orderId+'|'+key).digest('hex');
 const db=await c.ordersPool.connect();
 try{
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3000ms'");
  const order=(await db.query<{status:string;version:string;fulfillment:string;payment_method:string;payment_status:string}>("SELECT status,version::text,fulfillment,payment_method,payment_status FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE",[cmd.orderId])).rows[0];
  if(!order||order.fulfillment!=='delivery'||order.payment_method!=='stripe'||order.payment_status!=='paid'||!['picked_up','on_the_way'].includes(order.status))throw Error('TELEGRAM_DELIVERY_INCIDENT_STATE');
  const assignment=await db.query("SELECT 1 FROM tala_core_v2.order_driver_assignments WHERE order_id=$1 AND driver_id=$2 FOR UPDATE",[cmd.orderId,cmd.actorId]);
  if(assignment.rowCount!==1)throw Error('TELEGRAM_DELIVERY_INCIDENT_DRIVER_DENIED');
  const previous=(await db.query<{actor_id:string;data:{reason:string;expectedVersion:string;status:string}}>("SELECT actor_id,data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2",[cmd.orderId,eventKey])).rows[0];
  if(previous){
   if(previous.actor_id!==cmd.actorId||previous.data.reason!==p.reason||previous.data.expectedVersion!==String(cmd.expectedVersion))throw Error('TELEGRAM_DELIVERY_INCIDENT_IDEMPOTENCY_CONFLICT');
   await db.query('COMMIT');
   return {orderId:cmd.orderId,incidentId:key,status:previous.data.status,reviewRequired:true as const,replayed:true,...driverFlags};
  }
  if(order.version!==String(cmd.expectedVersion))throw Error('ORDER_VERSION_CONFLICT');
  await db.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,$3,$3,'driver',$4,$5::jsonb)",[cmd.orderId,eventKey,order.status,cmd.actorId,JSON.stringify({type:'native_delivery_incident_reported',incidentId:key,reason:p.reason,expectedVersion:order.version,status:order.status,reviewRequired:true,testOnly:true})]);
  await db.query('COMMIT');
  return {orderId:cmd.orderId,incidentId:key,status:order.status,reviewRequired:true as const,replayed:false,...driverFlags};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}

export async function finishTelegramDigitalDeliveryLab(c:MerchantConfig,p:DigitalCommand&{pin:string}){
 if(typeof p.pin!=='string'||!/^\d{8}$/.test(p.pin))throw Error('TELEGRAM_PIN_INVALID');
 const cmd=await deliveryCommand(c,p),result=await finishVerifiedStripeTestDelivery(c.ordersPool,cmd,p.pin);
 return {...result,version:String(result.version),...driverFlags};
}
export async function recordTelegramDigitalLocationLab(c:MerchantConfig,p:Proof&{orderId:string;latitude:number;longitude:number;accuracyMeters:number;sequence:string;observedAt:string}){
 const id=await digitalDriver(c,p),orderId=validUuid(p.orderId);
 if(typeof p.sequence!=='string'||!/^[1-9]\d{0,17}$/.test(p.sequence))throw Error('TELEGRAM_LOCATION_SEQUENCE_INVALID');
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way']);
 const result=await recordDriverLocation(c.ordersPool,id,{latitude:p.latitude,longitude:p.longitude,accuracyMeters:p.accuracyMeters,sequence:BigInt(p.sequence),observedAt:p.observedAt});
 return {...result,...driverFlags};
}

/** Read-only held accounting, never available or withdrawable funds. */
export async function readTelegramOperatorBalanceLab(c:Config&{financePool:Pool},p:Proof){
 if(process.env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY')throw Error('TELEGRAM_FINANCE_DISABLED');
 const actor=await association(c,p,'read');
 await check(c.financePool,'tala_finance_v2_test');
 if(actor.role==='driver'){
  const balance:{pendingHeldMinor:string}=await readDriverHeldBalance(c.financePool,actor.id);
  if(!/^(0|[1-9]\d*)$/.test(balance.pendingHeldMinor))throw Error('TELEGRAM_FINANCE_INVALID');
  await association(c,p,'read');
  return {role:'driver' as const,pendingMinor:balance.pendingHeldMinor,availableMinor:'0',currency:'MXN',withdrawable:false,testOnly:true,commercialReady:false};
 }
 const memberships=await c.ordersPool.query<{id:string;name:string}>(`SELECT r.id,r.name FROM tala_core_v2.restaurant_memberships m JOIN tala_core_v2.restaurants r ON r.id=m.restaurant_id WHERE m.member_id=$1::uuid AND m.is_active ORDER BY r.id LIMIT 21`,[actor.id]);
 if(memberships.rows.length>20)throw Error('TELEGRAM_FINANCE_SCOPE_LIMIT');
 const stores=[];
 for(const row of memberships.rows){
  const b:{pendingMinor:string}=await readMerchantFinancialBalance(c.financePool,row.id);
  if(!/^(0|[1-9]\d*)$/.test(b.pendingMinor))throw Error('TELEGRAM_FINANCE_INVALID');
  stores.push({restaurant:row.name,pendingMinor:b.pendingMinor,availableMinor:'0'});
 }
 // Recheck the exact actor after the cross-module reads, not just the chat role.
 await association(c,p,'read');
 return {role:'merchant' as const,stores,pendingMinor:String(stores.reduce((n,b)=>n+BigInt(b.pendingMinor),0n)),availableMinor:'0',currency:'MXN',withdrawable:false,testOnly:true,commercialReady:false};
}

/** Explicit, short-lived order-scoped sharing; never exposes general driver GPS.
 * Only the last accepted M2 sequence is shared, not a location history.
 */
export function telegramTrackingShareEnabled(){
 return telegramDigitalDeliveryEnabled()&&process.env.TALA_TELEGRAM_TRACKING_APPROVAL==='I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY';
}
export async function shareTelegramDeliveryLocationLab(c:MerchantConfig,p:Parameters<typeof recordTelegramDigitalLocationLab>[1]&{consent:true}){
 if(!telegramTrackingShareEnabled()||p.consent!==true)throw Error('TELEGRAM_LOCATION_SHARE_DISABLED');
 const actor=await association(c,p,'read');if(actor.role!=='driver')throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const id=actor.id,orderId=validUuid(p.orderId);
 await readOrderTimeline(c.ordersPool,id,'driver',orderId);
 await verifyStripeDelivery(c,orderId,['on_the_way']);
 const result=await recordTelegramDigitalLocationLab(c,p);
 await association(c,p,'read');
 await verifyStripeDelivery(c,orderId,['on_the_way']);
 await c.integrationPool.query(`INSERT INTO tala_integration_v2.telegram_order_location_shares(order_id,driver_id,bot_id,subject_hash,sequence,expires_at)
 VALUES($1::uuid,$2::uuid,$3::bigint,$4,$5::bigint,clock_timestamp()+interval '90 seconds')
 ON CONFLICT(order_id) DO UPDATE SET driver_id=EXCLUDED.driver_id,bot_id=EXCLUDED.bot_id,subject_hash=EXCLUDED.subject_hash,sequence=EXCLUDED.sequence,expires_at=EXCLUDED.expires_at
 WHERE telegram_order_location_shares.sequence<EXCLUDED.sequence OR telegram_order_location_shares.driver_id<>EXCLUDED.driver_id`,[orderId,id,actor.botId,actor.hash,result.sequence]);
 return {...result,shared:true as const,expiresInSeconds:90};
}
export async function stopTelegramDeliveryLocationLab(c:MerchantConfig,p:Proof&{orderId:string}){
 const id=await driverSubject(c,p),orderId=validUuid(p.orderId);
 await c.integrationPool.query('DELETE FROM tala_integration_v2.telegram_order_location_shares WHERE order_id=$1::uuid AND driver_id=$2::uuid',[orderId,id]);
 return {shared:false as const,testOnly:true as const,commercialReady:false as const};
}

/** Driver-only destination projection. Never expose destinations on offers or
 * after delivery, never disclose another driver's location, no raw route points. */
export async function readTelegramDriverRouteLab(c:MerchantConfig&{trackingRoute?:TrackingRouteOptions},p:Proof&{orderId:string}){
 const actor=await association(c,p,'read');
 if(actor.role!=='driver'||!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
 const orderId=validUuid(p.orderId);
 const read=async()=>{
  await association(c,p,'read');
  await readOrderTimeline(c.ordersPool,actor.id,'driver',orderId);
  await verifyStripeDelivery(c,orderId,['assigned','picked_up','on_the_way']);
  const row=(await c.ordersPool.query<{status:string;delivery_address:string}>(`SELECT o.status,o.delivery_address FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments a ON a.order_id=o.id WHERE o.id=$1 AND a.driver_id=$2 AND o.status IN ('assigned','picked_up','on_the_way') AND o.payment_method='stripe' AND o.payment_status='paid'`,[orderId,actor.id])).rows[0];
  if(!row)throw Error('TELEGRAM_DRIVER_ACTION_DENIED');
  return row;
 };
 const row=await read(),base={orderId,status:row.status,destination:row.delivery_address,etaMinutes:null as number|null,routeDistanceMeters:null as number|null,routeDiagram:null as RouteDiagram|StreetRouteMap|null,testOnly:true as const,commercialReady:false as const};
 const opts=c.trackingRoute;
 if(!opts||row.status!=='on_the_way'||!telegramTrackingShareEnabled()||process.env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY')return base;
 const share=async()=>(await c.integrationPool.query<{sequence:string}>("SELECT sequence::text FROM tala_integration_v2.telegram_order_location_shares WHERE order_id=$1 AND driver_id=$2 AND bot_id=$3::bigint AND subject_hash=$4 AND expires_at>clock_timestamp()",[orderId,actor.id,actor.botId,actor.hash])).rows[0];
 const fix=async(sequence:string)=>(await c.ordersPool.query<{lat:number;lon:number}>("SELECT round(latitude_micro/10000.0)::int AS lat,round(longitude_micro/10000.0)::int AS lon FROM tala_core_v2.driver_latest_locations WHERE driver_id=$1 AND sequence=$2::bigint AND observed_at>clock_timestamp()-interval '90 seconds'",[actor.id,sequence])).rows[0];
 const active=await share();if(!active)return base;const location=await fix(active.sequence);if(!location)return base;
 try{
  await check(opts.locationsPool,'tala_locations_v2_test');
  const ref=(await c.integrationPool.query<{place_id:string;place_version:number;m4_customer_id:string}>("SELECT r.place_id,r.place_version,i.m4_customer_id FROM tala_integration_v2.covered_delivery_place_refs r JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=r.intent_id WHERE i.m1_order_id=$1 AND i.state='verified'",[orderId])).rows[0];
  if(!ref)return base;
  const place=(await listPlaces(opts.locationsPool,opts.cipher,{actorId:ref.m4_customer_id})).find(x=>x.id===ref.place_id&&x.version===ref.place_version);
  if(!place)return base;
  const route=await opts.route({origin:{latitude:location.lat/100,longitude:location.lon/100},destination:place.data.point});
  const diagram=opts.streetMap?await opts.streetMap(route.geometry)??projectRouteDiagram(route.geometry):projectRouteDiagram(route.geometry);
  const current=await share();if(current?.sequence!==active.sequence||!await fix(active.sequence))return base;
  const rechecked=await read();if(rechecked.status!=='on_the_way')return {...base,status:rechecked.status};
  return {...base,etaMinutes:Math.max(1,Math.ceil(route.durationSeconds/60)),routeDistanceMeters:route.distanceMeters,routeDiagram:diagram};
 }catch{
  // An ended assignment must not leave a destination visible after the call.
  await read();return base;
 }
}


/** Require the SAME pre-existing identity in M1 membership and M6 staff.
 * A store mapping does not itself grant a staff permission. No dynamic grants. */
export async function telegramMerchantPhotoLab(c:Config&{restaurantsPool:Pool;photoRoot:string},p:Proof,input:{action:'photo-products'}|{action:'photo-upload';storeId:string;productId:string;pngBase64:string}){
 if(process.env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL!=='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY')throw Error('TELEGRAM_MERCHANT_PHOTO_DISABLED');
 const s=await association(c,p,'read');if(s.role!=='merchant')throw Error('TELEGRAM_OPERATOR_ROLE_DENIED');
 await check(c.restaurantsPool,'tala_restaurants_v2_test');
 const memberships=await c.ordersPool.query<{restaurant_id:string}>('SELECT restaurant_id FROM tala_core_v2.restaurant_memberships WHERE member_id=$1 AND is_active ORDER BY restaurant_id LIMIT 21',[s.id]);
 if(memberships.rows.length>20)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
 const stores=await c.integrationPool.query<{store_id:string}>('SELECT DISTINCT m6_store_id AS store_id FROM tala_integration_v2.branch_catalog_links WHERE m1_restaurant_id=ANY($1::uuid[]) ORDER BY m6_store_id LIMIT 21',[memberships.rows.map(x=>x.restaurant_id)]);
 if(stores.rows.length>20)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
 const allowed=stores.rows.map(x=>x.store_id);
 if(input.action==='photo-products'){
  const q=await c.restaurantsPool.query<{store_id:string;product_id:string;store_name:string;name:string;has_photo:boolean}>(`SELECT p.store_id,p.id AS product_id,s.display_name AS store_name,p.name,
  EXISTS(SELECT 1 FROM tala_restaurants_v2.product_photos ph WHERE ph.store_id=p.store_id AND ph.product_id=p.id AND ph.status='ready' AND ph.is_primary) AS has_photo
  FROM tala_restaurants_v2.products p JOIN tala_restaurants_v2.stores s ON s.id=p.store_id JOIN tala_restaurants_v2.store_staff m ON m.store_id=p.store_id AND m.actor_id=$1 AND m.role IN ('owner','manager','editor')
  WHERE p.store_id=ANY($2::uuid[]) AND p.archived_at IS NULL ORDER BY s.display_name,p.name,p.id LIMIT 101`,[s.id,allowed]);
  if(q.rows.length>100)throw Error('TELEGRAM_MERCHANT_PHOTO_SCOPE');
  return {products:q.rows.map(x=>({storeId:x.store_id,productId:x.product_id,store:x.store_name,name:x.name,hasPhoto:x.has_photo})),testOnly:true as const,commercialReady:false as const};
 }
 const storeId=validUuid(input.storeId),productId=validUuid(input.productId);
 if(!allowed.includes(storeId)||typeof input.pngBase64!=='string'||input.pngBase64.length>174764||!(/^[A-Za-z0-9+/]+={0,2}$/.test(input.pngBase64)))throw Error('TELEGRAM_MERCHANT_PHOTO_DENIED');
 const bytes=Buffer.from(input.pngBase64,'base64');if(bytes.toString('base64')!==input.pngBase64)throw Error('TELEGRAM_MERCHANT_PHOTO_DENIED');
 const upload=await createTelegramCatalogPhotoUploadLab(c.restaurantsPool,c.photoRoot);
 return upload({actorId:s.id},{storeId,productId,contentType:'image/png',bytes,makePrimary:true});
}

/** Internal operation port. Both current domain sessions must be supplied
 * by a trusted host; never auto-link or issue sessions from a chat role. */
type IndependentAction=
 |{action:'queue'|'presence'|'deliveries'|'offers'|'heartbeat'}
 |{action:'advance';orderId:string;expectedVersion:string;operationId:string;target:'confirmed'|'preparing'|'ready'}
 |{action:'finish'|'delivery-finish';orderId:string;expectedVersion:string;operationId:string;pin:string}
 |{action:'toggle';online:boolean;expectedVersion:string;operationId:string}
 |{action:'accept-offer'|'decline-offer';offerId:string}
 |{action:'delivery-advance';orderId:string;expectedVersion:string;operationId:string;target:'picked_up'|'on_the_way'}
 |{action:'delivery-route'|'stop-location';orderId:string}
 |{action:'share-location';orderId:string;latitude:number;longitude:number;accuracyMeters:number;sequence:string;observedAt:string;consent:true}
 |{action:'incident';orderId:string;expectedVersion:string;operationId:string;reason:'customer_unreachable'|'unsafe_destination'|'vehicle_issue'|'damaged_order'|'other'};
export async function runTelegramIndependentFoodOperatorLab(c:IndependentConfig&MerchantConfig&{trackingRoute?:TrackingRouteOptions},p:IndependentProof,input:IndependentAction){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL!=='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY')throw Error('TELEGRAM_INDEPENDENT_FOOD_OPERATOR_DISABLED');
 const scope=await readTelegramIndependentOperatorLab(c,p);
 const nativeScope:NativeFoodScope=scope.role==='merchant'?{storeId:scope.storeId,branchId:scope.branchId}:{};
 const proof={initData:p.initData,sessionToken:p.sessionToken};
 const requireOrder=async(orderId:string)=>{
  if(!(await nativeFoodOrderInScope(c,orderId,nativeScope)))throw Error('TELEGRAM_INDEPENDENT_FOOD_ORDER_SCOPE');
 };
 if(scope.role==='merchant'){
  if(input.action==='queue')return listTelegramOperatorOrdersLab(c,proof,{details:true,nativeScope});
  if(input.action==='advance'||input.action==='finish'){
   await requireOrder(input.orderId);
   const cmd={...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey:validUuid(input.operationId)};
   if(input.action==='advance')return advanceTelegramMerchantLab(c,{...cmd,target:input.target});
   return finishTelegramDigitalPickupLab(c,{...cmd,pin:input.pin});
  }
 }else{
  if(input.action==='presence')return {...await readTelegramDriverPresenceLab(c,proof),digitalDeliveryEnabled:telegramDigitalDeliveryEnabled()};
  if(input.action==='toggle')return changeTelegramDriverPresenceLab(c,{...proof,online:input.online,expectedVersion:input.expectedVersion,commandKey:validUuid(input.operationId)});
  if(input.action==='heartbeat')return telegramDriverHeartbeatLab(c,proof);
  if(input.action==='deliveries')return {...await listTelegramOperatorOrdersLab(c,proof,{nativeScope}),digitalDeliveryEnabled:telegramDigitalDeliveryEnabled(),trackingShareEnabled:telegramTrackingShareEnabled()};
  if(input.action==='offers'){
   const result=await listTelegramDigitalOffersLab(c,proof),offers=[];
   for(const offer of result.offers)if(await nativeFoodOrderInScope(c,offer.orderId,nativeScope))offers.push(offer);
   return {...result,offers};
  }
  if(input.action==='accept-offer'||input.action==='decline-offer'){
   const offerId=validUuid(input.offerId);
   const row=(await c.ordersPool.query<{order_id:string}>('SELECT order_id FROM tala_core_v2.dispatch_offers WHERE id=$1',[offerId])).rows[0];
   if(!row)throw Error('TELEGRAM_INDEPENDENT_FOOD_ORDER_SCOPE');
   await requireOrder(row.order_id);
   return respondTelegramDigitalOfferLab(c,{...proof,offerId,accept:input.action==='accept-offer'});
  }
  if(input.action==='delivery-advance'||input.action==='delivery-finish'||input.action==='incident'){
   await requireOrder(input.orderId);
   const cmd={...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey:validUuid(input.operationId)};
   if(input.action==='delivery-advance')return advanceTelegramDigitalDeliveryLab(c,{...cmd,target:input.target});
   if(input.action==='delivery-finish')return finishTelegramDigitalDeliveryLab(c,{...cmd,pin:input.pin});
   if(input.action==='incident')return reportTelegramDigitalDeliveryIncidentLab(c,{...cmd,reason:input.reason});
  }
  if(input.action==='delivery-route'||input.action==='stop-location'||input.action==='share-location'){
   await requireOrder(input.orderId);
   if(input.action==='delivery-route')return readTelegramDriverRouteLab(c,{...proof,orderId:input.orderId});
   if(input.action==='stop-location')return stopTelegramDeliveryLocationLab(c,{...proof,orderId:input.orderId});
   if(input.action==='share-location')return shareTelegramDeliveryLocationLab(c,{...proof,...input});
  }
 }
 throw Error('TELEGRAM_INDEPENDENT_FOOD_ACTION_DENIED');
}
