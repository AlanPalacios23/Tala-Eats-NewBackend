import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {IntegrationError} from '../src/events.js';
import {createCreceEnrollmentLab as createStripeCustomerGateway} from '../adapters/crece-enrollment-gateway-lab.js';
import {createIntegrationLabHttpServer} from '../src/http-lab.js';
import {createCreceLabClient} from '../src/crece-client-lab.js';
import {DATABASES,type DbKey} from '../src/admission.js';
import type {AddressInfo} from 'node:net';
import {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {createPlace} from '../../locations/src/places.js';
import {createZone,updateZone} from '../../locations/src/zones.js';
import {reserveM6BranchStock,confirmM6BranchStock,releaseM6BranchStock,
 inspectM6StockHold,releaseCancelledCashHold,type ReserveInput} from '../m6-extension/reservations.js';
import {createReservedLabPickup,reconcileReservedLabIntent,createReservedLabDelivery,reconcileReservedLabDelivery,cancelReservedLabCashOrder}
 from '../adapters/inventory-checkout-lab.js';
import {linkM6VariantToM1Catalog,
 type CatalogLabConfig,type LinkedPickupCart}
 from '../adapters/catalog-checkout-lab.js';
import {linkControlledCustomerAccounts}
 from '../adapters/order-ownership-lab.js';
import {createStore,createBranch,setBranchHours,changeStoreStatus}
 from '../../restaurants/src/stores.js';
import {createProduct,createVariant}
 from '../../restaurants/src/catalog.js';
import {enableBranchInventory,adjustBranchStock}
 from '../../restaurants/src/branch-stock.js';
import {registerCredentialedPendingUser,loginLabUser}
 from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge}
 from '../../users/src/store.js';
import {createHmac} from 'node:crypto';
import {advanceLabPickupMerchant,issueLabPickupPin,
 attestLabPickupBuyerCash,attestLabPickupMerchantCash,finishLabPickup,
 relayVerifiedM1PickupOutbox,verifiedM1PickupEvents}
 from '../adapters/pickup-lifecycle-lab.js';
import {createRealM1PickupRecipientResolver,
 createM1PickupAnalyticsLabConsumer,recordRealM1PickupHeldFinance}
 from '../adapters/pickup-consumers-lab.js';
import {createM5NotificationLabConsumer}
 from '../adapters/notifications-lab.js';
import {deliverOnce} from '../src/bridge.js';
import {readInbox} from '../../notifications/src/store.js';
import {setRecipientPreference} from '../../notifications/src/recipients.js';
import {merchantAnalytics} from '../../analytics/src/analytics.js';
import type {IssuerKeys} from '../../analytics/src/contract.js';
import {requestM8TestRefund,sendM8TestRefund,createM8StripeTestClient,ingestM8StripeTestWebhook}
 from '../adapters/m8-test-boundary.js';
import {startStripeTestLabPickup,reconcileStripeTestLabPickup,startStripeTestLabDelivery,reconcileStripeTestLabDelivery,reconcileFullStripeTestCancellation,requestFullStripeTestCancellation}
 from '../adapters/stripe-test-checkout-lab.js';
import {hashPassword,issueSession}
 from '../../../src/modules/orders/lab-auth.ts';
import {OrderServiceError} from '../../../src/modules/orders/checkout.ts';
import {advanceMerchantOrder,MerchantOrderError} from '../../../src/modules/orders/merchant-orders.ts';
import {dispatchNext,listDriverDispatchOffers,acceptDispatchOffer} from '../../../src/modules/logistics/tala-dispatch-engine.ts';
import {advanceDelivery,issueBuyerHandoffPin,finishCashOrder,finishVerifiedStripeTestDelivery,attestCash} from '../../../src/modules/orders/handoff.ts';
import {dispatchVerifiedStripeTestOrder,issueLinkedStripeTestDeliveryPin} from '../adapters/stripe-test-dispatch-lab.js';
import {connectCompletedCashDelivery,connectCompletedStripeTestDelivery,auditCompletedDeliveryFinance,inspectCompletedStripeTestBalance,postVerifiedStripeTestCharge,inspectCompletedStripeTestPayout,recordVerifiedStripeTestPayout} from '../adapters/completed-delivery-consumers-lab.js';

const urls={
 integration:process.env.INTEGRATION_CI_URL??'',
 restaurants:process.env.RESTAURANTS_CI_URL??'',
 orders:process.env.CORE_CI_URL??'',
 users:process.env.USERS_CI_URL??''
};
const enabled=urls.integration.includes('/tala_integration_v2_test')&&
 urls.restaurants.includes('/tala_restaurants_v2_test')&&
 urls.orders.includes('/tala_core_v2_test')&&
 urls.users.includes('/tala_users_v2_test');
const id=()=>randomUUID();
const labStaff={authenticated:true,canLinkCatalog:true};
const password='Tala-M11-Lab6#2026-Strict';
const isError=(code:string)=>(err:unknown)=>
 err instanceof IntegrationError&&err.code===code;
function fixture(){
 const config:CatalogLabConfig={
  integrationPool:new pg.Pool({connectionString:urls.integration,max:14}),
  restaurantsPool:new pg.Pool({connectionString:urls.restaurants,max:16}),
  ordersPool:new pg.Pool({connectionString:urls.orders,max:14}),
  usersPool:new pg.Pool({connectionString:urls.users,max:14}),
  usersPasswordPepper:randomBytes(32)
 };
 return {config,close:()=>Promise.all([
  config.integrationPool.end(),config.restaurantsPool.end(),
  config.ordersPool.end(),config.usersPool.end()
 ])};
}
type Setup=Awaited<ReturnType<typeof setup>>;
async function setup(c:CatalogLabConfig,stock=4,deliveryEnabled=false){
 const actor={actorId:id()};
 const store=await createStore(c.restaurantsPool,actor,{
  operationId:id(),slug:'m11-holds-'+id().slice(0,16),
  name:'Mercado de pruebas LAB6',kind:'greengrocer'});
 const branch=await createBranch(c.restaurantsPool,actor,{
  storeId:store.id,operationId:id(),name:'Tala Centro',
  address:'Laboratorio Sin Clientes 124, Tala',
  city:'tala',pickupEnabled:true,deliveryEnabled});
 await setBranchHours(c.restaurantsPool,actor,{
  storeId:store.id,branchId:branch.id,expectedVersion:1,
  days:Array.from({length:7},(_,weekday)=>({
   weekday,closed:false,openMinute:0,closeMinute:1440}))});
 const product=await createProduct(c.restaurantsPool,actor,{
  storeId:store.id,operationId:id(),name:'Jitomate saladet',
  category:'Verduras'});
 const variant=await createVariant(c.restaurantsPool,actor,{
  storeId:store.id,productId:product.id,operationId:id(),
  label:'500 g',weightGrams:500,priceCents:3500,
  stockQuantity:0,trackStock:true});
 const enabledBranch=await enableBranchInventory(c.restaurantsPool,actor,{
  storeId:store.id,variantId:variant.id,expectedVersion:1});
 assert.equal(enabledBranch.version,2);
 await adjustBranchStock(c.restaurantsPool,actor,{
  storeId:store.id,branchId:branch.id,variantId:variant.id,
  operationId:id(),delta:stock,reason:'restock'});
 await changeStoreStatus(c.restaurantsPool,actor,{
  storeId:store.id,expectedVersion:1,status:'ready'});
 const r=await c.ordersPool.query<{id:string}>(
  "INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES('M1 LEGACY LAB6',true) RETURNING id");
 const restaurantId=r.rows[0]!.id;
 const p=await c.ordersPool.query<{id:string}>(
  'INSERT INTO tala_core_v2.catalog_products '+
  '(restaurant_id,name,price_minor,stock,is_available) '+
  "VALUES($1::uuid,'Jitomate saladet — 500 g',3500,$2,true) RETURNING id",
  [restaurantId,stock]);
 const m1ProductId=p.rows[0]!.id;
 await linkM6VariantToM1Catalog(c,labStaff,{
  storeId:store.id,branchId:branch.id,variantId:variant.id,
  m1RestaurantId:restaurantId,m1ProductId});
 const cart:LinkedPickupCart={storeId:store.id,branchId:branch.id,
  lines:[{variantId:variant.id,quantity:1,expectedVariantVersion:2}]};
 return {storeId:store.id,branchId:branch.id,variantId:variant.id,
  m1ProductId,restaurantId,cart,actor};
}
async function customer(c:CatalogLabConfig){
 const email='lab6.'+id()+'@example.test',mailSecret=randomBytes(32);
 const reg=await registerCredentialedPendingUser(c.usersPool,{
  email,displayName:'Cliente M11 LAB6',password,
  secret:c.usersPasswordPepper,idempotencyKey:id()});
 const challenge=await issueLabEmailChallenge(c.usersPool,{
  userId:reg.user.id,secret:mailSecret});
 await verifyLabEmailChallenge(c.usersPool,{
  userId:reg.user.id,actorId:reg.user.id,token:challenge.token,
  secret:mailSecret,expectedVersion:1,idempotencyKey:id()});
 const login=await loginLabUser(c.usersPool,{
  email,password,secret:c.usersPasswordPepper});
 const m1=await c.ordersPool.query<{id:string}>(
  'INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) '+
  "VALUES($1,'Cliente LAB6',$2,'customer') RETURNING id",
  [email,await hashPassword(password)]);
 const m1Session=await issueSession(c.ordersPool,m1.rows[0]!.id);
 await linkControlledCustomerAccounts({
  integrationPool:c.integrationPool,usersPool:c.usersPool,
  ordersPool:c.ordersPool,usersPasswordPepper:c.usersPasswordPepper
 },{m4SessionToken:login.sessionToken,m1SessionToken:m1Session});
 return {m4Id:reg.user.id,sessionToken:login.sessionToken,buyerId:m1.rows[0]!.id};
}
async function physical(c:CatalogLabConfig,s:Setup){
 const [m6,m1]=await Promise.all([
  c.restaurantsPool.query<{quantity:number}>(
   'SELECT quantity FROM tala_restaurants_v2.branch_stock '+
   'WHERE branch_id=$1::uuid AND variant_id=$2::uuid',
   [s.branchId,s.variantId]),
  c.ordersPool.query<{stock:number}>(
   'SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1::uuid',
   [s.m1ProductId])
 ]);
 return {m6:m6.rows[0]!.quantity,m1:m1.rows[0]!.stock};
}
async function record(c:CatalogLabConfig,holdId:string){
 const [events,intent]=await Promise.all([
  c.restaurantsPool.query<{event_type:string}>(
   'SELECT event_type FROM tala_restaurants_v2.order_stock_hold_events '+
   'WHERE hold_id=$1::uuid ORDER BY created_at,event_type',[holdId]),
  c.integrationPool.query<{state:string,m1_order_id:string|null}>(
   'SELECT state,m1_order_id FROM tala_integration_v2.inventory_checkout_intents '+
   'WHERE intent_id=$1::uuid',[holdId])
 ]);
 return {events:events.rows.map(x=>x.event_type),
  state:intent.rows[0]?.state,orderId:intent.rows[0]?.m1_order_id};
}

