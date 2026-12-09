/** Internal operator bridge. Signed Telegram identity + active M1 session;
 * role selection in chat never authorizes this adapter. No public endpoint. */
import {createHmac} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
import {resolveSession} from '../../../src/modules/orders/lab-auth.ts';
import {readOrderTimeline} from '../../../src/modules/orders/orders-read.ts';
import {getDriverLogistics,changeDriverPresence} from '../../../src/modules/logistics/driver-operations.ts';
import {finishLabDigitalPickup} from '../m1-extension/digital-pickup.js';
import {advanceMerchantOrder} from '../../../src/modules/orders/merchant-orders.ts';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {validUuid} from '../src/events.js';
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
type MerchantConfig=Config&{restaurantsPool:Pool;paymentsPool:Pool};
export async function requireVerifiedOrder(c:Pick<MerchantConfig,'ordersPool'|'restaurantsPool'|'paymentsPool'|'integrationPool'>,orderId:string){
 await Promise.all([check(c.restaurantsPool,'tala_restaurants_v2_test'),check(c.paymentsPool,'tala_payments_v2_test')]);
 const o=(await c.ordersPool.query<{buyer_id:string;restaurant_id:string;total_minor:string;payment_status:string;payment_method:string}>('SELECT buyer_id,restaurant_id,total_minor::text,payment_status,payment_method FROM tala_core_v2.orders WHERE id=$1::uuid',[orderId])).rows[0];
 if(!o||o.payment_method!=='stripe'||o.payment_status!=='paid')throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const i=(await c.integrationPool.query<{intent_id:string;m4_customer_id:string;m8_payment_id:string}>("SELECT i.intent_id,i.m4_customer_id,i.m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1::uuid AND i.m1_buyer_id=$2::uuid AND b.m1_restaurant_id=$3::uuid AND i.state='verified'",[orderId,o.buyer_id,o.restaurant_id])).rows[0];
 if(!i)throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
 const hold=await inspectM6StockHold(c.restaurantsPool,i.intent_id);
 if(hold?.state!=='confirmed'||hold.orderId!==orderId)throw Error('TELEGRAM_CONFIRMED_HOLD_REQUIRED');
 const payment=await readM8TestPayment(c.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true},i.m8_payment_id);
 if(payment.provider!=='stripe_test'||payment.state!=='succeeded'||payment.orderRef!==orderId||payment.customerRef!==i.m4_customer_id||payment.currency!=='MXN'||String(payment.amountCents)!==o.total_minor||!payment.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===payment.amountCents)||payment.stripeTestFacts.some(x=>x.refundId!==null))throw Error('TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED');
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
  let detail:{restaurant:string;lines:{name:string;quantity:number}[]}|undefined;
  if(details&&s.role==='merchant'){
   const result=await c.ordersPool.query<{restaurant:string;lines:{name:string;quantity:number}[]}>(
    "SELECT r.name AS restaurant,COALESCE((SELECT jsonb_agg(jsonb_build_object('name',l.product_name_snapshot,'quantity',l.quantity) ORDER BY l.line_number) FROM tala_core_v2.order_lines l WHERE l.order_id=o.id),'[]'::jsonb) AS lines FROM tala_core_v2.orders o JOIN tala_core_v2.restaurants r ON r.id=o.restaurant_id WHERE o.id=$1::uuid AND o.version=$3::bigint AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2::uuid AND m.is_active)",[row.id,s.id,timeline.version]);
   detail=result.rows[0];if(!detail)continue;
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