test('LAB6 M6 authoritative branch reservation + real M1 order commit, sequential stock and exact replay',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,4),u=await customer(f.config);
  const key='lab6-success-'+id();
  const first=await createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key});
  assert.equal(first.inventoryOwner,'m6_branch_stock');
  assert.equal(first.m6StockHeld,true);
  assert.equal(first.holdConfirmed,true);
  assert.equal(first.paymentConfirmed,false);
  assert.equal(first.policyApproved,false);
  assert.equal(first.commercialReady,false);
  assert.equal(first.replayed,false);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  const row=await record(f.config,first.holdId);
  assert.equal(row.state,'confirmed');
  assert.equal(row.orderId,first.orderId);
  assert.deepEqual(row.events,['inventory.reserved','inventory.confirmed']);
  const old=await createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key});
  assert.equal(old.replayed,true);
  assert.equal(old.orderId,first.orderId);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,
   cart:{...s.cart,lines:[{...s.cart.lines[0]!,quantity:2}]},
   idempotencyKey:key}),isError('M11_INTENT_IDEMPOTENCY_CONFLICT'));
  const next=await createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,
   idempotencyKey:'lab6-next-'+id()});
  assert.notEqual(next.orderId,first.orderId);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  const counts=await f.config.ordersPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_core_v2.orders '+
   'WHERE buyer_id=$1::uuid',[u.buyerId]);
  assert.equal(counts.rows[0]?.n,2);
 }finally{await f.close();}
});

test('LAB6 crash after M6 commit / before M1 checkout is resumed without double reserve',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,3),u=await customer(f.config),
   key='lab6-after-hold-'+id();
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key,
   labFaultAfter:'after_reservation'
  }),isError('M11_TEST_INJECTED_CRASH'));
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:3});
  const intent=await f.config.integrationPool.query<{intent_id:string}>(
   'SELECT intent_id FROM tala_integration_v2.inventory_checkout_intents '+
   'WHERE buyer_m1_id=$1::uuid AND idempotency_key=$2',[u.buyerId,key]);
  const id1=intent.rows[0]!.intent_id;
  assert.equal((await inspectM6StockHold(f.config.restaurantsPool,id1))?.state,
   'reserved');
  const resumed=await createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key
  });
  assert.equal(resumed.holdId,id1);
  assert.equal(resumed.replayed,false);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  assert.deepEqual((await record(f.config,id1)).events,
   ['inventory.reserved','inventory.confirmed']);
 }finally{await f.close();}
});

test('LAB6 crash after M1 COMMIT / before M6 ACK recovers without second order/stock debit',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,3),u=await customer(f.config),
   key='lab6-after-m1-'+id();
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key,
   labFaultAfter:'after_m1_commit'
  }),isError('M11_TEST_INJECTED_CRASH'));
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  const result=await createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key
  });
  assert.equal(result.replayed,true);
  assert.equal((await record(f.config,result.holdId)).state,'confirmed');
  const n=await f.config.ordersPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_core_v2.orders '+
   'WHERE buyer_id=$1::uuid',[u.buyerId]);
  assert.equal(n.rows[0]?.n,1);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
 }finally{await f.close();}
});

test('LAB6 real M1 stock failure compensates M6; expired hold can release only after checking M1',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,3),u=await customer(f.config),
   key='lab6-reject-m1-'+id();
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key,
   labFaultAfter:'after_reservation'
  }),isError('M11_TEST_INJECTED_CRASH'));
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:3});
  await f.config.ordersPool.query(
   'UPDATE tala_core_v2.catalog_products SET stock=0 WHERE id=$1::uuid',
   [s.m1ProductId]);
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key
  }),e=>e instanceof OrderServiceError&&e.code==='OUT_OF_STOCK');
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:0});
  const state=await f.config.integrationPool.query<{state:string,intent_id:string}>(
   'SELECT state,intent_id FROM tala_integration_v2.inventory_checkout_intents '+
   'WHERE buyer_m1_id=$1::uuid AND idempotency_key=$2',[u.buyerId,key]);
  assert.equal(state.rows[0]?.state,'released');
  const id1=state.rows[0]!.intent_id;
  assert.deepEqual((await record(f.config,id1)).events,
   ['inventory.reserved','inventory.released']);
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key
  }),isError('M11_INTENT_RELEASED'));
  // No automatic expiry process can return stock by wall clock alone.
  await f.config.ordersPool.query(
   'UPDATE tala_core_v2.catalog_products SET stock=3 WHERE id=$1::uuid',
   [s.m1ProductId]);
  const key2='lab6-expire-'+id();
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key2,
   labFaultAfter:'after_reservation'
  }),isError('M11_TEST_INJECTED_CRASH'));
  const hold=await f.config.integrationPool.query<{intent_id:string}>(
   'SELECT intent_id FROM tala_integration_v2.inventory_checkout_intents '+
   'WHERE buyer_m1_id=$1::uuid AND idempotency_key=$2',[u.buyerId,key2]);
  const holdId=hold.rows[0]!.intent_id;
  await f.config.restaurantsPool.query(
   "UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=clock_timestamp()-interval '1 second' "+
   'WHERE hold_id=$1::uuid',[holdId]);
  const notYet=await reconcileReservedLabIntent(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key2,
   releaseIfExpired:false
  });
  assert.equal(notYet.state,'reserved');
  const expired=await reconcileReservedLabIntent(f.config,{
   sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key2,
   releaseIfExpired:true
  });
  assert.equal(expired.state,'released');
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  assert.equal((await inspectM6StockHold(f.config.restaurantsPool,
   holdId))?.state,'released');
 }finally{await f.close();}
});

test('LAB6 competing customer checkout requests cannot oversell 1 physical unit',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,1);
  const [a,b]=await Promise.all([customer(f.config),customer(f.config)]);
  const attempts=await Promise.allSettled([
   createReservedLabPickup(f.config,{sessionToken:a.sessionToken,
    cart:s.cart,idempotencyKey:'lab6-oversell-a-'+id()}),
   createReservedLabPickup(f.config,{sessionToken:b.sessionToken,
    cart:s.cart,idempotencyKey:'lab6-oversell-b-'+id()})
  ]);
  const success=attempts.filter(x=>x.status==='fulfilled');
  const failures=attempts.filter(x=>x.status==='rejected');
  assert.equal(success.length,1);
  assert.equal(failures.length,1);
  assert.deepEqual(await physical(f.config,s),{m6:0,m1:0});
  const orders=await f.config.ordersPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_core_v2.orders '+
   'WHERE restaurant_id=$1::uuid',[s.restaurantId]);
  assert.equal(orders.rows[0]?.n,1);
 }finally{await f.close();}
});

test('LAB6 direct M6 reservation: 8-way same-id replay, bounded stock, immutable events, confirmed hold cannot release',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,3);
  const holdId=id();
  const input:ReserveInput={holdId,storeId:s.storeId,branchId:s.branchId,
   lines:[{variantId:s.variantId,quantity:1,expectedVersion:2,
    expectedPriceMinor:'3500',expectedName:'Jitomate saladet — 500 g'}],
   ttlSeconds:300};
  const results=await Promise.all(Array.from({length:8},()=>
   reserveM6BranchStock(f.config.restaurantsPool,input)));
  assert.equal(results.filter(x=>!x.replayed).length,1);
  assert.equal(results.filter(x=>x.replayed).length,7);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:3});
  await assert.rejects(reserveM6BranchStock(f.config.restaurantsPool,{
   ...input,lines:[{...input.lines[0]!,quantity:2}]
  }),isError('M11_HOLD_IDEMPOTENCY_CONFLICT'));
  const orderId=id();
  await confirmM6BranchStock(f.config.restaurantsPool,holdId,orderId);
  assert.equal((await confirmM6BranchStock(f.config.restaurantsPool,
   holdId,orderId)).replayed,true);
  await assert.rejects(releaseM6BranchStock(f.config.restaurantsPool,holdId),
   isError('M11_HOLD_ALREADY_CONFIRMED'));
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:3});
  await assert.rejects(f.config.restaurantsPool.query(
   'DELETE FROM tala_restaurants_v2.order_stock_hold_events '+
   'WHERE hold_id=$1::uuid',[holdId]),
   /RESTAURANTS_STOCK_HISTORY_IMMUTABLE/);
  const events=await f.config.restaurantsPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_restaurants_v2.order_stock_hold_events '+
   'WHERE hold_id=$1::uuid',[holdId]);
  assert.equal(events.rows[0]?.n,2);
 }finally{await f.close();}
});

test('LAB6 expired reservation with existing committed M1 order must not restore units',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const sample=await setup(f.config,2),buyer=await customer(f.config);
  const key='lab6-expired-committed-'+id();
  await assert.rejects(createReservedLabPickup(f.config,{
   sessionToken:buyer.sessionToken,cart:sample.cart,
   idempotencyKey:key,labFaultAfter:'after_m1_commit'
  }),isError('M11_TEST_INJECTED_CRASH'));
  const q=await f.config.integrationPool.query<{intent_id:string}>(
   'SELECT intent_id FROM tala_integration_v2.inventory_checkout_intents '+
   'WHERE buyer_m1_id=$1::uuid AND idempotency_key=$2',
   [buyer.buyerId,key]);
  const holdId=q.rows[0]!.intent_id;
  await f.config.restaurantsPool.query(
   "UPDATE tala_restaurants_v2.order_stock_holds SET "+
   "expires_at=clock_timestamp()-interval '1 second' "+
   "WHERE hold_id=$1::uuid",[holdId]);
  const done=await reconcileReservedLabIntent(f.config,{
   sessionToken:buyer.sessionToken,cart:sample.cart,
   idempotencyKey:key,releaseIfExpired:true
  });
  assert.equal(done.state,'confirmed');
  assert.deepEqual(await physical(f.config,sample),{m6:1,m1:1});
  await assert.rejects(releaseM6BranchStock(f.config.restaurantsPool,holdId),
   isError('M11_HOLD_ALREADY_CONFIRMED'));
 }finally{await f.close();}
});

test('LAB6 atomic multi-variant hold: failure on second line rolls back first stock debit',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const sample=await setup(f.config,2);
  const p=await createProduct(f.config.restaurantsPool,sample.actor,{
   storeId:sample.storeId,operationId:id(),name:'Cebolla blanca',
   category:'Verduras'});
  const v=await createVariant(f.config.restaurantsPool,sample.actor,{
   storeId:sample.storeId,productId:p.id,operationId:id(),
   label:'1 kg',weightGrams:1000,priceCents:3000,
   stockQuantity:0,trackStock:true});
  await enableBranchInventory(f.config.restaurantsPool,sample.actor,{
   storeId:sample.storeId,variantId:v.id,expectedVersion:1});
  await adjustBranchStock(f.config.restaurantsPool,sample.actor,{
   storeId:sample.storeId,branchId:sample.branchId,variantId:v.id,
   operationId:id(),delta:1,reason:'restock'});
  const ordered=[
   {variantId:sample.variantId,quantity:1,expectedVersion:2,
    expectedPriceMinor:'3500',expectedName:'Jitomate saladet — 500 g'},
   {variantId:v.id,quantity:1,expectedVersion:2,
    expectedPriceMinor:'3000',expectedName:'Cebolla blanca — 1 kg'}
  ].sort((a,b)=>a.variantId.localeCompare(b.variantId));
  // Force failure on the SECOND physically locked variant, so the first
  // row has already been debited and MUST be restored by transaction rollback.
  ordered[1]!.expectedPriceMinor='9999';
  const holdId=id();
  await assert.rejects(reserveM6BranchStock(f.config.restaurantsPool,{
   holdId,storeId:sample.storeId,branchId:sample.branchId,
   lines:ordered
  }),isError('M11_HOLD_PRICE_DRIFT'));
  assert.deepEqual(await physical(f.config,sample),{m6:2,m1:2});
  const other=await f.config.restaurantsPool.query<{quantity:number}>(
   'SELECT quantity FROM tala_restaurants_v2.branch_stock '+
   'WHERE branch_id=$1::uuid AND variant_id=$2::uuid',
   [sample.branchId,v.id]);
  assert.equal(other.rows[0]?.quantity,1);
  assert.equal(await inspectM6StockHold(f.config.restaurantsPool,holdId),null);
  const rows=await f.config.restaurantsPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_restaurants_v2.order_stock_hold_events '+
   'WHERE hold_id=$1::uuid',[holdId]);
  assert.equal(rows.rows[0]?.n,0);
 }finally{await f.close();}
});

async function merchantM1(c:CatalogLabConfig,store:Setup){
 const actor=id(),email='lab7-merchant.'+id()+'@example.test';
 await c.ordersPool.query(
  'INSERT INTO tala_core_v2.accounts(id,email,display_name,password_hash,role) '+
  "VALUES($1::uuid,$2,'M11 staff lab',$3,'merchant')",
  [actor,email,await hashPassword(password)]);
 await c.ordersPool.query(
  'INSERT INTO tala_core_v2.restaurant_memberships '+
  '(restaurant_id,member_id,is_active) VALUES($1::uuid,$2::uuid,true)',
  [store.restaurantId,actor]);
 return {id:actor,sessionToken:await issueSession(c.ordersPool,actor)};
}
test('LAB7 M4+M6+M1 pickup -> M11 real outbox -> M5 inbox + M10 completion + M3 held, never payouts',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture();
 const notificationPool=new pg.Pool({
  connectionString:process.env.NOTIFICATIONS_CI_URL??'',max:12});
 const analyticsPool=new pg.Pool({
  connectionString:process.env.ANALYTICS_CI_URL??'',max:12});
 const financePool=new pg.Pool({
  connectionString:process.env.FINANCE_CI_URL??'',max:12});
 try{
  const s=await setup(f.config,3),buyer=await customer(f.config),
   operator=await merchantM1(f.config,s);
  const order=await createReservedLabPickup(f.config,{
   sessionToken:buyer.sessionToken,cart:s.cart,
   idempotencyKey:'lab7-real-pickup-'+id()
  });
  const view=await f.config.ordersPool.query<{status:string}>(
   'SELECT status FROM tala_core_v2.orders WHERE id=$1::uuid',[order.orderId]);
  assert.equal(view.rows[0]?.status,'received');
  await assert.rejects(relayVerifiedM1PickupOutbox(f.config,{
   authenticated:false,canRelayM1Outbox:true},order.orderId),
   isError('M11_OUTBOX_RELAY_FORBIDDEN'));
  assert.equal((await relayVerifiedM1PickupOutbox(f.config,{
   authenticated:true,canRelayM1Outbox:true
  },order.orderId)).receipts.length,0,'order created is unpaid and never emitted');

  await setRecipientPreference(notificationPool,{
   recipientId:buyer.m4Id,app:'customer',category:'transactional',
   channel:'email',enabled:false});
  await setRecipientPreference(notificationPool,{
   recipientId:buyer.m4Id,app:'customer',category:'transactional',
   channel:'push',enabled:false});
  let expected='1';
  for(const target of ['confirmed','preparing','ready'] as const){
   const next=await advanceLabPickupMerchant(f.config,{
    merchantM1SessionToken:operator.sessionToken,orderId:order.orderId,
    target,commandKey:'lab7-progress-'+id(),expectedVersion:expected
   });
   assert.equal(next.status,target);
   expected=next.version;
  }
  assert.equal(expected,'4');
  const ready=await relayVerifiedM1PickupOutbox(f.config,{
   authenticated:true,canRelayM1Outbox:true},order.orderId);
  assert.equal(ready.receipts.length,1);
  assert.equal(ready.receipts[0]?.duplicate,false);
  const readyEvent=(await verifiedM1PickupEvents(f.config,order.orderId))
   .find(e=>e.kind==='orders.pickup_ready');
  assert.ok(readyEvent);
  const consumer=createM5NotificationLabConsumer({
   bridgePool:f.config.integrationPool,notificationPool,
   resolveTrustedRecipient:createRealM1PickupRecipientResolver(f.config)
  });
  const read1=await deliverOnce(f.config.integrationPool,'notifications',
   consumer,readyEvent.eventId);
  assert.equal('delivered' in read1&&read1.delivered,true);
  const firstInbox=await readInbox(notificationPool,{
   recipientId:buyer.m4Id,app:'customer'});
  assert.deepEqual(firstInbox.items.map(x=>x.eventType),['order.ready']);
  // Finance cannot post on an unfinished, unpaid cash order.
  await assert.rejects(recordRealM1PickupHeldFinance({
   pickup:f.config,financePool
  },{authenticated:true,canRecordHeldFinance:true},order.orderId),
   isError('M11_CASH_HANDOFF_NOT_PROVEN'));

  const pin=await issueLabPickupPin(f.config,{
   m4SessionToken:buyer.sessionToken,orderId:order.orderId});
  assert.match(pin.pin,/^\d{8}$/);
  const ackBuyer=await attestLabPickupBuyerCash(f.config,{
   m4SessionToken:buyer.sessionToken,orderId:order.orderId});
  assert.equal(ackBuyer.role,'customer');
  await assert.rejects(finishLabPickup(f.config,{
   merchantM1SessionToken:operator.sessionToken,orderId:order.orderId,
   commandKey:'lab7-finish-early-'+id(),expectedVersion:expected,pin:pin.pin
  }),e=>(e as {code?:string}).code==='CASH_DUAL_ACK_REQUIRED');
  const ackMerchant=await attestLabPickupMerchantCash(f.config,{
   merchantM1SessionToken:operator.sessionToken,orderId:order.orderId});
  assert.equal(ackMerchant.role,'merchant');
  const finishKey='lab7-finish-'+id();
  const done=await finishLabPickup(f.config,{
   merchantM1SessionToken:operator.sessionToken,orderId:order.orderId,
   commandKey:finishKey,expectedVersion:expected,pin:pin.pin});
  assert.equal(done.status,'delivered');
  assert.equal(done.paymentStatus,'paid_cash_in_custody');
  assert.equal(done.custodySettled,false);
  const again=await finishLabPickup(f.config,{
   merchantM1SessionToken:operator.sessionToken,orderId:order.orderId,
   commandKey:finishKey,expectedVersion:expected,pin:pin.pin});
  assert.equal('replayed' in again&&again.replayed,true);

  const emitted=await relayVerifiedM1PickupOutbox(f.config,{
   authenticated:true,canRelayM1Outbox:true},order.orderId);
  assert.equal(emitted.receipts.length,2);
  assert.equal(emitted.receipts.filter(x=>x.duplicate===false).length,1);
  const pickup=(await verifiedM1PickupEvents(f.config,order.orderId))
   .find(e=>e.kind==='orders.pickup_completed');
  assert.ok(pickup);
  const notification=await deliverOnce(f.config.integrationPool,'notifications',
   consumer,pickup.eventId);
  assert.equal('delivered' in notification&&notification.delivered,true);
  const inbox=await readInbox(notificationPool,{
   recipientId:buyer.m4Id,app:'customer'});
  assert.deepEqual(inbox.items.map(x=>x.eventType).sort(),
   ['order.delivered','order.ready']);
  const another=await readInbox(notificationPool,{
   recipientId:id(),app:'customer'});
  assert.equal(another.items.length,0);
  const keys:IssuerKeys={
   orders:{sample01:randomBytes(32)},
   payments:{sample01:randomBytes(32)},
   logistics:{sample01:randomBytes(32)}
  };
  const analytics=createM1PickupAnalyticsLabConsumer({
   pickup:f.config,analyticsPool,keys,kid:'sample01'});
  const metric=await deliverOnce(f.config.integrationPool,'analytics',
   analytics,pickup.eventId);
  assert.equal('delivered' in metric&&metric.delivered,true);
  const day=pickup.occurredAt.slice(0,10);
  const report=await merchantAnalytics(analyticsPool,{
   actorId:id(),authenticated:true,merchantId:s.restaurantId,
   canReadMerchantAnalytics:true
  },s.restaurantId,day,day);
  assert.equal(report.totals.ordersCompleted,'1');
  assert.equal(report.totals.deliveriesCompleted,'0');
  assert.equal(report.totals.paymentsConfirmed,'0');
  assert.equal(report.totals.orderGmvCents,order.totalMinor);

  await assert.rejects(recordRealM1PickupHeldFinance({
   pickup:f.config,financePool
  },{authenticated:false,canRecordHeldFinance:true},order.orderId),
   isError('M11_FINANCE_FORBIDDEN'));
  const posted=await recordRealM1PickupHeldFinance({
   pickup:f.config,financePool
  },{authenticated:true,canRecordHeldFinance:true},order.orderId);
  assert.equal(posted.replayed,false);
  assert.equal(posted.availableMinor,'0');
  assert.equal(posted.withdrawable,false);
  assert.equal(posted.cashCustodySettled,false);
  assert.equal(posted.policyApproved,false);
  const postedAgain=await recordRealM1PickupHeldFinance({
   pickup:f.config,financePool
  },{authenticated:true,canRecordHeldFinance:true},order.orderId);
  assert.equal(postedAgain.replayed,true);
  assert.equal(postedAgain.journalId,posted.journalId);
  const sums=await financePool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_finance_v2.journals '+
   'WHERE order_id=$1::uuid',[order.orderId]);
  assert.equal(sums.rows[0]?.n,1);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
 }finally{
  await Promise.all([f.close(),notificationPool.end(),
   analyticsPool.end(),financePool.end()]);
 }
});

test('LAB7 customer/merchant cross-tenant authorization and uncommitted pickup outbox are denied',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,2),owner=await customer(f.config);
  const foreign=await customer(f.config),operator=await merchantM1(f.config,s);
  const made=await createReservedLabPickup(f.config,{
   sessionToken:owner.sessionToken,cart:s.cart,
   idempotencyKey:'lab7-authorization-'+id()});
  await assert.rejects(issueLabPickupPin(f.config,{
   m4SessionToken:foreign.sessionToken,orderId:made.orderId
  }),isError('M11_BUYER_NOT_AUTHORIZED'));
  await assert.rejects(advanceLabPickupMerchant(f.config,{
   merchantM1SessionToken:'not-a-valid-session',
   orderId:made.orderId,target:'confirmed',
   expectedVersion:'1',commandKey:'lab7-invalid-'+id()
  }),isError('M11_MERCHANT_SESSION_REQUIRED'));
  const original=await relayVerifiedM1PickupOutbox(f.config,{
   authenticated:true,canRelayM1Outbox:true},made.orderId);
  assert.equal(original.receipts.length,0);
  await f.config.ordersPool.query(
   'UPDATE tala_core_v2.restaurant_memberships SET is_active=false '+
   'WHERE member_id=$1::uuid AND restaurant_id=$2::uuid',
   [operator.id,s.restaurantId]);
  await assert.rejects(advanceLabPickupMerchant(f.config,{
   merchantM1SessionToken:operator.sessionToken,
   orderId:made.orderId,target:'confirmed',
   expectedVersion:'1',commandKey:'lab7-revoked-'+id()
  }),isError('M11_MERCHANT_NOT_AUTHORIZED'));
 }finally{await f.close();}
});

async function offlineStripeTest(){
 const pi='pi_'+randomBytes(14).toString('hex');
 const payoutId='po_'+randomBytes(14).toString('hex'),payoutTxn='txn_'+randomBytes(14).toString('hex');
 let foreignPayoutCharge=false;
 let creates=0,gets=0,owner='',value=0,balanceStatus:'pending'|'available'='pending',balanceFee=400;
 const charge='ch_'+randomBytes(14).toString('hex'),txn='txn_'+randomBytes(14).toString('hex');
 const client=await createM8StripeTestClient({
  apiKey:'sk_test_M11_OFFLINE_FIXTURE_2026_NO_LIVE',
  transport:async(endpoint,init)=>{
   const path=String(endpoint),method=String(init?.method);
   if(path.endsWith('/v1/payment_intents')&&method==='POST'){
    creates++;
    const args=new URLSearchParams(String(init?.body??''));
    owner=String(args.get('metadata[m8_payment_id]'));
    value=Number(args.get('amount'));
   }else if(path.endsWith('/v1/payouts/'+payoutId)&&method==='GET'){
    return new Response(JSON.stringify({id:payoutId,object:'payout',amount:value-balanceFee,arrival_date:1796500000,automatic:true,balance_transaction:payoutTxn,
     currency:'mxn',destination:'ba_TestFixture1234',failure_balance_transaction:null,failure_code:null,livemode:false,method:'standard',
     original_payout:null,reconciliation_status:'completed',reversed_by:null,source_type:'card',status:'paid',type:'bank_account'}));
   }else if(path.includes('/v1/balance_transactions?payout='+payoutId+'&limit=50')&&method==='GET'){
    return new Response(JSON.stringify({object:'list',url:'/v1/balance_transactions',has_more:false,data:[
     {id:foreignPayoutCharge?'txn_ForeignTest1234':txn,object:'balance_transaction',source:charge,currency:'mxn',amount:value,fee:balanceFee,net:value-balanceFee,
      status:'available',exchange_rate:null,reporting_category:'charge',type:'charge'}]}));
   }else if(path.includes('latest_charge.balance_transaction')&&method==='GET'){
    return new Response(JSON.stringify({id:pi,object:'payment_intent',livemode:false,amount:value,amount_received:value,currency:'mxn',status:'succeeded',metadata:{m8_payment_id:owner},client_secret:null,
     latest_charge:{id:charge,object:'charge',livemode:false,payment_intent:pi,currency:'mxn',amount:value,amount_captured:value,amount_refunded:0,paid:true,captured:true,status:'succeeded',refunded:false,disputed:false,transfer_data:null,application_fee:null,on_behalf_of:null,
      balance_transaction:{id:txn,object:'balance_transaction',source:charge,currency:'mxn',amount:value,fee:balanceFee,net:value-balanceFee,status:balanceStatus,available_on:1796500000,exchange_rate:null,reporting_category:'charge',type:'charge'}}}),{status:200});
   }else if(path.includes('/v1/payment_intents/')&&method==='GET'){
    gets++;
   }else if(path.endsWith('/v1/refunds')&&method==='POST'){
    const args=new URLSearchParams(String(init?.body??''));
    return new Response(JSON.stringify({id:'re_'+randomBytes(14).toString('hex'),object:'refund',livemode:false,
     payment_intent:pi,amount:Number(args.get('amount')),currency:'mxn',status:'pending',
     metadata:{m8_refund_id:args.get('metadata[m8_refund_id]')}}),{status:200});
   }else{return new Response('{}',{status:404});}
   return new Response(JSON.stringify({
    id:pi,object:'payment_intent',livemode:false,
    amount:value,currency:'mxn',
    metadata:{m8_payment_id:owner},
    status:gets>0?'succeeded':'requires_payment_method',
    client_secret:pi+'_secret_TEST_ONLY'
   }),{status:200});
  }
 });
 return {client,pi,payoutId,setForeignPayoutCharge:(v:boolean)=>{foreignPayoutCharge=v;},stats:()=>({creates,gets}),amount:()=>value,setBalance:(status:'pending'|'available',fee=400)=>{balanceStatus=status;balanceFee=fee;}};
}
function signedTestStripeWebhook(paymentId:string,pi:string,money:number,
 opts:{livemode?:boolean,amountOverride?:number}={}){
 const secret='whsec_M11_OFFLINE_TEST_WEBHOOK_2026_NOT_LIVE';
 const event={id:'evt_'+randomBytes(13).toString('hex'),
  type:'payment_intent.succeeded',livemode:opts.livemode??false,
  data:{object:{id:pi,object:'payment_intent',
   livemode:opts.livemode??false,amount:opts.amountOverride??money,
   amount_received:opts.amountOverride??money,currency:'mxn',
   status:'succeeded',metadata:{m8_payment_id:paymentId}}}};
 const raw=Buffer.from(JSON.stringify(event)),
  ts=String(Math.floor(Date.now()/1000));
 const signature='t='+ts+',v1='+createHmac('sha256',secret)
  .update(ts).update('.').update(raw).digest('hex');
 return {raw,signature,secret};
}
test('LAB8 M6 hold -> real M1 awaiting_payment -> M8 Stripe TEST intent -> signed webhook -> M1 received',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture();
 const paymentsPool=new pg.Pool({
  connectionString:process.env.PAYMENTS_CI_URL??'',max:12});
 try{
  const s=await setup(f.config,3),buyer=await customer(f.config),
   gateway=await offlineStripeTest();
  const config={...f.config,paymentsPool},key='lab8-stripe-'+id();
  const first=await startStripeTestLabPickup(config,gateway.client,{
   m4SessionToken:buyer.sessionToken,cart:s.cart,idempotencyKey:key});
  assert.equal(first.orderStatus,'awaiting_payment');
  assert.equal(first.provider,'stripe_test');
  assert.equal(first.testOnly,true);
  assert.equal(first.commercialReady,false);
  assert.equal(first.m6HoldConfirmed,false);
  assert.equal(first.clientSecret,gateway.pi+'_secret_TEST_ONLY');
  assert.equal(gateway.stats().creates,1);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  const awaiting=await f.config.ordersPool.query<{
   status:string,payment_status:string,payment_method:string}>(
   'SELECT status,payment_status,payment_method FROM tala_core_v2.orders '+
   'WHERE id=$1::uuid',[first.orderId]);
  assert.deepEqual(awaiting.rows[0],{
   status:'awaiting_payment',payment_status:'pending',payment_method:'stripe'});
  const absent=await reconcileStripeTestLabPickup(config,{
   authenticated:true,canReconcileStripeTest:true},first.intentId);
  assert.equal(absent.status,'awaiting_verified_test_webhook');
  await assert.rejects(reconcileStripeTestLabPickup(config,{
   authenticated:false,canReconcileStripeTest:true},first.intentId),
   isError('M11_STRIPE_RECONCILIATION_FORBIDDEN'));
  const invalid=signedTestStripeWebhook(first.paymentId,gateway.pi,
   gateway.amount(),{amountOverride:gateway.amount()+1});
  await assert.rejects(ingestM8StripeTestWebhook(paymentsPool,invalid.secret,
   invalid.raw,invalid.signature),e=>
    (e as {code?:string}).code==='M8_STRIPE_AMOUNT_MISMATCH');
  const live=signedTestStripeWebhook(first.paymentId,gateway.pi,
   gateway.amount(),{livemode:true});
  await assert.rejects(ingestM8StripeTestWebhook(paymentsPool,live.secret,
   live.raw,live.signature),e=>
    (e as {code?:string}).code==='M8_STRIPE_LIVEMODE_FORBIDDEN');
  const signed=signedTestStripeWebhook(first.paymentId,gateway.pi,
   gateway.amount());
  await assert.rejects(ingestM8StripeTestWebhook(paymentsPool,signed.secret,
   signed.raw,signed.signature.replace(/.$/,x=>x==='0'?'1':'0')),e=>
    (e as {code?:string}).code==='M8_STRIPE_SIGNATURE_INVALID');
  assert.equal((await ingestM8StripeTestWebhook(paymentsPool,signed.secret,
   signed.raw,signed.signature)).applied,true);
  assert.equal('replayed' in (await ingestM8StripeTestWebhook(paymentsPool,signed.secret,
   signed.raw,signed.signature)),true);
  const result=await reconcileStripeTestLabPickup(config,{
   authenticated:true,canReconcileStripeTest:true},first.intentId);
  assert.equal(result.status,'received');
  assert.equal(result.verified,true);
  assert.equal(result.commercialReady,false);
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  assert.equal((await inspectM6StockHold(f.config.restaurantsPool,
   first.intentId))?.state,'confirmed');
  const again=await reconcileStripeTestLabPickup(config,{
   authenticated:true,canReconcileStripeTest:true},first.intentId);
  assert.equal('replayed' in again&&again.replayed,true);
  const row=await f.config.ordersPool.query<{status:string,payment_status:string,
   total_minor:string,version:string}>(
   'SELECT status,payment_status,total_minor::text,version::text '+
   'FROM tala_core_v2.orders WHERE id=$1::uuid',[first.orderId]);
  assert.equal(row.rows[0]?.status,'received');
  assert.equal(row.rows[0]?.payment_status,'paid');
  assert.equal(row.rows[0]?.total_minor,String(gateway.amount()));
  assert.equal(row.rows[0]?.version,'2');
  const audit=await f.config.ordersPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_core_v2.outbox '+
   "WHERE aggregate_id=$1::uuid AND event_type='order.payment.verified.test'",
   [first.orderId]);
  assert.equal(audit.rows[0]?.n,1);
  const paymentFacts=await paymentsPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts '+
   'WHERE payment_id=$1::uuid',[first.paymentId]);
  assert.equal(paymentFacts.rows[0]?.n,1);
  const retried=await startStripeTestLabPickup(config,gateway.client,{
   m4SessionToken:buyer.sessionToken,cart:s.cart,idempotencyKey:key});
  assert.equal(retried.orderId,first.orderId);
  assert.equal(retried.paymentId,first.paymentId);
  assert.equal(gateway.stats().creates,1);
  const count=await f.config.ordersPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_core_v2.orders '+
   'WHERE buyer_id=$1::uuid',[buyer.buyerId]);
  assert.equal(count.rows[0]?.n,1);
 }finally{await Promise.all([f.close(),paymentsPool.end()]);}
});
test('LAB8 M8 remains unverified without a signed webhook and keeps M6 physical hold',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 const paymentsPool=new pg.Pool({
  connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 try{
  const s=await setup(f.config,1),u=await customer(f.config),
   provider=await offlineStripeTest(),config={...f.config,paymentsPool},
   key='lab8-pending-'+id();
  const pending=await startStripeTestLabPickup(config,provider.client,{
   m4SessionToken:u.sessionToken,cart:s.cart,idempotencyKey:key});
  const r=await reconcileStripeTestLabPickup(config,{
   authenticated:true,canReconcileStripeTest:true},pending.intentId);
  assert.equal('paymentConfirmed' in r&&r.paymentConfirmed,false);
  assert.equal(r.status,'awaiting_verified_test_webhook');
  assert.deepEqual(await physical(f.config,s),{m6:0,m1:0});
  const hold=await inspectM6StockHold(f.config.restaurantsPool,pending.intentId);
  assert.equal(hold?.state,'reserved');
  assert.equal((await f.config.ordersPool.query<{status:string}>(
   'SELECT status FROM tala_core_v2.orders WHERE id=$1::uuid',
   [pending.orderId])).rows[0]?.status,'awaiting_payment');
  await assert.rejects(startStripeTestLabPickup(config,provider.client,{
   m4SessionToken:u.sessionToken,
   cart:{...s.cart,lines:[{...s.cart.lines[0]!,quantity:2}]},
   idempotencyKey:key}),isError('M11_STRIPE_IDEMPOTENCY_CONFLICT'));
 }finally{await Promise.all([f.close(),paymentsPool.end()]);}
});

test('RC25I reuses M6/M1 reserved checkout for delivery: modality, address-bound retry and recovery',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,4,true),u=await customer(f.config);
  const input={sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25i-delivery-'+id(),
   deliveryAddress:'Calle Prueba 100, Tala'};
  await assert.rejects(createReservedLabDelivery(f.config,{...input,labFaultAfter:'after_m1_commit'}),isError('M11_TEST_INJECTED_CRASH'));
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  await assert.rejects(createReservedLabDelivery(f.config,{...input,deliveryAddress:'Calle Otra 200, Tala'}),isError('M11_INTENT_IDEMPOTENCY_CONFLICT'));
  await assert.rejects(createReservedLabPickup(f.config,input),isError('M11_INTENT_IDEMPOTENCY_CONFLICT'));
  const recovered=await reconcileReservedLabDelivery(f.config,input);
  assert.equal(recovered.state,'confirmed');
  const first=await createReservedLabDelivery(f.config,input);
  assert.equal(first.replayed,true);assert.equal(first.totalMinor,'7645');
  const row=(await f.config.ordersPool.query<{fulfillment:string;delivery_address:string}>('SELECT fulfillment,delivery_address FROM tala_core_v2.orders WHERE id=$1',[first.orderId])).rows[0];
  assert.deepEqual(row,{fulfillment:'delivery',delivery_address:input.deliveryAddress});
  assert.equal((await record(f.config,first.holdId)).state,'confirmed');
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  const disabled=await setup(f.config,2,false);
  await assert.rejects(createReservedLabDelivery(f.config,{...input,cart:disabled.cart,idempotencyKey:'rc25i-disabled-'+id()}),isError('M11_BRANCH_NOT_OPEN_FOR_DELIVERY'));
  assert.deepEqual(await physical(f.config,disabled),{m6:2,m1:2});
 }finally{await f.close();}
});

test('RC25K Stripe TEST delivery: frozen fees, shared stock reservation, verified webhook and payment-method isolation',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 try{
  const s=await setup(f.config,4,true),u=await customer(f.config),provider=await offlineStripeTest();
  const config={...f.config,paymentsPool},input={m4SessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25k-'+id(),deliveryAddress:'Calle Prueba 200, Tala'};
  const first=await startStripeTestLabDelivery(config,provider.client,input);
  assert.equal(first.orderStatus,'awaiting_payment');assert.equal(provider.amount(),7645);
  assert.equal(first.m6HoldConfirmed,false);assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  await assert.rejects(startStripeTestLabDelivery(config,provider.client,{...input,deliveryAddress:'Calle Otra 300, Tala'}),isError('M11_STRIPE_IDEMPOTENCY_CONFLICT'));
  await assert.rejects(startStripeTestLabPickup(config,provider.client,input),isError('M11_STRIPE_IDEMPOTENCY_CONFLICT'));
  await assert.rejects(createReservedLabDelivery(config,{sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:input.idempotencyKey,deliveryAddress:input.deliveryAddress}),isError('M11_CHECKOUT_PAYMENT_METHOD_CONFLICT'));
  const authority={authenticated:true,canReconcileStripeTest:true};
  assert.equal((await reconcileStripeTestLabDelivery(config,authority,first.intentId)).status,'awaiting_verified_test_webhook');
  await assert.rejects(reconcileStripeTestLabPickup(config,authority,first.intentId),isError('M11_STRIPE_PAYMENT_ORDER_MISMATCH'));
  const signed=signedTestStripeWebhook(first.paymentId,provider.pi,provider.amount());
  await ingestM8StripeTestWebhook(paymentsPool,signed.secret,signed.raw,signed.signature);
  const paid=await reconcileStripeTestLabDelivery(config,authority,first.intentId);
  assert.equal(paid.status,'received');assert.equal((await inspectM6StockHold(config.restaurantsPool,first.intentId))?.state,'confirmed');
  const again=await startStripeTestLabDelivery(config,provider.client,input);
  assert.equal(again.orderId,first.orderId);assert.equal(again.paymentId,first.paymentId);assert.equal(again.m6HoldConfirmed,true);
  assert.equal(provider.stats().creates,1);
  assert.equal((await config.integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[first.intentId])).rows[0]?.state,'verified');
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  const cashKey='rc25k-cash-'+id();
  await createReservedLabDelivery(config,{sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:cashKey,deliveryAddress:input.deliveryAddress});
  await assert.rejects(startStripeTestLabDelivery(config,provider.client,{...input,idempotencyKey:cashKey}),isError('M11_CHECKOUT_PAYMENT_METHOD_CONFLICT'));
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
 }finally{await Promise.all([f.close(),paymentsPool.end()]);}
});

test('RC25L uses canonical M2 for verified Stripe TEST cohort, no cash collection and default deny',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 const notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL??'',max:10}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL??'',max:10}),financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL??'',max:10});
 const previous=process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED,previousGateway=process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED;
 const locationsPool=new pg.Pool({connectionString:process.env.LOCATIONS_CI_URL??''}),securityPool=new pg.Pool({connectionString:process.env.SECURITY_CI_URL??''}),locationCipher=new PrivateLocationCipher(randomBytes(32));
 let server:ReturnType<typeof createIntegrationLabHttpServer>|undefined;
 try{
  const s=await setup(f.config,3,true),u=await customer(f.config),provider=await offlineStripeTest();
  const config={...f.config,paymentsPool},input={m4SessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25l-'+id(),deliveryAddress:'Calle Prueba 300, Tala'};
  const zoneAdmin={actorId:id(),canManageZones:true},center={latitude:20.65,longitude:-103.7};
  const zone=await createZone(locationsPool,zoneAdmin,{operationId:id(),slug:'stripe-'+id().slice(0,12),name:'Zona Stripe LAB',city:'tala',center,radiusMeters:2000});
  await updateZone(locationsPool,zoneAdmin,{zoneId:zone.id,expectedVersion:1,status:'active'});
  const place=await createPlace(locationsPool,locationCipher,{actorId:u.m4Id},{operationId:id(),data:{label:'Casa LAB',addressLine:input.deliveryAddress,city:'tala',point:center,postalCode:null,reference:''}});
  const gate=createStripeCustomerGateway({...config,locationsPool,locationCipher,stripeTestClient:provider.client,security:{pool:securityPool,keyring:{stripe01:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'stripe01'});
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>[key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  server=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
  const http=server;
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  const client=createCreceLabClient('http://127.0.0.1:'+(http.address() as AddressInfo).port);
  const checkout={cart:s.cart,idempotencyKey:input.idempotencyKey,placeId:place.id,expectedPlaceVersion:1};
  delete process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED;
  await assert.rejects(client.call('createLinkedStripeTestDelivery',u.sessionToken,checkout),isError('M11_STRIPE_CUSTOMER_GATEWAY_DISABLED'));
  process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED='true';
  const foreign=await customer(config);
  await assert.rejects(client.call('createLinkedStripeTestDelivery',foreign.sessionToken,checkout),isError('M11_PLACE_NOT_FOUND'));
  await assert.rejects(client.call('createLinkedStripeTestDelivery',u.sessionToken,{...checkout,expectedPlaceVersion:2}),isError('M11_PLACE_VERSION_CONFLICT'));
  const first=await client.call('createLinkedStripeTestDelivery',u.sessionToken,checkout);
  assert.equal(first.testOnly,true);assert.equal(first.commercialReady,false);
  assert.equal((await client.call('createLinkedStripeTestDelivery',u.sessionToken,checkout)).orderId,first.orderId);
  assert.equal(provider.stats().creates,1);
  const merchant=(await config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Merchant TEST',$2,'merchant') RETURNING id",['stripe-merchant-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
  const driver=(await config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Driver TEST',$2,'driver') RETURNING id",['stripe-driver-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
  await config.ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1,$2,true)',[s.restaurantId,merchant]);
  await config.ordersPool.query("INSERT INTO tala_core_v2.driver_profiles(account_id,approved,is_online,dispatch_heartbeat_at) VALUES($1,true,true,clock_timestamp())",[driver]);
  const scope={orderIds:[first.orderId],driverIds:[driver]},host={authenticated:true,canDispatchStripeTest:true};
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,host,first.orderId,[driver]),isError('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
  assert.equal((await dispatchNext(config.ordersPool,scope)).state,'idle');
  const signed=signedTestStripeWebhook(first.paymentId,provider.pi,provider.amount());
  await ingestM8StripeTestWebhook(paymentsPool,signed.secret,signed.raw,signed.signature);
  await reconcileStripeTestLabDelivery(config,{authenticated:true,canReconcileStripeTest:true},first.intentId);
  let v=2n;
  for(const target of ['confirmed','preparing','ready'] as const)
   v=(await advanceMerchantOrder(config.ordersPool,{orderId:first.orderId,actorId:merchant,target,expectedVersion:v,commandKey:id()})).version;
  delete process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED;
  assert.equal((await dispatchNext(config.ordersPool,scope)).state,'idle');
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true},first.orderId,[driver]),isError('M11_STRIPE_DISPATCH_FORBIDDEN'));
  const offer=await dispatchVerifiedStripeTestOrder(config,host,first.orderId,[driver]);
  if(offer.state!=='offered')throw Error('expected Stripe TEST offer');
  const rows=await listDriverDispatchOffers(config.ordersPool,driver);
  assert.equal(rows[0]?.paymentMethod,'stripe');assert.ok(!JSON.stringify(rows).includes(input.deliveryAddress));
  const results=await Promise.all([acceptDispatchOffer(config.ordersPool,driver,offer.offerId),acceptDispatchOffer(config.ordersPool,driver,offer.offerId)]);
  assert.equal(results.filter(x=>!x.replayed).length,1);
  const assigned=results[0]!;
  assert.equal(assigned.status,'assigned');assert.ok(assigned.version);
  const pickup=await advanceDelivery(config.ordersPool,{orderId:first.orderId,actorId:driver,commandKey:id(),expectedVersion:BigInt(assigned.version)},'picked_up');
  const transit=await advanceDelivery(config.ordersPool,{orderId:first.orderId,actorId:driver,commandKey:id(),expectedVersion:pickup.version},'on_the_way');
  assert.equal(transit.status,'on_the_way');
  assert.equal((await config.ordersPool.query<{payment_status:string}>('SELECT payment_status FROM tala_core_v2.orders WHERE id=$1',[first.orderId])).rows[0]?.payment_status,'paid');
  await assert.rejects(issueBuyerHandoffPin(config.ordersPool,u.buyerId,first.orderId),(e:unknown)=>e instanceof OrderServiceError&&e.code==='HANDOFF_NOT_READY');
  await assert.rejects(attestCash(config.ordersPool,first.orderId,driver,'driver'),(e:unknown)=>e instanceof OrderServiceError&&e.code==='CASH_HANDOFF_NOT_READY');
  const outsider=await customer(config);
  await assert.rejects(issueLinkedStripeTestDeliveryPin(config,{sessionToken:outsider.sessionToken,orderId:first.orderId}),isError('M11_CUSTOMER_DELIVERY_NOT_FOUND'));
  const downstream={...config,notificationPool,analyticsPool,financePool,kid:'stripe01',
    keys:{orders:{stripe01:randomBytes(32)},logistics:{stripe01:randomBytes(32)},payments:{stripe01:randomBytes(32)}} satisfies IssuerKeys};
  const authority={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true};
  await assert.rejects(connectCompletedStripeTestDelivery(downstream,authority,first.orderId),isError('M11_STRIPE_HANDOFF_NOT_PROVEN'));
  await assert.rejects(client.call('issueLinkedStripeTestCustomerPin',outsider.sessionToken,{orderId:first.orderId}),isError('M11_CUSTOMER_DELIVERY_NOT_FOUND'));
  const issued=await client.call('issueLinkedStripeTestCustomerPin',u.sessionToken,{orderId:first.orderId});
  const command={orderId:first.orderId,actorId:driver,commandKey:id(),expectedVersion:transit.version};
  await assert.rejects(finishCashOrder(config.ordersPool,command,'driver',issued.pin),(e:unknown)=>e instanceof OrderServiceError&&e.code==='HANDOFF_NOT_READY');
  const wrong=issued.pin==='10000000'?'10000001':'10000000';
  await assert.rejects(finishVerifiedStripeTestDelivery(config.ordersPool,command,wrong),(e:unknown)=>e instanceof OrderServiceError&&e.code==='PIN_INVALID');
  const completed=await Promise.all([finishVerifiedStripeTestDelivery(config.ordersPool,command,issued.pin),finishVerifiedStripeTestDelivery(config.ordersPool,command,issued.pin)]);
  assert.equal(completed.filter(x=>!x.replayed).length,1);assert.equal(completed[0]?.status,'delivered');
  await assert.rejects(finishVerifiedStripeTestDelivery(config.ordersPool,command,wrong),(e:unknown)=>e instanceof OrderServiceError&&e.code==='IDEMPOTENCY_CONFLICT');
  const proof=await config.ordersPool.query<{status:string;payment_status:string;consumed:boolean;cash_ack:boolean;events:number}>(
    "SELECT o.status,o.payment_status,h.pin_consumed_at IS NOT NULL AS consumed,(h.buyer_cash_ack_at IS NOT NULL OR h.custodian_cash_ack_at IS NOT NULL OR h.custody_settled_at IS NOT NULL) AS cash_ack,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=o.id AND event_type='order.delivered') AS events FROM tala_core_v2.orders o JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id WHERE o.id=$1",[first.orderId]);
  assert.deepEqual(proof.rows[0],{status:'delivered',payment_status:'paid',consumed:true,cash_ack:false,events:1});
  await assert.rejects(connectCompletedCashDelivery(downstream,authority,first.orderId),isError('M11_CASH_HANDOFF_NOT_PROVEN'));
  await assert.rejects(connectCompletedStripeTestDelivery(downstream,{...authority,canRecordHeldFinance:false},first.orderId),isError('M11_DELIVERY_HOST_FORBIDDEN'));
  const auditAuth={authenticated:true,canAuditHeldFinance:true};
  const missing=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
  assert.equal(missing.entries[0]?.reason,'M3_ALLOCATION_MISSING');
  const posted=await connectCompletedStripeTestDelivery(downstream,authority,first.orderId);
  assert.equal(posted.paymentMethod,'stripe');assert.equal(posted.journalReplayed,false);assert.equal(posted.driverClaimReplayed,false);
  assert.equal(posted.merchantPendingMinor,'2905');assert.equal(posted.driverPendingMinor,'3200');
  assert.equal(posted.withdrawable,false);assert.equal(posted.externalTransfersEnabled,false);
  assert.equal('delivered' in posted.notification&&posted.notification.delivered,true);
  assert.equal('delivered' in posted.analytics&&posted.analytics.delivered,true);
  const replay=await connectCompletedStripeTestDelivery(downstream,authority,first.orderId);
  assert.equal(replay.journalId,posted.journalId);assert.equal(replay.driverClaimId,posted.driverClaimId);
  assert.equal(replay.duplicateEvent,true);assert.equal(replay.journalReplayed,true);assert.equal(replay.driverClaimReplayed,true);
  const audit=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
  assert.equal(audit.matched,1);assert.equal(audit.needsReview,0);
  assert.equal(audit.entries[0]?.custodyState,'stripe_test_bank_unsettled');
  assert.equal(audit.stripeTestBankUnsettledMinor,'7645');assert.equal(audit.cashCustodyUnsettledMinor,'0');
  assert.equal(audit.entries[0]?.stripeChargeState,'unposted');assert.equal(audit.entries[0]?.stripePlatformAfterFeePostedMinor,null);
  assert.equal(audit.stripeGrossUnpostedMinor,'7645');assert.equal(audit.stripeGrossPostedMinor,'0');
  assert.equal(audit.stripeChargesUnposted,1);assert.equal(audit.stripeChargesPosted,0);
  assert.equal(audit.merchantHeldMinor,'2905');assert.equal(audit.driverHeldMinor,'3200');assert.equal(audit.platformHeldMinor,'1540');
  assert.equal(audit.availableMinor,'0');assert.equal(audit.withdrawalsAuthorized,false);
  const balanceAuth={authenticated:true,canInspectStripeTestBalance:true};
  await assert.rejects(inspectCompletedStripeTestBalance(downstream,provider.client,{authenticated:true},first.orderId),isError('M11_STRIPE_BALANCE_FORBIDDEN'));
  const pending=await inspectCompletedStripeTestBalance(downstream,provider.client,balanceAuth,first.orderId);
  assert.equal(pending.stripeBalanceStatus,'pending');assert.equal(pending.grossMinor,'7645');assert.equal(pending.processorFeeMinor,'400');assert.equal(pending.netMinor,'7245');
  assert.equal(pending.platformAfterProcessorFeeMinor,'1140');assert.equal(pending.fundingShortfallMinor,'0');
  provider.setBalance('available');
  const available=await inspectCompletedStripeTestBalance(downstream,provider.client,balanceAuth,first.orderId);
  assert.equal(available.stripeBalanceStatus,'available');assert.equal(available.bankReconciled,false);assert.equal(available.availableForWithdrawalMinor,'0');
  const payoutAuth={authenticated:true,canInspectStripeTestPayout:true};
  const payoutInput={payoutId:provider.payoutId,orderIds:[first.orderId]};
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,{authenticated:true},payoutInput),isError('M11_STRIPE_PAYOUT_FORBIDDEN'));
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,{...payoutInput,orderIds:[first.orderId,first.orderId]}),isError('M11_STRIPE_PAYOUT_SCOPE_INVALID'));
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput),isError('M11_STRIPE_PAYOUT_POSTINGS_REQUIRED'));
  const postingAuth={authenticated:true,canPostStripeTestCharge:true};
  await assert.rejects(postVerifiedStripeTestCharge(downstream,provider.client,{authenticated:true},first.orderId),isError('M11_STRIPE_CHARGE_POST_FORBIDDEN'));
  const fees=await Promise.all([postVerifiedStripeTestCharge(downstream,provider.client,postingAuth,first.orderId),postVerifiedStripeTestCharge(downstream,provider.client,postingAuth,first.orderId)]);
  assert.equal(fees.filter(x=>!x.replayed).length,1);assert.equal(fees[0]?.postingId,fees[1]?.postingId);
  assert.equal(fees[0]?.feeMinor,'400');assert.equal(fees[0]?.netMinor,'7245');assert.equal(fees[0]?.withdrawalsAuthorized,false);
  const postedAudit=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
  assert.equal(postedAudit.matched,1);assert.equal(postedAudit.stripeProcessorFeePostedMinor,'400');assert.equal(postedAudit.stripeNetReceivablePostedMinor,'7245');
  assert.equal(postedAudit.merchantHeldMinor,'2905');assert.equal(postedAudit.driverHeldMinor,'3200');
  assert.equal(postedAudit.entries[0]?.stripeChargeState,'posted');
  assert.equal(postedAudit.stripeGrossUnpostedMinor,'0');assert.equal(postedAudit.stripeGrossPostedMinor,'7645');
  assert.equal(postedAudit.stripeChargesUnposted,0);assert.equal(postedAudit.stripeChargesPosted,1);
  assert.equal(postedAudit.stripePlatformAfterFeePostedMinor,'1140');assert.equal(postedAudit.stripeFundingShortfallPostedMinor,'0');
  assert.equal(postedAudit.entries[0]?.stripePlatformAfterFeePostedMinor,'1140');
  assert.equal(postedAudit.entries[0]?.stripeFundingShortfallPostedMinor,'0');
  assert.equal(postedAudit.stripeTestBankUnsettledMinor,'7645');assert.equal(postedAudit.availableMinor,'0');
  assert.equal(postedAudit.withdrawalsAuthorized,false);assert.equal(postedAudit.externallyReconciled,false);
  const feeLedger=await financePool.query<{side:string;amount_minor:string}>('SELECT side,amount_minor::text FROM tala_finance_v2.stripe_test_charge_ledger WHERE order_id=$1',[first.orderId]);
  assert.equal(feeLedger.rowCount,3);assert.equal(feeLedger.rows.reduce((n,x)=>n+(x.side==='debit'?1n:-1n)*BigInt(x.amount_minor),0n),0n);
  const payout=await inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput);
  assert.equal(payout.cohortMatched,true);assert.equal(payout.payoutAmountMinor,'7245');assert.equal(payout.orders[0]?.postingId,fees[0]?.postingId);
  assert.equal(payout.bankReconciled,false);assert.equal(payout.financialWrites,false);assert.equal(payout.availableForWithdrawalMinor,'0');
  const recordAuth={authenticated:true,canRecordStripeTestPayout:true};
  await assert.rejects(recordVerifiedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput),isError('M11_STRIPE_PAYOUT_RECORD_FORBIDDEN'));
  const recorded=await Promise.all([recordVerifiedStripeTestPayout(downstream,provider.client,recordAuth,payoutInput),recordVerifiedStripeTestPayout(downstream,provider.client,recordAuth,payoutInput)]);
  assert.equal(recorded.filter(x=>!x.replayed).length,1);assert.equal(recorded[0]?.payoutAmountMinor,'7245');
  assert.equal(recorded[0]?.bankReconciled,false);assert.equal(recorded[0]?.availableForWithdrawalMinor,'0');
  const storedPayout=await financePool.query<{amount:string;members:number}>(
   'SELECT p.amount_minor::text AS amount,count(m.posting_id)::int AS members FROM tala_finance_v2.stripe_test_payout_evidence p JOIN tala_finance_v2.stripe_test_payout_members m ON m.payout_id=p.payout_id WHERE p.payout_id=$1 GROUP BY p.payout_id',[provider.payoutId]);
  assert.deepEqual(storedPayout.rows,[{amount:'7245',members:1}]);
  await assert.rejects(financePool.query('UPDATE tala_finance_v2.stripe_test_payout_evidence SET amount_minor=amount_minor WHERE payout_id=$1',[provider.payoutId]));
  await assert.rejects(financePool.query('DELETE FROM tala_finance_v2.stripe_test_payout_members WHERE payout_id=$1',[provider.payoutId]));
  await assert.rejects(financePool.query("INSERT INTO tala_finance_v2.stripe_test_payout_evidence(payout_id,payout_balance_transaction_id,amount_minor,arrival_date,item_count) VALUES('po_EmptyFixture1234','txn_EmptyFixture1234',7245,1796500000,1)"),/FINANCE_STRIPE_PAYOUT_COHORT_INVALID/);
  const otherPayout='po_'+randomBytes(14).toString('hex'),otherTxn='txn_'+randomBytes(14).toString('hex');
  const readOriginal=provider.client.retrieveAutomaticPayout;
  assert.ok(readOriginal);
  const otherClient={...provider.client,
   retrieveChargeBalance:provider.client.retrieveChargeBalance.bind(provider.client),
   retrieveAutomaticPayout:async()=>({...await readOriginal.call(provider.client,provider.payoutId),payoutId:otherPayout,payoutBalanceTransactionId:otherTxn})};
  await assert.rejects(recordVerifiedStripeTestPayout(downstream,otherClient,recordAuth,{...payoutInput,payoutId:otherPayout}),/FINANCE_STRIPE_PAYOUT_CONFLICT/);
  assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.stripe_test_payout_evidence WHERE payout_id=$1',[otherPayout])).rowCount,0);
  provider.setForeignPayoutCharge(true);
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput),isError('M11_STRIPE_PAYOUT_COHORT_MISMATCH'));
  await assert.rejects(recordVerifiedStripeTestPayout(downstream,provider.client,recordAuth,payoutInput),isError('M11_STRIPE_PAYOUT_COHORT_MISMATCH'));
  provider.setForeignPayoutCharge(false);
  provider.setBalance('pending');
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput),isError('M11_STRIPE_PAYOUT_POSTING_MISMATCH'));
  provider.setBalance('available',2000);
  await assert.rejects(inspectCompletedStripeTestPayout(downstream,provider.client,payoutAuth,payoutInput),isError('M11_STRIPE_PAYOUT_POSTING_MISMATCH'));
  const deficit=await inspectCompletedStripeTestBalance(downstream,provider.client,balanceAuth,first.orderId);
  assert.equal(deficit.platformAfterProcessorFeeMinor,'-460');assert.equal(deficit.fundingShortfallMinor,'460');assert.equal(deficit.financialWrites,false);
  await assert.rejects(postVerifiedStripeTestCharge(downstream,provider.client,postingAuth,first.orderId),/FINANCE_STRIPE_CHARGE_CONFLICT/);
  const afterConflict=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
  assert.equal(afterConflict.stripePlatformAfterFeePostedMinor,'1140');assert.equal(afterConflict.stripeProcessorFeePostedMinor,'400');
  const {paymentsPool:unusedPaymentPool,...withoutM8}=downstream;
  const noM8=await auditCompletedDeliveryFinance(withoutM8,auditAuth,[first.orderId]);
  assert.equal(noM8.entries[0]?.reason,'M8_PROOF_UNAVAILABLE');assert.equal(noM8.stripeTestBankUnsettledMinor,'0');
  assert.equal(noM8.entries[0]?.stripeChargeState,'unverified');assert.equal(noM8.entries[0]?.stripeGrossPostedMinor,null);
  assert.equal(noM8.stripeChargesPosted,0);assert.equal(noM8.stripeChargesUnposted,0);
  const facts=await analyticsPool.query<{completed:number;deliveries:number}>("SELECT (SELECT count(*)::int FROM tala_analytics_v2.order_outcomes WHERE order_id=$1 AND kind='order.completed') AS completed,(SELECT count(*)::int FROM tala_analytics_v2.delivery_facts WHERE order_id=$1) AS deliveries",[first.orderId]);
  assert.deepEqual(facts.rows[0],{completed:1,deliveries:1});
  const inbox=await readInbox(notificationPool,{recipientId:u.m4Id,app:'customer'});
  assert.equal(inbox.items.filter(x=>x.data.resourceId===first.orderId&&x.eventType==='order.delivered').length,1);
  const journal=await financePool.query<{snapshot:{totalMinor:string};lines:{side:string;amountMinor:string}[]}>("SELECT snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1",[first.orderId]);
  assert.equal(journal.rowCount,1);assert.equal(journal.rows[0]?.snapshot.totalMinor,'7645');
  const sum=(side:string)=>journal.rows[0]!.lines.filter(x=>x.side===side).reduce((a,x)=>a+BigInt(x.amountMinor),0n);
  assert.equal(sum('debit'),7645n);assert.equal(sum('credit'),7645n);

  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
 }finally{
  if(server?.listening){const http=server;await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));}
  if(previousGateway===undefined)delete process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED;
  else process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED=previousGateway;
  await Promise.all([locationsPool.end(),securityPool.end()]);
  if(previous===undefined)delete process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED;
  else process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED=previous;
  await Promise.all([f.close(),paymentsPool.end(),notificationPool.end(),analyticsPool.end(),financePool.end()]);
 }
});

test('RC25P cancellation restores confirmed M6 hold exactly once after M1 commit or M6 release failure',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),securityPool=new pg.Pool({connectionString:process.env.SECURITY_CI_URL??'',max:10});
 try{
  const config={...f.config,security:{pool:securityPool,keyring:{cancel01:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'cancel01'};
  for(const mode of ['pickup','delivery'] as const){
   const s=await setup(config,3,true),u=await customer(config),other=await customer(config);
   const checkout={sessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25p-'+id(),deliveryAddress:'Calle Prueba 400, Tala'};
   const create=()=>mode==='pickup'?createReservedLabPickup(config,checkout):createReservedLabDelivery(config,checkout);
   const reconcile=()=>mode==='pickup'?reconcileReservedLabIntent(config,checkout):reconcileReservedLabDelivery(config,checkout);
   const first=await create();
   const command={sessionToken:u.sessionToken,orderId:first.orderId,expectedVersion:1n,commandKey:id()};
   await assert.rejects(releaseCancelledCashHold(config.restaurantsPool,config.ordersPool,first.holdId,first.orderId),isError('M11_CANCEL_PROOF_REQUIRED'));
   await assert.rejects(cancelReservedLabCashOrder(config,{...command,sessionToken:other.sessionToken}),isError('M11_CANCEL_INTENT_NOT_FOUND'));
   assert.deepEqual(await physical(config,s),{m6:2,m1:2});
   await assert.rejects(cancelReservedLabCashOrder(config,{...command,labFaultAfter:'after_m1_cancel'}),isError('M11_TEST_INJECTED_CRASH'));
   assert.deepEqual(await physical(config,s),{m6:2,m1:3});
   await assert.rejects(create(),isError('M11_CANCELLED_CHECKOUT_REQUIRES_RECONCILIATION'));
   await assert.rejects(reconcile(),isError('M11_CANCELLED_CHECKOUT_REQUIRES_RECONCILIATION'));
   await assert.rejects(cancelReservedLabCashOrder(config,{...command,labFaultAfter:'after_m6_release'}),isError('M11_TEST_INJECTED_CRASH'));
   assert.deepEqual(await physical(config,s),{m6:3,m1:3});
   const done=await Promise.all([cancelReservedLabCashOrder(config,command),cancelReservedLabCashOrder(config,command)]);
   assert.ok(done.every(x=>x.status==='cancelled'&&x.replayed&&x.m6Replayed&&x.inventoryCompensated));
   assert.deepEqual(await physical(config,s),{m6:3,m1:3});
   assert.equal((await inspectM6StockHold(config.restaurantsPool,first.holdId))?.state,'released');
   const trace=await record(config,first.holdId);
   assert.equal(trace.state,'released');assert.equal(trace.orderId,first.orderId);
   assert.equal(trace.events.filter(x=>x==='inventory.released').length,1);
   assert.equal(trace.events.filter(x=>x==='inventory.confirmed').length,1);
   await assert.rejects(create(),isError('M11_INTENT_RELEASED'));
  }
 }finally{await Promise.all([f.close(),securityPool.end()]);}
});

test('RC25Q full signed Stripe TEST refund before preparation restores both inventories once',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 try{
  const config={...f.config,paymentsPool},s=await setup(config,3,true),u=await customer(config),provider=await offlineStripeTest();
  const input={m4SessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25q-'+id(),deliveryAddress:'Calle Prueba 500, Tala'};
  const first=await startStripeTestLabDelivery(config,provider.client,input);
  const pay=signedTestStripeWebhook(first.paymentId,provider.pi,provider.amount());
  await ingestM8StripeTestWebhook(paymentsPool,pay.secret,pay.raw,pay.signature);
  const auth={authenticated:true,canReconcileStripeTest:true};
  await reconcileStripeTestLabDelivery(config,auth,first.intentId);
  await assert.rejects(reconcileFullStripeTestCancellation(config,auth,first.intentId),isError('M11_STRIPE_FULL_REFUND_PROOF_REQUIRED'));
  const merchant=(await config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Refund Merchant TEST',$2,'merchant') RETURNING id",['refund-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
  await config.ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1,$2,true)',[s.restaurantId,merchant]);
  const refundAuth={authenticated:true,canRequestFullStripeTestCancellation:true};
  await assert.rejects(requestFullStripeTestCancellation(config,provider.client,{authenticated:true},first.intentId),isError('M11_STRIPE_REFUND_REQUEST_FORBIDDEN'));
  const sent=await requestFullStripeTestCancellation(config,provider.client,refundAuth,first.intentId);
  assert.equal(sent.fenced,true);assert.equal(sent.orderVersion,'3');
  await assert.rejects(advanceMerchantOrder(config.ordersPool,{orderId:first.orderId,actorId:merchant,target:'confirmed',expectedVersion:3n,commandKey:id()}),e=>e instanceof MerchantOrderError&&e.code==='REFUND_IN_PROGRESS');
  const repeated=await requestFullStripeTestCancellation(config,provider.client,refundAuth,first.intentId);
  assert.equal(repeated.refundId,sent.refundId);assert.equal(repeated.stripeRefundId,sent.stripeRefundId);assert.equal(repeated.replayed,true);
  const requested={id:sent.refundId};
  await assert.rejects(reconcileFullStripeTestCancellation(config,auth,first.intentId),isError('M11_STRIPE_FULL_REFUND_PROOF_REQUIRED'));
  await assert.rejects(reconcileStripeTestLabDelivery(config,auth,first.intentId),isError('M11_STRIPE_REFUND_RECONCILIATION_REQUIRED'));
  const raw=Buffer.from(JSON.stringify({id:'evt_'+randomBytes(13).toString('hex'),type:'refund.updated',livemode:false,
   data:{object:{id:sent.stripeRefundId,object:'refund',livemode:false,payment_intent:provider.pi,
    amount:provider.amount(),currency:'mxn',status:'succeeded',metadata:{m8_refund_id:requested.id}}}}));
  const ts=String(Math.floor(Date.now()/1000)),signature='t='+ts+',v1='+createHmac('sha256',pay.secret).update(ts).update('.').update(raw).digest('hex');
  await ingestM8StripeTestWebhook(paymentsPool,pay.secret,raw,signature);
  const result=await reconcileFullStripeTestCancellation(config,auth,first.intentId);
  assert.equal(result.paymentStatus,'refunded');assert.equal(result.replayed,false);
  assert.deepEqual(await physical(config,s),{m6:3,m1:3});
  const replay=await reconcileFullStripeTestCancellation(config,auth,first.intentId);
  assert.equal(replay.replayed,true);assert.equal(replay.m6Replayed,true);
  assert.deepEqual(await physical(config,s),{m6:3,m1:3});
  assert.equal((await inspectM6StockHold(config.restaurantsPool,first.intentId))?.state,'released');
  await assert.rejects(startStripeTestLabDelivery(config,provider.client,input),isError('M11_STRIPE_HOLD_UNAVAILABLE'));
 }finally{await Promise.all([f.close(),paymentsPool.end()]);}
});

test('RC25R kitchen/refund race: exactly one wins the M1 order lock',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 try{
  const config={...f.config,paymentsPool},s=await setup(config,3,true),u=await customer(config),provider=await offlineStripeTest();
  const first=await startStripeTestLabDelivery(config,provider.client,{m4SessionToken:u.sessionToken,cart:s.cart,idempotencyKey:'rc25r-race-'+id(),deliveryAddress:'Calle Prueba 600, Tala'});
  const pay=signedTestStripeWebhook(first.paymentId,provider.pi,provider.amount());
  await ingestM8StripeTestWebhook(paymentsPool,pay.secret,pay.raw,pay.signature);
  await reconcileStripeTestLabDelivery(config,{authenticated:true,canReconcileStripeTest:true},first.intentId);
  const merchant=(await config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Race Merchant TEST',$2,'merchant') RETURNING id",['race-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
  await config.ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1,$2,true)',[s.restaurantId,merchant]);
  const both=await Promise.allSettled([
   advanceMerchantOrder(config.ordersPool,{orderId:first.orderId,actorId:merchant,target:'confirmed',expectedVersion:2n,commandKey:id()}),
   requestFullStripeTestCancellation(config,provider.client,{authenticated:true,canRequestFullStripeTestCancellation:true},first.intentId)]);
  assert.equal(both.filter(x=>x.status==='fulfilled').length,1);
  const state=(await config.ordersPool.query<{status:string;version:string;fences:number}>("SELECT status,version::text,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.refund.requested.test') AS fences FROM tala_core_v2.orders WHERE id=$1",[first.orderId])).rows[0]!;
  const refunds=(await paymentsPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_payments_v2.refunds WHERE payment_id=$1',[first.paymentId])).rows[0]!.n;
  assert.equal(state.version,'3');
  if(both[0]?.status==='fulfilled'){assert.equal(state.status,'confirmed');assert.equal(state.fences,0);assert.equal(refunds,0);}
  else{assert.equal(state.status,'received');assert.equal(state.fences,1);assert.equal(refunds,1);}
  assert.deepEqual(await physical(config,s),{m6:2,m1:2});
 }finally{await Promise.all([f.close(),paymentsPool.end()]);}
});
