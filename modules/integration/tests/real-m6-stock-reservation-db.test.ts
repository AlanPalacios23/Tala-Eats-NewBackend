import {createHostedTestClient} from '../adapters/hosted-test-client-lab.js';
import {createTelegramHostedSessionLab} from '../adapters/telegram-hosted-session-lab.js';
import {reconcileHostedPaidLab,reconcileHostedExpiredLab} from '../adapters/hosted-paid-reconcile-lab.js';
import {readTelegramDriverRouteLab} from '../adapters/telegram-operator-lab.js';
import {runLogisticsRuntimeLab} from '../adapters/logistics-runtime-lab.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {IntegrationError} from '../src/events.js';
import {reserveM6BranchStock,confirmM6BranchStock,releaseM6BranchStock,
 inspectM6StockHold,type ReserveInput} from '../m6-extension/reservations.js';
import {createReservedLabPickup,reconcileReservedLabIntent}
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
import {createHmac,createHash} from 'node:crypto';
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
import {createM8StripeTestClient,ingestM8StripeTestWebhook}
 from '../adapters/m8-test-boundary.js';
import {startStripeTestLabPickup,reconcileStripeTestLabPickup}
 from '../adapters/stripe-test-checkout-lab.js';
import {hashPassword,issueSession}
 from '../../../src/modules/orders/lab-auth.ts';
import {OrderServiceError} from '../../../src/modules/orders/checkout.ts';
import {createLabM1StripeAwaitingPayment,commitVerifiedLabStripePayment,type StripeLabOrderInput} from '../m1-extension/stripe-test-orders.js';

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
async function setup(c:CatalogLabConfig,stock=4,foodName?:string,delivery=false,ownerId?:string){
 const actor={actorId:ownerId??id()};
 const store=await createStore(c.restaurantsPool,actor,{
  operationId:id(),slug:'m11-holds-'+id().slice(0,16),
  name:foodName?'Restaurante DEMO '+foodName:'Mercado de pruebas LAB6',kind:foodName?'restaurant':'greengrocer'});
 const branch=await createBranch(c.restaurantsPool,actor,{
  storeId:store.id,operationId:id(),name:'Tala Centro',
  address:'Laboratorio Sin Clientes 124, Tala',
  city:'tala',pickupEnabled:true,deliveryEnabled:delivery,...(delivery?{latitude:1,longitude:1}:{})});
 await setBranchHours(c.restaurantsPool,actor,{
  storeId:store.id,branchId:branch.id,expectedVersion:1,
  days:Array.from({length:7},(_,weekday)=>({
   weekday,closed:false,openMinute:0,closeMinute:1440}))});
 const product=await createProduct(c.restaurantsPool,actor,{
  storeId:store.id,operationId:id(),name:foodName??'Jitomate saladet',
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
  'VALUES($1::uuid,$3,3500,$2,true) RETURNING id',
  [restaurantId,stock,(foodName??'Jitomate saladet')+' — 500 g']);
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

test('dine-in extends existing stock holds with distinct fingerprints, concurrency and compensation; no order or payment created',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_STOCK_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,20,'Platillo mesa');
  const input:ReserveInput={holdId:id(),storeId:s.storeId,branchId:s.branchId,fulfillment:'dine_in',
   lines:[{variantId:s.variantId,quantity:15,expectedVersion:2,expectedPriceMinor:'3500',expectedName:'Platillo mesa — 500 g'}]};
  delete process.env.TALA_DINE_IN_STOCK_APPROVAL;
  await assert.rejects(reserveM6BranchStock(f.config.restaurantsPool,input),isError('DINE_IN_STOCK_DISABLED'));
  process.env.TALA_DINE_IN_STOCK_APPROVAL=flags.TALA_DINE_IN_STOCK_APPROVAL;
  const candidates=[input,{...input,holdId:id()}];
  const outcomes=await Promise.allSettled(candidates.map(x=>reserveM6BranchStock(f.config.restaurantsPool,x)));
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  const loser=outcomes.find(x=>x.status==='rejected');
  assert.ok(loser&&isError('M11_HOLD_OUT_OF_STOCK')(loser.reason));
  const winner=candidates[outcomes.findIndex(x=>x.status==='fulfilled')]!;
  assert.equal((await reserveM6BranchStock(f.config.restaurantsPool,winner)).replayed,true);
  await assert.rejects(reserveM6BranchStock(f.config.restaurantsPool,{...winner,fulfillment:'pickup'}),isError('M11_HOLD_IDEMPOTENCY_CONFLICT'));
  assert.deepEqual(await physical(f.config,s),{m6:5,m1:20});
  // No M1 order has been written; release the single provisional hold.
  await releaseM6BranchStock(f.config.restaurantsPool,winner.holdId);
  await releaseM6BranchStock(f.config.restaurantsPool,winner.holdId);
  assert.deepEqual(await physical(f.config,s),{m6:20,m1:20});
 }finally{
  for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await f.close();
 }
});

// RC1 coexistence stress: exercise actual PostgreSQL locks, not a fake cart.
test('RC1 shared restaurant stock withstands three rounds of 18 concurrent pickup/delivery/table holds and duplicate retries',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_STOCK_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,6,'RC1 inventario compartido',true);
  const modes=['pickup','delivery','dine_in'] as const;
  for(let round=0;round<3;round++){
   const inputs:ReserveInput[]=Array.from({length:18},(_,n)=>({holdId:id(),storeId:s.storeId,branchId:s.branchId,fulfillment:modes[(n+round)%3]!,lines:[{variantId:s.variantId,quantity:1,expectedVersion:2,expectedPriceMinor:'3500',expectedName:'RC1 inventario compartido — 500 g'}]}));
   const outcomes=await Promise.allSettled(inputs.map(x=>reserveM6BranchStock(f.config.restaurantsPool,x)));
   const winners=inputs.filter((_,n)=>outcomes[n]!.status==='fulfilled');
   assert.equal(winners.length,6);
   for(const x of outcomes)if(x.status==='rejected')assert.ok(isError('M11_HOLD_OUT_OF_STOCK')(x.reason),String(x.reason));
   assert.deepEqual(await physical(f.config,s),{m6:0,m1:6});
   const replays=await Promise.all(winners.flatMap(w=>[reserveM6BranchStock(f.config.restaurantsPool,w),reserveM6BranchStock(f.config.restaurantsPool,w)]));
   assert.equal(replays.length,12);assert.ok(replays.every(x=>x.replayed));
   for(const w of winners)await assert.rejects(reserveM6BranchStock(f.config.restaurantsPool,{...w,fulfillment:w.fulfillment==='pickup'?'dine_in':'pickup'}),isError('M11_HOLD_IDEMPOTENCY_CONFLICT'));
   await Promise.all(winners.flatMap(w=>[releaseM6BranchStock(f.config.restaurantsPool,w.holdId),releaseM6BranchStock(f.config.restaurantsPool,w.holdId)]));
   assert.deepEqual(await physical(f.config,s),{m6:6,m1:6});
   const events=await f.config.restaurantsPool.query<{hold_id:string;event_type:string;n:number}>("SELECT hold_id,event_type,count(*)::int AS n FROM tala_restaurants_v2.order_stock_hold_events WHERE hold_id=ANY($1::uuid[]) GROUP BY hold_id,event_type",[inputs.map(x=>x.holdId)]);
   assert.equal(events.rows.length,12);
   for(const w of winners)assert.deepEqual(events.rows.filter(x=>x.hold_id===w.holdId).map(x=>[x.event_type,x.n]).sort(),[['inventory.released',1],['inventory.reserved',1]]);
  }
  assert.equal((await f.config.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE restaurant_id=$1",[s.restaurantId])).rowCount,0);
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await f.close();}
});

// Independent M1 boundary: same account, repeated purchases in both services.
// These are intentionally pending local orders, not M11 or provider acceptance.
test('RC1 returning buyer alternates pickup and table then races shared M1 inventory without duplicate pending orders',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,6,'RC1 cliente recurrente'),buyer=await customer(f.config);
  const make=(mode:'pickup'|'dine_in'):StripeLabOrderInput=>({restaurantId:s.restaurantId,fulfillment:mode,idempotencyKey:id(),lines:[{productId:s.m1ProductId,name:'RC1 cliente recurrente — 500 g',quantity:1,unitMinor:'3500'}],...(mode==='dine_in'?{dineInContext:{storeId:s.storeId,branchId:s.branchId,tableId:id(),sessionId:id()},dineInVariantRefs:[{productId:s.m1ProductId,variantId:s.variantId}]}:{})});
  const first=make('pickup'),second=make('dine_in');
  const a=await createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,first);
  const b=await createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,second);
  assert.notEqual(a.orderId,b.orderId);assert.equal(a.totalMinor,'3745');assert.equal(b.totalMinor,'3745');
  assert.equal((await createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,first)).orderId,a.orderId);
  assert.equal((await createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,second)).orderId,b.orderId);
  await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,{...second,idempotencyKey:first.idempotencyKey}),isError('M11_STRIPE_ORDER_IDEMPOTENCY_CONFLICT'));
  const attempts=Array.from({length:12},(_,n)=>make(n%2===0?'pickup':'dine_in'));
  const outcomes=await Promise.allSettled(attempts.map(input=>createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input)));
  const winners=attempts.filter((_,n)=>outcomes[n]!.status==='fulfilled');
  assert.equal(winners.length,4);
  for(const x of outcomes)if(x.status==='rejected')assert.ok(isError('M11_M1_OFFER_CHANGED')(x.reason),String(x.reason));
  const replay=await Promise.all(winners.flatMap(input=>[createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input),createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input)]));assert.ok(replay.every(x=>x.replayed));
  const rows=(await f.config.ordersPool.query<{id:string;buyer_id:string;fulfillment:string;status:string;payment_status:string;total_minor:string;dine_in_session_id:string|null}>("SELECT id,buyer_id,fulfillment,status,payment_status,total_minor::text,dine_in_session_id FROM tala_core_v2.orders WHERE restaurant_id=$1",[s.restaurantId])).rows;
  assert.equal(rows.length,6);assert.equal(new Set(rows.map(x=>x.id)).size,6);assert.ok(rows.every(x=>x.buyer_id===buyer.buyerId&&x.status==='awaiting_payment'&&x.payment_status==='pending'&&x.total_minor==='3745'&&(x.fulfillment==='dine_in')===Boolean(x.dine_in_session_id)));
  assert.deepEqual(await physical(f.config,s),{m6:6,m1:0});
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await f.close();}
});

test('M1 native dine-in schema requires immutable table context and rejects cash or driver states',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,20,'Mesa schema'),buyer=await customer(f.config);
  const c=await f.config.ordersPool.connect();
  try{
   await c.query('BEGIN');
   const policy='dine-in-2026-12-v1-17pct-7pct-cap2500';
   const snapshot={fulfillment:'dine_in',policyVersion:policy,deliveryFeeMinor:'0',driverPayableMinor:'0',tipMinor:'0',totalMinor:'3745'};
   const params=[buyer.buyerId,s.restaurantId,policy,JSON.stringify(snapshot),id(),randomBytes(32).toString('hex'),s.storeId,s.branchId,id(),id()];
   const statement="INSERT INTO tala_core_v2.orders(buyer_id,restaurant_id,fulfillment,status,payment_method,payment_status,total_minor,pricing_policy_version,price_snapshot,idempotency_key,request_hash,dine_in_store_id,dine_in_branch_id,dine_in_table_id,dine_in_session_id) VALUES($1,$2,'dine_in','awaiting_payment','stripe','pending',3745,$3,$4::jsonb,$5,$6,$7,$8,$9,$10) RETURNING id";
   const rejects=async(sql:string,args:unknown[])=>{
    await c.query('SAVEPOINT invalid_dine_in');
    await assert.rejects(c.query(sql,args),(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code==='23514');
    await c.query('ROLLBACK TO SAVEPOINT invalid_dine_in');
    await c.query('RELEASE SAVEPOINT invalid_dine_in');
   };
   await rejects(statement,[...params.slice(0,9),null]);
   await rejects(statement.replace("'stripe'","'cash'"),params);
   await rejects(statement.replace("'awaiting_payment'","'assigned'"),params);
   await rejects(statement.replace("'awaiting_payment'","'ready'"),params);
   await rejects(statement,[...params.slice(0,3),JSON.stringify({...snapshot,deliveryFeeMinor:'1'}),...params.slice(4)]);
   const row=(await c.query<{id:string}>(statement,params)).rows[0]!;
   await rejects('UPDATE tala_core_v2.orders SET dine_in_session_id=$2 WHERE id=$1',[row.id,id()]);
   await rejects("UPDATE tala_core_v2.orders SET status='on_the_way' WHERE id=$1",[row.id]);
   await rejects("UPDATE tala_core_v2.orders SET status='ready' WHERE id=$1",[row.id]);
   // This is only a schema test: discard the order, never emit a payment or event.
  }finally{await c.query('ROLLBACK').catch(()=>{});c.release();}
  // Exercise the existing M1 pending writer itself. This is its internal
  // domain contract fixture, not evidence of M11 membership or checkout.
  const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY'};
  const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
  Object.assign(process.env,flags);
  try{
   const input:StripeLabOrderInput={restaurantId:s.restaurantId,fulfillment:'dine_in',idempotencyKey:id(),dineInContext:{storeId:s.storeId,branchId:s.branchId,tableId:id(),sessionId:id()},dineInVariantRefs:[{productId:s.m1ProductId,variantId:s.cart.lines[0]!.variantId}],lines:[{productId:s.m1ProductId,name:'Mesa schema — 500 g',quantity:10,unitMinor:'3500'}]};
   delete process.env.TALA_DINE_IN_M1_APPROVAL;
   await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input),isError('DINE_IN_M1_DISABLED'));
   process.env.TALA_DINE_IN_M1_APPROVAL=flags.TALA_DINE_IN_M1_APPROVAL;
   const {dineInContext: omittedContext,...withoutContext}=input;
   assert.ok(omittedContext);
   await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,withoutContext),isError('DINE_IN_M1_CONTEXT_INVALID'));
   const {dineInVariantRefs:omittedRefs,...withoutRefs}=input;
   assert.ok(omittedRefs);
   await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,withoutRefs),isError('DINE_IN_M1_VARIANT_REFS_REQUIRED'));
   assert.deepEqual(await physical(f.config,s),{m6:20,m1:20});
   const results=await Promise.all([createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input),createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input)]);
   assert.equal(results[0].orderId,results[1].orderId);
   assert.equal(results.filter(x=>!x.replayed).length,1);
   assert.equal(results[0].totalMinor,'37450');
   const stored=(await f.config.ordersPool.query<{fulfillment:string;status:string;payment_status:string;dine_in_session_id:string}>('SELECT fulfillment,status,payment_status,dine_in_session_id FROM tala_core_v2.orders WHERE id=$1',[results[0].orderId])).rows[0]!;
   assert.deepEqual(stored,{fulfillment:'dine_in',status:'awaiting_payment',payment_status:'pending',dine_in_session_id:input.dineInContext!.sessionId});
   await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,{...input,dineInContext:{...input.dineInContext!,sessionId:id()}}),isError('M11_STRIPE_ORDER_IDEMPOTENCY_CONFLICT'));
   await assert.rejects(commitVerifiedLabStripePayment(f.config.ordersPool,{orderId:results[0].orderId,paymentId:id(),amountCents:37450,source:'stripe_test_verified_in_m8_lab'}),isError('DINE_IN_PAYMENT_RECONCILIATION_DISABLED'));
   assert.deepEqual(await physical(f.config,s),{m6:20,m1:10});
  }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 }finally{await f.close();}
});

test('M1 configured table lines retain distinct options and exact totals without payment authorization',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY',TALA_DINE_IN_CONFIGURED_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_ORDER_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,20,'Mesa personalizada'),buyer=await customer(f.config);
  const variantId=s.cart.lines[0]!.variantId;
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'500'},{id:'roja',title:'Roja',extraMinor:'0'}]}];
  await f.config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[s.storeId,s.branchId,variantId,JSON.stringify(groups)]);
  const {readModifierGroups,schemaDigest,applyModifierGroup,priceModifiers}=await import('../../../src/modules/whatsapp/modifiers.ts');
  const c=await f.config.ordersPool.connect();
  let definitions;
  try{definitions=await readModifierGroups(c,{storeId:s.storeId,branchId:s.branchId,variantId});}finally{c.release();}
  const digest=schemaDigest(definitions);
  const lines=['verde','roja'].map(option=>{
   const state=applyModifierGroup(definitions,undefined,'salsa',[option]),price=priceModifiers(definitions,state);
   return {productId:s.m1ProductId,variantId,quantity:1,schemaDigest:digest,selections:state.selections,unitMinor:String(3500n+price.extraMinor),labels:price.labels};
  });
  const input:StripeLabOrderInput={restaurantId:s.restaurantId,fulfillment:'dine_in',idempotencyKey:id(),dineInContext:{storeId:s.storeId,branchId:s.branchId,tableId:id(),sessionId:id()},dineInVariantRefs:[{productId:s.m1ProductId,variantId}],lines:[{productId:s.m1ProductId,name:'Mesa personalizada — 500 g',quantity:2,unitMinor:'3500'}],dineInConfigured:{reviewId:id(),draftDigest:'a'.repeat(64),expectedTotalMinor:'8025',lines}};
  delete process.env.TALA_DINE_IN_CONFIGURED_M1_APPROVAL;
  await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input),isError('DINE_IN_CONFIGURED_M1_DISABLED'));
  process.env.TALA_DINE_IN_CONFIGURED_M1_APPROVAL=flags.TALA_DINE_IN_CONFIGURED_M1_APPROVAL;
  await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,{...input,dineInConfigured:{...input.dineInConfigured!,lines:[{...lines[0]!,unitMinor:'1'},lines[1]!]}}),isError('DINE_IN_CONFIGURED_M1_PRICE_CHANGED'));
  await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,{...input,dineInConfigured:{...input.dineInConfigured!,lines:[lines[0]!]}}),isError('DINE_IN_CONFIGURED_M1_QUANTITY_MISMATCH'));
  await assert.rejects(createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,{...input,dineInConfigured:{...input.dineInConfigured!,expectedTotalMinor:'8024'}}),isError('DINE_IN_CONFIGURED_M1_PRICE_CHANGED'));
  assert.deepEqual(await physical(f.config,s),{m6:20,m1:20});
  const results=await Promise.all([createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input),createLabM1StripeAwaitingPayment(f.config.ordersPool,buyer.buyerId,input)]);
  assert.equal(results.filter(x=>!x.replayed).length,1);assert.equal(results[0].orderId,results[1].orderId);assert.equal(results[0].totalMinor,'8025');
  assert.deepEqual(await physical(f.config,s),{m6:20,m1:18});
  const orderId=results[0].orderId;
  const row=(await f.config.ordersPool.query<{price_snapshot:{lines:{productId:string;unitMinor:string;quantity:number;configurationId:string;modifierLabels:string[]}[];dineInConfiguredReview:{reviewId:string;draftDigest:string}};payment_status:string}>('SELECT price_snapshot,payment_status FROM tala_core_v2.orders WHERE id=$1',[orderId])).rows[0]!;
  assert.equal(row.payment_status,'pending');assert.equal(row.price_snapshot.dineInConfiguredReview.reviewId,input.dineInConfigured!.reviewId);
  assert.equal(row.price_snapshot.lines.length,2);assert.equal(new Set(row.price_snapshot.lines.map(l=>l.configurationId)).size,2);
  assert.deepEqual(row.price_snapshot.lines.map(l=>l.unitMinor).sort(),['3500','4000']);
  const {assertStoredM1OrderLines}=await import('../src/stored-order-lines.js');
  await assertStoredM1OrderLines(f.config.ordersPool,orderId,row.price_snapshot);
  const {requireApprovedDineInSnapshot}=await import('../src/policy-v3.js');
  assert.throws(()=>requireApprovedDineInSnapshot(row.price_snapshot,'8025'),isError('M11_PRICING_POLICY_MISMATCH'));
  await assert.rejects(commitVerifiedLabStripePayment(f.config.ordersPool,{orderId,paymentId:id(),amountCents:8025,source:'stripe_test_verified_in_m8_lab',dineInContext:input.dineInContext!}),isError('DINE_IN_CONFIGURED_SETTLEMENT_DISABLED'));
 }finally{
  for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await f.close();
 }
});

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

async function merchantM1(c:CatalogLabConfig,store:Setup,ownerEmail?:string){
 const actor=id(),email=ownerEmail??('lab7-merchant.'+id()+'@example.test');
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

import {linkTelegramOperatorLab,revokeTelegramOperatorLab,readTelegramOperatorOrderLab,advanceTelegramMerchantLab,listTelegramOperatorOrdersLab} from '../adapters/telegram-operator-lab.js';
test('Telegram LAB: linked independent merchant may advance only verified Stripe TEST orders',{skip:!enabled,timeout:150000},async()=>{
 const f=fixture();
 const paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:12});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,3),foreign=await setup(f.config,3),buyer=await customer(f.config);
  const merchant=await merchantM1(f.config,s),other=await merchantM1(f.config,foreign),gateway=await offlineStripeTest();
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...f.config,paymentsPool,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321'])};
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:merchant.sessionToken};
  const outsider={initData:signed(987654321),sessionToken:other.sessionToken};
  const first=await startStripeTestLabPickup(config,gateway.client,{m4SessionToken:buyer.sessionToken,cart:s.cart,idempotencyKey:'telegram-lab-'+id()});
  const action={...proof,orderId:first.orderId,target:'confirmed' as const,expectedVersion:'2',commandKey:'telegram-merchant-'+id()};
  await assert.rejects(readTelegramOperatorOrderLab(config,action),/LINK_DENIED/);
  await assert.rejects(linkTelegramOperatorLab(config,{...proof,initData:'invalid'}));
  assert.equal((await linkTelegramOperatorLab(config,proof)).role,'merchant');
  await linkTelegramOperatorLab(config,outsider);
  await assert.rejects(linkTelegramOperatorLab(config,{...proof,sessionToken:other.sessionToken}),/LINK_DENIED/);
  await assert.rejects(readTelegramOperatorOrderLab(config,{...outsider,orderId:first.orderId}));
  assert.deepEqual((await listTelegramOperatorOrdersLab(config,proof)).orders,[]);
  await assert.rejects(readTelegramOperatorOrderLab(config,action),/VERIFIED_TEST_PAYMENT_REQUIRED/);
  await assert.rejects(advanceTelegramMerchantLab(config,action),/VERIFIED_TEST_PAYMENT_REQUIRED/);
  const signedEvent=signedTestStripeWebhook(first.paymentId,gateway.pi,gateway.amount());
  await ingestM8StripeTestWebhook(paymentsPool,signedEvent.secret,signedEvent.raw,signedEvent.signature);
  await reconcileStripeTestLabPickup(config,{authenticated:true,canReconcileStripeTest:true},first.intentId);
  assert.equal((await readTelegramOperatorOrderLab(config,action)).status,'received');
  assert.deepEqual((await listTelegramOperatorOrdersLab(config,proof)).orders,[{orderId:first.orderId,status:'received',version:'2'}]);
  assert.deepEqual((await listTelegramOperatorOrdersLab(config,outsider)).orders,[]);
  const confirmed=await advanceTelegramMerchantLab(config,action);
  assert.equal(confirmed.status,'confirmed');
  assert.equal((await advanceTelegramMerchantLab(config,action)).replayed,true);
  const preparing=await advanceTelegramMerchantLab(config,{...action,target:'preparing',expectedVersion:confirmed.version,commandKey:'telegram-merchant-'+id()});
  const ready=await advanceTelegramMerchantLab(config,{...action,target:'ready',expectedVersion:preparing.version,commandKey:'telegram-merchant-'+id()});
  assert.equal(ready.status,'ready');
  assert.equal(ready.commercialReady,false);
  assert.deepEqual((await listTelegramOperatorOrdersLab(config,proof)).orders,[{orderId:first.orderId,status:'ready',version:ready.version}]);
  await revokeTelegramOperatorLab(config,proof);
  await assert.rejects(listTelegramOperatorOrdersLab(config,proof),/LINK_DENIED/);
  await assert.rejects(readTelegramOperatorOrderLab(config,action),/LINK_DENIED/);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await Promise.all([f.close(),paymentsPool.end()]);
 }
});

import {readTelegramDriverPresenceLab,changeTelegramDriverPresenceLab} from '../adapters/telegram-operator-lab.js';
test('Telegram LAB: independent approved driver presence, replay, role denial and no dispatch heartbeat',{skip:!enabled,timeout:90000},async()=>{
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const driver=async(approved:boolean)=>{
   const account=id();
   await f.config.ordersPool.query("INSERT INTO tala_core_v2.accounts(id,email,display_name,password_hash,role) VALUES($1::uuid,$2,'Telegram LAB driver',$3,'driver')",[account,'driver.'+id()+'@example.test',await hashPassword(password)]);
   await f.config.ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1::uuid,$2)',[account,approved]);
   return {account,session:await issueSession(f.config.ordersPool,account)};
  };
  const a=await driver(true),b=await driver(true),unapproved=await driver(false);
  const store=await setup(f.config,2),merchant=await merchantM1(f.config,store);
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...f.config,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','111111111','222222222'])};
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:a.session};
  const other={initData:signed(987654321),sessionToken:b.session};
  const merchantProof={initData:signed(222222222),sessionToken:merchant.sessionToken};
  await assert.rejects(readTelegramDriverPresenceLab(config,proof),/LINK_DENIED/);
  await assert.rejects(linkTelegramOperatorLab(config,{initData:signed(111111111),sessionToken:unapproved.session}),/ROLE_DENIED/);
  assert.equal((await linkTelegramOperatorLab(config,proof)).role,'driver');
  await linkTelegramOperatorLab(config,other);
  await linkTelegramOperatorLab(config,merchantProof);
  await assert.rejects(readTelegramDriverPresenceLab(config,merchantProof),/DRIVER_ROLE_REQUIRED/);
  await assert.rejects(readTelegramDriverPresenceLab(config,{...proof,sessionToken:b.session}),/LINK_DENIED/);
  const initial=await readTelegramDriverPresenceLab(config,proof);
  assert.equal(initial.online,false);
  assert.equal(initial.dispatchEnabled,false);
  const action={...proof,online:true,expectedVersion:initial.presenceVersion,commandKey:'telegram-driver-'+id()};
  const changed=await changeTelegramDriverPresenceLab(config,action);
  assert.equal(changed.online,true);assert.equal(changed.dispatchEnabled,false);
  assert.equal((await changeTelegramDriverPresenceLab(config,action)).replayed,true);
  assert.equal((await readTelegramDriverPresenceLab(config,other)).online,false);
  await assert.rejects(changeTelegramDriverPresenceLab(config,{...action,online:false}),/IDEMPOTENCY_CONFLICT/);
  await assert.rejects(changeTelegramDriverPresenceLab(config,{...action,commandKey:'telegram-driver-'+id()}),/PRESENCE_VERSION_CONFLICT/);
  const row=(await f.config.ordersPool.query<{dispatch_heartbeat_at:Date|null}>('SELECT dispatch_heartbeat_at FROM tala_core_v2.driver_profiles WHERE account_id=$1::uuid',[a.account])).rows[0];
  assert.equal(row?.dispatch_heartbeat_at,null);
  await changeTelegramDriverPresenceLab(config,{...action,online:false,expectedVersion:changed.presenceVersion,commandKey:'telegram-driver-'+id()});
  assert.equal((await readTelegramDriverPresenceLab(config,proof)).online,false);
  await revokeTelegramOperatorLab(config,proof);
  await assert.rejects(readTelegramDriverPresenceLab(config,proof),/LINK_DENIED/);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await f.close();
 }
});

import {linkTelegramCustomerLab} from '../adapters/telegram-identity-lab.js';
import {readTelegramBuyerReceiptLab,issueTelegramDigitalPickupPinLab} from '../adapters/telegram-tracking-lab.js';
import {finishTelegramDigitalPickupLab} from '../adapters/telegram-operator-lab.js';
test('Telegram LAB: prepaid pickup PIN closes one owned Stripe TEST order without cash or settlement',{skip:!enabled,timeout:150000},async()=>{
 const f=fixture();
 const paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:12});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,3),buyer=await customer(f.config),other=await customer(f.config),merchant=await merchantM1(f.config,s),gateway=await offlineStripeTest();
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...f.config,paymentsPool,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','111111111'])};
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const customerProof={initData:signed(123456789),sessionToken:buyer.sessionToken};
  const otherProof={initData:signed(111111111),sessionToken:other.sessionToken};
  const merchantProof={initData:signed(987654321),sessionToken:merchant.sessionToken};
  await linkTelegramCustomerLab(config,customerProof);await linkTelegramCustomerLab(config,otherProof);await linkTelegramOperatorLab(config,merchantProof);
  const order=await startStripeTestLabPickup(config,gateway.client,{m4SessionToken:buyer.sessionToken,cart:s.cart,idempotencyKey:'telegram-pickup-'+id()});
  const owned={...customerProof,orderId:order.orderId};
  await assert.rejects(issueTelegramDigitalPickupPinLab(config,owned),/VERIFIED_TEST_PAYMENT_REQUIRED/);
  const receipt=await readTelegramBuyerReceiptLab(config,owned);
  assert.equal(receipt.paymentStatus,'pending');
  await assert.rejects(readTelegramBuyerReceiptLab(config,{...otherProof,orderId:order.orderId}));
  const signedEvent=signedTestStripeWebhook(order.paymentId,gateway.pi,gateway.amount());
  await ingestM8StripeTestWebhook(paymentsPool,signedEvent.secret,signedEvent.raw,signedEvent.signature);
  await reconcileStripeTestLabPickup(config,{authenticated:true,canReconcileStripeTest:true},order.intentId);
  await assert.rejects(issueTelegramDigitalPickupPinLab(config,owned),/DIGITAL_HANDOFF_NOT_READY/);
  let version='2';
  for(const target of ['confirmed','preparing','ready'] as const){
   const next=await advanceTelegramMerchantLab(config,{...merchantProof,orderId:order.orderId,target,expectedVersion:version,commandKey:'telegram-pickup-'+id()});version=next.version;
  }
  await assert.rejects(issueTelegramDigitalPickupPinLab(config,{...otherProof,orderId:order.orderId}));
  const proof=await issueTelegramDigitalPickupPinLab(config,owned);
  const wrong=proof.pin==='11111111'?'22222222':'11111111';
  const command={...merchantProof,orderId:order.orderId,expectedVersion:version,commandKey:'telegram-finish-'+id()};
  await assert.rejects(finishTelegramDigitalPickupLab(config,{...command,pin:wrong}),/PIN_INVALID/);
  const count=await f.config.ordersPool.query<{failures:number}>('SELECT failures FROM tala_core_v2.digital_pickup_pins WHERE order_id=$1::uuid',[order.orderId]);
  assert.equal(count.rows[0]?.failures,1);
  for(let i=0;i<4;i++)await assert.rejects(finishTelegramDigitalPickupLab(config,{...command,pin:wrong}),/PIN_INVALID/);
  await assert.rejects(finishTelegramDigitalPickupLab(config,{...command,pin:proof.pin}),/PIN_ATTEMPTS_EXCEEDED/);
  const rotated=await issueTelegramDigitalPickupPinLab(config,owned);
  const rotatedWrong=rotated.pin==='11111111'?'22222222':'11111111';
  const done=await finishTelegramDigitalPickupLab(config,{...command,pin:rotated.pin});
  assert.equal(done.status,'delivered');assert.equal(done.settlementPerformed,false);
  assert.equal((await finishTelegramDigitalPickupLab(config,{...command,pin:rotated.pin})).replayed,true);
  await assert.rejects(finishTelegramDigitalPickupLab(config,{...command,pin:rotatedWrong}),/IDEMPOTENCY_CONFLICT/);
  await assert.rejects(issueTelegramDigitalPickupPinLab(config,owned),/DIGITAL_HANDOFF_NOT_READY/);
  const final=await readTelegramBuyerReceiptLab(config,owned);
  assert.equal(final.status,'delivered');assert.equal(final.paymentStatus,'paid');
  assert.equal((await f.config.ordersPool.query('SELECT 1 FROM tala_core_v2.order_handoffs WHERE order_id=$1::uuid',[order.orderId])).rowCount,0);
  assert.equal((await f.config.ordersPool.query("SELECT 1 FROM tala_core_v2.outbox WHERE aggregate_id=$1::uuid AND event_type='order.digital_pickup.delivered.test'",[order.orderId])).rowCount,1);
  assert.deepEqual((await listTelegramOperatorOrdersLab(config,merchantProof)).orders,[]);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await Promise.all([f.close(),paymentsPool.end()]);
 }
});

import {reserveHostedStripeTestLabPickup} from '../adapters/stripe-test-checkout-lab.js';
import {prepareTelegramCheckoutPlanLab} from '../adapters/telegram-checkout-plan-lab.js';
import {reserveHostedCheckoutMethodLab} from '../m8-extension/hosted-method-lab.js';
import {createM8TestPayment,issueM8TestIntent} from '../adapters/m8-test-boundary.js';
test('Telegram LAB: exclusive hosted checkout preparation reuses M6/M1/M8 without remote payment',{skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:12});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const s=await setup(f.config,3),buyer=await customer(f.config),gateway=await offlineStripeTest(),botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...f.config,paymentsPool,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789']),returnOrigin:'https://example.test'};
  const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123456789})};
  const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
  const proof={initData:new URLSearchParams({...data,hash}).toString(),sessionToken:buyer.sessionToken};
  await linkTelegramCustomerLab(config,proof);
  const input={m4SessionToken:buyer.sessionToken,cart:s.cart,idempotencyKey:'telegram-hosted-'+id()};
  const prepared=await reserveHostedStripeTestLabPickup(config,input);
  assert.equal(prepared.executable,false);assert.equal(prepared.orderStatus,'awaiting_payment');assert.equal(prepared.method,'hosted_checkout');
  assert.deepEqual(await physical(f.config,s),{m6:2,m1:2});
  const retry=await reserveHostedStripeTestLabPickup(config,input);
  assert.equal(retry.paymentId,prepared.paymentId);assert.equal(retry.orderId,prepared.orderId);
  const plan=await prepareTelegramCheckoutPlanLab(config,{...proof,orderId:prepared.orderId,paymentId:prepared.paymentId});
  assert.equal(plan.executable,false);
  assert.equal(new URLSearchParams(plan.request.body).get('payment_method_types[0]'),'card');
  assert.equal(new URLSearchParams(plan.request.body).get('metadata[m8_payment_id]'),prepared.paymentId);
  await assert.rejects(startStripeTestLabPickup(config,gateway.client,input),/M8_HOSTED_RECONCILIATION_DISABLED/);
  assert.equal(gateway.stats().creates,0);
  await assert.rejects(paymentsPool.query("UPDATE tala_payments_v2.payments SET state='succeeded',version=version+1 WHERE id=$1::uuid",[prepared.paymentId]),/M8_HOSTED_RECONCILIATION_DISABLED/);
  const hold=await inspectM6StockHold(f.config.restaurantsPool,prepared.intentId);assert.equal(hold?.state,'reserved');
  await f.config.restaurantsPool.query("UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=clock_timestamp()-interval '1 second' WHERE hold_id=$1::uuid",[prepared.intentId]);
  await assert.rejects(prepareTelegramCheckoutPlanLab(config,{...proof,orderId:prepared.orderId,paymentId:prepared.paymentId}),/HOSTED_HOLD_EXPIRED/);
  await assert.rejects(reserveHostedStripeTestLabPickup(config,input),/HOSTED_HOLD_EXPIRED/);
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([f.close(),paymentsPool.end()]);}
});
test('M8 LAB: competing hosted and independent PI operations cannot both win',{skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:8});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const actor={actorId:id(),canCreatePayments:true},orderId=id(),gateway=await offlineStripeTest();
  const p=await createM8TestPayment(pool,actor,{operationId:id(),orderRef:orderId,customerRef:actor.actorId,amountCents:3500,currency:'MXN'});
  const outcomes=await Promise.allSettled([reserveHostedCheckoutMethodLab(pool,{paymentId:p.id,orderId,customerId:actor.actorId,totalMinor:'3500'}),issueM8TestIntent(pool,gateway.client,actor,p.id)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  const row=(await pool.query<{method:string}>('SELECT method FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1::uuid',[p.id])).rows[0];
  assert.equal(gateway.stats().creates,row?.method==='hosted_checkout'?0:1);
  await assert.rejects(pool.query('DELETE FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1::uuid',[p.id]));
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool.end();}
});

import {openTelegramCatalogLab} from '../adapters/telegram-catalog-runtime.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
test('Telegram acceptance: natural conversation to verified prepaid pickup, receipt and financial balance',{skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:12});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const name='Tacos demo '+id().slice(0,8),s=await setup(f.config,5,name),buyer=await customer(f.config),merchant=await merchantM1(f.config,s),gateway=await offlineStripeTest();
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...f.config,paymentsPool,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321'])};
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const cp={initData:signed(123456789),sessionToken:buyer.sessionToken},mp={initData:signed(987654321),sessionToken:merchant.sessionToken};
  await linkTelegramCustomerLab(config,cp);await linkTelegramOperatorLab(config,mp);
  const catalog=await openTelegramCatalogLab({...process.env,TALA_TELEGRAM_CATALOG_APPROVAL:'I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY',TALA_TELEGRAM_QUOTE_APPROVAL:'I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY',TELEGRAM_CATALOG_DB_URL:urls.restaurants,TELEGRAM_ORDERS_QUOTE_DB_URL:urls.orders,TELEGRAM_INTEGRATION_QUOTE_DB_URL:urls.integration});
  try{
   type Session={catalogCart?:unknown;catalogReview?:{id:string;status:string;totalMinor:string}};
   const runtimeUrl=new URL('../../../src/modules/telegram/respond.mjs',import.meta.url).href;
   const cartUrl=new URL('../../../src/modules/telegram/catalog-cart.mjs',import.meta.url).href;
   const {respondToPilot}=await import(runtimeUrl) as {respondToPilot:(text:string,s:Session,options:{port:typeof catalog.port})=>Promise<{text:string}>};
   const {linkedPickupCart}=await import(cartUrl) as {linkedPickupCart:(lines:unknown)=>LinkedPickupCart};
   const session:Session={};
   const say=(t:string)=>respondToPilot(t,session,{port:catalog.port});
   assert.match((await say('Hola, tengo hambre')).text,/tacos/);
   assert.match((await say('busca '+name)).text,new RegExp(name));
   assert.match((await say('quiero dos del primero')).text,/Agregué 2/);
   assert.match((await say('Sí, ¿cuánto llevo?')).text,/Total para recoger: \$74\.90/);
   assert.match((await say('sí, confirmo')).text,/confirmada por \$74\.90/);
   assert.equal(session.catalogReview?.status,'confirmed');assert.equal(session.catalogReview?.totalMinor,'7490');
   // Explicit host-only handoff; current bot does NOT expose payment execution.
   const key='telegram-acceptance-'+session.catalogReview!.id;
   const input={m4SessionToken:buyer.sessionToken,cart:linkedPickupCart(session.catalogCart),idempotencyKey:key};
   const order=await startStripeTestLabPickup(config,gateway.client,input);
   assert.equal(order.orderStatus,'awaiting_payment');assert.equal(gateway.amount(),7490);
   assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
   assert.deepEqual((await listTelegramOperatorOrdersLab(config,mp)).orders,[]);
   const webhook=signedTestStripeWebhook(order.paymentId,gateway.pi,gateway.amount());
   await ingestM8StripeTestWebhook(paymentsPool,webhook.secret,webhook.raw,webhook.signature);
   await reconcileStripeTestLabPickup(config,{authenticated:true,canReconcileStripeTest:true},order.intentId);
   let version='2';
   for(const target of ['confirmed','preparing','ready'] as const){
    const result=await advanceTelegramMerchantLab(config,{...mp,orderId:order.orderId,target,expectedVersion:version,commandKey:'telegram-acceptance-'+id()});version=result.version;
   }
   const owned={...cp,orderId:order.orderId};
   const pin=await issueTelegramDigitalPickupPinLab(config,owned);
   await finishTelegramDigitalPickupLab(config,{...mp,orderId:order.orderId,expectedVersion:version,commandKey:'telegram-acceptance-'+id(),pin:pin.pin});
   const receipt=await readTelegramBuyerReceiptLab(config,owned);
   assert.equal(receipt.status,'delivered');assert.equal(receipt.paymentStatus,'paid');assert.equal(receipt.itemsMinor,'7000');assert.equal(receipt.serviceFeeMinor,'490');assert.equal(receipt.totalMinor,'7490');
   const row=(await f.config.ordersPool.query<{price_snapshot:unknown}>('SELECT price_snapshot FROM tala_core_v2.orders WHERE id=$1::uuid',[order.orderId])).rows[0]!;
   const money=requireApprovedV4Snapshot(row.price_snapshot,'pickup',receipt.totalMinor);
   assert.equal(money.merchantCommissionMinor,'1190');assert.equal(money.merchantPayableMinor,'5810');assert.equal(money.platformGrossMinor,'1680');
   assert.equal(BigInt(money.merchantPayableMinor)+BigInt(money.platformGrossMinor),BigInt(money.totalMinor));
   assert.equal(gateway.stats().creates,1);assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
   console.log('TELEGRAM_ACCEPTANCE_SAFE_RESULT='+JSON.stringify({itemsMinor:receipt.itemsMinor,serviceMinor:receipt.serviceFeeMinor,totalMinor:receipt.totalMinor,merchantMinor:money.merchantPayableMinor,commissionMinor:money.merchantCommissionMinor,platformGrossMinor:money.platformGrossMinor,status:receipt.status,payment:receipt.paymentStatus,providerCallsOffline:gateway.stats().creates,stockRemaining:3,settlementPerformed:false,remoteProvider:false,hostOnlyPaymentHandoff:true}));
  }finally{await catalog.close();}
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([f.close(),paymentsPool.end()]);}
});

import {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {createZone,updateZone} from '../../locations/src/zones.js';
import {saveTelegramDeliveryPlaceLab,listTelegramDeliveryPlacesLab,deleteTelegramDeliveryPlaceLab,previewTelegramDeliveryLab,confirmTelegramDeliveryEstimateLab} from '../adapters/telegram-delivery-estimate-lab.js';
import {previewTelegramCanonicalDeliveryLab} from '../adapters/telegram-delivery-estimate-lab.js';
import {simulateTelegramCanonicalDeliveryPaymentLab} from '../adapters/telegram-offline-payment-lab.js';
test('Telegram LAB: owned encrypted destination, coverage, delivery quote, tip and revalidation',{skip:!enabled,timeout:180000},async()=>{
 assert.ok(process.env.LOCATIONS_CI_URL?.includes('/tala_locations_v2_test'),'M7 database required for delivery acceptance');
 const f=fixture(),locationsPool=new pg.Pool({connectionString:process.env.LOCATIONS_CI_URL,max:8}),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL,max:8});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TALA_TELEGRAM_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_DELIVERY_QUOTE_ONLY',TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_CANONICAL_DELIVERY_ONLY',TALA_DISTANCE_TARIFF_APPROVAL:'I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY',TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 type StatePort={commit:(id:number,updateId:number,session:unknown,opts?:{withdrawal:boolean})=>Promise<boolean>;close:()=>Promise<void>};
 let state:StatePort|undefined;
 try{
  const s=await setup(f.config,5,'Tacos entrega DEMO '+id().slice(0,8),true),buyer=await customer(f.config),other=await customer(f.config);
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']);
  const config={...f.config,locationsPool,paymentsPool,botToken,allowed,subjectKey:randomBytes(32),reviewKey:randomBytes(32),cipher:new PrivateLocationCipher(randomBytes(32)),tariff:{version:'demo-v1',baseMinor:2000,perKmMinor:500,maxMeters:5000},syntheticRoute:async()=>({source:'synthetic_lab' as const,distanceMeters:3000})};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed}) as StatePort;
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  await state.commit(123456789,1,{onboarding:consent});await state.commit(987654321,2,{onboarding:consent});
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const cp={initData:signed(123456789),sessionToken:buyer.sessionToken},op={initData:signed(987654321),sessionToken:other.sessionToken};
  await linkTelegramCustomerLab(config,cp);await linkTelegramCustomerLab(config,op);
  const admin={actorId:id(),canManageZones:true},zone=await createZone(locationsPool,admin,{operationId:id(),slug:'telegram-'+id(),name:'Zona ficticia',city:'tala',center:{latitude:1,longitude:1},radiusMeters:5000});
  await updateZone(locationsPool,admin,{zoneId:zone.id,expectedVersion:1,status:'active'});
  const data={label:'DEMO Casa',addressLine:'Destino ficticio A',city:'tala',point:{latitude:1.01,longitude:1.01},postalCode:null,reference:''};
  const place=await saveTelegramDeliveryPlaceLab(config,{...cp,operationId:id(),data,isDefault:true});
  const places=await listTelegramDeliveryPlacesLab(config,cp);
  assert.equal(places[0]?.id,place.id);assert.doesNotMatch(JSON.stringify(places),/latitude|longitude|Destino ficticio/);
  assert.deepEqual(await listTelegramDeliveryPlacesLab(config,op),[]);
  const encrypted=(await locationsPool.query<{ciphertext:Buffer}>('SELECT ciphertext FROM tala_locations_v2.saved_places WHERE id=$1::uuid',[place.id])).rows[0]!;
  assert.doesNotMatch(encrypted.ciphertext.toString('utf8'),/Destino ficticio/);
  const input={...cp,placeId:place.id,cart:s.cart,tipMinor:'1000'};
  await assert.rejects(previewTelegramDeliveryLab(config,{...input,...op}),/PLACE_NOT_AVAILABLE/);
  const q=await previewTelegramDeliveryLab(config,input);
  assert.equal(q.totals.itemsMinor,'3500');assert.equal(q.totals.serviceFeeMinor,'245');assert.equal(q.totals.deliveryFeeMinor,'3500');assert.equal(q.totals.driverPayableMinor,'4500');assert.equal(q.totals.totalMinor,'8245');
  assert.equal(q.paymentAuthorized,false);assert.equal(q.stockReserved,false);
  assert.equal((await confirmTelegramDeliveryEstimateLab(config,{...input,review:q.review})).estimateConfirmed,true);
  await assert.rejects(confirmTelegramDeliveryEstimateLab(config,{...input,tipMinor:'0',review:q.review}),/REVIEW_CHANGED/);
  await assert.rejects(confirmTelegramDeliveryEstimateLab(config,{...input,review:{...q.review,signature:'0'.repeat(64)}}),/REVIEW_INVALID/);
  const remote=await saveTelegramDeliveryPlaceLab(config,{...cp,operationId:id(),data:{...data,label:'DEMO Fuera',point:{latitude:5,longitude:5}}});
  await assert.rejects(previewTelegramDeliveryLab(config,{...input,placeId:remote.id}),/OUTSIDE_COVERAGE/);
  // Exercise the native Food port against the same real, encrypted M7 fixture,
  // M4 role, M6 offer and M1 mirror. No Telegram DEMO purchase executor involved.
  const {createNativeFoodDeliveryPreviewLab}=await import('../adapters/telegram-native-food-delivery-preview-lab.js');
  let nativeMeters=3000;
  const nativeConfig={...f.config,locationsPool,locationCipher:config.cipher,reviewKey:randomBytes(32),
   deliveryTariff:{tariff:{version:'distance-lab-native-v1',baseMinor:2000,perKmMinor:500,maxMeters:5000},syntheticRoute:async()=>({source:'synthetic_lab' as const,distanceMeters:nativeMeters})}};
  const native=createNativeFoodDeliveryPreviewLab(nativeConfig);
  const nativeInput={placeId:place.id,placeVersion:places[0]!.version,cart:s.cart};
  const owned=await native.places(buyer.sessionToken);
  assert.ok(owned.some(x=>x.id===place.id));
  assert.doesNotMatch(JSON.stringify(owned),/latitude|longitude|Destino ficticio/);
  assert.deepEqual(await native.places(other.sessionToken),[]);
  await assert.rejects(native.quote(other.sessionToken,nativeInput),/PLACE_CHANGED/);
  await assert.rejects(native.quote(buyer.sessionToken,{...nativeInput,placeVersion:nativeInput.placeVersion+1}),/PLACE_CHANGED/);
  const nativeQuote=await native.quote(buyer.sessionToken,nativeInput);
  assert.equal(nativeQuote.source,'native_distance_lab_tariff');
  assert.equal(nativeQuote.tariffVersion,'distance-lab-native-v1');
  assert.equal(nativeQuote.pricing?.distanceMeters,3000);
  assert.equal(nativeQuote.quote.deliveryFeeMinor,'3500');
  assert.equal(nativeQuote.quote.driverPayableMinor,'3500');
  assert.equal(nativeQuote.quote.totalMinor,'7245');
  assert.equal(nativeQuote.orderCreated,false);assert.equal(nativeQuote.paymentAuthorized,false);assert.equal(nativeQuote.stockReserved,false);
  assert.equal((await native.confirm(buyer.sessionToken,nativeInput,nativeQuote.review)).estimateConfirmed,true);
  const checkoutPlanFlags={TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHECKOUT_PLAN_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
  const priorPlan=Object.fromEntries(Object.keys(checkoutPlanFlags).map(k=>[k,process.env[k]]));
  try{
   delete process.env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHECKOUT_PLAN_APPROVAL;
   await assert.rejects(native.prepareCheckout(buyer.sessionToken,nativeInput,nativeQuote.review,'7245'),/CHECKOUT_PLAN_DISABLED/);
   Object.assign(process.env,checkoutPlanFlags);
   const couponFlags={TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_NATIVE_DELIVERY_COUPON_HOLD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_HOLD_ONLY',TALA_NATIVE_DELIVERY_COUPON_BIND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_BIND_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY'};
   const couponPrior=Object.fromEntries(Object.keys(couponFlags).map(k=>[k,process.env[k]]));
   try{
    delete process.env.TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL;
    const discounted={...nativeInput,couponCode:'LAB10'};
    await assert.rejects(native.quote(buyer.sessionToken,discounted),/COUPON_DISABLED/);
    Object.assign(process.env,couponFlags);
    const owner=id(),draftId=id(),proposal={code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'};
    await f.config.integrationPool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,s.storeId,owner]);
    await f.config.integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify(proposal)]);
    const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
    const rule=await createCreceCouponReservationLab(f.config.integrationPool).registerRule({storeId:s.storeId,draftId,revision:1});
    const discountedQuote=await native.quote(buyer.sessionToken,discounted);
    assert.equal(discountedQuote.coupon?.ruleId,rule.ruleId);
    assert.equal(discountedQuote.coupon?.discountMinor,'350');
    assert.equal(discountedQuote.coupon?.customerTotalMinor,'6895');
    assert.equal(discountedQuote.quote.driverPayableMinor,'3500');
    assert.equal((await native.confirm(buyer.sessionToken,discounted,discountedQuote.review)).coupon?.customerTotalMinor,'6895');
    await assert.rejects(native.confirm(buyer.sessionToken,nativeInput,discountedQuote.review),/REVIEW_CHANGED/);
    await assert.rejects(native.confirm(other.sessionToken,discounted,discountedQuote.review),/PLACE_CHANGED/);
    await assert.rejects(native.prepareCheckout(buyer.sessionToken,discounted,discountedQuote.review,'6895'),/COUPON_CHECKOUT_NOT_CONNECTED/);
    assert.equal((await f.config.integrationPool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId])).rowCount,0);
    const {createNativeCustomDeliveryEvidenceLab}=await import('../adapters/native-custom-delivery-evidence-lab.js');
    const evidence=createNativeCustomDeliveryEvidenceLab(nativeConfig);
    const saved=await evidence.record(buyer.sessionToken,discounted,discountedQuote.review,'6895');
    assert.equal(saved.snapshot.expectedTotalMinor,'6895');
    assert.equal((await evidence.record(buyer.sessionToken,discounted,discountedQuote.review,'6895')).operationId,saved.operationId);
    await assert.rejects(evidence.reserveCoupon(other.sessionToken,saved.operationId),/COUPON_EVIDENCE_REQUIRED/);
    const hold=await evidence.reserveCoupon(buyer.sessionToken,saved.operationId);
    const retry=await evidence.reserveCoupon(buyer.sessionToken,saved.operationId);
    assert.equal(hold.holdId,retry.holdId);assert.equal(retry.replayed,true);
    assert.equal(hold.reviewedTotalMinor,'6895');assert.equal(hold.paymentConfirmed,false);
    assert.equal((await f.config.integrationPool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId])).rowCount,1);
    assert.equal((await f.config.integrationPool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1',[hold.holdId])).rowCount,0);
    // The shared ledger must accept delivery evidence with a real FK and
    // keep rejecting nonexistent pickup evidence. Roll back this schema-only
    // fixture; no executable checkout or persistent application is created.
    const schemaDb=await f.config.integrationPool.connect();
    try{
     await schemaDb.query('BEGIN');
     const intentId=id(),p=saved.snapshot;
     if(!('coupon' in p))throw Error('missing coupon evidence');
     const r=p.coupon,application={holdId:hold.holdId,ruleId:r.ruleId,revision:r.revision,code:r.code,percentBps:r.percentBps,discountMinor:r.discountMinor,originalTotalMinor:r.originalTotalMinor,customerTotalMinor:r.customerTotalMinor,platformNetMinor:r.platformNetMinor};
     const custom={evidenceId:saved.operationId,storeId:p.cart.storeId,branchId:p.cart.branchId,lines:p.customization.lines.map(x=>({productId:x.productId,variantId:x.variantId,baseUnitMinor:x.baseUnitMinor,unitMinor:x.unitMinor,schemaDigest:x.schemaDigest,selections:x.selections.map(s=>({groupId:s.groupId,optionIds:[...s.optionIds]})),labels:[...x.labels]})),coupon:application};
     const canonicalPricing={source:p.pricing.source,tariffVersion:p.pricing.tariffVersion,distanceMeters:p.pricing.distanceMeters,deliveryFeeMinor:p.pricing.deliveryFeeMinor,driverBaseMinor:p.pricing.driverBaseMinor,...(p.pricing.tipMinor?{tipMinor:p.pricing.tipMinor}:{})};
     const hash=createHash('sha256').update(JSON.stringify({storeId:p.cart.storeId,branchId:p.cart.branchId,lines:p.cart.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.expectedVariantVersion})).sort((a,b)=>a.variantId.localeCompare(b.variantId)),paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:'Destino ficticio A',deliveryPricing:canonicalPricing,customization:custom,customHosted:true})).digest('hex');
     await schemaDb.query("INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,'started')",[intentId,buyer.m4Id,buyer.buyerId,'native-food-delivery-'+saved.operationId,hash,s.storeId,s.branchId]);
     await schemaDb.query('INSERT INTO tala_integration_v2.covered_delivery_place_refs(intent_id,place_id,place_version) VALUES($1,$2,$3)',[intentId,p.placeId,p.placeVersion]);
     const values=[hold.holdId,saved.operationId,intentId,rule.ruleId,buyer.m4Id,'7245','350','6895','490'];
     const insert='INSERT INTO tala_integration_v2.crece_coupon_lab_applications(hold_id,evidence_id,intent_id,rule_id,actor_id,original_total_minor,discount_minor,customer_total_minor,platform_net_minor';
     await schemaDb.query('SAVEPOINT missing_pickup');
     await assert.rejects(schemaDb.query(insert+') VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',values),(e:unknown)=>(e as {code?:string}).code==='23503');
     await schemaDb.query('ROLLBACK TO SAVEPOINT missing_pickup');
     await schemaDb.query('SAVEPOINT mismatched_delivery');
     await assert.rejects(schemaDb.query(insert+',delivery_evidence_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[...values,id()]),(e:unknown)=>['23503','23514'].includes((e as {code:string}).code));
     await schemaDb.query('ROLLBACK TO SAVEPOINT mismatched_delivery');
     const {bindNativeDeliveryCouponInTransactionLab}=await import('../adapters/native-custom-delivery-evidence-lab.js');
     const args={intentId,operationId:saved.operationId,actorId:buyer.m4Id,buyerId:buyer.buyerId,holdId:hold.holdId,deliveryAddress:'Destino ficticio A'};
     await assert.rejects(bindNativeDeliveryCouponInTransactionLab(schemaDb,{...args,actorId:other.m4Id}),/COUPON_BIND_SCOPE/);
     await assert.rejects(bindNativeDeliveryCouponInTransactionLab(schemaDb,{...args,deliveryAddress:'Destino ficticio B'}),/COUPON_BIND_SCOPE/);
     await assert.rejects(bindNativeDeliveryCouponInTransactionLab(schemaDb,{...args,holdId:id()}),/COUPON_BIND_SCOPE/);
     const bound=await bindNativeDeliveryCouponInTransactionLab(schemaDb,args);
     assert.deepEqual(bound.application,application);assert.equal(bound.replayed,false);
     assert.equal((await bindNativeDeliveryCouponInTransactionLab(schemaDb,args)).replayed,true);
     assert.equal((await schemaDb.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[intentId])).rows[0]?.n,1);
     const linked=(await schemaDb.query('SELECT evidence_id,pickup_evidence_id,delivery_evidence_id FROM tala_integration_v2.crece_coupon_lab_applications WHERE hold_id=$1',[hold.holdId])).rows[0];
     assert.deepEqual(linked,{evidence_id:saved.operationId,pickup_evidence_id:null,delivery_evidence_id:saved.operationId});
     // Real M6 hold + reconstructed pending M1 snapshot, no M1 or M8 writes.
     const {verifyBoundNativeCustomDeliveryLab}=await import('../adapters/native-custom-delivery-evidence-lab.js');
     const {buildCouponOrderSnapshot}=await import('../src/crece-coupon-order-policy.js');
     const proofKey='TALA_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_APPROVAL',oldProof=process.env[proofKey];
     try{
      await reserveM6BranchStock(f.config.restaurantsPool,{holdId:intentId,storeId:s.storeId,branchId:s.branchId,fulfillment:'delivery',lines:[{variantId:s.variantId,quantity:1,expectedVersion:p.cart.lines[0]!.expectedVariantVersion,expectedPriceMinor:'3500',expectedName:discountedQuote.lines[0]!.name}]});
      const stock=await inspectM6StockHold(f.config.restaurantsPool,intentId);
      if(!stock)throw Error('missing stock proof');
      const l=p.customization.lines[0]!;
      const frozen={...p.quote,currency:'MXN',fulfillment:'delivery',customizationEvidenceId:saved.operationId,deliveryPricing:p.pricing,lines:[{productId:l.productId,name:stock.lines[0]!.name,quantity:1,unitMinor:l.unitMinor,baseUnitMinor:l.baseUnitMinor,extraUnitMinor:String(BigInt(l.unitMinor)-BigInt(l.baseUnitMinor)),modifierSchemaDigest:l.schemaDigest,modifierSelections:l.selections,modifierLabels:l.labels}]};
      const order={id:id(),buyer_id:buyer.buyerId,restaurant_id:s.restaurantId,total_minor:'6895',price_snapshot:buildCouponOrderSnapshot(frozen,application,'delivery'),delivery_address:'Destino ficticio A'};
      const intent={intent_id:intentId,idempotency_key:'native-food-delivery-'+saved.operationId,m4_customer_id:buyer.m4Id,m1_buyer_id:buyer.buyerId,store_id:s.storeId,branch_id:s.branchId,request_hash:hash};
      delete process.env[proofKey];
      await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,order,stock,true),/BOUND_MISMATCH/);
      process.env[proofKey]='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_ONLY';
      await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,order,stock),/BOUND_MISMATCH/);
      assert.deepEqual((await verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,order,stock,true)).custom.coupon,application);
      const nonissuanceKey='TALA_NATIVE_DELIVERY_COUPON_NONISSUANCE_APPROVAL',oldNonissuance=process.env[nonissuanceKey];
      try{
       delete process.env[nonissuanceKey];
       await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,{...order,status:'awaiting_payment'},stock,'nonissuance'),/BOUND_MISMATCH/);
       process.env[nonissuanceKey]='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_NONISSUANCE_ONLY';
       assert.deepEqual((await verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,{...order,status:'awaiting_payment'},stock,'nonissuance')).custom.coupon,application);
       await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,{...order,status:'received'},stock,'nonissuance'),/BOUND_MISMATCH/);
       await schemaDb.query('SAVEPOINT coupon_release_proof');
       try{
        await schemaDb.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2)',[hold.holdId,intentId]);
        await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,{...order,status:'awaiting_payment'},stock,'nonissuance'),/BOUND_MISMATCH/);
       }finally{await schemaDb.query('ROLLBACK TO SAVEPOINT coupon_release_proof');}
      }finally{if(oldNonissuance===undefined)delete process.env[nonissuanceKey];else process.env[nonissuanceKey]=oldNonissuance;}
      await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,{...intent,request_hash:'0'.repeat(64)},order,stock,true),/BOUND_MISMATCH/);
      await assert.rejects(verifyBoundNativeCustomDeliveryLab(schemaDb,f.config.restaurantsPool,intent,{...order,price_snapshot:{...order.price_snapshot,driverPayableMinor:'3499'}},stock,true));
     }finally{
      if(oldProof===undefined)delete process.env[proofKey];else process.env[proofKey]=oldProof;
      await releaseM6BranchStock(f.config.restaurantsPool,intentId);
     }
    }finally{await schemaDb.query('ROLLBACK').catch(()=>{});schemaDb.release();}
    await createCreceCouponReservationLab(f.config.integrationPool).release({storeId:s.storeId,ruleId:rule.ruleId,holdId:hold.holdId,operationId:id()});
    await assert.rejects(evidence.reserveCoupon(buyer.sessionToken,saved.operationId),/COUPON_HOLD_UNAVAILABLE/);
    // Historical synthetic fixture: expired, bound discount, no M1/M8 writes.
    const expiryFlags={TALA_NATIVE_DELIVERY_COUPON_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PREORDER_EXPIRY_ONLY',TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY',TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'};
    const oldExpiry=Object.fromEntries(Object.keys(expiryFlags).map(k=>[k,process.env[k]]));
    try{
     Object.assign(process.env,expiryFlags);
     const pool=f.config.integrationPool,op=id(),intentId=id(),holdId=id(),p=saved.snapshot;
     if(!('coupon' in p))throw Error('missing coupon evidence');
     const r=p.coupon,snapshot={...p,operationId:op,customization:{...p.customization,evidenceId:op}};
     const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v!==null&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
     const digest=createHash('sha256').update(JSON.stringify(stable(snapshot))).digest('hex');
     const application={holdId,ruleId:r.ruleId,revision:r.revision,code:r.code,percentBps:r.percentBps,discountMinor:r.discountMinor,originalTotalMinor:r.originalTotalMinor,customerTotalMinor:r.customerTotalMinor,platformNetMinor:r.platformNetMinor};
     const hash=createHash('sha256').update(JSON.stringify({storeId:p.cart.storeId,branchId:p.cart.branchId,lines:[...p.cart.lines].sort((a,b)=>a.variantId.localeCompare(b.variantId)),paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:'Destino ficticio A',deliveryPricing:p.pricing,customization:{...snapshot.customization,coupon:application},customHosted:true})).digest('hex');
     await pool.query("INSERT INTO tala_integration_v2.native_food_custom_delivery_evidence(operation_id,m4_customer_id,m1_buyer_id,fingerprint,snapshot_digest,snapshot,reviewed_until,recorded_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,clock_timestamp()-interval '1 minute',clock_timestamp()-interval '6 minutes')",[op,buyer.m4Id,buyer.buyerId,createHash('sha256').update(op).digest('hex'),digest,JSON.stringify(snapshot)]);
     await pool.query("INSERT INTO tala_integration_v2.crece_coupon_lab_holds(id,rule_id,checkout_ref,operation_id,created_at,expires_at) VALUES($1,$2,$3,$3,clock_timestamp()-interval '6 minutes',clock_timestamp()+interval '8 minutes')",[holdId,r.ruleId,op]);
     await pool.query("INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,'started',clock_timestamp()-interval '6 minutes',clock_timestamp()-interval '6 minutes')",[intentId,buyer.m4Id,buyer.buyerId,'native-food-delivery-'+op,hash,s.storeId,s.branchId]);
     await pool.query('INSERT INTO tala_integration_v2.covered_delivery_place_refs(intent_id,place_id,place_version) VALUES($1,$2,$3)',[intentId,p.placeId,p.placeVersion]);
     await pool.query('INSERT INTO tala_integration_v2.crece_coupon_lab_applications(hold_id,evidence_id,delivery_evidence_id,intent_id,rule_id,actor_id,original_total_minor,discount_minor,customer_total_minor,platform_net_minor) VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$9)',[holdId,op,intentId,r.ruleId,buyer.m4Id,r.originalTotalMinor,r.discountMinor,r.customerTotalMinor,r.platformNetMinor]);
     const {expireUncommittedNativeFoodDeliveryLab}=await import('../adapters/stripe-test-checkout-lab.js');
     const cfg={...f.config,paymentsPool},host={authenticated:true,canCancelNativeDeliveryUnissued:true};
     delete process.env.TALA_NATIVE_DELIVERY_COUPON_PREORDER_EXPIRY_APPROVAL;
     await assert.rejects(expireUncommittedNativeFoodDeliveryLab(cfg,host,intentId),/COUPON_EXPIRY_DISABLED/);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[holdId])).rowCount,0);
     Object.assign(process.env,expiryFlags);
     assert.equal((await expireUncommittedNativeFoodDeliveryLab(cfg,host,intentId)).state,'expired');
     assert.equal((await expireUncommittedNativeFoodDeliveryLab(cfg,host,intentId)).replayed,true);
     assert.equal((await pool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[holdId])).rows[0]?.operation_id,intentId);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[holdId])).rowCount,0);
     assert.deepEqual(await physical(f.config,s),{m6:5,m1:5});
    }finally{for(const [k,v] of Object.entries(oldExpiry)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    await f.config.integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,2,$4)',[draftId,id(),owner,JSON.stringify({...proposal,percentBps:2000})]);
    await assert.rejects(native.confirm(buyer.sessionToken,discounted,discountedQuote.review),/COUPON_UNAVAILABLE/);
   }finally{for(const [k,v] of Object.entries(couponPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   const plan=await native.prepareCheckout(buyer.sessionToken,nativeInput,nativeQuote.review,'7245');
   assert.equal(plan.fulfillment,'delivery');assert.equal(plan.method,'hosted_checkout');
   assert.deepEqual(plan.expectedDistance,{tariffVersion:'distance-lab-native-v1',distanceMeters:3000});
   assert.equal(plan.expectedTotalMinor,'7245');assert.equal(plan.executable,false);assert.equal(plan.orderCreated,false);assert.equal(plan.stockReserved,false);assert.equal(plan.paymentConfirmed,false);
   assert.deepEqual(await native.prepareCheckout(buyer.sessionToken,nativeInput,nativeQuote.review,'7245'),plan);
   const fresh=await native.quote(buyer.sessionToken,nativeInput);
   assert.equal((await native.prepareCheckout(buyer.sessionToken,nativeInput,fresh.review,'7245')).operationId,plan.operationId);
   await assert.rejects(native.prepareCheckout(other.sessionToken,nativeInput,nativeQuote.review,'7245'),/PLACE_CHANGED/);
   await assert.rejects(native.prepareCheckout(buyer.sessionToken,nativeInput,nativeQuote.review,'7244'),/REVIEW_CHANGED/);
   await assert.rejects(native.prepareCheckout(buyer.sessionToken,nativeInput,{...nativeQuote.review,signature:'0'.repeat(64)},'7245'),/REVIEW_INVALID/);
   nativeMeters=4000;
   await assert.rejects(native.prepareCheckout(buyer.sessionToken,nativeInput,nativeQuote.review,'7245'),/REVIEW_CHANGED/);
   nativeMeters=3000;
   const fixed=createNativeFoodDeliveryPreviewLab({...nativeConfig,deliveryTariff:undefined} as unknown as Parameters<typeof createNativeFoodDeliveryPreviewLab>[0]);
   const fixedQuote=await fixed.quote(buyer.sessionToken,nativeInput);
   await assert.rejects(fixed.prepareCheckout(buyer.sessionToken,nativeInput,fixedQuote.review,fixedQuote.quote.totalMinor!),/CHECKOUT_SCOPE/);
   assert.deepEqual(await physical(f.config,s),{m6:5,m1:5});
   assert.equal((await f.config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rowCount,0);
  }finally{nativeMeters=3000;for(const [k,v] of Object.entries(priorPlan)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  await assert.rejects(native.confirm(other.sessionToken,nativeInput,nativeQuote.review),/PLACE_CHANGED/);
  await assert.rejects(native.confirm(buyer.sessionToken,nativeInput,{...nativeQuote.review,signature:'0'.repeat(64)}),/REVIEW_INVALID/);
  const outside=owned.find(x=>x.id===remote.id)!;
  assert.ok(outside);
  await assert.rejects(native.quote(buyer.sessionToken,{...nativeInput,placeId:outside.id,placeVersion:outside.version}),/OUTSIDE_COVERAGE/);
  nativeMeters=4000;
  await assert.rejects(native.confirm(buyer.sessionToken,nativeInput,nativeQuote.review),/REVIEW_CHANGED/);
  nativeMeters=6000;
  await assert.rejects(native.quote(buyer.sessionToken,nativeInput),/QUOTE_UNAVAILABLE/);
  nativeMeters=3000;
  const nextTariff=createNativeFoodDeliveryPreviewLab({...nativeConfig,deliveryTariff:{...nativeConfig.deliveryTariff,tariff:{...nativeConfig.deliveryTariff.tariff,version:'distance-lab-native-v2'}}});
  await assert.rejects(nextTariff.confirm(buyer.sessionToken,nativeInput,nativeQuote.review),/REVIEW_CHANGED/);
  // The actual Kali host runs tsx and loads the immutable M7 geodesic implementation.
  const {nativeFoodDistanceConfig}=await import(new URL('../adapters/telegram-native-food-distance-config.mjs',import.meta.url).href);
  const actualTariff=nativeFoodDistanceConfig({...process.env,TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY',TELEGRAM_NATIVE_FOOD_TARIFF_VERSION:'distance-lab-native-geodesic',TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR:'2000',TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR:'500',TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'5000'});
  const actual=createNativeFoodDeliveryPreviewLab({...nativeConfig,deliveryTariff:actualTariff});
  const actualQuote=await actual.quote(buyer.sessionToken,nativeInput);
  assert.equal(actualQuote.tariffVersion,'distance-lab-native-geodesic');
  assert.ok(actualQuote.pricing&&actualQuote.pricing.distanceMeters>=1570&&actualQuote.pricing.distanceMeters<=1574);
  assert.equal(actualQuote.quote.deliveryFeeMinor,String(2000+Math.ceil(actualQuote.pricing!.distanceMeters*500/1000)));
  assert.equal((await actual.confirm(buyer.sessionToken,nativeInput,actualQuote.review)).estimateConfirmed,true);
  // Reuse the private route adapter contract with a deterministic LAB route.
  const roadEnv={...process.env,TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY',TELEGRAM_NATIVE_FOOD_TARIFF_VERSION:'distance-lab-road-v1',TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR:'2000',TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR:'500',TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'5000',TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL:'I_APPROVE_ISOLATED_LOCAL_ROAD_TARIFF_ONLY',TALA_OSRM_ROUTE_APPROVAL:'I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TELEGRAM_NATIVE_FOOD_ROAD_OSRM_PORT:'15555'};
  let roadMeters=3200,roadDown=false;
  const roadConfig=nativeFoodDistanceConfig(roadEnv,async()=>{throw Error('FORBIDDEN_FALLBACK');},async()=>async()=>{if(roadDown)throw Error('ROAD_UNAVAILABLE');return {source:'osrm_local_lab',distanceMeters:roadMeters,commercialReady:false,trafficVerified:false};});
  const roadPreview=createNativeFoodDeliveryPreviewLab({...nativeConfig,deliveryTariff:roadConfig});
  const roadQuote=await roadPreview.quote(buyer.sessionToken,nativeInput);
  assert.equal(roadQuote.tariffVersion,'distance-lab-road-v1');assert.equal(roadQuote.pricing?.distanceMeters,3200);assert.equal(roadQuote.quote.deliveryFeeMinor,'3600');assert.equal(roadQuote.quote.totalMinor,'7345');
  assert.equal((await roadPreview.confirm(buyer.sessionToken,nativeInput,roadQuote.review)).estimateConfirmed,true);
  roadMeters=3300;
  await assert.rejects(roadPreview.confirm(buyer.sessionToken,nativeInput,roadQuote.review),/REVIEW_CHANGED/);
  roadDown=true;await assert.rejects(roadPreview.quote(buyer.sessionToken,nativeInput),/ROAD_UNAVAILABLE/);
  assert.deepEqual(await physical(f.config,s),{m6:5,m1:5});
  assert.deepEqual(await physical(f.config,s),{m6:5,m1:5});
  // Separate custom delivery plan: do not open a payment until the frozen
  // modifier evidence is supported by every reservation/terminal path.
  const customized=await setup(f.config,3,'Entrega personalizada DEMO '+id().slice(0,8),true);
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await f.config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[customized.storeId,customized.branchId,customized.variantId,JSON.stringify(groups)]);
  const {schemaDigest:customSchemaDigest}=await import('../../../src/modules/whatsapp/modifiers.ts');
  const customInput={...nativeInput,cart:customized.cart,tipMinor:'1000',choices:[{variantId:customized.variantId,schemaDigest:customSchemaDigest(groups),selections:[{groupId:'salsa',optionIds:['especial']}]}]};
  const customPlanFlags={...checkoutPlanFlags,TALA_NATIVE_FOOD_DELIVERY_TIP_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_TIP_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY'};
  const customPrior=Object.fromEntries(Object.keys(customPlanFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,customPlanFlags);
  try{
   const reviewed=await native.quote(buyer.sessionToken,customInput);
   assert.equal(reviewed.quote.itemsMinor,'4000');assert.equal(reviewed.quote.totalMinor,'8780');assert.equal(reviewed.quote.driverPayableMinor,'4500');
   delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL;
   await assert.rejects(native.prepareCustomizedCheckout(buyer.sessionToken,customInput,reviewed.review,'8780'),/PLAN_DISABLED/);
   Object.assign(process.env,customPlanFlags);
   await assert.rejects(native.prepareCheckout(buyer.sessionToken,customInput,reviewed.review,'8780'),/CHECKOUT_SCOPE/);
   const prepared=await native.prepareCustomizedCheckout(buyer.sessionToken,customInput,reviewed.review,'8780');
   assert.equal(prepared.customization.evidenceId,prepared.operationId);assert.equal(prepared.expectedTotalMinor,'8780');assert.equal(prepared.executable,false);assert.equal(prepared.orderCreated,false);assert.equal(prepared.stockReserved,false);assert.equal(prepared.providerSessionCreated,false);assert.equal(prepared.paymentConfirmed,false);
   assert.deepEqual(prepared.customization.lines,[{productId:customized.m1ProductId,variantId:customized.variantId,baseUnitMinor:'3500',unitMinor:'4000',schemaDigest:customInput.choices[0]!.schemaDigest,selections:customInput.choices[0]!.selections,labels:['Salsa: Especial']}]);
   assert.equal(prepared.pricing.tipMinor,'1000');
   assert.deepEqual(await native.prepareCustomizedCheckout(buyer.sessionToken,customInput,reviewed.review,'8780'),prepared);
   const fresh=await native.quote(buyer.sessionToken,customInput);
   assert.equal((await native.prepareCustomizedCheckout(buyer.sessionToken,customInput,fresh.review,'8780')).operationId,prepared.operationId);
   await assert.rejects(native.prepareCustomizedCheckout(other.sessionToken,customInput,reviewed.review,'8780'),/PLACE_CHANGED/);
   await assert.rejects(native.prepareCustomizedCheckout(buyer.sessionToken,customInput,reviewed.review,'8779'),/REVIEW_CHANGED/);
   await assert.rejects(native.prepareCustomizedCheckout(buyer.sessionToken,{...customInput,tipMinor:'1001'},reviewed.review,'8780'),/REVIEW_CHANGED/);
   await assert.rejects(native.prepareCustomizedCheckout(buyer.sessionToken,{...customInput,choices:[{...customInput.choices[0]!,selections:[{groupId:'salsa',optionIds:['verde']}]}]},reviewed.review,'8780'),/REVIEW_CHANGED/);
   const {createNativeCustomDeliveryEvidenceLab}=await import('../adapters/native-custom-delivery-evidence-lab.js');
   const evidence=createNativeCustomDeliveryEvidenceLab(nativeConfig);
   delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
   await assert.rejects(evidence.record(buyer.sessionToken,customInput,reviewed.review,'8780'),/EVIDENCE_DISABLED/);
   Object.assign(process.env,customPlanFlags);
   const saved=await Promise.all([evidence.record(buyer.sessionToken,customInput,reviewed.review,'8780'),evidence.record(buyer.sessionToken,customInput,reviewed.review,'8780')]);
   assert.equal(saved.filter(x=>!x.replayed).length,1);assert.equal(saved[0]!.operationId,prepared.operationId);
   assert.deepEqual(saved[0]!.snapshot.customization,prepared.customization);
   assert.equal(saved[0]!.snapshot.expectedTotalMinor,'8780');assert.equal(saved[0]!.executable,false);
   const restarted=createNativeCustomDeliveryEvidenceLab(nativeConfig);
   assert.deepEqual((await restarted.read(buyer.sessionToken,prepared.operationId))?.snapshot,saved[0]!.snapshot);
   assert.equal(await restarted.read(other.sessionToken,prepared.operationId),null);
   await assert.rejects(restarted.record(other.sessionToken,customInput,reviewed.review,'8780'),/PLACE_CHANGED/);
   assert.equal((await restarted.record(buyer.sessionToken,customInput,fresh.review,'8780')).replayed,true);
   await assert.rejects(f.config.integrationPool.query('UPDATE tala_integration_v2.native_food_custom_delivery_evidence SET snapshot=snapshot WHERE operation_id=$1',[prepared.operationId]),/EVIDENCE_IMMUTABLE/);
   await assert.rejects(f.config.integrationPool.query('DELETE FROM tala_integration_v2.native_food_custom_delivery_evidence WHERE operation_id=$1',[prepared.operationId]),/EVIDENCE_IMMUTABLE/);
   await f.config.ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[customized.storeId,customized.branchId,customized.variantId,JSON.stringify([{...groups[0],options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}])]);
   await assert.rejects(native.prepareCustomizedCheckout(buyer.sessionToken,customInput,reviewed.review,'8780'),/MODIFIERS_REQUIRED/);
   assert.deepEqual((await restarted.read(buyer.sessionToken,prepared.operationId))?.snapshot,saved[0]!.snapshot);
   await assert.rejects(restarted.record(buyer.sessionToken,customInput,reviewed.review,'8780'),/MODIFIERS_REQUIRED/);
   assert.deepEqual(await physical(f.config,customized),{m6:3,m1:3});
   assert.equal((await f.config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rowCount,0);
  }finally{for(const [k,v] of Object.entries(customPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  const canonical=await previewTelegramCanonicalDeliveryLab(config,input);
  assert.equal(canonical.totals.totalMinor,'7645');assert.equal(canonical.totals.tipMinor,'0');assert.equal(canonical.source,'canonical_fixed_lab_tariff');
  const paymentKey=randomBytes(32);
  await assert.rejects(simulateTelegramCanonicalDeliveryPaymentLab(config,{...input,review:q.review},paymentKey),/REVIEW_CHANGED/);
  await assert.rejects(simulateTelegramCanonicalDeliveryPaymentLab(config,{...input,...op,review:canonical.review},paymentKey),/PLACE_NOT_AVAILABLE/);
  const purchased=await simulateTelegramCanonicalDeliveryPaymentLab(config,{...input,review:canonical.review},paymentKey);
  assert.equal(purchased.totalMinor,'7645');assert.equal(purchased.status,'received');assert.equal(purchased.remotePaymentVerified,false);
  assert.deepEqual(await physical(f.config,s),{m6:4,m1:4});
  assert.equal((await readTelegramBuyerReceiptLab(config,{...cp,orderId:purchased.orderId})).fulfillment,'delivery');
  let meters=3000;
  const distanceConfig={...config,deliveryTariff:{tariff:config.tariff,syntheticRoute:async()=>({source:'synthetic_lab' as const,distanceMeters:meters})}};
  // Refresh offer version after the previous purchase; never use stale stock.
  const refreshed=await config.restaurantsPool.query<{version:number}>('SELECT version FROM tala_restaurants_v2.variants WHERE id=$1',[s.cart.lines[0]!.variantId]);
  const distanceInput={...input,cart:{...s.cart,lines:s.cart.lines.map(l=>({...l,expectedVariantVersion:Number(refreshed.rows[0]!.version)}))}};
  delete process.env.TALA_DISTANCE_TARIFF_APPROVAL;
  await assert.rejects(previewTelegramCanonicalDeliveryLab(distanceConfig,distanceInput),/DISTANCE_TARIFF_DISABLED/);
  process.env.TALA_DISTANCE_TARIFF_APPROVAL=flags.TALA_DISTANCE_TARIFF_APPROVAL;
  const distance=await previewTelegramCanonicalDeliveryLab(distanceConfig,distanceInput);
  assert.equal(distance.source,'canonical_distance_lab_tariff');assert.equal(distance.totals.deliveryFeeMinor,'3500');assert.equal(distance.totals.totalMinor,'7245');
  meters=4000;
  await assert.rejects(simulateTelegramCanonicalDeliveryPaymentLab(distanceConfig,{...distanceInput,review:distance.review},paymentKey),/REVIEW_CHANGED/);
  assert.deepEqual(await physical(f.config,s),{m6:4,m1:4});
  meters=3000;
  const delivery=await simulateTelegramCanonicalDeliveryPaymentLab(distanceConfig,{...distanceInput,review:distance.review},paymentKey);
  assert.equal(delivery.totalMinor,'7245');assert.equal(delivery.remotePaymentVerified,false);
  const snapshot=(await f.config.ordersPool.query<{price_snapshot:Record<string,unknown>}>('SELECT price_snapshot FROM tala_core_v2.orders WHERE id=$1',[delivery.orderId])).rows[0]!.price_snapshot;
  assert.deepEqual(snapshot.deliveryPricing,{source:'synthetic_lab',tariffVersion:'demo-v1',distanceMeters:3000,deliveryFeeMinor:'3500',driverBaseMinor:'3500'});
  assert.equal(snapshot.totalMinor,'7245');
  const {reserveHostedNativeFoodDeliveryLab,reserveHostedStripeTestLabPickup}=await import('../adapters/stripe-test-checkout-lab.js');
  const deliveryFlags={...checkoutPlanFlags,TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY'};
  const deliveryPrior=Object.fromEntries(Object.keys(deliveryFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,deliveryFlags);
  try{
   const newOffer=await setup(f.config,4,'Entrega hosted DEMO '+id().slice(0,8),true);
   const newInput={...nativeInput,cart:newOffer.cart},quote=await native.quote(buyer.sessionToken,newInput);
   const req={sessionToken:buyer.sessionToken,delivery:newInput,review:quote.review,expectedTotalMinor:'7245',confirmed:true as const};
   const cfg={...nativeConfig,paymentsPool},host={authenticated:true,canReserveNativeDelivery:true};
   await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,{authenticated:true},req),/RESERVATION_DISABLED/);
   await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,{...req,sessionToken:other.sessionToken}),/PLACE_CHANGED/);
   await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,{...req,expectedTotalMinor:'7244'}),/REVIEW_CHANGED/);
   assert.deepEqual(await physical(f.config,newOffer),{m6:4,m1:4});
   const pending=await reserveHostedNativeFoodDeliveryLab(cfg,host,req);
   assert.equal(pending.totalMinor,'7245');assert.equal(pending.orderStatus,'awaiting_payment');assert.equal(pending.method,'hosted_checkout');assert.equal(pending.providerSessionCreated,false);assert.equal(pending.paymentConfirmed,false);
   assert.deepEqual(await physical(f.config,newOffer),{m6:3,m1:3});
   const row=(await f.config.ordersPool.query<{fulfillment:string;price_snapshot:Record<string,unknown>}>('SELECT fulfillment,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0]!;
   assert.equal(row.fulfillment,'delivery');assert.equal(row.price_snapshot.totalMinor,'7245');
   assert.deepEqual(row.price_snapshot.deliveryPricing,{source:'synthetic_lab',tariffVersion:'distance-lab-native-v1',distanceMeters:3000,deliveryFeeMinor:'3500',driverBaseMinor:'3500'});
   assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1 AND method='hosted_checkout'",[pending.paymentId])).rowCount,1);
   assert.equal((await f.config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[pending.intentId])).rowCount,0);
   const {prepareOwnedCheckoutPlanLab,persistOwnedHostedWindowLab}=await import('../adapters/owned-checkout-plan-lab.js');
   const planCfg={...cfg,returnOrigin:'https://example.test'};
   const planInput={sessionToken:buyer.sessionToken,orderId:pending.orderId,paymentId:pending.paymentId,fulfillment:'delivery' as const};
   const planFlags={TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY',TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_ONLY'};
   const priorPlanFlags=Object.fromEntries(Object.keys(planFlags).map(k=>[k,process.env[k]]));
   try{
    delete process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL;
    await assert.rejects(prepareOwnedCheckoutPlanLab(planCfg,planInput),/PLAN_DISABLED/);
    process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL=planFlags.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL;
    const plan=await prepareOwnedCheckoutPlanLab(planCfg,planInput);
    assert.equal(plan.intentId,pending.intentId);assert.equal(plan.snapshot.totalMinor,'7245');
    assert.equal(plan.snapshot.quote.fulfillment,'delivery');
    assert.equal(plan.snapshot.quote.deliveryFeeMinor,3500n);assert.equal(plan.snapshot.quote.driverBaseMinor,3500n);
    assert.equal(new URLSearchParams(plan.request.body).get('line_items[0][price_data][unit_amount]'),'7245');
    assert.doesNotMatch(plan.request.body,/Destino|latitude|longitude/);
    await assert.rejects(prepareOwnedCheckoutPlanLab(planCfg,{...planInput,sessionToken:other.sessionToken}),/ORDER_NOT_ELIGIBLE/);
    await assert.rejects(prepareOwnedCheckoutPlanLab(planCfg,{...planInput,paymentId:id()}));
    delete process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL;
    await assert.rejects(persistOwnedHostedWindowLab(planCfg,planInput),/WINDOW_DISABLED/);
    process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL=planFlags.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL;
    const {recoverOwnedNativeDeliveryLab}=await import('../adapters/owned-checkout-plan-lab.js');
    const {repairCommittedNativeFoodDeliveryLab}=await import('../adapters/stripe-test-checkout-lab.js');
    assert.equal(await recoverOwnedNativeDeliveryLab(planCfg,other.sessionToken),null);
    await assert.rejects(recoverOwnedNativeDeliveryLab(planCfg,buyer.sessionToken),/RECONCILIATION_REQUIRED/);
    const recoveryFlags={TALA_HOSTED_NATIVE_DELIVERY_COMMITTED_RECOVERY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COMMITTED_RECOVERY_ONLY',TALA_HOSTED_NATIVE_DELIVERY_WINDOW_RECOVERY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_RECOVERY_ONLY'};
    const priorRecovery=Object.fromEntries(Object.keys(recoveryFlags).map(k=>[k,process.env[k]]));
    try{
     await f.config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[pending.intentId]);
     delete process.env.TALA_HOSTED_NATIVE_DELIVERY_COMMITTED_RECOVERY_APPROVAL;
     delete process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_RECOVERY_APPROVAL;
     await assert.rejects(recoverOwnedNativeDeliveryLab(planCfg,buyer.sessionToken,true),/RECONCILIATION_REQUIRED/);
     Object.assign(process.env,recoveryFlags);
     await assert.rejects(repairCommittedNativeFoodDeliveryLab(planCfg,{sessionToken:other.sessionToken,intentId:pending.intentId}),/RECOVERY_REQUIRED/);
     const recovered=await recoverOwnedNativeDeliveryLab(planCfg,buyer.sessionToken,true);
     assert.ok(recovered);assert.equal(recovered.orderId,pending.orderId);assert.equal(recovered.paymentId,pending.paymentId);assert.equal(recovered.totalMinor,'7245');assert.equal(recovered.paymentConfirmed,false);
     assert.deepEqual(await recoverOwnedNativeDeliveryLab(planCfg,buyer.sessionToken),recovered);
     assert.equal(Math.floor(Date.parse(recovered.checkoutExpiresAt)/1000),Math.floor(Date.parse(plan.holdExpiresAt)/1000)-300);
     assert.deepEqual(await physical(f.config,newOffer),{m6:3,m1:3});
     assert.equal((await paymentsPool.query('SELECT 1 FROM tala_payments_v2.payments WHERE id=$1',[pending.paymentId])).rowCount,1);
     await assert.rejects(repairCommittedNativeFoodDeliveryLab(planCfg,{sessionToken:buyer.sessionToken,intentId:pending.intentId}),/RECOVERY_REQUIRED/);
    }finally{for(const [k,v] of Object.entries(priorRecovery)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    const window=await persistOwnedHostedWindowLab(planCfg,planInput);
    assert.equal(window.providerSessionCreated,false);assert.equal(window.executable,false);
    assert.deepEqual(await persistOwnedHostedWindowLab(planCfg,planInput),window);
    assert.equal(Math.floor(Date.parse(window.expiresAt)/1000),Math.floor(Date.parse(plan.holdExpiresAt)/1000)-300);
    await assert.rejects(persistOwnedHostedWindowLab({...planCfg,returnOrigin:'https://other.example.test'},planInput),/WINDOW_CONFLICT/);
    assert.deepEqual(await physical(f.config,newOffer),{m6:3,m1:3});
    assert.equal((await f.config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[pending.intentId])).rowCount,0);
   }finally{for(const [k,v] of Object.entries(priorPlanFlags)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   const pickup=await setup(f.config,4,'Recogida bloqueada DEMO '+id().slice(0,8));
   await assert.rejects(reserveHostedStripeTestLabPickup(cfg,{m4SessionToken:buyer.sessionToken,cart:pickup.cart,idempotencyKey:'native-food-pickup-'+id(),expectedTotalMinor:'3745',reviewExpires:Date.now()+240000}),isError('NATIVE_FOOD_PENDING_CHECKOUT_EXISTS'));
   assert.deepEqual(await physical(f.config,pickup),{m6:4,m1:4});
   const {cancelUnissuedNativeFoodDeliveryLab}=await import('../adapters/stripe-test-checkout-lab.js');
   const cancelFlag=process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL;
   const cancelHost={authenticated:true,canCancelNativeDeliveryUnissued:true};
   try{
    delete process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL;
    await assert.rejects(cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'cancel_before_issue'),/NONISSUANCE_DISABLED/);
    process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY';
    await assert.rejects(cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'expired'),/WINDOW_STILL_ACTIVE/);
    assert.deepEqual(await physical(f.config,newOffer),{m6:3,m1:3});
    const canceled=await cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'cancel_before_issue');
    assert.equal(canceled.replayed,false);assert.equal(canceled.paymentConfirmed,false);
    assert.equal((await cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'cancel_before_issue')).replayed,true);
    assert.deepEqual(await physical(f.config,newOffer),{m6:4,m1:4});
    assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[pending.paymentId])).rowCount,1);
    assert.equal((await f.config.integrationPool.query("SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 AND payment_id=$2 AND reason='cancel_before_issue'",[pending.intentId,pending.paymentId])).rowCount,1);
    await assert.rejects(f.config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[pending.intentId]),/NONISSUANCE_CONFLICT/);
    const secondInput={...nativeInput,cart:pickup.cart};
    // Use a different delivery-enabled offer to exercise missing-window expiry.
    const expiredOffer=await setup(f.config,3,'Entrega vencida DEMO '+id().slice(0,8),true);
    const expiredInput={...secondInput,cart:expiredOffer.cart};
    const expiredQuote=await native.quote(buyer.sessionToken,expiredInput);
    const expired=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:expiredInput,review:expiredQuote.review,expectedTotalMinor:'7245',confirmed:true});
    await f.config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[expired.intentId]);
    await assert.rejects(cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,expired.intentId,'expired'),/HOLD_STILL_ACTIVE/);
    const {tickFoodDeliveryLocalMaintenanceLab}=await import('../adapters/hosted-recovery-worker-lab.js');
    const {expireUncommittedNativeFoodDeliveryLab}=await import('../adapters/stripe-test-checkout-lab.js');
    const maintenanceFlags={TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL:'I_APPROVE_ISOLATED_FOOD_DELIVERY_LOCAL_MAINTENANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY'};
    const beforeMaintenance=Object.fromEntries(Object.keys(maintenanceFlags).map(k=>[k,process.env[k]]));
    const cursorFor=(v:string)=>{const h=(BigInt('0x'+v.replaceAll('-',''))-1n).toString(16).padStart(32,'0');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');};
    const maintenanceHost={authenticated:true,canReconcileHostedTest:true};
    const options={config:cfg,host:maintenanceHost,limit:1,afterIntentId:cursorFor(expired.intentId)};
    const expires=Math.floor(Date.now()/1000)-60;
    try{
     delete process.env.TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL;
     await assert.rejects(tickFoodDeliveryLocalMaintenanceLab(options),/MAINTENANCE_DISABLED/);
     Object.assign(process.env,maintenanceFlags);
     await f.config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET created_at=clock_timestamp()-interval '6 minutes',updated_at=clock_timestamp()-interval '6 minutes' WHERE intent_id=$1",[expired.intentId]);
     const waiting=await tickFoodDeliveryLocalMaintenanceLab(options);
     assert.equal(waiting.scanned,1);assert.equal(waiting.waiting,1);assert.equal(waiting.expired,0);assert.equal(waiting.failed,0);
     assert.deepEqual(await physical(f.config,expiredOffer),{m6:2,m1:2});
     await f.config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=to_timestamp($2) WHERE hold_id=$1',[expired.intentId,expires]);
     const processed=await tickFoodDeliveryLocalMaintenanceLab(options);
     assert.equal(processed.scanned,1);assert.equal(processed.expired,1);assert.equal(processed.failed,0);
     const abandoned=await setup(f.config,3,'Entrega abandonada DEMO '+id().slice(0,8),true),partial=id();
     const partialInput={...nativeInput,cart:abandoned.cart},partialQuote=await native.quote(buyer.sessionToken,partialInput);
     const preflight=await native.prepareCheckout(buyer.sessionToken,partialInput,partialQuote.review,'7245');
     const hash=createHash('sha256').update(JSON.stringify({storeId:abandoned.storeId,branchId:abandoned.branchId,lines:abandoned.cart.lines,paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:'Destino ficticio A',deliveryPricing:partialQuote.pricing})).digest('hex');
     await f.config.integrationPool.query("INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,'reserved')",[partial,buyer.m4Id,buyer.buyerId,'native-food-delivery-'+preflight.operationId,hash,abandoned.storeId,abandoned.branchId]);
     await f.config.integrationPool.query('INSERT INTO tala_integration_v2.covered_delivery_place_refs(intent_id,place_id,place_version) VALUES($1,$2,$3)',[partial,place.id,nativeInput.placeVersion]);
     await reserveM6BranchStock(f.config.restaurantsPool,{holdId:partial,storeId:abandoned.storeId,branchId:abandoned.branchId,fulfillment:'delivery',lines:[{variantId:abandoned.variantId,quantity:1,expectedVersion:2,expectedPriceMinor:'3500',expectedName:partialQuote.lines[0]!.name}]});
     assert.deepEqual(await physical(f.config,abandoned),{m6:2,m1:3});
     await assert.rejects(expireUncommittedNativeFoodDeliveryLab(cfg,cancelHost,partial),/REVIEW_STILL_ACTIVE/);
     await f.config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET created_at=clock_timestamp()-interval '6 minutes',updated_at=clock_timestamp()-interval '6 minutes' WHERE intent_id=$1",[partial]);
     const stopped=new AbortController();stopped.abort();
     const partialOptions={...options,afterIntentId:cursorFor(partial)};
     assert.equal((await tickFoodDeliveryLocalMaintenanceLab({...partialOptions,signal:stopped.signal})).scanned,0);
     const cleaned=await tickFoodDeliveryLocalMaintenanceLab(partialOptions);
     assert.equal(cleaned.scanned,1);assert.equal(cleaned.expired,1);assert.equal(cleaned.failed,0);
     assert.equal((await expireUncommittedNativeFoodDeliveryLab(cfg,cancelHost,partial)).replayed,true);
     assert.deepEqual(await physical(f.config,abandoned),{m6:3,m1:3});
    }finally{for(const [k,v] of Object.entries(beforeMaintenance)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    assert.equal((await cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,expired.intentId,'expired')).replayed,true);
    assert.deepEqual(await physical(f.config,expiredOffer),{m6:3,m1:3});
    assert.equal((await f.config.integrationPool.query("SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 AND order_id=$2 AND payment_id=$3 AND hold_expires_at=to_timestamp($4)",[expired.intentId,expired.orderId,expired.paymentId,expires])).rowCount,1);
    // Exercise the actual coordinator, all three domain databases and the
    // existing expiry compensation; no Stripe session can be emitted yet.
    const localCouponFlags={...planFlags,TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY',TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_NATIVE_DELIVERY_COUPON_HOLD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_HOLD_ONLY',TALA_NATIVE_DELIVERY_COUPON_BIND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_BIND_ONLY',TALA_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_FROZEN_PROOF_ONLY',TALA_NATIVE_DELIVERY_COUPON_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_NONISSUANCE_ONLY',TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_ONLY',TALA_HOSTED_NATIVE_DELIVERY_COMMITTED_RECOVERY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COMMITTED_RECOVERY_ONLY'};
    const localCouponPrior=Object.fromEntries(Object.keys(localCouponFlags).map(k=>[k,process.env[k]]));
    try{
     Object.assign(process.env,localCouponFlags);
     const offer=await setup(f.config,3,'Entrega cupón local DEMO '+id().slice(0,8),true),pool=f.config.integrationPool,draftId=id(),owner=id();
     const proposal={code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'};
     await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,offer.storeId,owner]);
     await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify(proposal)]);
     const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
     const rule=await createCreceCouponReservationLab(pool).registerRule({storeId:offer.storeId,draftId,revision:1});
     const delivery={...nativeInput,cart:offer.cart,couponCode:'LAB10'},q=await native.quote(buyer.sessionToken,delivery);
     const req={sessionToken:buyer.sessionToken,delivery,review:q.review,expectedTotalMinor:'6895',confirmed:true as const};
     delete process.env.TALA_NATIVE_DELIVERY_COUPON_LOCAL_ORDER_APPROVAL;
     await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,req),/COUPON_LOCAL_ORDER_DISABLED/);
     Object.assign(process.env,localCouponFlags);
     const pending=await reserveHostedNativeFoodDeliveryLab(cfg,host,req);
     assert.equal(pending.totalMinor,'6895');assert.equal(pending.paymentConfirmed,false);assert.equal(pending.providerSessionCreated,false);
     assert.deepEqual(await physical(f.config,offer),{m6:2,m1:2});
     await assert.rejects(native.quote(buyer.sessionToken,delivery),/COUPON/);
     await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,{...req,expectedTotalMinor:'6894'}),/REVIEW_CHANGED/);
     await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,{...req,delivery:{...delivery,tipMinor:'100'}}),/REVIEW_CHANGED/);
     const repeat=await reserveHostedNativeFoodDeliveryLab(cfg,host,req);
     assert.equal(repeat.orderId,pending.orderId);assert.equal(repeat.paymentId,pending.paymentId);
     const app=(await pool.query('SELECT hold_id,discount_minor::text,customer_total_minor::text FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1 AND rule_id=$2',[pending.intentId,rule.ruleId])).rows[0];
     assert.ok(app);assert.equal(app.discount_minor,'350');assert.equal(app.customer_total_minor,'6895');
     // A real pending M8 record must never become coupon consumption or M3 funds.
     const {checkCouponApplicationLab,recordCouponConsumptionLab}=await import('../adapters/crece-coupon-consumption-lab.js');
     const {readM8TestPayment}=await import('../adapters/m8-test-boundary.js');
     const {reconcileCouponStripeTestLabDelivery}=await import('../adapters/stripe-test-checkout-lab.js');
     const accountingFlags={TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY',TALA_NATIVE_DELIVERY_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_SETTLEMENT_ONLY'};
     const priorAccounting=Object.fromEntries(Object.keys(accountingFlags).map(k=>[k,process.env[k]]));
     const finance=new pg.Pool({connectionString:process.env.FINANCE_CI_URL,max:4}),accountingDb=await pool.connect();
     try{
      const i=(await accountingDb.query('SELECT * FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[pending.intentId])).rows[0];
      const o=(await f.config.ordersPool.query('SELECT id,restaurant_id,buyer_id,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0];
      const payment=await readM8TestPayment(paymentsPool,{actorId:buyer.m4Id,canReadPayments:true},pending.paymentId);
      delete process.env.TALA_NATIVE_DELIVERY_COUPON_SETTLEMENT_APPROVAL;
      process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL=accountingFlags.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL;
      await assert.rejects(checkCouponApplicationLab(accountingDb,i,o,'delivery'),/DELIVERY_COUPON_SETTLEMENT_DISABLED/);
      Object.assign(process.env,accountingFlags);
      const allocation=await checkCouponApplicationLab(accountingDb,i,o,'delivery');
      assert.equal(allocation.application.holdId,app.hold_id);
      assert.equal(allocation.base.driverPayableMinor,'3500');
      await assert.rejects(checkCouponApplicationLab(accountingDb,{...i,m4_customer_id:other.m4Id},o,'delivery'),/APPLICATION_MISMATCH/);
      await assert.rejects(recordCouponConsumptionLab(accountingDb,finance,i,o,payment,'delivery'),/PAYMENT_PROOF_REQUIRED/);
      await assert.rejects(reconcileCouponStripeTestLabDelivery({...cfg,financePool:finance},{authenticated:true,canReconcileStripeTest:true},pending.intentId),/PAYMENT_ORDER_MISMATCH/);
      assert.equal((await finance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rowCount,0);
      assert.equal((await accountingDb.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[app.hold_id])).rowCount,0);
     }finally{accountingDb.release();await finance.end();for(const [k,v] of Object.entries(priorAccounting)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

     const {repairCommittedNativeFoodDeliveryLab}=await import('../adapters/stripe-test-checkout-lab.js');
     await pool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[pending.intentId]);
     const recovered=await repairCommittedNativeFoodDeliveryLab(cfg,{sessionToken:buyer.sessionToken,intentId:pending.intentId});
     assert.equal(recovered.orderId,pending.orderId);assert.equal(recovered.paymentId,pending.paymentId);
     const planInput={sessionToken:buyer.sessionToken,orderId:pending.orderId,paymentId:pending.paymentId,fulfillment:'delivery' as const};
     const {previewOwnedDeliveryCouponHostedPlanLab}=await import('../adapters/owned-checkout-plan-lab.js');
     const previewFlags={TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_PLAN_ONLY',TALA_HOSTED_COUPON_CONTRACT_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'};
     const previewPrior=Object.fromEntries(Object.keys(previewFlags).map(k=>[k,process.env[k]]));
     try{
      delete process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_PLAN_APPROVAL;
      await assert.rejects(previewOwnedDeliveryCouponHostedPlanLab(planCfg,planInput),/COUPON_PLAN_DISABLED/);
      Object.assign(process.env,previewFlags);
      const preview=await previewOwnedDeliveryCouponHostedPlanLab(planCfg,planInput);
      assert.equal(preview.snapshot.totalMinor,'6895');
      assert.equal(preview.snapshot.coupon?.originalTotalMinor,'7245');
      assert.equal(preview.snapshot.coupon?.discountMinor,'350');
      assert.equal(preview.snapshot.coupon?.platformNetMinor,'490');
      assert.equal(preview.snapshot.quote.driverBaseMinor,3500n);
      assert.equal(new URLSearchParams(preview.request.body).get('line_items[0][price_data][unit_amount]'),'6895');
      assert.equal(preview.request.idempotencyKey,'te-checkout-'+pending.paymentId);
      assert.equal(preview.executable,false);
      await assert.rejects(previewOwnedDeliveryCouponHostedPlanLab(planCfg,{...planInput,sessionToken:other.sessionToken}),/ORDER_NOT_ELIGIBLE/);
      await assert.rejects(prepareOwnedCheckoutPlanLab(planCfg,planInput),/COUPON_PLAN_DISABLED/);
      await assert.rejects(persistOwnedHostedWindowLab(planCfg,planInput),/COUPON_PLAN_DISABLED/);
      assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[pending.intentId])).rowCount,0);
     }finally{for(const [k,v] of Object.entries(previewPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[pending.intentId])).rowCount,0);
     await f.config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=to_timestamp($2) WHERE hold_id=$1',[pending.intentId,Math.floor(Date.now()/1000)-60]);
     const canceled=await cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'expired');
     assert.equal(canceled.couponCapacityRestored,true);
     assert.equal((await cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,pending.intentId,'expired')).replayed,true);
     assert.deepEqual(await physical(f.config,offer),{m6:3,m1:3});
     assert.equal((await pool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[app.hold_id])).rows[0]?.operation_id,pending.intentId);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[app.hold_id])).rowCount,0);
     // Exercise the normal window and link executor, with synthetic provider only.
     // Transport is synthetic; reconciliation and all domain DB writes are real LAB.
     const terminalFlags={...accountingFlags,...previewFlags,TALA_HOSTED_NATIVE_DELIVERY_COUPON_ISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_ISSUANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_LINK_ONLY',TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY',TALA_HOSTED_NATIVE_DELIVERY_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_DURABLE_INBOX_ONLY',TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_TERMINAL_ONLY',TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'};
     const priorTerminal=Object.fromEntries(Object.keys(terminalFlags).map(k=>[k,process.env[k]]));
     const terminalFinance=new pg.Pool({connectionString:process.env.FINANCE_CI_URL,max:4});
     try{
      Object.assign(process.env,terminalFlags);
      const nextDelivery={...delivery,cart:{...offer.cart,lines:offer.cart.lines.map(l=>({...l,quantity:2}))}};
      const nextQuote=await native.quote(buyer.sessionToken,nextDelivery);
      const next=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:nextDelivery,review:nextQuote.review,expectedTotalMinor:'10290',confirmed:true});
      const issuedCfg={...planCfg,financePool:terminalFinance};
      const ownedInput={sessionToken:buyer.sessionToken,orderId:next.orderId,paymentId:next.paymentId,fulfillment:'delivery' as const};
      delete process.env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_ISSUANCE_APPROVAL;
      await assert.rejects(persistOwnedHostedWindowLab(issuedCfg,ownedInput),/COUPON_PLAN_DISABLED/);
      Object.assign(process.env,terminalFlags);
      const window=await persistOwnedHostedWindowLab(issuedCfg,ownedInput);
      const expiry=Math.floor(Date.parse(window.expiresAt)/1000);
      const secret='whsec_'+randomBytes(24).toString('hex'),metadata={order_id:next.orderId,m8_payment_id:next.paymentId};
      const pi='pi_'+randomBytes(12).toString('hex'),cs='cs_test_'+randomBytes(12).toString('hex');
      const sign=(type:string,obj:Record<string,unknown>)=>{const raw=Buffer.from(JSON.stringify({id:'evt_'+randomBytes(12).toString('hex'),type,livemode:false,data:{object:obj}}));const stamp=Math.floor(Date.now()/1000);return {raw,signature:'t='+stamp+',v1='+createHmac('sha256',secret).update(String(stamp)+'.').update(raw).digest('hex')};};
      const remote={id:cs,object:'checkout.session',livemode:false,mode:'payment',client_reference_id:next.orderId,status:'complete',payment_status:'paid',payment_intent:pi,currency:'mxn',amount_total:10290,expires_at:expiry,metadata};
      const intentEvent=sign('payment_intent.succeeded',{id:pi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:10290,amount_received:10290,metadata});
      const sessionEvent=sign('checkout.session.completed',remote);
      const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
      const {reconcileHostedPaidLab}=await import('../adapters/hosted-paid-reconcile-lab.js');
      const {issueNativeDeliveryHostedLinkLab}=await import('../adapters/telegram-hosted-session-lab.js');
      const issueHost={authenticated:true,canCreateHostedTest:true,canReconcileHostedTest:true};
      const issueInput={sessionToken:buyer.sessionToken,orderId:next.orderId,webhookSecret:secret};
      const open={...remote,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+cs};
      let posts=0,linkReads=0;
      const issuer=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
       if(options?.method==='POST'){
        posts++;
        assert.equal((options.headers as Record<string,string>)['Idempotency-Key'],'te-checkout-'+next.paymentId);
        assert.equal(new URLSearchParams(String(options.body)).get('line_items[0][price_data][unit_amount]'),'10290');
        assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[next.intentId])).rowCount,1);
        if(posts===1)throw Error('lost response');
       }else{assert.equal(options?.method,'GET');linkReads++;}
       return Response.json(open);
      }});
      await assert.rejects(issueNativeDeliveryHostedLinkLab(issuedCfg,issuer,issueHost,{...issueInput,sessionToken:other.sessionToken}),/ORDER_UNAVAILABLE/);
      assert.equal(posts,0);
      await assert.rejects(issueNativeDeliveryHostedLinkLab(issuedCfg,issuer,issueHost,issueInput),/NETWORK_UNCERTAIN/);
      const link=await issueNativeDeliveryHostedLinkLab(issuedCfg,issuer,issueHost,issueInput);
      assert.equal(link.sessionId,cs);assert.equal(link.totalMinor,'10290');assert.equal(link.paymentConfirmed,false);
      assert.equal((await issueNativeDeliveryHostedLinkLab(issuedCfg,issuer,issueHost,issueInput)).sessionId,cs);
      assert.equal(posts,2);assert.equal(linkReads,2);
      let mismatch=true,gets=0;
      const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{assert.equal(options?.method,'GET');gets++;return Response.json(mismatch?{...remote,amount_total:10289}:remote);}});
      const authority={authenticated:true,canReconcileHostedTest:true},request={intentId:next.intentId,secret,sessionEvent,intentEvent,fulfillment:'delivery' as const};
      const terminalCfg={...cfg,financePool:terminalFinance};
      delete process.env.TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL;
      await assert.rejects(reconcileHostedPaidLab(terminalCfg,client,authority,request),/COUPON_TERMINAL_DISABLED/);
      assert.equal(gets,0);
      Object.assign(process.env,terminalFlags);
      await assert.rejects(reconcileHostedPaidLab(terminalCfg,client,authority,request));
      assert.equal((await terminalFinance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[next.orderId])).rowCount,0);
      // Certify the actual durable delivery inbox and restarted worker with
      // the discounted order, not just a direct reconciliation invocation.
      const {createNativeDeliverySignedInboxLab,receiveNativeDeliveryWebhookIfScopedLab}=await import('../adapters/telegram-native-food-signed-inbox-lab.js');
      const {tickNativeDeliveryHostedRecoveryLab}=await import('../adapters/hosted-recovery-worker-lab.js');
      const {listNativeDeliveryHostedRecoveryLab}=await import('../adapters/hosted-recovery-queue-lab.js');
      const inbox=createNativeDeliverySignedInboxLab(pool,authority,secret);
      const receive=(e:{raw:Buffer;signature:string})=>receiveNativeDeliveryWebhookIfScopedLab(pool,authority,secret,e.raw,e.signature,inbox);
      await assert.rejects(receive({...intentEvent,signature:'invalid'}));
      assert.equal((await receive(intentEvent))?.recorded,true);
      assert.equal(await inbox.read(next.intentId),null);
      assert.equal((await receive(intentEvent))?.recorded,false);
      assert.equal((await receive(sessionEvent))?.recorded,true);
      const recovered=await createNativeDeliverySignedInboxLab(pool,authority,secret).read(next.intentId);
      assert.equal(recovered?.kind,'paid');
      const worker={config:terminalCfg,client,host:authority,webhookSecret:secret,limit:1};
      const predecessor=(id:string)=>{const h=(BigInt('0x'+id.replaceAll('-',''))-1n).toString(16).padStart(32,'0');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');};
      assert.ok((await listNativeDeliveryHostedRecoveryLab(pool,authority,{limit:100})).items.some(x=>x.intentId===next.intentId));
      const failed=await tickNativeDeliveryHostedRecoveryLab(worker,predecessor(next.intentId));
      assert.equal(failed.failed,1);assert.equal(failed.reconciled,0);
      assert.equal((await terminalFinance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[next.orderId])).rowCount,0);
      mismatch=false;
      const processed=await tickNativeDeliveryHostedRecoveryLab(worker,predecessor(next.intentId));
      assert.equal(processed.reconciled,1);assert.equal(processed.failed,0);
      assert.equal(await inbox.read(next.intentId),null);
      assert.equal((await receive(sessionEvent))?.terminal,true);
      assert.equal((await listNativeDeliveryHostedRecoveryLab(pool,authority,{limit:100})).items.some(x=>x.intentId===next.intentId),false);
      const replay=await reconcileHostedPaidLab(terminalCfg,client,authority,request);
      assert.equal(replay.status,'received');
      const rows=(await terminalFinance.query('SELECT snapshot FROM tala_finance_v2.journals WHERE order_id=$1',[next.orderId])).rows;
      assert.equal(rows.length,1);assert.equal(rows[0].snapshot.totalMinor,'10290');assert.equal(rows[0].snapshot.driverPayableMinor,'3500');assert.equal(rows[0].snapshot.merchantPayableMinor,'5810');assert.equal(rows[0].snapshot.platformGrossMinor,'980');
      assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE order_id=$1 AND payment_id=$2',[next.orderId,next.paymentId])).rowCount,1);
      const {requireCommittedNativeCustomDeliveryLab}=await import('../adapters/native-custom-delivery-evidence-lab.js');
      const {verifyStripeDelivery}=await import('../adapters/stripe-test-dispatch-lab.js');
      const operationFlags={TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY',TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_OPERATION_ONLY',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true'};
      const operationPrior=Object.fromEntries(Object.keys(operationFlags).map(k=>[k,process.env[k]]));
      try{
       delete process.env.TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL;
       await assert.rejects(requireCommittedNativeCustomDeliveryLab(cfg,next.orderId,next.intentId),/BOUND_MISMATCH/);
       Object.assign(process.env,operationFlags);
       await requireCommittedNativeCustomDeliveryLab(cfg,next.orderId,next.intentId);
       await verifyStripeDelivery(cfg,next.orderId,['received']);
       await assert.rejects(verifyStripeDelivery(cfg,next.orderId,['ready']),/NOT_VERIFIED/);
       await assert.rejects(requireCommittedNativeCustomDeliveryLab(cfg,pending.orderId,next.intentId),/BOUND_MISMATCH/);
       // The same discounted Hosted order must complete through existing operator ports.
       const merchant=await merchantM1(f.config,offer),foreign=await merchantM1(f.config,s);
       const driver=(await cfg.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Coupon Driver TEST',$2,'driver') RETURNING id",['coupon-driver-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
       await cfg.ordersPool.query("INSERT INTO tala_core_v2.driver_profiles(account_id,approved,is_online,dispatch_heartbeat_at) VALUES($1,true,true,clock_timestamp())",[driver]);
       const opBotId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,opBotToken=opBotId+':'+randomBytes(32).toString('base64url');
       const opConfig={...cfg,botToken:opBotToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','123456788'])};
       const proofFor=(n:number,sessionToken:string)=>{
        const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};
        const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(opBotToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
        return {initData:new URLSearchParams({...data,hash}).toString(),sessionToken};
       };
       const mp=proofFor(123456789,merchant.sessionToken),dp=proofFor(987654321,await issueSession(cfg.ordersPool,driver)),fp=proofFor(123456788,foreign.sessionToken);
       await linkTelegramOperatorLab(opConfig,mp);await linkTelegramOperatorLab(opConfig,dp);await linkTelegramOperatorLab(opConfig,fp);
       let version=(await cfg.ordersPool.query<{version:string}>('SELECT version::text FROM tala_core_v2.orders WHERE id=$1',[next.orderId])).rows[0]!.version;
       await assert.rejects(advanceTelegramMerchantLab(opConfig,{...fp,orderId:next.orderId,target:'confirmed',expectedVersion:version,commandKey:id()}));
       for(const target of ['confirmed','preparing','ready'] as const){
        const result=await advanceTelegramMerchantLab(opConfig,{...mp,orderId:next.orderId,target,expectedVersion:version,commandKey:id()});
        assert.equal(result.status,target);version=result.version;
       }
       await dispatchVerifiedStripeTestOrder(cfg,{authenticated:true,canDispatchStripeTest:true},next.orderId,[driver]);
       const offers=await listTelegramDigitalOffersLab(opConfig,dp);
       const offered=offers.offers.find(o=>o.orderId===next.orderId);assert.ok(offered);
       const assigned=await respondTelegramDigitalOfferLab(opConfig,{...dp,offerId:offered.offerId,accept:true});
       assert.ok('version' in assigned&&assigned.version&&assigned.status==='assigned');
       const pickup=await advanceTelegramDigitalDeliveryLab(opConfig,{...dp,orderId:next.orderId,expectedVersion:String(assigned.version),commandKey:id(),target:'picked_up'});
       const transit=await advanceTelegramDigitalDeliveryLab(opConfig,{...dp,orderId:next.orderId,expectedVersion:pickup.version,commandKey:id(),target:'on_the_way'});
       await assert.rejects(issueLinkedStripeTestDeliveryPin(cfg,{sessionToken:other.sessionToken,orderId:next.orderId}),isError('M11_CUSTOMER_DELIVERY_NOT_FOUND'));
       const pin=await issueLinkedStripeTestDeliveryPin(cfg,{sessionToken:buyer.sessionToken,orderId:next.orderId});
       const command={...dp,orderId:next.orderId,expectedVersion:transit.version,commandKey:id(),pin:pin.pin};
       await assert.rejects(finishTelegramDigitalDeliveryLab(opConfig,{...command,commandKey:id(),pin:pin.pin==='10000000'?'10000001':'10000000'}),(e:unknown)=>e instanceof OrderServiceError&&e.code==='PIN_INVALID');
       const delivered=await finishTelegramDigitalDeliveryLab(opConfig,command);
       assert.equal(delivered.status,'delivered');assert.equal(delivered.cashCollected,false);
       const receipt=await readTelegramBuyerReceiptLab(config,{...cp,orderId:next.orderId});
       assert.equal(receipt.paymentStatus,'paid');assert.equal(receipt.fulfillment,'delivery');
       assert.equal(receipt.status,'delivered');assert.equal(receipt.itemsMinor,'7000');assert.equal(receipt.serviceFeeMinor,'490');assert.equal(receipt.deliveryFeeMinor,'3500');assert.equal(receipt.discountMinor,'700');assert.equal(receipt.totalMinor,'10290');
       assert.doesNotMatch(JSON.stringify(receipt),/merchantCommissionMinor|merchantPayableMinor|driverPayableMinor|platformGrossMinor|couponApplication|holdId/);
       await assert.rejects(readTelegramBuyerReceiptLab(config,{...op,orderId:next.orderId}));
       const notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL,max:4}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL,max:4});
       try{
        const keys={orders:{stripe01:randomBytes(32)},logistics:{stripe01:randomBytes(32)},payments:{stripe01:randomBytes(32)}} satisfies IssuerKeys;
        const downstream={...cfg,financePool:terminalFinance,notificationPool,analyticsPool,kid:'stripe01',keys};
        const authority={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true};
        const posted=await connectCompletedStripeTestDelivery(downstream,authority,next.orderId);
        assert.equal(posted.journalReplayed,true);assert.equal(posted.withdrawable,false);
        const replay=await connectCompletedStripeTestDelivery(downstream,authority,next.orderId);
        assert.equal(replay.journalId,posted.journalId);assert.equal(replay.driverClaimId,posted.driverClaimId);assert.equal(replay.driverClaimReplayed,true);
        const audit=await auditCompletedDeliveryFinance(downstream,{authenticated:true,canAuditHeldFinance:true},[next.orderId]);
        assert.equal(audit.matched,1);assert.equal(audit.needsReview,0);assert.equal(audit.merchantHeldMinor,'5810');assert.equal(audit.driverHeldMinor,'3500');assert.equal(audit.platformHeldMinor,'980');
        const consumers=await pool.query<{consumer:string;state:string}>("SELECT consumer,state FROM tala_integration_v2.deliveries WHERE event_id=$1 AND consumer IN ('analytics','notifications') ORDER BY consumer",[posted.eventId]);
        assert.deepEqual(consumers.rows,[{consumer:'analytics',state:'delivered'},{consumer:'notifications',state:'delivered'}]);
       }finally{await Promise.all([notificationPool.end(),analyticsPool.end()]);}

       assert.equal((await terminalFinance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[next.orderId])).rowCount,1);
      }finally{for(const [k,v] of Object.entries(operationPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

      assert.deepEqual(await physical(f.config,offer),{m6:1,m1:1});
      // Independent last-use coupon: an issued but unpaid session must restore
      // exactly the original M1/M6 stock and coupon capacity, with no M3 journal.
      const expiryOffer=await setup(f.config,3,'Entrega cupón vencido DEMO '+id().slice(0,8),true),expiryDraft=id();
      await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[expiryDraft,expiryOffer.storeId,owner]);
      await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[expiryDraft,id(),owner,JSON.stringify(proposal)]);
      await createCreceCouponReservationLab(pool).registerRule({storeId:expiryOffer.storeId,draftId:expiryDraft,revision:1});
      const expiryDelivery={...nativeInput,cart:expiryOffer.cart,couponCode:'LAB10'};
      const expiryQuote=await native.quote(buyer.sessionToken,expiryDelivery);
      const unpaid=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:expiryDelivery,review:expiryQuote.review,expectedTotalMinor:'6895',confirmed:true});
      const expiryWindow=await persistOwnedHostedWindowLab(issuedCfg,{sessionToken:buyer.sessionToken,orderId:unpaid.orderId,paymentId:unpaid.paymentId,fulfillment:'delivery'});
      const expiryCs='cs_test_'+randomBytes(12).toString('hex');
      const expiryOpen={...open,id:expiryCs,client_reference_id:unpaid.orderId,metadata:{order_id:unpaid.orderId,m8_payment_id:unpaid.paymentId},amount_total:6895,expires_at:Math.floor(Date.parse(expiryWindow.expiresAt)/1000),url:'https://checkout.stripe.com/c/pay/'+expiryCs};
      let expiryPosts=0;
      const expiryIssuer=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
       if(options?.method==='POST'){expiryPosts++;assert.equal((options.headers as Record<string,string>)['Idempotency-Key'],'te-checkout-'+unpaid.paymentId);}
       else assert.equal(options?.method,'GET');
       return Response.json(expiryOpen);
      }});
      const expiryLink=await issueNativeDeliveryHostedLinkLab(issuedCfg,expiryIssuer,issueHost,{sessionToken:buyer.sessionToken,orderId:unpaid.orderId,webhookSecret:secret});
      assert.equal(expiryLink.sessionId,expiryCs);assert.equal(expiryPosts,1);
      await assert.rejects(native.quote(buyer.sessionToken,expiryDelivery),/COUPON/);
      const boundCoupon=(await pool.query<{hold_id:string}>('SELECT hold_id FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[unpaid.intentId])).rows[0]!;
      const expiredRemote={...expiryOpen,status:'expired',payment_status:'unpaid',payment_intent:null};
      const expiryEvent=sign('checkout.session.expired',expiredRemote);
      const {reconcileHostedExpiredLab}=await import('../adapters/hosted-paid-reconcile-lab.js');
      let expiryMismatch=true;
      const expiryClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
       assert.equal(options?.method,'GET');return Response.json(expiryMismatch?{...expiredRemote,payment_intent:'pi_'+randomBytes(12).toString('hex')}:expiredRemote);
      }});
      const expiryRequest={intentId:unpaid.intentId,secret,sessionEvent:expiryEvent,fulfillment:'delivery' as const};
      await assert.rejects(reconcileHostedExpiredLab(terminalCfg,expiryClient,authority,expiryRequest));
      assert.deepEqual(await physical(f.config,expiryOffer),{m6:2,m1:2});
      assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[boundCoupon.hold_id])).rowCount,0);
      assert.equal((await receive(expiryEvent))?.recorded,true);
      assert.equal((await receive(expiryEvent))?.recorded,false);
      assert.equal((await inbox.read(unpaid.intentId))?.kind,'expired');
      const failedExpiry=await tickNativeDeliveryHostedRecoveryLab({...worker,client:expiryClient},predecessor(unpaid.intentId));
      assert.equal(failedExpiry.failed,1);assert.equal(failedExpiry.reconciled,0);
      assert.deepEqual(await physical(f.config,expiryOffer),{m6:2,m1:2});
      expiryMismatch=false;
      const processedExpiry=await tickNativeDeliveryHostedRecoveryLab({...worker,client:expiryClient},predecessor(unpaid.intentId));
      assert.equal(processedExpiry.reconciled,1);assert.equal(processedExpiry.failed,0);
      assert.equal(await inbox.read(unpaid.intentId),null);
      assert.equal((await receive(expiryEvent))?.terminal,true);
      assert.equal((await reconcileHostedExpiredLab(terminalCfg,expiryClient,authority,expiryRequest)).replayed,true);
      assert.deepEqual(await physical(f.config,expiryOffer),{m6:3,m1:3});
      assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[unpaid.paymentId])).rowCount,1);
      assert.equal((await pool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[boundCoupon.hold_id])).rows[0]?.operation_id,unpaid.intentId);
      assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[boundCoupon.hold_id])).rowCount,0);
      assert.equal((await terminalFinance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[unpaid.orderId])).rowCount,0);
      assert.ok((await native.quote(buyer.sessionToken,expiryDelivery)).review);
      // Reuse the restored last-use coupon on a new two-unit purchase, then
      // exercise the existing fenced refund and signed webhook against it.
      const refundFlags={TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_OPERATION_ONLY',TALA_NATIVE_DELIVERY_COUPON_REFUND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REFUND_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL:'I_APPROVE_SYNTHETIC_FULL_COUPON_REFUND_ONLY',TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_FULL_REFUND_ONLY'};
      const refundPrior=Object.fromEntries(Object.keys(refundFlags).map(k=>[k,process.env[k]]));
      try{
       Object.assign(process.env,refundFlags);
       const refundDelivery={...expiryDelivery,cart:{...expiryOffer.cart,lines:expiryOffer.cart.lines.map(l=>({...l,quantity:2}))}};
       const refundQuote=await native.quote(buyer.sessionToken,refundDelivery);
       const refundable=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:refundDelivery,review:refundQuote.review,expectedTotalMinor:'10290',confirmed:true});
       const refundWindow=await persistOwnedHostedWindowLab(issuedCfg,{sessionToken:buyer.sessionToken,orderId:refundable.orderId,paymentId:refundable.paymentId,fulfillment:'delivery'});
       const refundCs='cs_test_'+randomBytes(12).toString('hex'),refundPi='pi_'+randomBytes(12).toString('hex'),refundMeta={order_id:refundable.orderId,m8_payment_id:refundable.paymentId};
       const refundOpen={...open,id:refundCs,client_reference_id:refundable.orderId,metadata:refundMeta,expires_at:Math.floor(Date.parse(refundWindow.expiresAt)/1000),url:'https://checkout.stripe.com/c/pay/'+refundCs};
       const refundIssuer=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async()=>Response.json(refundOpen)});
       await issueNativeDeliveryHostedLinkLab(issuedCfg,refundIssuer,issueHost,{sessionToken:buyer.sessionToken,orderId:refundable.orderId,webhookSecret:secret});
       const refundRemote={...refundOpen,status:'complete',payment_status:'paid',payment_intent:refundPi};
       const refundHostedClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async()=>Response.json(refundRemote)});
       const paidRequest={intentId:refundable.intentId,secret,fulfillment:'delivery' as const,sessionEvent:sign('checkout.session.completed',refundRemote),intentEvent:sign('payment_intent.succeeded',{id:refundPi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:10290,amount_received:10290,metadata:refundMeta})};
       await reconcileHostedPaidLab(terminalCfg,refundHostedClient,authority,paidRequest);
       const refundCfg={...cfg,couponFinance:terminalFinance};
       const {requestFullStripeTestCancellation}=await import('../adapters/stripe-test-checkout-lab.js');
       const {receiveNativeFoodRefundIfScopedLab}=await import('../adapters/telegram-native-food-refund-lab.js');
       const refundHost={authenticated:true,canRequestFullStripeTestCancellation:true,canReconcileStripeTest:true};
       let refundPosts=0;
       const refundClient=await createM8StripeTestClient({apiKey:'sk_test_TALA_OFFLINE_REFUND_ONLY',transport:async(url,opts)=>{
        assert.equal(String(url),'https://api.stripe.com/v1/refunds');assert.equal(opts?.method,'POST');refundPosts++;
        const params=new URLSearchParams(String(opts?.body)),refundId=params.get('metadata[m8_refund_id]')!;
        assert.equal(params.get('payment_intent'),refundPi);assert.equal(params.get('amount'),'10290');
        return Response.json({id:'re_TalaOffline'+refundId.replace(/-/g,''),object:'refund',livemode:false,amount:10290,currency:'mxn',status:'pending',payment_intent:refundPi,metadata:{m8_refund_id:refundId}});
       }});
       delete process.env.TALA_NATIVE_DELIVERY_COUPON_REFUND_APPROVAL;
       await assert.rejects(requestFullStripeTestCancellation(refundCfg,refundClient,refundHost,refundable.intentId),/COUPON_REFUND_DISABLED/);
       Object.assign(process.env,refundFlags);
       await assert.rejects(requestFullStripeTestCancellation(refundCfg,refundClient,refundHost,next.intentId),/CANCELLATION_NOT_ALLOWED|MANUAL_REVIEW/);
       assert.equal(refundPosts,0);
       const requested=await requestFullStripeTestCancellation(refundCfg,refundClient,refundHost,refundable.intentId);
       assert.equal(refundPosts,1);
       const refundObj={id:requested.stripeRefundId,object:'refund',livemode:false,amount:10290,currency:'mxn',status:'succeeded',payment_intent:refundPi,metadata:{m8_refund_id:requested.refundId}};
       const refundEvent=sign('refund.updated',refundObj),wrongAmount=sign('refund.updated',{...refundObj,amount:10289});
       await assert.rejects(receiveNativeFoodRefundIfScopedLab(refundCfg,refundHost,secret,wrongAmount.raw,wrongAmount.signature),/REFUND_SCOPE/);
       assert.deepEqual(await physical(f.config,expiryOffer),{m6:1,m1:1});
       assert.equal((await receiveNativeFoodRefundIfScopedLab(refundCfg,refundHost,secret,refundEvent.raw,refundEvent.signature))?.handled,true);
       assert.equal((await receiveNativeFoodRefundIfScopedLab(refundCfg,refundHost,secret,refundEvent.raw,refundEvent.signature))?.handled,true);
       assert.equal(refundPosts,1);
       assert.deepEqual(await physical(f.config,expiryOffer),{m6:3,m1:3});
       assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='cancelled' AND payment_status='refunded'",[refundable.orderId])).rowCount,1);
       const reversal=await terminalFinance.query("SELECT 1 FROM tala_finance_v2.held_reversals r JOIN tala_finance_v2.journals j ON j.id=r.original_journal_id WHERE j.order_id=$1",[refundable.orderId]);
       assert.equal(reversal.rowCount,1);
       assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases r JOIN tala_integration_v2.crece_coupon_lab_consumptions z USING(hold_id) WHERE z.order_id=$1 AND r.operation_id=$2',[refundable.orderId,requested.refundId])).rowCount,1);
       const {auditCompletedCouponRefundWalletLab}=await import('../adapters/crece-wallet-refund-audit-lab.js');
       const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
       const auditScope={storeId:expiryOffer.storeId,branchId:expiryOffer.branchId};
       const exactRefund={...auditScope,orderId:refundable.orderId,restaurantId:expiryOffer.restaurantId};
       const ro=(url:string)=>new pg.Pool({connectionString:url,options:'-c default_transaction_read_only=on',max:2});
       const auditConfig={ordersPool:ro(urls.orders),restaurantsPool:ro(urls.restaurants),integrationPool:ro(urls.integration),paymentsPool:ro(process.env.PAYMENTS_CI_URL!),financePool:ro(process.env.FINANCE_CI_URL!)};
       try{
        const proof=await auditCompletedCouponRefundWalletLab(auditConfig,exactRefund);
        assert.equal(proof.status,'FULL_COUPON_REFUND_INTERNAL_AUDIT_PASS');assert.equal(proof.source,'hosted_test');assert.equal(proof.remoteStripeTestCertified,false);
        const branchWallet=await auditCreceBranchWalletLab(auditConfig,{authenticated:true,canAuditHeldFinance:true},auditScope);
        assert.ok(branchWallet.hostedRefundMatched>=1);assert.equal(branchWallet.offlineRefundMatched,0);assert.equal(branchWallet.availableMinor,'0');
        assert.ok(!JSON.stringify(branchWallet).includes(refundable.orderId));
        await assert.rejects(auditCompletedCouponRefundWalletLab(auditConfig,{...exactRefund,branchId:id()}),/REFUND_AUDIT_DENIED/);
       }finally{await Promise.all(Object.values(auditConfig).map(p=>p.end()));}
       assert.ok((await native.quote(buyer.sessionToken,refundDelivery)).review);
      }finally{for(const [k,v] of Object.entries(refundPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

     }finally{await terminalFinance.end();for(const [k,v] of Object.entries(priorTerminal)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

    }finally{for(const [k,v] of Object.entries(localCouponPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    const inboxFlags={...planFlags,TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY',TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY',TALA_NATIVE_FOOD_DELIVERY_TIP_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_TIP_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY',TALA_HOSTED_NATIVE_DELIVERY_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_DURABLE_INBOX_ONLY'};
    const beforeInbox=Object.fromEntries(Object.keys(inboxFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,inboxFlags);
    try{
     const {createNativeDeliverySignedInboxLab,receiveNativeDeliveryWebhookIfScopedLab}=await import('../adapters/telegram-native-food-signed-inbox-lab.js');
     const item=await setup(f.config,3,'Entrega personalizada inbox DEMO '+id().slice(0,8),true);
     const closureGroups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}];
     await cfg.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[item.storeId,item.branchId,item.variantId,JSON.stringify(closureGroups)]);
     const deliveryInput={...nativeInput,cart:item.cart,tipMinor:'1000',choices:[{variantId:item.variantId,schemaDigest:customSchemaDigest(closureGroups),selections:[{groupId:'salsa',optionIds:['especial']}]}]};
     const review=await native.quote(buyer.sessionToken,deliveryInput);
     assert.equal(review.quote.tipMinor,'1000');assert.equal(review.quote.driverPayableMinor,'4500');assert.equal(review.quote.platformGrossMinor,'960');
     await assert.rejects(native.confirm(buyer.sessionToken,{...deliveryInput,tipMinor:'1001'},review.review),/REVIEW_CHANGED/);
     await assert.rejects(native.quote(buyer.sessionToken,{...deliveryInput,tipMinor:'50001'}),/TIP_INVALID/);
     const purchase=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:deliveryInput,review:review.review,expectedTotalMinor:'8780',confirmed:true});
     const window=await persistOwnedHostedWindowLab(planCfg,{sessionToken:buyer.sessionToken,orderId:purchase.orderId,paymentId:purchase.paymentId,fulfillment:'delivery'});
     const secret='whsec_'+randomBytes(24).toString('hex'),authority={authenticated:true,canReconcileHostedTest:true};
     const sign=(type:string,obj:Record<string,unknown>)=>{const raw=Buffer.from(JSON.stringify({id:'evt_'+randomBytes(12).toString('hex'),type,livemode:false,data:{object:obj}}));const stamp=Math.floor(Date.now()/1000);return {raw,signature:'t='+stamp+',v1='+createHmac('sha256',secret).update(String(stamp)+'.').update(raw).digest('hex')};};
     const metadata={order_id:purchase.orderId,m8_payment_id:purchase.paymentId},pi='pi_'+randomBytes(12).toString('hex');
     const intent={id:pi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:8780,amount_received:8780,metadata};
     const event=sign('payment_intent.succeeded',intent);
     const remote={id:'cs_test_'+randomBytes(12).toString('hex'),object:'checkout.session',livemode:false,mode:'payment',client_reference_id:purchase.orderId,status:'complete',payment_status:'paid',payment_intent:pi,currency:'mxn',amount_total:8780,expires_at:Math.floor(Date.parse(window.expiresAt)/1000),metadata};
     const session=sign('checkout.session.completed',remote);
     assert.throws(()=>createNativeDeliverySignedInboxLab(cfg.integrationPool,{authenticated:true},secret),/INBOX_DISABLED/);
     const inbox=createNativeDeliverySignedInboxLab(cfg.integrationPool,authority,secret);
     const receive=(e:{raw:Buffer;signature:string})=>receiveNativeDeliveryWebhookIfScopedLab(cfg.integrationPool,authority,secret,e.raw,e.signature,inbox);
     await assert.rejects(receive(event),/INBOX_SCOPE/);
     const {issueNativeDeliveryHostedLinkLab}=await import('../adapters/telegram-hosted-session-lab.js');
     const {createHostedTestClient:linkClientFactory}=await import('../adapters/hosted-test-client-lab.js');
     const linkFlags={TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_LINK_ONLY',TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY',TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'};
     const linkPrior=Object.fromEntries(Object.keys(linkFlags).map(k=>[k,process.env[k]]));
     const issue={sessionToken:buyer.sessionToken,orderId:purchase.orderId,webhookSecret:secret};
     const issueHost={...authority,canCreateHostedTest:true};
     const open={...remote,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+remote.id};
     let posts=0,reads=0;
     const linkClient=linkClientFactory({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
      if(options?.method==='POST'){
       posts++;
       assert.equal((options.headers as Record<string,string>)['Idempotency-Key'],'te-checkout-'+purchase.paymentId);
       const body=new URLSearchParams(String(options.body));
       assert.equal(body.get('line_items[0][price_data][unit_amount]'),'8780');
       assert.equal(body.get('expires_at'),String(remote.expires_at));
       assert.equal((await cfg.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[purchase.intentId])).rowCount,1);
       if(posts===1)throw Error('lost response');
      }else{assert.equal(options?.method,'GET');reads++;}
      return Response.json(open);
     }});
     try{
      Object.assign(process.env,linkFlags);
      delete process.env.TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL;
      await assert.rejects(issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,issue),/LINK_DISABLED/);
      Object.assign(process.env,linkFlags);
      await assert.rejects(issueNativeDeliveryHostedLinkLab(planCfg,linkClient,{authenticated:true},issue),/LINK_DISABLED/);
      await assert.rejects(issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,{...issue,sessionToken:other.sessionToken}),/ORDER_UNAVAILABLE/);
      await assert.rejects(issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,{...issue,orderId:id()}),/ORDER_UNAVAILABLE/);
      assert.equal(posts,0);
      await assert.rejects(issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,issue),/NETWORK_UNCERTAIN/);
      assert.equal((await cfg.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[purchase.intentId])).rowCount,1);
      await assert.rejects(cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,purchase.intentId,'cancel_before_issue'),/NONISSUANCE_CONFLICT/);
      const issued=await issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,issue);
      assert.equal(issued.sessionId,remote.id);assert.equal(issued.url,open.url);assert.equal(issued.totalMinor,'8780');assert.equal(issued.paymentConfirmed,false);assert.equal(issued.commercialReady,false);
      assert.equal((await issueNativeDeliveryHostedLinkLab(planCfg,linkClient,issueHost,issue)).url,issued.url);
      assert.equal(posts,2);assert.equal(reads,2);
      assert.equal((await cfg.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1 AND session_id=$2',[purchase.intentId,remote.id])).rowCount,1);
      assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
     }finally{for(const [k,v] of Object.entries(linkPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
     await assert.rejects(receiveNativeDeliveryWebhookIfScopedLab(cfg.integrationPool,authority,secret,event.raw,event.signature),/INBOX_DISABLED/);
     await assert.rejects(receive({...event,signature:'invalid'}));
     await assert.rejects(receive(sign('payment_intent.succeeded',{...intent,metadata:{...metadata,order_id:id()}})),/INBOX_SCOPE/);
     assert.equal((await receive(event))?.recorded,true);assert.equal((await receive(event))?.recorded,false);
     assert.equal(await inbox.read(purchase.intentId),null);
     await assert.rejects(receive(sign('payment_intent.succeeded',intent)),/INBOX_CONFLICT/);
     assert.equal((await receive(session))?.recorded,true);
     const recovered=await createNativeDeliverySignedInboxLab(cfg.integrationPool,authority,secret).read(purchase.intentId);
     assert.ok(recovered?.kind==='paid');assert.deepEqual(recovered.intentEvent.raw,event.raw);
     const encrypted=(await cfg.integrationPool.query<{sealed:Buffer}>('SELECT sealed FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1 AND kind=$2',[purchase.intentId,'payment_intent.succeeded'])).rows[0]!;
     assert.ok(!encrypted.sealed.includes(event.raw));
     await assert.rejects(cancelUnissuedNativeFoodDeliveryLab(cfg,cancelHost,purchase.intentId,'cancel_before_issue'),/NONISSUANCE_CONFLICT/);
     assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
     assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='pending'",[purchase.paymentId])).rowCount,1);
     const {requireVerifiedOrder}=await import('../adapters/telegram-operator-lab.js');
     await assert.rejects(requireVerifiedOrder(cfg,purchase.orderId),/TELEGRAM_VERIFIED_TEST_PAYMENT_REQUIRED/);
     const {reconcileNativeDeliveryInboxLab,reconcileHostedPaidLab,reconcileHostedExpiredLab}=await import('../adapters/hosted-paid-reconcile-lab.js');
     const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
     let providerMismatch=true,gets=0;
     const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
      assert.equal(options?.method,'GET');gets++;return Response.json(providerMismatch?{...remote,amount_total:8779}:remote);
     }});
     const terminalFlag=process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL;
     try{
      delete process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL;
      await assert.rejects(reconcileNativeDeliveryInboxLab(cfg,client,authority,{intentId:purchase.intentId,secret}),/TERMINAL_DISABLED/);
      process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY';
      await assert.rejects(reconcileNativeDeliveryInboxLab(cfg,client,authority,{intentId:purchase.intentId,secret}));
      assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='pending'",[purchase.paymentId])).rowCount,1);
      const {tickNativeDeliveryHostedRecoveryLab}=await import('../adapters/hosted-recovery-worker-lab.js');
      const {listNativeDeliveryHostedRecoveryLab}=await import('../adapters/hosted-recovery-queue-lab.js');
      const workerFlag=process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL;
      const worker={config:cfg,client,host:authority,webhookSecret:secret,limit:1};
      try{
       delete process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL;
       await assert.rejects(tickNativeDeliveryHostedRecoveryLab(worker),/RECOVERY_WORKER_DISABLED/);
       process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY';
       const page=await listNativeDeliveryHostedRecoveryLab(cfg.integrationPool,authority,{limit:100});
       assert.ok(page.items.some(x=>x.intentId===purchase.intentId));
       await assert.rejects(listNativeDeliveryHostedRecoveryLab(cfg.integrationPool,authority,{limit:0}),/RECOVERY_LIMIT/);
       const stopped=new AbortController();stopped.abort();
       assert.equal((await tickNativeDeliveryHostedRecoveryLab({...worker,signal:stopped.signal})).scanned,0);
       const h=(BigInt('0x'+purchase.intentId.replaceAll('-',''))-1n).toString(16).padStart(32,'0');
       const before=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
       const failed=await tickNativeDeliveryHostedRecoveryLab(worker,before);
       assert.equal(failed.failed,1);assert.equal(failed.reconciled,0);
       providerMismatch=false;
      await assert.rejects(reconcileHostedPaidLab(cfg,client,authority,{intentId:purchase.intentId,secret,fulfillment:'delivery',sessionEvent:{...recovered.sessionEvent,receivedAt:recovered.sessionEvent.receivedAt+1},intentEvent:recovered.intentEvent}),/RECEIPT_REQUIRED/);
       const processed=await tickNativeDeliveryHostedRecoveryLab(worker,before);
       assert.equal(processed.reconciled,1);assert.equal(processed.failed,0);
       assert.equal((await listNativeDeliveryHostedRecoveryLab(cfg.integrationPool,authority,{limit:100})).items.some(x=>x.intentId===purchase.intentId),false);
      }finally{if(workerFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL;else process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL=workerFlag;}

      assert.equal(await reconcileNativeDeliveryInboxLab(cfg,client,authority,{intentId:purchase.intentId,secret}),null);
      assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='succeeded'",[purchase.paymentId])).rowCount,1);
      assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND payment_status='paid'",[purchase.orderId])).rowCount,1);
      assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
      assert.ok(gets>=2);
      // Exercise the same hosted order, not a separate direct PI fixture.
      // Scope dispatch to this exact order and one independent driver.
      const operationalFlags={TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true'};
      const operationalPrior=Object.fromEntries(Object.keys(operationalFlags).map(k=>[k,process.env[k]]));
      Object.assign(process.env,operationalFlags);
      try{
       const merchant=await merchantM1(f.config,item),foreignMerchant=await merchantM1(f.config,s);
       const driver=(await cfg.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Hosted Driver TEST',$2,'driver') RETURNING id",['hosted-driver-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
       await cfg.ordersPool.query("INSERT INTO tala_core_v2.driver_profiles(account_id,approved,is_online,dispatch_heartbeat_at) VALUES($1,true,true,clock_timestamp())",[driver]);
       const opBotId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,opBotToken=opBotId+':'+randomBytes(32).toString('base64url');
       const opConfig={...cfg,botToken:opBotToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','123456788','123456787','123456786','123456785','123456784','123456783'])};
       const proofFor=(n:number,sessionToken:string)=>{
        const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};
        const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(opBotToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
        return {initData:new URLSearchParams({...data,hash}).toString(),sessionToken};
       };
       const mp=proofFor(123456789,merchant.sessionToken),dp=proofFor(987654321,await issueSession(cfg.ordersPool,driver)),fp=proofFor(123456788,foreignMerchant.sessionToken);
       await linkTelegramOperatorLab(opConfig,mp);await linkTelegramOperatorLab(opConfig,dp);await linkTelegramOperatorLab(opConfig,fp);
       await cfg.ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[item.storeId,item.branchId,item.variantId,JSON.stringify([{...closureGroups[0],options:[{...closureGroups[0]!.options[0],extraMinor:'900'}]}])]);
       await requireVerifiedOrder(cfg,purchase.orderId);
       const evidenceGate=process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
       try{
        delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
        await assert.rejects(requireVerifiedOrder(cfg,purchase.orderId),/EVIDENCE_DISABLED/);
       }finally{if(evidenceGate===undefined)delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;else process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL=evidenceGate;}
       const before=await listTelegramOperatorOrdersLab(opConfig,mp,{details:true});
       assert.ok(before.orders.some(o=>o.orderId===purchase.orderId));
       assert.match(JSON.stringify(before),/Salsa: Especial/);
       assert.ok(!(await listTelegramOperatorOrdersLab(opConfig,fp)).orders.some(o=>o.orderId===purchase.orderId));
       const row=(await cfg.ordersPool.query<{version:string}>('SELECT version::text FROM tala_core_v2.orders WHERE id=$1',[purchase.orderId])).rows[0]!;
       let version=row.version;
       await assert.rejects(advanceTelegramMerchantLab(opConfig,{...fp,orderId:purchase.orderId,target:'confirmed',expectedVersion:version,commandKey:id()}));
       for(const target of ['confirmed','preparing','ready'] as const){
        const result=await advanceTelegramMerchantLab(opConfig,{...mp,orderId:purchase.orderId,target,expectedVersion:version,commandKey:id()});
        version=result.version;assert.equal(result.status,target);
       }
       const {nativeDispatchCohort,tickNativeDeliveryDispatchLab,runNativeDeliveryDispatchLab}=await import('../adapters/native-delivery-dispatch-worker-lab.js');
       const dispatchFlags={TALA_HOSTED_NATIVE_DELIVERY_DISPATCH_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_DISPATCH_ONLY',TALA_DISPATCH_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS:driver,CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false'};
       const dispatchPrior=Object.fromEntries(Object.keys(dispatchFlags).map(k=>[k,process.env[k]]));
       try{
        delete process.env.TALA_HOSTED_NATIVE_DELIVERY_DISPATCH_APPROVAL;
        await assert.rejects(tickNativeDeliveryDispatchLab(cfg),/NATIVE_DISPATCH_DISABLED/);
        Object.assign(process.env,dispatchFlags);
        assert.throws(()=>nativeDispatchCohort(process.env,false),/NATIVE_DISPATCH_DISABLED/);
        assert.throws(()=>nativeDispatchCohort({...process.env,TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS:driver+','+driver},true),/COHORT_INVALID/);
        const cursor=(await cfg.integrationPool.query<{intent_id:string}>('SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id<$1 ORDER BY intent_id DESC LIMIT 1',[purchase.intentId])).rows[0]?.intent_id??null;
        await cfg.ordersPool.query("UPDATE tala_core_v2.driver_profiles SET dispatch_heartbeat_at=clock_timestamp()-interval '2 minutes' WHERE account_id=$1",[driver]);
        const noDriver=await tickNativeDeliveryDispatchLab(cfg,cursor);
        assert.equal(noDriver.results.find(x=>x.orderId===purchase.orderId)?.state,'no_driver');
        // The same paid Hosted order must remain ready after refusal or
        // expiry. Each offer goes only to the currently approved cohort.
        const alternate=async(n:number)=>{
         const id2=(await cfg.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Alternate Driver TEST',$2,'driver') RETURNING id",['hosted-alternate-'+id()+'@example.test',await hashPassword(password)])).rows[0]!.id;
         await cfg.ordersPool.query("INSERT INTO tala_core_v2.driver_profiles(account_id,approved,is_online,dispatch_heartbeat_at) VALUES($1,true,true,clock_timestamp())",[id2]);
         const linked=proofFor(n,await issueSession(cfg.ordersPool,id2));
         await linkTelegramOperatorLab(opConfig,linked);return {id:id2,proof:linked};
        };
        const a=await alternate(123456785),b=await alternate(123456784),stalled=await alternate(123456783);
        const offerTo=async(driverId:string)=>{
         process.env.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS=driverId;
         const offer=(await tickNativeDeliveryDispatchLab(cfg,cursor)).results.find(x=>x.orderId===purchase.orderId);
         assert.equal(offer?.state,'offered');assert.ok(offer?.offerId);return offer.offerId;
        };
        const rejectedOffer=await offerTo(a.id);
        await assert.rejects(respondTelegramDigitalOfferLab(opConfig,{...b.proof,offerId:rejectedOffer,accept:true}),/OFFER_DENIED/);
        const declined=await respondTelegramDigitalOfferLab(opConfig,{...a.proof,offerId:rejectedOffer,accept:false});
        assert.ok('declined' in declined&&declined.declined);assert.equal(declined.replayed,false);
        assert.equal((await respondTelegramDigitalOfferLab(opConfig,{...a.proof,offerId:rejectedOffer,accept:false})).replayed,true);
        assert.equal((await tickNativeDeliveryDispatchLab(cfg,cursor)).results.find(x=>x.orderId===purchase.orderId)?.state,'no_driver');
        const timedOffer=await offerTo(b.id);
        // Fixture-only clock shift preserves the 60-second offer duration.
        await cfg.ordersPool.query("UPDATE tala_core_v2.dispatch_offers SET created_at=created_at-interval '61 seconds',expires_at=expires_at-interval '61 seconds' WHERE id=$1 AND state='offered'",[timedOffer]);
        await assert.rejects(respondTelegramDigitalOfferLab(opConfig,{...b.proof,offerId:timedOffer,accept:true}),/OFFER_EXPIRED/);
        assert.equal((await tickNativeDeliveryDispatchLab(cfg,cursor)).results.find(x=>x.orderId===purchase.orderId)?.state,'no_driver');
        const rejectedStates=(await cfg.ordersPool.query<{id:string;state:string}>("SELECT id,state FROM tala_core_v2.dispatch_offers WHERE id=ANY($1::uuid[])",[[rejectedOffer,timedOffer]])).rows;
        assert.equal(rejectedStates.find(x=>x.id===rejectedOffer)?.state,'declined');assert.equal(rejectedStates.find(x=>x.id===timedOffer)?.state,'expired');
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.order_driver_assignments WHERE order_id=$1",[purchase.orderId])).rowCount,0);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='ready' AND payment_status='paid' AND version=$2",[purchase.orderId,version])).rowCount,1);
        assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
        const stalledOffer=await offerTo(stalled.id);
        const firstAssignment=await respondTelegramDigitalOfferLab(opConfig,{...stalled.proof,offerId:stalledOffer,accept:true});
        assert.ok('version' in firstAssignment&&firstAssignment.version&&firstAssignment.status==='assigned');
        const {recoverNativeHostedDeliveryAssignmentLab}=await import('../adapters/stripe-test-dispatch-lab.js');
        const recoveryInput={orderId:purchase.orderId,expectedVersion:String(firstAssignment.version),commandKey:id()};
        const recoveryHost={authenticated:true,canRecoverNativeDeliveryAssignment:true};
        const recoveryFlag=process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL;
        try{
         delete process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL;
         await assert.rejects(recoverNativeHostedDeliveryAssignmentLab(cfg,recoveryHost,recoveryInput),/RECOVERY_DISABLED/);
         process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_ONLY';
         await assert.rejects(recoverNativeHostedDeliveryAssignmentLab(cfg,{authenticated:true},recoveryInput),/RECOVERY_DISABLED/);
         await assert.rejects(recoverNativeHostedDeliveryAssignmentLab(cfg,recoveryHost,recoveryInput),/RECOVERY_NOT_DUE/);
         await cfg.ordersPool.query("UPDATE tala_core_v2.order_driver_assignments SET assigned_at=assigned_at-interval '21 minutes' WHERE order_id=$1 AND driver_id=$2",[purchase.orderId,stalled.id]);
         await assert.rejects(recoverNativeHostedDeliveryAssignmentLab(cfg,recoveryHost,{...recoveryInput,expectedVersion:String(BigInt(recoveryInput.expectedVersion)+1n)}),/ORDER_VERSION_CONFLICT/);
         const releases=await Promise.all([recoverNativeHostedDeliveryAssignmentLab(cfg,recoveryHost,recoveryInput),recoverNativeHostedDeliveryAssignmentLab(cfg,recoveryHost,recoveryInput)]);
         assert.equal(releases.filter(x=>!x.replayed).length,1);
         assert.equal(releases[0]!.status,'ready');assert.equal(releases[0]!.version,releases[1]!.version);
         assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.order_driver_assignments WHERE order_id=$1",[purchase.orderId])).rowCount,0);
         assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='dispatch.assignment.recovered'",[purchase.orderId])).rowCount,1);
         await assert.rejects(respondTelegramDigitalOfferLab(opConfig,{...stalled.proof,offerId:stalledOffer,accept:true}),/OFFER_NO_LONGER_ASSIGNED/);
         await assert.rejects(advanceTelegramDigitalDeliveryLab(opConfig,{...stalled.proof,orderId:purchase.orderId,expectedVersion:releases[0]!.version,commandKey:id(),target:'picked_up'}));
         assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
         assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='succeeded'",[purchase.paymentId])).rowCount,1);
        }finally{if(recoveryFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL;else process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL=recoveryFlag;}
        process.env.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS=driver;
        await cfg.ordersPool.query("UPDATE tala_core_v2.driver_profiles SET dispatch_heartbeat_at=clock_timestamp() WHERE account_id=$1",[driver]);
        const batches=await Promise.all([tickNativeDeliveryDispatchLab(cfg,cursor),tickNativeDeliveryDispatchLab(cfg,cursor)]);
        assert.equal(batches.flatMap(x=>x.results).filter(x=>x.orderId===purchase.orderId&&x.state==='offered').length,1);
        assert.equal((await tickNativeDeliveryDispatchLab(cfg,cursor)).results.find(x=>x.orderId===purchase.orderId)?.state,'idle');
        const controller=new AbortController();let cycles=0;
        const stopped=await runNativeDeliveryDispatchLab(cfg,{intervalMs:5000,signal:controller.signal,onCycle:()=>{cycles++;controller.abort();},onFailure:()=>controller.abort()});
        assert.equal(stopped.ticks,1);assert.equal(cycles,1);
       }finally{for(const [k,v] of Object.entries(dispatchPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
       const offers=await listTelegramDigitalOffersLab(opConfig,dp);
       assert.equal(offers.offers.length,1);assert.equal(offers.offers[0]!.orderId,purchase.orderId);
       const offerId=offers.offers[0]!.offerId;
       const accepted=await Promise.all([respondTelegramDigitalOfferLab(opConfig,{...dp,offerId,accept:true}),respondTelegramDigitalOfferLab(opConfig,{...dp,offerId,accept:true})]);
       assert.equal(accepted.filter(x=>!x.replayed).length,1);
       const assignment=accepted[0]!;
       assert.ok('version' in assignment&&assignment.version&&assignment.status==='assigned');
       const pickup=await advanceTelegramDigitalDeliveryLab(opConfig,{...dp,orderId:purchase.orderId,expectedVersion:String(assignment.version),commandKey:id(),target:'picked_up'});
       const transit=await advanceTelegramDigitalDeliveryLab(opConfig,{...dp,orderId:purchase.orderId,expectedVersion:pickup.version,commandKey:id(),target:'on_the_way'});
       const {recoverNativeHostedDeliveryAssignmentLab}=await import('../adapters/stripe-test-dispatch-lab.js');
       const postPickupRecoveryFlag=process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL;
       try{
        process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_ONLY';
        await assert.rejects(recoverNativeHostedDeliveryAssignmentLab(cfg,{authenticated:true,canRecoverNativeDeliveryAssignment:true},{orderId:purchase.orderId,expectedVersion:transit.version,commandKey:id()}),isError('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
       }finally{if(postPickupRecoveryFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL;else process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL=postPickupRecoveryFlag;}
       // An incident is evidence for review, never a custody/payment transition.
       const {reportTelegramDigitalDeliveryIncidentLab}=await import('../adapters/telegram-operator-lab.js');
       const incidentFlag=process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL;
       const incident={...dp,orderId:purchase.orderId,expectedVersion:transit.version,commandKey:id(),reason:'customer_unreachable' as const};
       try{
        delete process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL;
        await assert.rejects(reportTelegramDigitalDeliveryIncidentLab(opConfig,incident),/INCIDENT_DISABLED/);
        process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_REPORT_ONLY';
        await assert.rejects(reportTelegramDigitalDeliveryIncidentLab(opConfig,{...incident,...fp}));
        await assert.rejects(reportTelegramDigitalDeliveryIncidentLab(opConfig,{...incident,expectedVersion:String(BigInt(transit.version)+1n)}),/ORDER_VERSION_CONFLICT/);
        const reports=await Promise.all([reportTelegramDigitalDeliveryIncidentLab(opConfig,incident),reportTelegramDigitalDeliveryIncidentLab(opConfig,incident)]);
        assert.equal(reports.filter(x=>!x.replayed).length,1);
        assert.equal(reports[0]!.incidentId,reports[1]!.incidentId);
        assert.equal(reports[0]!.reviewRequired,true);
        await assert.rejects(reportTelegramDigitalDeliveryIncidentLab(opConfig,{...incident,reason:'vehicle_issue'}),/INCIDENT_IDEMPOTENCY_CONFLICT/);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.order_events WHERE order_id=$1 AND data->>'type'='native_delivery_incident_reported'",[purchase.orderId])).rowCount,1);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='on_the_way' AND payment_status='paid' AND version=$2",[purchase.orderId,transit.version])).rowCount,1);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.order_driver_assignments WHERE order_id=$1 AND driver_id=$2",[purchase.orderId,driver])).rowCount,1);
        assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='succeeded'",[purchase.paymentId])).rowCount,1);
        assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
       }finally{if(incidentFlag===undefined)delete process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL;else process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL=incidentFlag;}
       // Tracking must use the same verified Hosted order and assigned driver.
       const trackBuyer=proofFor(123456787,buyer.sessionToken),trackOther=proofFor(123456786,other.sessionToken);
       await linkTelegramCustomerLab(opConfig,trackBuyer);await linkTelegramCustomerLab(opConfig,trackOther);
       const trackingProof={...trackBuyer,orderId:purchase.orderId};
       const gps={...dp,orderId:purchase.orderId,latitude:1.0031,longitude:1.0041,accuracyMeters:20,sequence:'1',observedAt:new Date().toISOString()};
       const trackingFlags={TALA_TELEGRAM_TRACKING_APPROVAL:'I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY',TALA_OSRM_ROUTE_APPROVAL:'I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY'};
       const trackingPrior=Object.fromEntries(Object.keys(trackingFlags).map(k=>[k,process.env[k]]));
       try{
        delete process.env.TALA_TELEGRAM_TRACKING_APPROVAL;
        await assert.rejects(shareTelegramDeliveryLocationLab(opConfig,{...gps,consent:true}),/SHARE_DISABLED/);
        assert.equal((await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof)).location,null);
        Object.assign(process.env,trackingFlags);
        assert.equal((await recordTelegramDigitalLocationLab(opConfig,gps)).accepted,true);
        assert.equal((await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof)).location,null);
        await assert.rejects(shareTelegramDeliveryLocationLab(opConfig,{...gps,...fp,consent:true}));
        assert.equal((await shareTelegramDeliveryLocationLab(opConfig,{...gps,consent:true})).shared,true);
        const tracked=await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof);
        assert.equal(tracked.status,'on_the_way');assert.equal(tracked.location?.latitude,1);assert.equal(tracked.location?.longitude,1);assert.equal(tracked.location?.approximate,true);
        assert.doesNotMatch(JSON.stringify(tracked),/driverId|subjectHash|sequence|Destino ficticio|1\.0031|1\.0041/);
        await assert.rejects(readTelegramSharedDeliveryTrackingLab(opConfig,{...trackOther,orderId:purchase.orderId}));
        let routeCalls=0;
        const routing={...opConfig,trackingRoute:{locationsPool,cipher:config.cipher,route:async(p:{origin:{latitude:number;longitude:number};destination:{latitude:number;longitude:number}})=>{
         routeCalls++;assert.deepEqual(p.origin,{latitude:1,longitude:1});assert.deepEqual(p.destination,data.point);
         return {source:'osrm_local_lab' as const,distanceMeters:700,durationSeconds:121,geometry:[[1,1],[1.01,1.01]] as const,trafficVerified:false as const,commercialReady:false as const};
        }}};
        const estimate=await readTelegramSharedDeliveryTrackingLab(routing,trackingProof);
        assert.equal(estimate.etaMinutes,3);assert.equal(estimate.routeDistanceMeters,700);assert.equal(routeCalls,1);
        // Consent revoked while the route is being calculated must suppress all GPS/ETA.
        const revokedDuringRoute={...routing,trackingRoute:{...routing.trackingRoute,route:async(p:Parameters<typeof routing.trackingRoute.route>[0])=>{
         const result=await routing.trackingRoute.route(p);await stopTelegramDeliveryLocationLab(opConfig,{...dp,orderId:purchase.orderId});return result;
        }}};
        const stopped=await readTelegramSharedDeliveryTrackingLab(revokedDuringRoute,trackingProof);
        assert.equal(stopped.location,null);assert.equal(stopped.etaMinutes,null);
        assert.equal((await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof)).location,null);
        // Keep the real M2 two-second minimum between new GPS samples.
        await new Promise(resolve=>setTimeout(resolve,2100));
        const refreshed={...gps,sequence:'2',observedAt:new Date().toISOString()};
        assert.equal((await shareTelegramDeliveryLocationLab(opConfig,{...refreshed,consent:true})).shared,true);
        await cfg.integrationPool.query("UPDATE tala_integration_v2.telegram_order_location_shares SET expires_at=clock_timestamp()-interval '1 second' WHERE order_id=$1",[purchase.orderId]);
        assert.equal((await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof)).location,null);
        await new Promise(resolve=>setTimeout(resolve,2100));
        assert.equal((await shareTelegramDeliveryLocationLab(opConfig,{...gps,sequence:'3',observedAt:new Date().toISOString(),consent:true})).shared,true);
       }finally{for(const [k,v] of Object.entries(trackingPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
       await assert.rejects(issueLinkedStripeTestDeliveryPin(cfg,{sessionToken:other.sessionToken,orderId:purchase.orderId}),isError('M11_CUSTOMER_DELIVERY_NOT_FOUND'));
       const pinFlags={TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_HANDOFF_ONLY',TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY'};
       const pinPrior=Object.fromEntries(Object.keys(pinFlags).map(k=>[k,process.env[k]]));
       const pin=await (async()=>{
        try{
         Object.assign(process.env,pinFlags);
         const {issueNativeFoodHandoffPinLab}=await import('../adapters/telegram-native-food-order-read-lab.js');
         assert.equal(await issueNativeFoodHandoffPinLab(planCfg,other.sessionToken,'delivery',purchase.orderId.slice(0,8)),null);
         assert.equal(await issueNativeFoodHandoffPinLab(planCfg,buyer.sessionToken,'pickup',purchase.orderId.slice(0,8)),null);
         const issued=await issueNativeFoodHandoffPinLab(planCfg,buyer.sessionToken,'delivery',purchase.orderId.slice(0,8));
         assert.ok(issued);assert.equal(issued.fulfillment,'delivery');assert.equal(issued.expiresInSeconds,600);return issued;
        }finally{for(const [k,v] of Object.entries(pinPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
       })();
       const command={...dp,orderId:purchase.orderId,expectedVersion:transit.version,commandKey:id(),pin:pin.pin};
       await assert.rejects(finishTelegramDigitalDeliveryLab(opConfig,{...command,commandKey:id(),pin:pin.pin==='10000000'?'10000001':'10000000'}),(e:unknown)=>e instanceof OrderServiceError&&e.code==='PIN_INVALID');
       let delivered:Awaited<ReturnType<typeof finishTelegramDigitalDeliveryLab>>|undefined;
       const adminFlags={CORE_V2_INTEGRATION_WRITES_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB',TALA_ADMIN_M4_APPROVAL:'I_APPROVE_M4_PRIVILEGED_SESSION_ONLY',TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY'};
       const adminPrior=Object.fromEntries(Object.keys(adminFlags).map(k=>[k,process.env[k]]));
       try{
        Object.assign(process.env,adminFlags);
        const {readDeliveryIncidentsAdminLab,closeDeliveredIncidentAdminLab,createM4AdminBrowserLogin,reviewOpenDeliveryIncidentAdminLab,listOpenDeliveryIncidentsAdminLab}=await import('../src/admin-view-lab.js');
        const {beginLabTotpEnrollment,confirmLabTotpEnrollment}=await import('../../users/src/auth.js');
        const {totpCode}=await import('../../users/src/totp.js');
        const email='incident-admin-'+id()+'@example.test',secret=cfg.usersPasswordPepper,emailSecret=randomBytes(32),totpSecret=randomBytes(32);
        const reg=await registerCredentialedPendingUser(cfg.usersPool,{email,displayName:'Incident admin LAB',password,secret,idempotencyKey:id()});
        const userId=reg.user.id,challenge=await issueLabEmailChallenge(cfg.usersPool,{userId,secret:emailSecret});
        await verifyLabEmailChallenge(cfg.usersPool,{userId,actorId:userId,token:challenge.token,secret:emailSecret,expectedVersion:1,idempotencyKey:id()});
        const base=await loginLabUser(cfg.usersPool,{email,password,secret});
        const enrollment=await beginLabTotpEnrollment(cfg.usersPool,{sessionToken:base.sessionToken,secret,totpSecret,currentPassword:password});
        const frame=Math.floor(Date.now()/30000);
        await confirmLabTotpEnrollment(cfg.usersPool,{sessionToken:base.sessionToken,secret,totpSecret,code:totpCode(enrollment.secretBase32,frame)});
        await cfg.usersPool.query("UPDATE tala_users_v2.account_roles SET role='staff' WHERE account_id=$1",[userId]);
        const access=createM4AdminBrowserLogin(cfg.usersPool,secret,totpSecret);
        const sessionToken=await access.browserLogin.login({email,password,totpCode:totpCode(enrollment.secretBase32,frame+1)});
        const review={sessionToken,orderId:purchase.orderId,incidentId:incident.commandKey,expectedVersion:transit.version,decision:'custody_review' as const};
        await assert.rejects(reviewOpenDeliveryIncidentAdminLab(cfg,{...review,sessionToken:base.sessionToken}));
        await assert.rejects(reviewOpenDeliveryIncidentAdminLab(cfg,{...review,incidentId:id()}),/REVIEW_SCOPE/);
        const reviews=await Promise.all([reviewOpenDeliveryIncidentAdminLab(cfg,review),reviewOpenDeliveryIncidentAdminLab(cfg,review)]);
        assert.equal(reviews.filter(x=>!x.replayed).length,1);
        const listed=(await listOpenDeliveryIncidentsAdminLab(cfg,sessionToken)).incidents.find(x=>x.incidentId===incident.commandKey);
        assert.equal(listed?.reviewDecision,'custody_review');assert.equal(listed?.status,'on_the_way');
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='on_the_way' AND payment_status='paid' AND version=$2",[purchase.orderId,transit.version])).rowCount,1);
        await assert.rejects(closeDeliveredIncidentAdminLab(cfg,review));
        delivered=await finishTelegramDigitalDeliveryLab(opConfig,command);
        assert.equal(delivered.status,'delivered');assert.equal(delivered.cashCollected,false);
        const read={sessionToken,orderId:purchase.orderId},close={...read,incidentId:incident.commandKey,expectedVersion:delivered.version};
        await assert.rejects(readDeliveryIncidentsAdminLab(cfg,{...read,sessionToken:buyer.sessionToken}));
        await assert.rejects(closeDeliveredIncidentAdminLab(cfg,{...close,sessionToken:base.sessionToken}));
        const open=await readDeliveryIncidentsAdminLab(cfg,read);
        assert.equal(open.incidents.length,1);assert.equal(open.incidents[0]?.closed,false);
        await assert.rejects(closeDeliveredIncidentAdminLab(cfg,{...close,incidentId:id()}),/TERMINAL_PROOF_REQUIRED/);
        await assert.rejects(closeDeliveredIncidentAdminLab(cfg,{...close,expectedVersion:String(BigInt(delivered.version)+1n)}),/ORDER_VERSION_CONFLICT/);
        const results=await Promise.all([closeDeliveredIncidentAdminLab(cfg,close),closeDeliveredIncidentAdminLab(cfg,close)]);
        assert.equal(results.filter(x=>!x.replayed).length,1);
        assert.equal((await readDeliveryIncidentsAdminLab(cfg,read)).incidents[0]?.closed,true);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.order_events WHERE order_id=$1 AND actor_role='admin' AND actor_id=$2 AND data->>'type'='native_delivery_incident_closed'",[purchase.orderId,userId])).rowCount,1);
        assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='delivered' AND payment_status='paid' AND version=$2",[purchase.orderId,delivered.version])).rowCount,1);
        await access.browserLogin.logout(sessionToken);await assert.rejects(closeDeliveredIncidentAdminLab(cfg,close));
       }finally{for(const [k,v] of Object.entries(adminPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
       assert.ok(delivered);
       try{
        process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_REPORT_ONLY';
        await assert.rejects(reportTelegramDigitalDeliveryIncidentLab(opConfig,{...incident,commandKey:id(),expectedVersion:delivered.version}),/INCIDENT_STATE/);
       }finally{if(incidentFlag===undefined)delete process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL;else process.env.TALA_NATIVE_DELIVERY_INCIDENT_APPROVAL=incidentFlag;}
       const terminalTrackingFlag=process.env.TALA_TELEGRAM_TRACKING_APPROVAL;
       try{
        process.env.TALA_TELEGRAM_TRACKING_APPROVAL='I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY';
        assert.equal((await readTelegramSharedDeliveryTrackingLab(opConfig,trackingProof)).location,null);
        await assert.rejects(shareTelegramDeliveryLocationLab(opConfig,{...gps,sequence:'4',observedAt:new Date().toISOString(),consent:true}));
       }finally{if(terminalTrackingFlag===undefined)delete process.env.TALA_TELEGRAM_TRACKING_APPROVAL;else process.env.TALA_TELEGRAM_TRACKING_APPROVAL=terminalTrackingFlag;}
       assert.equal((await finishTelegramDigitalDeliveryLab(opConfig,command)).replayed,true);
       const terminal=(await cfg.ordersPool.query<{status:string;payment_status:string;events:number;consumed:boolean}>("SELECT o.status,o.payment_status,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=o.id AND event_type='order.delivered') AS events,h.pin_consumed_at IS NOT NULL AS consumed FROM tala_core_v2.orders o JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id WHERE o.id=$1",[purchase.orderId])).rows[0];
       assert.deepEqual(terminal,{status:'delivered',payment_status:'paid',events:1,consumed:true});
       assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
       // G5: close the SAME hosted order using M3/M5/M10, not a direct PI
       // fixture or a second purchase. Do not post a simulated bank payout.
       const receipt=await readTelegramBuyerReceiptLab(config,{...cp,orderId:purchase.orderId});
       assert.equal(receipt.status,'delivered');assert.equal(receipt.paymentStatus,'paid');
       assert.equal(receipt.tipMinor,'1000');assert.equal(receipt.itemsMinor,'4000');assert.equal(receipt.serviceFeeMinor,'280');assert.deepEqual(receipt.lines[0]?.modifierLabels,['Salsa: Especial']);assert.equal(receipt.totalMinor,'8780');
       await assert.rejects(readTelegramBuyerReceiptLab(config,{...op,orderId:purchase.orderId}));
       const {readNativeFoodOrderLab,NATIVE_FOOD_ORDER_READ_APPROVAL}=await import('../adapters/telegram-native-food-order-read-lab.js');
       const readFlag=process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL;
       try{
        delete process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL;
        await assert.rejects(readNativeFoodOrderLab(planCfg,buyer.sessionToken,'delivery'),/ORDER_READ_DISABLED/);
        process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL=NATIVE_FOOD_ORDER_READ_APPROVAL;
        const reference=purchase.orderId.slice(0,8);
        const nativeReceipt=await readNativeFoodOrderLab(planCfg,buyer.sessionToken,'delivery',reference);
        assert.equal(nativeReceipt?.orderId,purchase.orderId);assert.equal(nativeReceipt?.status,'delivered');assert.equal(nativeReceipt?.totalMinor,'8780');assert.equal(nativeReceipt?.paymentStatus,'paid');assert.deepEqual(nativeReceipt?.lines[0]?.modifierLabels,['Salsa: Especial']);
        assert.equal(await readNativeFoodOrderLab(planCfg,other.sessionToken,'delivery',reference),null);
        assert.equal(await readNativeFoodOrderLab(planCfg,buyer.sessionToken,'pickup',reference),null);
        await assert.rejects(readNativeFoodOrderLab(planCfg,buyer.sessionToken,'delivery','bad'),/REFERENCE_INVALID/);
        const {createNativeFoodTelegramNotifier,nativeFoodNoticesRequested}=await import(new URL('../adapters/native-food-telegram-notices.mjs',import.meta.url).href);
        const noticeFlag=process.env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL;
        try{
         delete process.env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL;
         assert.equal(nativeFoodNoticesRequested(process.env,true),false);
         process.env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL='I_APPROVE_ISOLATED_NATIVE_FOOD_NOTICES_ONLY';
         assert.throws(()=>nativeFoodNoticesRequested(process.env,false),/NOTICES_DISABLED/);
         assert.throws(()=>nativeFoodNoticesRequested({...process.env,CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'},true),/NOTICES_DISABLED/);
         let consent=false;
         const registration={async withNoticeRecipient<T>(recipient:number,work:(db:import('pg').PoolClient,customerId:string,buyerId:string)=>Promise<T>){
          if(!consent)throw Error('TELEGRAM_CURRENT_CONSENT_REQUIRED');
          const identity=recipient===123456789?buyer:other;
          const db=await cfg.integrationPool.connect();
          try{await db.query('BEGIN');const result=await work(db,identity.m4Id,identity.buyerId);await db.query('COMMIT');return result;}
          catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
         }};
         const allowed=new Set(['123456789','987654321']);
         const notifier=createNativeFoodTelegramNotifier(planCfg,registration,allowed);
         let attempts=0,delivered=0;
         const send=async(recipient:number,message:{text:string;protect_content:boolean})=>{
          if(!message.text.includes(reference))return;
          assert.equal(recipient,123456789);assert.equal(message.protect_content,true);assert.match(message.text,/entregado/);
          attempts++;if(attempts===1)throw Error('CI_SEND_UNAVAILABLE');delivered++;
         };
         await notifier(send);assert.equal(attempts,0);
         consent=true;await notifier(send);assert.equal(attempts,1);
         assert.equal((await cfg.integrationPool.query("SELECT 1 FROM tala_integration_v2.native_food_telegram_notices WHERE intent_id=$1 AND status='delivered'",[purchase.intentId])).rowCount,0);
         await createNativeFoodTelegramNotifier(planCfg,registration,allowed)(send);
         assert.equal(attempts,2);assert.equal(delivered,1);
         await createNativeFoodTelegramNotifier(planCfg,registration,allowed)(send);
         assert.equal(attempts,2);
         assert.equal((await cfg.integrationPool.query("SELECT 1 FROM tala_integration_v2.native_food_telegram_notices WHERE intent_id=$1 AND status='delivered'",[purchase.intentId])).rowCount,1);
        }finally{if(noticeFlag===undefined)delete process.env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL;else process.env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL=noticeFlag;}
       }finally{if(readFlag===undefined)delete process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL;else process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL=readFlag;}
       const financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL,max:8}),notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL,max:8}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL,max:8});
       try{
        const keys={orders:{stripe01:randomBytes(32)},logistics:{stripe01:randomBytes(32)},payments:{stripe01:randomBytes(32)}} satisfies IssuerKeys;
        const downstream={...cfg,financePool,notificationPool,analyticsPool,kid:'stripe01',keys};
        const authority={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true},auditHost={authenticated:true,canAuditHeldFinance:true};
        await assert.rejects(connectCompletedStripeTestDelivery(downstream,{...authority,canRecordHeldFinance:false},purchase.orderId),isError('M11_DELIVERY_HOST_FORBIDDEN'));
        assert.equal((await auditCompletedDeliveryFinance(downstream,auditHost,[purchase.orderId])).entries[0]?.reason,'M3_ALLOCATION_MISSING');
        const {nativeDeliveryHeldWorkerRequested,tickNativeDeliveryHeldWorkerLab,runNativeDeliveryHeldWorkerLab}=await import('../adapters/native-delivery-held-worker-lab.js');
        const heldFlags={TALA_HOSTED_NATIVE_DELIVERY_HELD_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_HELD_WORKER_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false'};
        const heldPrior=Object.fromEntries(Object.keys(heldFlags).map(k=>[k,process.env[k]]));
        try{
         delete process.env.TALA_HOSTED_NATIVE_DELIVERY_HELD_WORKER_APPROVAL;
         await assert.rejects(tickNativeDeliveryHeldWorkerLab(downstream),/WORKER_DISABLED/);
         Object.assign(process.env,heldFlags);
         assert.throws(()=>nativeDeliveryHeldWorkerRequested(process.env,false),/WORKER_DISABLED/);
         assert.throws(()=>nativeDeliveryHeldWorkerRequested({...process.env,CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'true'},true),/WORKER_DISABLED/);
         const before=(await cfg.integrationPool.query<{intent_id:string}>('SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id<$1 ORDER BY intent_id DESC LIMIT 1',[purchase.intentId])).rows[0]?.intent_id??null;
         const failedFinance=new Proxy(financePool,{get(target,key){if(key==='connect')return async()=>{throw Error('CI_FINANCE_UNAVAILABLE');};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
         assert.ok((await tickNativeDeliveryHeldWorkerLab({...downstream,financePool:failedFinance},before)).retry>=1);
         assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[purchase.orderId])).rowCount,0);
         assert.ok((await tickNativeDeliveryHeldWorkerLab(downstream,before)).posted>=1);
         assert.ok((await tickNativeDeliveryHeldWorkerLab(downstream,before)).present>=1);
         const controller=new AbortController();let cycles=0;
         const stopped=await runNativeDeliveryHeldWorkerLab(downstream,{intervalMs:5000,signal:controller.signal,onCycle:()=>{cycles++;controller.abort();},onFailure:()=>controller.abort()});
         assert.equal(stopped.ticks,1);assert.equal(cycles,1);
        }finally{for(const [k,v] of Object.entries(heldPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
        const posted=await connectCompletedStripeTestDelivery(downstream,authority,purchase.orderId);
        assert.equal(posted.paymentMethod,'stripe');assert.equal(posted.journalReplayed,true);assert.equal(posted.driverClaimReplayed,true);
        assert.equal(posted.merchantPendingMinor,'3320');assert.equal(posted.driverPendingMinor,'4500');
        assert.equal(posted.withdrawable,false);assert.equal(posted.externalTransfersEnabled,false);
        const replay=await connectCompletedStripeTestDelivery(downstream,authority,purchase.orderId);
        assert.equal(replay.journalId,posted.journalId);assert.equal(replay.driverClaimId,posted.driverClaimId);assert.equal(replay.duplicateEvent,true);assert.equal(replay.journalReplayed,true);assert.equal(replay.driverClaimReplayed,true);
        assert.equal((await financePool.query("SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held'",[purchase.orderId])).rowCount,1);
        assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1 AND original_journal_id=$2',[purchase.orderId,posted.journalId])).rowCount,1);
        const deliveredConsumers=await cfg.integrationPool.query<{consumer:string;state:string}>("SELECT consumer,state FROM tala_integration_v2.deliveries WHERE event_id=$1 AND consumer IN ('analytics','notifications') ORDER BY consumer",[posted.eventId]);
        assert.deepEqual(deliveredConsumers.rows,[{consumer:'analytics',state:'delivered'},{consumer:'notifications',state:'delivered'}]);
        const audit=await auditCompletedDeliveryFinance(downstream,auditHost,[purchase.orderId]);
        assert.equal(audit.matched,1);assert.equal(audit.needsReview,0);assert.equal(audit.stripeTestBankUnsettledMinor,'8780');assert.equal(audit.cashCustodyUnsettledMinor,'0');
        assert.equal(audit.merchantHeldMinor,'3320');assert.equal(audit.driverHeldMinor,'4500');assert.equal(audit.platformHeldMinor,'960');
        assert.equal(audit.availableMinor,'0');assert.equal(audit.withdrawalsAuthorized,false);
        assert.equal(audit.entries[0]?.stripeChargeState,'unposted');
        const {auditCompletedNativeHostedFoodLab}=await import('../adapters/native-food-hosted-audit-lab.js');
        const proof=await auditCompletedNativeHostedFoodLab(downstream,purchase.orderId.slice(0,8));
        assert.equal(proof.status,'HOSTED_FOOD_INTERNAL_AUDIT_PASS');assert.equal(proof.totalMinor,'8780');assert.equal(proof.driverMinor,'4500');assert.equal(proof.remoteStripeTestCertified,false);
        await assert.rejects(auditCompletedNativeHostedFoodLab(downstream,'bad'),/AUDIT_DENIED/);
        const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
        const walletScope={storeId:item.storeId,branchId:item.branchId};
        const readOnlyInventory=new pg.Pool({connectionString:urls.restaurants,options:'-c default_transaction_read_only=on'});
        const walletAudit=await (async()=>{try{return await auditCreceBranchWalletLab({...downstream,restaurantsPool:readOnlyInventory},auditHost,walletScope);}finally{await readOnlyInventory.end();}})();
        assert.equal(walletAudit.state,'recent_hosted_sample_matched');assert.equal(walletAudit.matched,1);
        assert.equal(walletAudit.sampledOrders,1);assert.equal(walletAudit.needsReview,0);
        assert.equal(walletAudit.completeReconciliation,false);assert.equal(walletAudit.remoteStripeTestCertified,false);
        assert.equal(walletAudit.availableMinor,'0');assert.equal(walletAudit.financialWrites,false);
        assert.ok(!JSON.stringify(walletAudit).includes(purchase.orderId));
        const unavailableEvidence=new Proxy(downstream.paymentsPool,{get(target,key){
         if(key==='query')return async(...args:unknown[])=>{
          if(typeof args[0]==='string'&&args[0].includes('hosted_test_terminal_evidence'))throw Error('CI_M8_EVIDENCE_UNAVAILABLE');
          return Reflect.apply(target.query,target,args);
         };
         const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
        }});
        const unresolved=await auditCreceBranchWalletLab({...downstream,paymentsPool:unavailableEvidence},auditHost,walletScope);
        assert.equal(unresolved.state,'needs_review');assert.equal(unresolved.matched,0);assert.equal(unresolved.needsReview,1);
        assert.equal(unresolved.availableMinor,'0');assert.equal(unresolved.completeReconciliation,false);
        await assert.rejects(auditCreceBranchWalletLab(downstream,{authenticated:true},walletScope),/RECONCILIATION_DENIED/);
        await assert.rejects(auditCreceBranchWalletLab(downstream,auditHost,{...walletScope,branchId:id()}),/RECONCILIATION_DENIED/);
        await assert.rejects(auditCreceBranchWalletLab(downstream,auditHost,{...walletScope,orderId:purchase.orderId} as typeof walletScope),/RECONCILIATION_DENIED/);
        const noOrders=await setup(f.config,1,'Wallet sin pedidos '+id().slice(0,8));
        const emptyWallet=await auditCreceBranchWalletLab(downstream,auditHost,{storeId:noOrders.storeId,branchId:noOrders.branchId});
        assert.equal(emptyWallet.state,'no_recent_movements');assert.equal(emptyWallet.sampledOrders,0);
        assert.equal(emptyWallet.completeReconciliation,false);
        const livePrior=process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED;
        try{process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED='true';await assert.rejects(auditCreceBranchWalletLab(downstream,auditHost,walletScope),/RECONCILIATION_DENIED/);}
        finally{if(livePrior===undefined)delete process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED;else process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED=livePrior;}
        const exact=await import('../adapters/native-food-hosted-audit-lab.js');
        await assert.rejects(exact.auditCompletedNativeHostedFoodOrderLab(downstream,purchase.orderId,noOrders.restaurantId),/AUDIT_DENIED/);
        assert.deepEqual(await physical(f.config,item),{m6:2,m1:2});
       }finally{await Promise.all([financePool.end(),notificationPool.end(),analyticsPool.end()]);}
      }finally{for(const [k,v] of Object.entries(operationalPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
      // Full refund before fulfillment on a separate native hosted purchase.
      const refundItem=await setup(f.config,3,'Entrega reembolso DEMO '+id().slice(0,8),true);
      const customGroups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}];
      const customize=async(row:typeof refundItem)=>{
       await cfg.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row.storeId,row.branchId,row.variantId,JSON.stringify(customGroups)]);
       return {...nativeInput,cart:row.cart,tipMinor:'1000',choices:[{variantId:row.variantId,schemaDigest:customSchemaDigest(customGroups),selections:[{groupId:'salsa',optionIds:['especial']}]}]};
      };
      const refundInput=await customize(refundItem);
      const refundQuote=await native.quote(buyer.sessionToken,refundInput);
      const refundable=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:refundInput,review:refundQuote.review,expectedTotalMinor:'8780',confirmed:true});
      assert.deepEqual(await physical(f.config,refundItem),{m6:2,m1:2});
      // A reservation changes the signed inventory snapshot. Do not reuse
      // the old review to create a second purchase; recover the committed IDs.
      await assert.rejects(reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:refundInput,review:refundQuote.review,expectedTotalMinor:'8780',confirmed:true}),/REVIEW_CHANGED/);
      const refundWindow=await persistOwnedHostedWindowLab(planCfg,{sessionToken:buyer.sessionToken,orderId:refundable.orderId,paymentId:refundable.paymentId,fulfillment:'delivery'});
      const {recoverOwnedNativeDeliveryLab:recoverConfiguredDelivery}=await import('../adapters/owned-checkout-plan-lab.js');
      const replay=await recoverConfiguredDelivery(planCfg,buyer.sessionToken);
      assert.equal(replay?.orderId,refundable.orderId);assert.equal(replay?.paymentId,refundable.paymentId);
      assert.deepEqual(await physical(f.config,refundItem),{m6:2,m1:2});
      await cfg.ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[refundItem.storeId,refundItem.branchId,refundItem.variantId,JSON.stringify([{...customGroups[0],options:[{...customGroups[0]!.options[0],extraMinor:'900'}]}])]);
      await cfg.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[refundable.intentId]);
      const refundMeta={order_id:refundable.orderId,m8_payment_id:refundable.paymentId},refundPi='pi_'+randomBytes(12).toString('hex');
      const refundRemote={...remote,amount_total:8780,id:'cs_test_'+randomBytes(12).toString('hex'),client_reference_id:refundable.orderId,metadata:refundMeta,payment_intent:refundPi,expires_at:Math.floor(Date.parse(refundWindow.expiresAt)/1000)};
      const refundPaymentEvent=sign('payment_intent.succeeded',{...intent,id:refundPi,metadata:refundMeta,amount:8780,amount_received:8780});
      const refundSessionEvent=sign('checkout.session.completed',refundRemote);
      await receive(refundPaymentEvent);await receive(refundSessionEvent);
      const refundHostedClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async()=>Response.json(refundRemote)});
      await reconcileNativeDeliveryInboxLab(cfg,refundHostedClient,authority,{intentId:refundable.intentId,secret});
      const {requestFullStripeTestCancellation}=await import('../adapters/stripe-test-checkout-lab.js');
      const {receiveNativeFoodRefundIfScopedLab,NATIVE_FOOD_REFUND_APPROVAL}=await import('../adapters/telegram-native-food-refund-lab.js');
      const refundHost={authenticated:true,canRequestFullStripeTestCancellation:true,canReconcileStripeTest:true};
      let refundPosts=0;
      const refundClient=await createM8StripeTestClient({apiKey:'sk_test_TALA_OFFLINE_REFUND_ONLY',transport:async(url,opts)=>{
       assert.equal(String(url),'https://api.stripe.com/v1/refunds');assert.equal(opts?.method,'POST');refundPosts++;
       const params=new URLSearchParams(String(opts?.body)),refundId=params.get('metadata[m8_refund_id]')!;
       assert.equal(params.get('payment_intent'),refundPi);assert.equal(params.get('amount'),'8780');
       return Response.json({id:'re_TalaOffline'+refundId.replace(/-/g,''),object:'refund',livemode:false,amount:8780,currency:'mxn',status:'pending',payment_intent:refundPi,metadata:{m8_refund_id:refundId}});
      }});
      await assert.rejects(requestFullStripeTestCancellation(cfg,refundClient,refundHost,purchase.intentId),/CANCELLATION_NOT_ALLOWED/);
      assert.equal(refundPosts,0);
      const originalEvidenceGate=process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
      try{
       delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
       await assert.rejects(requestFullStripeTestCancellation(cfg,refundClient,refundHost,refundable.intentId),/EVIDENCE_DISABLED/);
       assert.equal(refundPosts,0);
      }finally{if(originalEvidenceGate===undefined)delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;else process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL=originalEvidenceGate;}
      const requested=await requestFullStripeTestCancellation(cfg,refundClient,refundHost,refundable.intentId);
      assert.equal(refundPosts,1);
      const refundObj={id:requested.stripeRefundId,object:'refund',livemode:false,amount:8780,currency:'mxn',status:'succeeded',payment_intent:refundPi,metadata:{m8_refund_id:requested.refundId}};
      const refundEvent=sign('refund.updated',refundObj);
      const refundFlag=process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL;
      try{
       delete process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL;
       await assert.rejects(receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,refundEvent.raw,refundEvent.signature),/REFUND_DISABLED/);
       process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL=NATIVE_FOOD_REFUND_APPROVAL;
       await assert.rejects(receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,refundEvent.raw,'invalid'));
       const wrong=sign('refund.updated',{...refundObj,metadata:{m8_refund_id:id()}});
       await assert.rejects(receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,wrong.raw,wrong.signature),/REFUND_SCOPE/);
       const wrongAmount=sign('refund.updated',{...refundObj,amount:8779});
       await assert.rejects(receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,wrongAmount.raw,wrongAmount.signature),/REFUND_SCOPE/);
       assert.deepEqual(await physical(f.config,refundItem),{m6:2,m1:2});
       assert.equal((await cfg.ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND status='received' AND payment_status='paid'",[refundable.orderId])).rowCount,1);
       assert.equal((await receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,refundEvent.raw,refundEvent.signature))?.handled,true);
       assert.equal((await receiveNativeFoodRefundIfScopedLab(cfg,refundHost,secret,refundEvent.raw,refundEvent.signature))?.handled,true);
       assert.deepEqual(await physical(f.config,refundItem),{m6:3,m1:3});
       const cancelled=(await cfg.ordersPool.query<{status:string;payment_status:string;events:number}>("SELECT status,payment_status,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=o.id AND event_type='order.cancelled') AS events FROM tala_core_v2.orders o WHERE id=$1",[refundable.orderId])).rows[0];
       assert.deepEqual(cancelled,{status:'cancelled',payment_status:'refunded',events:1});
       const {auditCompletedUnpostedRefundWalletLab}=await import('../adapters/crece-wallet-refund-audit-lab.js');
       const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
       const refundScope={storeId:refundItem.storeId,branchId:refundItem.branchId};
       const exact={...refundScope,orderId:refundable.orderId,restaurantId:refundItem.restaurantId};
       const ro=(url:string)=>new pg.Pool({connectionString:url,options:'-c default_transaction_read_only=on',max:2});
       const auditConfig={ordersPool:ro(urls.orders),restaurantsPool:ro(urls.restaurants),integrationPool:ro(urls.integration),paymentsPool:ro(process.env.PAYMENTS_CI_URL!),financePool:ro(process.env.FINANCE_CI_URL!)};
       try{
        const proof=await auditCompletedUnpostedRefundWalletLab(auditConfig,exact);
        assert.equal(proof.status,'FULL_UNPOSTED_REFUND_INTERNAL_AUDIT_PASS');assert.equal(proof.source,'hosted_test');assert.equal(proof.remoteStripeTestCertified,false);
        const sample=await auditCreceBranchWalletLab(auditConfig,{authenticated:true,canAuditHeldFinance:true},refundScope);
        assert.equal(sample.state,'recent_refund_sample_matched');assert.equal(sample.sampledOrders,0);assert.equal(sample.refundSampledOrders,1);assert.equal(sample.refundSampleUnpostedMatched,1);assert.equal(sample.refundSampleNeedsReview,0);
        assert.equal(sample.availableMinor,'0');assert.equal(sample.completeReconciliation,false);assert.equal(sample.financialWrites,false);
        await assert.rejects(auditCompletedUnpostedRefundWalletLab(auditConfig,{...exact,restaurantId:id()}),/REFUND_AUDIT_DENIED/);
        const missing=new Proxy(auditConfig.paymentsPool,{get(target,key){
         if(key==='query')return async(...args:unknown[])=>{
          if(typeof args[0]==='string'&&args[0].includes('hosted_test_terminal_evidence'))return {rows:[],rowCount:0};
          return Reflect.apply(target.query,target,args);
         };
         const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
        }});
        const unresolved=await auditCreceBranchWalletLab({...auditConfig,paymentsPool:missing},{authenticated:true,canAuditHeldFinance:true},refundScope);
        assert.equal(unresolved.state,'needs_review');assert.equal(unresolved.refundSampleUnpostedMatched,0);assert.equal(unresolved.refundSampleNeedsReview,1);
        assert.equal((await auditConfig.financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[refundable.orderId])).rowCount,0);
       }finally{await Promise.all(Object.values(auditConfig).map(p=>p.end()));}
       const {readNativeFoodOrderLab,NATIVE_FOOD_ORDER_READ_APPROVAL}=await import('../adapters/telegram-native-food-order-read-lab.js');
       const readFlag=process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL;
       try{
        process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL=NATIVE_FOOD_ORDER_READ_APPROVAL;
        const reference=refundable.orderId.slice(0,8);
        const receipt=await readNativeFoodOrderLab(planCfg,buyer.sessionToken,'delivery',reference);
        assert.equal(receipt?.status,'cancelled');assert.equal(receipt?.paymentStatus,'refunded');assert.equal(receipt?.totalMinor,'8780');
        assert.deepEqual(receipt?.lines[0]?.modifierLabels,['Salsa: Especial']);
        const original=process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;
        try{delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;await assert.rejects(readNativeFoodOrderLab(planCfg,buyer.sessionToken,'delivery',reference),/EVIDENCE_DISABLED/);}
        finally{if(original===undefined)delete process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL;else process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL=original;}
        assert.equal(await readNativeFoodOrderLab(planCfg,other.sessionToken,'delivery',reference),null);
        assert.equal(await readNativeFoodOrderLab(planCfg,buyer.sessionToken,'pickup',reference),null);
       }finally{if(readFlag===undefined)delete process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL;else process.env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL=readFlag;}
       assert.equal(refundPosts,1);
      }finally{if(refundFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL;else process.env.TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL=refundFlag;}
      const item2=await setup(f.config,3,'Entrega terminal vencida DEMO '+id().slice(0,8),true),input2=await customize(item2);
      const q2=await native.quote(buyer.sessionToken,input2);
      const p2=await reserveHostedNativeFoodDeliveryLab(cfg,host,{sessionToken:buyer.sessionToken,delivery:input2,review:q2.review,expectedTotalMinor:'8780',confirmed:true});
      const w2=await persistOwnedHostedWindowLab(planCfg,{sessionToken:buyer.sessionToken,orderId:p2.orderId,paymentId:p2.paymentId,fulfillment:'delivery'});
      await cfg.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[p2.intentId]);
      const expiredRemote={...remote,amount_total:8780,id:'cs_test_'+randomBytes(12).toString('hex'),client_reference_id:p2.orderId,metadata:{order_id:p2.orderId,m8_payment_id:p2.paymentId},expires_at:Math.floor(Date.parse(w2.expiresAt)/1000),status:'expired',payment_status:'unpaid',payment_intent:null};
      const expiry=sign('checkout.session.expired',expiredRemote);
      const expiredClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{assert.equal(options?.method,'GET');return Response.json(expiredRemote);}});
      assert.equal((await receive(expiry))?.recorded,true);
      const canceled=await reconcileNativeDeliveryInboxLab(cfg,expiredClient,authority,{intentId:p2.intentId,secret});assert.equal(canceled?.status,'cancelled');
      assert.equal((await reconcileHostedExpiredLab(cfg,expiredClient,authority,{intentId:p2.intentId,secret,fulfillment:'delivery',sessionEvent:expiry})).replayed,true);
      assert.deepEqual(await physical(f.config,item2),{m6:3,m1:3});
      assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[p2.paymentId])).rowCount,1);
     }finally{if(terminalFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL;else process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL=terminalFlag;}
    }finally{for(const [k,v] of Object.entries(beforeInbox)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   }finally{if(cancelFlag===undefined)delete process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL;else process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL=cancelFlag;}
  }finally{for(const [k,v] of Object.entries(deliveryPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  await deleteTelegramDeliveryPlaceLab(config,{...cp,placeId:place.id,expectedVersion:places[0]!.version});
  await assert.rejects(confirmTelegramDeliveryEstimateLab(config,{...input,review:q.review}),/PLACE_NOT_AVAILABLE/);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  await state.commit(123456789,3,{}, {withdrawal:true});
  await assert.rejects(listTelegramDeliveryPlacesLab(config,cp),/CURRENT_CONSENT_REQUIRED/);
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await state?.close();await Promise.all([locationsPool.end(),paymentsPool.end(),f.close()]);}
});

import {listTelegramBuyerReceiptsLab} from '../adapters/telegram-tracking-lab.js';
import {prepareTelegramPickupPurchaseLab,assertTelegramPurchasePreflight} from '../adapters/telegram-purchase-lab.js';
test('Telegram LAB: confirmed conversation cart starts one hosted pickup purchase, rejects total drift and keeps payment pending',{skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:8});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration,TALA_TELEGRAM_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 type StatePort={commit:(id:number,updateId:number,session:unknown,opts?:{withdrawal:boolean})=>Promise<boolean>;close:()=>Promise<void>};
 let state:StatePort|undefined;
 try{
  const s=await setup(f.config,4,'Tacos compra DEMO '+id().slice(0,8)),buyer=await customer(f.config),other=await customer(f.config);
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']);
  const config={...f.config,paymentsPool,botToken,allowed,subjectKey:randomBytes(32),returnOrigin:'https://example.test'};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed}) as StatePort;
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  await state.commit(123456789,1,{onboarding:consent});await state.commit(987654321,2,{onboarding:consent});
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:buyer.sessionToken};
  await linkTelegramCustomerLab(config,proof);
  const review={id:id(),status:'confirmed',expires:Date.now()+240000,totalMinor:'3745'};
  const input={...proof,cart:s.cart,review,reviewId:review.id};
  await assert.rejects(prepareTelegramPickupPurchaseLab({...config,returnOrigin:'http://example.test'},input),/RETURN_ORIGIN_INVALID/);
  delete process.env.TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL;
  try{await assert.rejects(prepareTelegramPickupPurchaseLab(config,input),/PURCHASE_DISABLED/);}finally{process.env.TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL=flags.TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL;}
  assert.deepEqual(await physical(f.config,s),{m6:4,m1:4});
  const noOrder=await f.config.ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE restaurant_id=$1::uuid',[s.restaurantId]);
  assert.equal(noOrder.rows[0]?.n,0);
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,{...input,review:{...review,status:'reviewed'}}),/PURCHASE_REVIEW_REQUIRED/);
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,{...input,review:{...review,expires:Date.now()-1}}),/PURCHASE_REVIEW_REQUIRED/);
  const invalidReview={...review,id:id(),totalMinor:'1'};
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,{...input,review:invalidReview,reviewId:invalidReview.id}),/REVIEW_TOTAL_CHANGED/);
  assert.deepEqual(await physical(f.config,s),{m6:4,m1:4});
  const result=await prepareTelegramPickupPurchaseLab(config,input);
  assert.equal(result.status,'awaiting_payment');assert.equal(result.totalMinor,'3745');assert.equal(result.paymentConfirmed,false);assert.equal(result.executable,false);
  assert.equal(result.providerSessionCreated,false);
  assert.equal((await prepareTelegramPickupPurchaseLab(config,input)).orderId,result.orderId);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  const receipt=await readTelegramBuyerReceiptLab(config,{...proof,orderId:result.orderId});
  assert.equal(receipt.paymentStatus,'pending');
  assert.equal(receipt.totalMinor,'3745');
  const history=await listTelegramBuyerReceiptsLab(config,proof);
  assert.deepEqual(history.orders.map(o=>o.orderId),[result.orderId]);
  await assert.rejects(listTelegramBuyerReceiptsLab(config,{initData:signed(987654321),sessionToken:other.sessionToken}));
  await assert.rejects(readTelegramBuyerReceiptLab(config,{initData:signed(987654321),sessionToken:other.sessionToken,orderId:result.orderId}));
  const methods=await paymentsPool.query<{method:string}>(`SELECT m.method FROM tala_payments_v2.stripe_test_methods m JOIN tala_payments_v2.payments p ON p.id=m.payment_id WHERE p.order_ref=$1::uuid`,[result.orderId]);
  assert.deepEqual(methods.rows,[{method:'hosted_checkout'}]);
  process.env.TALA_HOSTED_WINDOW_APPROVAL='I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY';
  // Existing short holds cannot be silently extended.
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,input),/WINDOW_INSUFFICIENT/);
  const next=await setup(f.config,4,'Tacos ventana DEMO '+id().slice(0,8));
  const nextReview={...review,id:id(),expires:Date.now()+240000};
  const nextInput={...proof,cart:next.cart,review:nextReview,reviewId:nextReview.id};
  const prepared=await prepareTelegramPickupPurchaseLab(config,nextInput);
  assert.equal(prepared.providerSessionCreated,false);
  assert.equal(prepared.executable,false);
  assert.ok(prepared.checkoutExpiresAt);
  const replay=await prepareTelegramPickupPurchaseLab(config,nextInput);
  assert.equal(replay.orderId,prepared.orderId);assert.equal(replay.checkoutExpiresAt,prepared.checkoutExpiresAt);
  const window=(await config.integrationPool.query<{expires_at:Date;intent_id:string;request_hash:string}>(`SELECT w.expires_at,w.intent_id,w.request_hash FROM tala_integration_v2.hosted_checkout_windows w JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=w.intent_id WHERE i.m1_order_id=$1`,[prepared.orderId])).rows[0]!;
  const hold=await inspectM6StockHold(config.restaurantsPool,window.intent_id);
  assert.ok(hold);assert.equal(Math.floor(Date.parse(hold.expiresAt)/1000)-Math.floor(window.expires_at.getTime()/1000),300);
  assert.match(window.request_hash,/^[a-f0-9]{64}$/);
  await assert.rejects(config.integrationPool.query('UPDATE tala_integration_v2.hosted_checkout_windows SET expires_at=clock_timestamp() WHERE intent_id=$1',[window.intent_id]));
  assert.deepEqual(await physical(f.config,next),{m6:3,m1:3});
  const p=(await config.integrationPool.query<{m8_payment_id:string}>('SELECT m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[window.intent_id])).rows[0]!;
  const sessionId='cs_test_Tala'+randomBytes(12).toString('hex'),piId='pi_Tala'+randomBytes(12).toString('hex'),expires=Math.floor(window.expires_at.getTime()/1000);
  const meta={order_id:prepared.orderId,m8_payment_id:p.m8_payment_id};
  const base={id:sessionId,object:'checkout.session',livemode:false,mode:'payment',currency:'mxn',amount_total:3745,client_reference_id:prepared.orderId,metadata:meta,expires_at:expires};
  let calls=0,gets=0,uncertain=true,paid=false;
  const transport:typeof fetch=async(url,options)=>{
   assert.equal(options?.redirect,'error');
   if(options?.method==='POST'){
    calls++;assert.equal(String(url),'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+p.m8_payment_id);
    if(uncertain){uncertain=false;throw Error('simulated response loss');}
    return Response.json({...base,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+sessionId});
   }
   gets++;assert.equal(String(url),'https://api.stripe.com/v1/checkout/sessions/'+sessionId);
   return Response.json({...base,status:paid?'complete':'open',payment_status:paid?'paid':'unpaid',payment_intent:paid?piId:null});
  };
  const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport}),host={authenticated:true,canCreateHostedTest:true};
  const sessionInput={...proof,orderId:prepared.orderId,paymentId:p.m8_payment_id};
  await assert.rejects(createTelegramHostedSessionLab(config,client,{authenticated:true},sessionInput),/HOST_DENIED/);
  await assert.rejects(createTelegramHostedSessionLab(config,client,host,sessionInput),/NETWORK_UNCERTAIN/);
  const created=await createTelegramHostedSessionLab(config,client,host,sessionInput);
  assert.equal(created.providerSessionCreated,true);assert.equal(created.paymentConfirmed,false);assert.equal(created.sessionId,sessionId);assert.equal(calls,2);
  assert.equal((await createTelegramHostedSessionLab(config,client,host,sessionInput)).replayed,true);assert.equal(calls,2);assert.equal(gets,1);
  assert.equal((await readTelegramBuyerReceiptLab(config,{...proof,orderId:prepared.orderId})).paymentStatus,'pending');
  const secret='whsec_talaHostedFixture000000000000';
  const sign=(type:string,o:unknown)=>{
   const raw=Buffer.from(JSON.stringify({id:'evt_Tala'+randomBytes(12).toString('hex'),livemode:false,type,data:{object:o}})),timestamp=Math.floor(Date.now()/1000);
   return {raw,signature:'t='+timestamp+',v1='+createHmac('sha256',secret).update(timestamp+'.').update(raw).digest('hex')};
  };
  const sessionEvent=sign('checkout.session.completed',{...base,status:'complete',payment_status:'paid',payment_intent:piId});
  const intentEvent=sign('payment_intent.succeeded',{object:'payment_intent',id:piId,livemode:false,status:'succeeded',amount:3745,amount_received:3745,currency:'mxn',metadata:meta});
  const reconcileInput={intentId:window.intent_id,secret,sessionEvent,intentEvent},reconcileHost={authenticated:true,canReconcileHostedTest:true};
  await assert.rejects(reconcileHostedPaidLab(config,client,reconcileHost,{...reconcileInput,intentEvent:{...intentEvent,signature:'invalid'}}));
  await assert.rejects(reconcileHostedPaidLab(config,client,reconcileHost,reconcileInput),/REMOTE_PROOF_REQUIRED/);
  paid=true;
  const received=await reconcileHostedPaidLab(config,client,reconcileHost,reconcileInput);
  assert.equal(received.status,'received');
  const repeated=await reconcileHostedPaidLab(config,client,reconcileHost,reconcileInput);assert.equal(repeated.status,'received');assert.equal('replayed' in repeated&&repeated.replayed,true);
  assert.equal((await readTelegramBuyerReceiptLab(config,{...proof,orderId:prepared.orderId})).paymentStatus,'paid');
  assert.equal((await inspectM6StockHold(config.restaurantsPool,window.intent_id))?.state,'confirmed');
  assert.deepEqual(await physical(f.config,next),{m6:3,m1:3});
  const facts=await paymentsPool.query<{count:string}>("SELECT count(*)::text FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1'",[p.m8_payment_id]);assert.equal(facts.rows[0]?.count,'1');
  const expProduct=await setup(f.config,4,'Tacos vencimiento DEMO '+id().slice(0,8));
  const expReview={...review,id:id(),expires:Date.now()+240000};
  const expOrder=await prepareTelegramPickupPurchaseLab(config,{...proof,cart:expProduct.cart,review:expReview,reviewId:expReview.id});
  const exp=(await config.integrationPool.query<{intent_id:string;m8_payment_id:string;expires:number}>(`SELECT i.intent_id,i.m8_payment_id,extract(epoch from w.expires_at)::int AS expires FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id WHERE i.m1_order_id=$1`,[expOrder.orderId])).rows[0]!;
  const expId='cs_test_Tala'+randomBytes(12).toString('hex');
  const expBase={...base,id:expId,client_reference_id:expOrder.orderId,metadata:{order_id:expOrder.orderId,m8_payment_id:exp.m8_payment_id},expires_at:exp.expires};
  let remoteExpired=false,ambiguous=false;
  const expTransport:typeof fetch=async(_url,options)=>Response.json({...expBase,status:options?.method==='POST'?'open':remoteExpired?'expired':'open',payment_status:'unpaid',payment_intent:ambiguous?piId:null,url:'https://checkout.stripe.com/c/pay/'+expId});
  const expClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:expTransport});
  await createTelegramHostedSessionLab(config,expClient,host,{...proof,orderId:expOrder.orderId,paymentId:exp.m8_payment_id});
  const expEvent=sign('checkout.session.expired',{...expBase,status:'expired',payment_status:'unpaid',payment_intent:null});
  const expInput={intentId:exp.intent_id,secret,sessionEvent:expEvent};
  await assert.rejects(reconcileHostedExpiredLab(config,expClient,reconcileHost,expInput),/EXPIRY_UNPROVEN/);
  remoteExpired=true;ambiguous=true;
  await assert.rejects(reconcileHostedExpiredLab(config,expClient,reconcileHost,expInput),/EXPIRY_UNPROVEN/);
  assert.deepEqual(await physical(f.config,expProduct),{m6:3,m1:3});
  ambiguous=false;
  const cancelled=await reconcileHostedExpiredLab(config,expClient,reconcileHost,expInput);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.inventoryRestored,true);assert.equal(cancelled.replayed,false);
  assert.equal((await reconcileHostedExpiredLab(config,expClient,reconcileHost,expInput)).replayed,true);
  assert.deepEqual(await physical(f.config,expProduct),{m6:4,m1:4});
  assert.equal((await inspectM6StockHold(config.restaurantsPool,exp.intent_id))?.state,'released');
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,{...proof,cart:expProduct.cart,review:expReview,reviewId:expReview.id}),/HOSTED_CHECKOUT_EXPIRED/);

  await state.commit(123456789,3,{}, {withdrawal:true});
  await assert.rejects(prepareTelegramPickupPurchaseLab(config,input),/CURRENT_CONSENT_REQUIRED/);
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await state?.close();await Promise.all([paymentsPool.end(),f.close()]);}
});


test('Telegram checkout preflight is fail-closed before any provider or database access',()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY'};
 assert.doesNotThrow(()=>assertTelegramPurchasePreflight({returnOrigin:'https://example.test'},flags));
 for(const key of Object.keys(flags))assert.throws(()=>assertTelegramPurchasePreflight({returnOrigin:'https://example.test'},{...flags,[key]:''}),/PURCHASE_DISABLED/);
 for(const origin of ['http://example.test','https://user:password@example.test','https://example.test/path','https://example.test?x=1','invalid'])assert.throws(()=>assertTelegramPurchasePreflight({returnOrigin:origin},flags),/RETURN_ORIGIN_INVALID/);
});


import {createTelegramDemoAccountPort} from '../adapters/telegram-demo-account-runtime.js';
test('RC9 private account port prepares a persisted M1/M8 order and returns owned history without provider calls',{skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:8});
 const notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL??'',max:4});
 const flags={TALA_TELEGRAM_CUSTOMER_NOTICES_APPROVAL:'I_APPROVE_PRIVATE_CUSTOMER_M5_INBOX_ONLY',NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration,TALA_TELEGRAM_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY',TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY',TALA_TELEGRAM_REGISTRATION_APPROVAL:'I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY',TALA_TELEGRAM_PROVISION_APPROVAL:'I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>;close:()=>Promise<void>}|undefined;
 try{
  const product=await setup(f.config,4,'RC9 DEMO '+id().slice(0,8));
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789']);
  const config={...f.config,notificationPool,botToken,allowed,subjectKey:randomBytes(32),emailSecret:randomBytes(32)};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  await state!.commit(123456789,1,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'}});
  const proof=()=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123456789})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const port=createTelegramDemoAccountPort(config,randomBytes(32),{restaurantsPool:f.config.restaurantsPool,paymentsPool,returnOrigin:'https://example.test'});
  const account=await port.run(proof(),'open');
  assert.match(JSON.stringify(account),/"accountLinked":true/);
  const review={id:id(),status:'confirmed',expires:Date.now()+240000,totalMinor:'3745'};
  const selection=()=>({cart:product.cart,review});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const result=await port.run(proof(),'prepare-order',selection);
  assert.ok('orderId' in result&&'paymentConfirmed' in result);assert.equal(result.paymentConfirmed,false);
  await new Promise(resolve=>setTimeout(resolve,1600));
  const replay=await port.run(proof(),'prepare-order',selection);
  assert.ok('orderId' in replay);assert.equal(replay.orderId,result.orderId);
  assert.deepEqual(await physical(f.config,product),{m6:3,m1:3});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const history=await port.run(proof(),'orders');
  assert.ok('orders' in history);assert.deepEqual(history.orders.map(o=>o.orderId),[result.orderId]);
  assert.equal(history.orders[0]?.paymentStatus,'pending');
  const {publishNotification}=await import('../../notifications/src/store.js');
  const own=(await config.integrationPool.query<{m4_user_id:string}>('SELECT m4_user_id FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1',[botId])).rows[0]!.m4_user_id;
  const other=await customer(config);
  const event={sourceEventId:id(),recipientId:own,app:'customer' as const,eventType:'order.confirmed' as const,resourceId:result.orderId};
  const published=await publishNotification(notificationPool,event);
  assert.ok(published.notification);
  assert.equal((await publishNotification(notificationPool,event)).replayed,true);
  const foreign=await publishNotification(notificationPool,{...event,sourceEventId:id(),recipientId:other.m4Id});
  assert.ok(foreign.notification);
  await new Promise(resolve=>setTimeout(resolve,1600));
  const inbox=await port.run(proof(),'notifications');
  assert.ok('items' in inbox);assert.equal(inbox.unreadCount,1);assert.equal(inbox.items.length,1);assert.equal(inbox.items[0]?.id,published.notification.id);
  assert.doesNotMatch(JSON.stringify(inbox),/deepLink|recipientId|resourceId/);
  await new Promise(resolve=>setTimeout(resolve,1600));
  await assert.rejects(port.run(proof(),'notification-read',undefined,foreign.notification.id),/NOTICE_NOT_FOUND/);
  await new Promise(resolve=>setTimeout(resolve,1600));
  const read=await port.run(proof(),'notification-read',undefined,published.notification.id);
  assert.ok('items' in read);assert.equal(read.unreadCount,0);assert.ok(read.items[0]?.readAt);
  await publishNotification(notificationPool,{...event,sourceEventId:id(),eventType:'order.preparing'});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const all=await port.run(proof(),'notifications-read-all');
  assert.ok('items' in all);assert.equal(all.unreadCount,0);
  const foreignState=await notificationPool.query("SELECT read_at FROM tala_notifications_v2.inbox WHERE id=$1",[foreign.notification.id]);
  assert.equal(foreignState.rows[0]?.read_at,null);
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await state?.close();await Promise.all([paymentsPool.end(),notificationPool.end(),f.close()]);}
});

import {createTelegramDemoOperatorPort} from '../adapters/telegram-demo-operator-runtime.js';
import {recordCompletedDigitalPickupHeldLab} from '../adapters/completed-digital-pickup-finance-lab.js';
import {runPickupHeldRetryTick,runPickupHeldRetryLab} from '../adapters/pickup-held-retry-lab.js';
test('RC9 offline payment and independent merchant/driver fixtures complete digital pickup, held posting, failure recovery and presence',{skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:8});
 const financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL??'',max:8});
 const unavailableFinance=new pg.Pool({connectionString:process.env.FINANCE_CI_URL??'',max:1});
 await unavailableFinance.end();
 const flags={TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_PICKUP_HELD_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY',TALA_TELEGRAM_PICKUP_RETRY_APPROVAL:'I_APPROVE_PRIVATE_DEMO_PICKUP_RETRY_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration,TALA_TELEGRAM_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY',TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY',TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY',TALA_TELEGRAM_DEMO_OPERATOR_APPROVAL:'I_APPROVE_SINGLE_TESTER_OPERATOR_FIXTURES_ONLY',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY',TALA_TELEGRAM_REGISTRATION_APPROVAL:'I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY',TALA_TELEGRAM_PROVISION_APPROVAL:'I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>;close:()=>Promise<void>}|undefined;
 try{
  const product=await setup(f.config,4,'RC9 DEMO '+id().slice(0,8));
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789']);
  const config={...f.config,botToken,allowed,subjectKey:randomBytes(32),emailSecret:randomBytes(32)};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  await state!.commit(123456789,1,{onboarding:consent});
  const proof=()=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123456789})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const port=createTelegramDemoAccountPort(config,randomBytes(32),{restaurantsPool:f.config.restaurantsPool,paymentsPool,returnOrigin:'https://example.test'},true);
  const account=await port.run(proof(),'open');
  assert.match(JSON.stringify(account),/"accountLinked":true/);
  const review={id:id(),status:'confirmed',expires:Date.now()+240000,totalMinor:'3745'};
  const selection=()=>({cart:product.cart,review});
  await new Promise(resolve=>setTimeout(resolve,1600));
  await assert.rejects(port.run(proof(),'prepare-order',selection),/PURCHASE_DISABLED/);
  const result=await port.run(proof(),'simulate-payment',selection);
  assert.ok('offlineSimulation' in result);assert.equal(result.offlineSimulation,true);assert.equal(result.remotePaymentVerified,false);assert.equal(result.status,'received');
  await new Promise(resolve=>setTimeout(resolve,1600));
  const replay=await port.run(proof(),'simulate-payment',selection);
  assert.ok('orderId' in replay);assert.equal(replay.orderId,result.orderId);
  assert.deepEqual(await physical(f.config,product),{m6:3,m1:3});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const history=await port.run(proof(),'orders');
  assert.ok('orders' in history);assert.deepEqual(history.orders.map(o=>o.orderId),[result.orderId]);
  assert.equal(history.orders[0]?.paymentStatus,'paid');
  const rows=await paymentsPool.query<{provider_ref:string}>("SELECT provider_ref FROM tala_payments_v2.payments WHERE order_ref=$1::uuid",[result.orderId]);assert.equal(rows.rowCount,1);assert.match(rows.rows[0]!.provider_ref,/^pi_TalaOffline/);
  const merchant=(await f.config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES('telegram-demo-merchant@example.test','Restaurante DEMO',$1,'merchant') RETURNING id",[await hashPassword(password)])).rows[0]!.id;
  await f.config.ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1::uuid,$2::uuid,true)',[product.restaurantId,merchant]);
  const driver=(await f.config.ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES('telegram-demo-driver@example.test','Repartidor DEMO',$1,'driver') RETURNING id",[await hashPassword(password)])).rows[0]!.id;
  await f.config.ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1::uuid,true)',[driver]);
  const operatorKey=randomBytes(32);
  const operator=await createTelegramDemoOperatorPort({...config,paymentsPool,financePool:unavailableFinance},operatorKey);
  const recovery={...config,paymentsPool,financePool};
  const authority={authenticated:true,canRecordHeldFinance:true};
  await assert.rejects(recordCompletedDigitalPickupHeldLab(recovery,authority,result.orderId),/M11_PICKUP_HELD_PROOF_REQUIRED/);
  await assert.rejects(runPickupHeldRetryTick(recovery,driver),/M11_PICKUP_RETRY_SCOPE_INVALID/);
  await assert.rejects(operator.run(proof(),{role:'merchant',action:'queue'}),/CURRENT_CONSENT_REQUIRED/);
  await state!.commit(123456789,2,{onboarding:{...consent,role:'merchant'}});
  const queue=await operator.run(proof(),{role:'merchant',action:'queue'});
  assert.ok('orders' in queue);assert.equal(queue.orders[0]?.orderId,result.orderId);
  assert.ok(queue.orders[0]?.restaurant);assert.equal(queue.orders[0]?.lines?.length,1);assert.equal(queue.orders[0]?.lines?.[0]?.quantity,1);
  let version=queue.orders[0]!.version;
  for(const target of ['confirmed','preparing','ready'] as const){
   const next=await operator.run(proof(),{role:'merchant',action:'advance',orderId:result.orderId,expectedVersion:version,target});
   assert.ok('version' in next&&typeof next.version==='string');version=next.version;
  }
  await state!.commit(123456789,3,{onboarding:consent});
  // Respect the same per-subject request cooldown used by the private Mini App.
  await new Promise(resolve=>setTimeout(resolve,1600));
  const pin=await port.run(proof(),'pickup-pin',undefined,result.orderId);
  assert.ok('pin' in pin);assert.match(pin.pin,/^[0-9]{8}$/);
  await state!.commit(123456789,4,{onboarding:{...consent,role:'merchant'}});
  const done=await operator.run(proof(),{role:'merchant',action:'finish',orderId:result.orderId,expectedVersion:version,pin:pin.pin});
  assert.ok('status' in done);assert.equal(done.status,'delivered');
  assert.ok('heldAccounting' in done);assert.equal(done.heldAccounting,'pending_retry');
  const journal=async(orderId:string)=>(await financePool.query<{snapshot:{totalMinor:string;merchantPayableMinor:string;platformGrossMinor:string};lines:{side:string;amountMinor:string}[]}>('SELECT snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[orderId])).rows;
  assert.equal((await journal(result.orderId)).length,0);
  // Retry from committed outbox, independent of the PIN/session or process.
  const controller=new AbortController();
  let tick:{posted:number;retry:number}|undefined;
  const loop=await runPickupHeldRetryLab(recovery,merchant,{signal:controller.signal,intervalMs:5000,onCycle:r=>{tick=r;controller.abort();},onFailure:()=>controller.abort()});
  assert.equal(loop.ticks,1);assert.equal(loop.failures,0);
  assert.equal(tick?.posted,1);assert.equal(tick?.retry,0);
  const row=(await journal(result.orderId))[0]!;
  assert.equal(row.snapshot.totalMinor,'3745');assert.equal(row.snapshot.merchantPayableMinor,'2905');assert.equal(row.snapshot.platformGrossMinor,'840');
  assert.equal(row.lines.filter(l=>l.side==='debit').reduce((n,l)=>n+BigInt(l.amountMinor),0n),3745n);
  assert.equal(row.lines.filter(l=>l.side==='credit').reduce((n,l)=>n+BigInt(l.amountMinor),0n),3745n);
  const repeats=await Promise.all([recordCompletedDigitalPickupHeldLab(recovery,authority,result.orderId),recordCompletedDigitalPickupHeldLab(recovery,authority,result.orderId)]);
  assert.ok(repeats.every(x=>x.replayed));
  const again=await runPickupHeldRetryTick(recovery,merchant);
  assert.equal(again.posted,0);assert.ok(again.present>=1);
  assert.equal((await journal(result.orderId)).length,1);
  assert.deepEqual(await physical(f.config,product),{m6:3,m1:3});

  // Second independent purchase: healthy finance is posted immediately.
  const healthy=await createTelegramDemoOperatorPort(recovery,operatorKey);
  await state!.commit(123456789,5,{onboarding:consent});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const secondReview={...review,id:id(),expires:Date.now()+240000};
  const second=await port.run(proof(),'simulate-payment',()=>({cart:product.cart,review:secondReview}));
  assert.ok('orderId' in second);assert.notEqual(second.orderId,result.orderId);
  await state!.commit(123456789,6,{onboarding:{...consent,role:'merchant'}});
  const q2=await healthy.run(proof(),{role:'merchant',action:'queue'});
  assert.ok('orders' in q2);let v2=q2.orders.find(o=>o.orderId===second.orderId)!.version;
  for(const target of ['confirmed','preparing','ready'] as const){
   const next=await healthy.run(proof(),{role:'merchant',action:'advance',orderId:second.orderId,expectedVersion:v2,target});
   assert.ok('version' in next&&typeof next.version==='string');v2=next.version;
  }
  await state!.commit(123456789,7,{onboarding:consent});
  await new Promise(resolve=>setTimeout(resolve,1600));
  const pin2=await port.run(proof(),'pickup-pin',undefined,second.orderId);
  assert.ok('pin' in pin2);
  await state!.commit(123456789,8,{onboarding:{...consent,role:'merchant'}});
  const done2=await healthy.run(proof(),{role:'merchant',action:'finish',orderId:second.orderId,expectedVersion:v2,pin:pin2.pin});
  assert.ok('heldAccounting' in done2);assert.equal(done2.heldAccounting,'recorded');
  assert.equal((await journal(second.orderId)).length,1);
  assert.deepEqual(await physical(f.config,product),{m6:2,m1:2});
  await state!.commit(123456789,9,{onboarding:{...consent,role:'driver'}});
  const presence=await operator.run(proof(),{role:'driver',action:'presence'});
  assert.ok('presenceVersion' in presence);assert.equal(presence.dispatchEnabled,false);
  const online=await operator.run(proof(),{role:'driver',action:'toggle',online:true,expectedVersion:presence.presenceVersion});
  assert.ok('online' in online&&'dispatchEnabled' in online);assert.equal(online.online,true);assert.equal(online.dispatchEnabled,false);
  await assert.rejects(operator.run(proof(),{role:'merchant',action:'queue'}),/CURRENT_CONSENT_REQUIRED/);
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await state?.close();await Promise.all([paymentsPool.end(),financePool.end(),f.close()]);}
});

import {createReservedLabDelivery,reconcileReservedLabDelivery} from '../adapters/inventory-checkout-lab.js';
import {startStripeTestLabDelivery,reconcileStripeTestLabDelivery} from '../adapters/stripe-test-checkout-lab.js';
test('RC25I reuses M6/M1 reserved checkout for delivery: modality, address-bound retry and recovery',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture();
 try{
  const s=await setup(f.config,4,undefined,true),u=await customer(f.config);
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
  const disabled=await setup(f.config,2,undefined,false);
  await assert.rejects(createReservedLabDelivery(f.config,{...input,cart:disabled.cart,idempotencyKey:'rc25i-disabled-'+id()}),isError('M11_BRANCH_NOT_OPEN_FOR_DELIVERY'));
  assert.deepEqual(await physical(f.config,disabled),{m6:2,m1:2});
 }finally{await f.close();}
});

test('RC25K Stripe TEST delivery: frozen fees, shared stock reservation, verified webhook and payment-method isolation',
 {skip:!enabled,timeout:150000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 try{
  const s=await setup(f.config,4,undefined,true),u=await customer(f.config),provider=await offlineStripeTest();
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


import {createCreceEnrollmentLab as createStripeCustomerGateway} from '../adapters/crece-enrollment-gateway-lab.js';
import {createIntegrationLabHttpServer} from '../src/http-lab.js';
import {createCreceLabClient} from '../src/crece-client-lab.js';
import {DATABASES,type DbKey} from '../src/admission.js';
import type {AddressInfo} from 'node:net';
import {createPlace} from '../../locations/src/places.js';
import {advanceMerchantOrder,MerchantOrderError} from '../../../src/modules/orders/merchant-orders.ts';
import {dispatchNext,expireDispatchOffers,listDriverDispatchOffers,acceptDispatchOffer} from '../../../src/modules/logistics/tala-dispatch-engine.ts';
import {advanceDelivery,issueBuyerHandoffPin,finishCashOrder,finishVerifiedStripeTestDelivery,attestCash} from '../../../src/modules/orders/handoff.ts';
import {dispatchVerifiedStripeTestOrder,issueLinkedStripeTestDeliveryPin} from '../adapters/stripe-test-dispatch-lab.js';
import {connectCompletedCashDelivery,connectCompletedStripeTestDelivery,auditCompletedDeliveryFinance,inspectCompletedStripeTestBalance,postVerifiedStripeTestCharge,inspectCompletedStripeTestPayout,recordVerifiedStripeTestPayout} from '../adapters/completed-delivery-consumers-lab.js';

import {listTelegramDigitalOffersLab,respondTelegramDigitalOfferLab,advanceTelegramDigitalDeliveryLab,finishTelegramDigitalDeliveryLab,recordTelegramDigitalLocationLab} from '../adapters/telegram-operator-lab.js';
import {issueTelegramDigitalDeliveryPinLab} from '../adapters/telegram-tracking-lab.js';

import {readTelegramOperatorBalanceLab} from '../adapters/telegram-operator-lab.js';

import {runVerifiedDeliveryWorkerTick} from '../adapters/verified-delivery-worker-lab.js';

import {shareTelegramDeliveryLocationLab,stopTelegramDeliveryLocationLab} from '../adapters/telegram-operator-lab.js';
import {readTelegramSharedDeliveryTrackingLab} from '../adapters/telegram-tracking-lab.js';

import {runVerifiedDispatchWorkerTick} from '../adapters/verified-dispatch-worker-lab.js';
test('RC25L uses canonical M2 for verified Stripe TEST cohort, no cash collection and default deny',
 {skip:!enabled,timeout:120000},async()=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:10});
 const notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL??'',max:10}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL??'',max:10}),financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL??'',max:10});
 const previous=process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED,previousGateway=process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED,previousPublic=process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED;
 process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const telegramFlags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB'};
 const telegramPrior=Object.fromEntries([...Object.keys(telegramFlags),'TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL','TALA_TELEGRAM_FINANCE_APPROVAL','TALA_TELEGRAM_TRACKING_APPROVAL','TALA_DISPATCH_WORKER_APPROVAL','TALA_OSRM_ROUTE_APPROVAL'].map(k=>[k,process.env[k]]));
 Object.assign(process.env,telegramFlags);delete process.env.TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL;
 const locationsPool=new pg.Pool({connectionString:process.env.LOCATIONS_CI_URL??''}),securityPool=new pg.Pool({connectionString:process.env.SECURITY_CI_URL??''}),locationCipher=new PrivateLocationCipher(randomBytes(32));
 let server:ReturnType<typeof createIntegrationLabHttpServer>|undefined;
 try{
  const s=await setup(f.config,3,undefined,true),u=await customer(f.config),provider=await offlineStripeTest();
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
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const tgConfig={...config,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321'])};
  const sign=(n:number)=>{const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');return new URLSearchParams({...data,hash}).toString();};
  const driverProof={initData:sign(123456789),sessionToken:await issueSession(config.ordersPool,driver)},buyerProof={initData:sign(987654321),sessionToken:u.sessionToken};
  await linkTelegramOperatorLab(tgConfig,driverProof);await linkTelegramCustomerLab(tgConfig,buyerProof);
  await assert.rejects(listTelegramDigitalOffersLab(tgConfig,driverProof),/DIGITAL_DELIVERY_DISABLED/);
  process.env.TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL='I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY';
  const scope={orderIds:[first.orderId],driverIds:[driver]},host={authenticated:true,canDispatchStripeTest:true};
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,host,first.orderId,[driver]),isError('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
  assert.equal((await dispatchNext(config.ordersPool,scope)).state,'idle');
  const workerHost={authenticated:true,canRunDispatchWorker:true};
  delete process.env.TALA_DISPATCH_WORKER_APPROVAL;
  await assert.rejects(runVerifiedDispatchWorkerTick(config,workerHost,scope),isError('M11_DISPATCH_WORKER_DISABLED'));
  process.env.TALA_DISPATCH_WORKER_APPROVAL='I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY';
  assert.equal((await runVerifiedDispatchWorkerTick(config,workerHost,scope)).results[0]?.state,'not_ready');
  await assert.rejects(runVerifiedDispatchWorkerTick(config,workerHost,{...scope,driverIds:[driver,driver]}),isError('M11_DISPATCH_WORKER_SCOPE_INVALID'));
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
  const batches=await Promise.all([runVerifiedDispatchWorkerTick(config,workerHost,scope),runVerifiedDispatchWorkerTick(config,workerHost,scope)]);
  const offered=batches.flatMap(x=>x.results).filter(x=>x.state==='offered');
  assert.equal(offered.length,1);
  const offer=offered[0]!;
  assert.ok(offer.offerId);
  // Simulate a stale heartbeat only on the disposable CI fixture. An
  // unrelated or empty cohort must not expire this existing offer.
  await config.ordersPool.query("UPDATE tala_core_v2.driver_profiles SET dispatch_heartbeat_at=clock_timestamp()-interval '91 seconds' WHERE account_id=$1",[driver]);
  assert.equal(await expireDispatchOffers(config.ordersPool,20,{orderIds:[id()],driverIds:[driver]}),0);
  assert.equal(await expireDispatchOffers(config.ordersPool,20,{driverIds:[id()]}),0);
  assert.equal((await dispatchNext(config.ordersPool,{orderIds:[],driverIds:[driver]})).state,'idle');
  assert.equal((await config.ordersPool.query("SELECT state FROM tala_core_v2.dispatch_offers WHERE id=$1",[offer.offerId])).rows[0]?.state,'offered');
  // Restore presence in the fixture without changing the session version.
  await config.ordersPool.query("UPDATE tala_core_v2.driver_profiles SET dispatch_heartbeat_at=clock_timestamp() WHERE account_id=$1",[driver]);
  assert.equal((await runVerifiedDispatchWorkerTick(config,workerHost,scope)).results[0]?.state,'idle');
  assert.equal((await runVerifiedDispatchWorkerTick(config,workerHost,{...scope,orderIds:[id()]})).results[0]?.state,'needs_review');
  const rows=await listDriverDispatchOffers(config.ordersPool,driver);
  assert.equal(rows[0]?.paymentMethod,'stripe');assert.ok(!JSON.stringify(rows).includes(input.deliveryAddress));
  const tgOffers=await listTelegramDigitalOffersLab(tgConfig,driverProof);
  assert.equal(tgOffers.offers[0]?.offerId,offer.offerId);assert.ok(!JSON.stringify(tgOffers).includes(input.deliveryAddress));
  await assert.rejects(respondTelegramDigitalOfferLab(tgConfig,{...driverProof,offerId:id(),accept:true}),/OFFER_DENIED/);
  const results=await Promise.all([acceptDispatchOffer(config.ordersPool,driver,offer.offerId),respondTelegramDigitalOfferLab(tgConfig,{...driverProof,offerId:offer.offerId,accept:true})]);
  assert.equal(results.filter(x=>!x.replayed).length,1);
  const assigned=results[0]! as Awaited<ReturnType<typeof acceptDispatchOffer>>;
  assert.equal(assigned.status,'assigned');assert.ok(assigned.version);
  const pickup=await advanceTelegramDigitalDeliveryLab(tgConfig,{...driverProof,orderId:first.orderId,commandKey:id(),expectedVersion:String(assigned.version),target:'picked_up'});
  const transit=await advanceTelegramDigitalDeliveryLab(tgConfig,{...driverProof,orderId:first.orderId,commandKey:id(),expectedVersion:pickup.version,target:'on_the_way'});
  const gps={...driverProof,orderId:first.orderId,latitude:20.65,longitude:-103.7,accuracyMeters:20,sequence:'1',observedAt:new Date().toISOString()};
  const fix=await recordTelegramDigitalLocationLab(tgConfig,gps);assert.equal(fix.accepted,true);
  assert.equal((await recordTelegramDigitalLocationLab(tgConfig,gps)).replayed,true);
  const trackingProof={...buyerProof,orderId:first.orderId};
  delete process.env.TALA_TELEGRAM_TRACKING_APPROVAL;
  await assert.rejects(shareTelegramDeliveryLocationLab(tgConfig,{...gps,consent:true}),/SHARE_DISABLED/);
  assert.equal((await readTelegramSharedDeliveryTrackingLab(tgConfig,trackingProof)).location,null);
  process.env.TALA_TELEGRAM_TRACKING_APPROVAL='I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY';
  assert.equal((await readTelegramSharedDeliveryTrackingLab(tgConfig,trackingProof)).location,null);
  assert.equal((await shareTelegramDeliveryLocationLab(tgConfig,{...gps,consent:true})).shared,true);
  const tracked=await readTelegramSharedDeliveryTrackingLab(tgConfig,trackingProof);
  assert.equal(tracked.status,'on_the_way');assert.equal(tracked.etaMinutes,null);
  assert.equal(tracked.location?.latitude,20.65);assert.equal(tracked.location?.longitude,-103.7);assert.equal(tracked.location?.approximate,true);
  assert.doesNotMatch(JSON.stringify(tracked),/driverId|subjectHash|sequence|Destino|Calle Prueba|pin/i);
  let routeCalls=0,routeFails=false;
  const routingConfig={...tgConfig,trackingRoute:{locationsPool,cipher:locationCipher,route:async(p:{origin:{latitude:number;longitude:number};destination:{latitude:number;longitude:number}})=>{
   routeCalls++;assert.deepEqual(p.origin,{latitude:20.65,longitude:-103.7});assert.deepEqual(p.destination,center);
   if(routeFails)throw Error('route unavailable');
   return {source:'osrm_local_lab' as const,distanceMeters:700,durationSeconds:121,geometry:[[-103.7,20.65],[-103.699,20.651],[-103.7,20.65]] as const,trafficVerified:false as const,commercialReady:false as const};
  }}};
  delete process.env.TALA_OSRM_ROUTE_APPROVAL;
  assert.equal((await readTelegramSharedDeliveryTrackingLab(routingConfig,trackingProof)).etaMinutes,null);assert.equal(routeCalls,0);
  process.env.TALA_OSRM_ROUTE_APPROVAL='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY';
  const estimate=await readTelegramSharedDeliveryTrackingLab(routingConfig,trackingProof);
  assert.equal(estimate.etaMinutes,3);assert.equal(estimate.routeDistanceMeters,700);assert.equal(estimate.routeSource,'osrm_local_lab');assert.equal(routeCalls,1);assert.equal(estimate.routeDiagram?.kind,'relative_route');assert.ok(estimate.routeDiagram?.points.every(p=>p.every(n=>n>=0&&n<=100)));
  assert.doesNotMatch(JSON.stringify(estimate),/geometry|place_id|driverId|Calle Prueba/i);
  const driverRoute=await readTelegramDriverRouteLab(routingConfig,{...driverProof,orderId:first.orderId});
  assert.equal(driverRoute.destination,input.deliveryAddress);assert.equal(driverRoute.etaMinutes,3);assert.equal(driverRoute.routeDiagram?.kind,'relative_route');
  await assert.rejects(readTelegramDriverRouteLab(routingConfig,{...driverProof,orderId:id()}));
  routeFails=true;assert.equal((await readTelegramSharedDeliveryTrackingLab(routingConfig,trackingProof)).etaMinutes,null);routeFails=false;
  await assert.rejects(readTelegramSharedDeliveryTrackingLab(tgConfig,{...trackingProof,initData:driverProof.initData}),/LINK_DENIED/);
  await assert.rejects(readTelegramSharedDeliveryTrackingLab(tgConfig,{...trackingProof,orderId:id()}));
  await tgConfig.integrationPool.query("UPDATE tala_integration_v2.telegram_order_location_shares SET expires_at=clock_timestamp()-interval '1 second' WHERE order_id=$1",[first.orderId]);
  assert.equal((await readTelegramSharedDeliveryTrackingLab(tgConfig,trackingProof)).location,null);
  const expiredCalls=routeCalls;assert.equal((await readTelegramSharedDeliveryTrackingLab(routingConfig,trackingProof)).etaMinutes,null);assert.equal(routeCalls,expiredCalls);
  await stopTelegramDeliveryLocationLab(tgConfig,{...driverProof,orderId:first.orderId});
  assert.equal((await readTelegramSharedDeliveryTrackingLab(tgConfig,trackingProof)).location,null);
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
  const issued=await issueTelegramDigitalDeliveryPinLab(tgConfig,{...buyerProof,orderId:first.orderId});
  const command={orderId:first.orderId,actorId:driver,commandKey:id(),expectedVersion:BigInt(transit.version)};
  await assert.rejects(finishCashOrder(config.ordersPool,command,'driver',issued.pin),(e:unknown)=>e instanceof OrderServiceError&&e.code==='HANDOFF_NOT_READY');
  const wrong=issued.pin==='10000000'?'10000001':'10000000';
  await assert.rejects(finishVerifiedStripeTestDelivery(config.ordersPool,command,wrong),(e:unknown)=>e instanceof OrderServiceError&&e.code==='PIN_INVALID');
  const completed=await Promise.all([finishVerifiedStripeTestDelivery(config.ordersPool,command,issued.pin),finishTelegramDigitalDeliveryLab(tgConfig,{...driverProof,orderId:first.orderId,expectedVersion:transit.version,commandKey:command.commandKey,pin:issued.pin})]);
  assert.equal(completed.filter(x=>!x.replayed).length,1);assert.equal(completed[0]?.status,'delivered');
  assert.equal((await readTelegramSharedDeliveryTrackingLab(tgConfig,{...buyerProof,orderId:first.orderId})).location,null);
  await assert.rejects(readTelegramDriverRouteLab(tgConfig,{...driverProof,orderId:first.orderId}));
  await assert.rejects(finishVerifiedStripeTestDelivery(config.ordersPool,command,wrong),(e:unknown)=>e instanceof OrderServiceError&&e.code==='IDEMPOTENCY_CONFLICT');
  const proof=await config.ordersPool.query<{status:string;payment_status:string;consumed:boolean;cash_ack:boolean;events:number}>(
    "SELECT o.status,o.payment_status,h.pin_consumed_at IS NOT NULL AS consumed,(h.buyer_cash_ack_at IS NOT NULL OR h.custodian_cash_ack_at IS NOT NULL OR h.custody_settled_at IS NOT NULL) AS cash_ack,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=o.id AND event_type='order.delivered') AS events FROM tala_core_v2.orders o JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id WHERE o.id=$1",[first.orderId]);
  assert.deepEqual(proof.rows[0],{status:'delivered',payment_status:'paid',consumed:true,cash_ack:false,events:1});
  await assert.rejects(connectCompletedCashDelivery(downstream,authority,first.orderId),isError('M11_CASH_HANDOFF_NOT_PROVEN'));
  await assert.rejects(connectCompletedStripeTestDelivery(downstream,{...authority,canRecordHeldFinance:false},first.orderId),isError('M11_DELIVERY_HOST_FORBIDDEN'));
  const auditAuth={authenticated:true,canAuditHeldFinance:true};
  const missing=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
  assert.equal(missing.entries[0]?.reason,'M3_ALLOCATION_MISSING');
  // Fault injected only into the CI adapter, after the M3 allocation
  // transaction commits and before the driver claim opens its transaction.
  // All real DB reads and the first write use the original pool.
  let financeConnects=0;
  const partiallyUnavailableFinance=new Proxy(financePool,{
   get(target,key){
    if(key==='connect')return async()=>{
     if(++financeConnects===2)throw Error('CI_DRIVER_CLAIM_UNAVAILABLE');
     return target.connect();
    };
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?value.bind(target):value;
   }
  });
  const recoveryFlag=process.env.TALA_DELIVERY_WORKER_APPROVAL;
  let originalJournalId:string|undefined;
  try{
   process.env.TALA_DELIVERY_WORKER_APPROVAL='I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY';
   const auth={authenticated:true,canRunDeliveryWorker:true};
   const failed=await runVerifiedDeliveryWorkerTick({...downstream,financePool:partiallyUnavailableFinance},auth,[first.orderId]);
   assert.equal(failed.results[0]?.state,'retry');
   assert.equal(financeConnects,2);
   const partial=await financePool.query<{id:string}>("SELECT id FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held'",[first.orderId]);
   assert.equal(partial.rowCount,1);originalJournalId=partial.rows[0]!.id;
   assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1',[first.orderId])).rowCount,0);
   const beforeRetry=await auditCompletedDeliveryFinance(downstream,auditAuth,[first.orderId]);
   assert.equal(beforeRetry.matched,0);
   // Recover using a fresh tick, no PIN replay or new order.
   const recovered=await runVerifiedDeliveryWorkerTick(downstream,auth,[first.orderId]);
   assert.equal(recovered.results[0]?.state,'completed');
   const stored=await financePool.query<{id:string}>("SELECT id FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held'",[first.orderId]);
   assert.equal(stored.rowCount,1);assert.equal(stored.rows[0]!.id,originalJournalId);
   assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1 AND original_journal_id=$2',[first.orderId,originalJournalId])).rowCount,1);
   const terminal=await config.ordersPool.query("SELECT status,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.delivered') AS events FROM tala_core_v2.orders WHERE id=$1",[first.orderId]);
   assert.deepEqual(terminal.rows[0],{status:'delivered',events:1});
  }finally{if(recoveryFlag===undefined)delete process.env.TALA_DELIVERY_WORKER_APPROVAL;else process.env.TALA_DELIVERY_WORKER_APPROVAL=recoveryFlag;}
  const posted=await connectCompletedStripeTestDelivery(downstream,authority,first.orderId);
  assert.equal(posted.paymentMethod,'stripe');assert.equal(posted.journalReplayed,true);assert.equal(posted.driverClaimReplayed,true);
  assert.equal(posted.journalId,originalJournalId);
  assert.equal(posted.merchantPendingMinor,'2905');assert.equal(posted.driverPendingMinor,'3200');
  assert.equal(posted.withdrawable,false);assert.equal(posted.externalTransfersEnabled,false);
  delete process.env.TALA_TELEGRAM_FINANCE_APPROVAL;
  const balanceConfig={...tgConfig,financePool};
  await assert.rejects(readTelegramOperatorBalanceLab(balanceConfig,driverProof),/FINANCE_DISABLED/);
  process.env.TALA_TELEGRAM_FINANCE_APPROVAL='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY';
  const driverBalance=await readTelegramOperatorBalanceLab(balanceConfig,driverProof);
  assert.equal(driverBalance.pendingMinor,'3200');assert.equal(driverBalance.availableMinor,'0');assert.equal(driverBalance.withdrawable,false);
  const merchantConfig={...balanceConfig,subjectKey:randomBytes(32)};
  const merchantProof={initData:driverProof.initData,sessionToken:await issueSession(config.ordersPool,merchant)};
  await linkTelegramOperatorLab(merchantConfig,merchantProof);
  const merchantBalance=await readTelegramOperatorBalanceLab(merchantConfig,merchantProof);
  assert.equal(merchantBalance.pendingMinor,'2905');assert.equal(merchantBalance.availableMinor,'0');
  await assert.rejects(readTelegramOperatorBalanceLab(balanceConfig,merchantProof),/LINK_DENIED/);
  await revokeTelegramOperatorLab(merchantConfig,merchantProof);
  await assert.rejects(readTelegramOperatorBalanceLab(merchantConfig,merchantProof),/LINK_DENIED/);
  const recoveredConsumers=await downstream.integrationPool.query<{consumer:string;state:string}>("SELECT consumer,state FROM tala_integration_v2.deliveries WHERE event_id=$1 AND consumer IN ('analytics','notifications') ORDER BY consumer",[posted.eventId]);
  assert.deepEqual(recoveredConsumers.rows,[{consumer:'analytics',state:'delivered'},{consumer:'notifications',state:'delivered'}]);
  const replay=await connectCompletedStripeTestDelivery(downstream,authority,first.orderId);
  assert.equal(replay.journalId,posted.journalId);assert.equal(replay.driverClaimId,posted.driverClaimId);
  assert.equal(replay.duplicateEvent,true);assert.equal(replay.journalReplayed,true);assert.equal(replay.driverClaimReplayed,true);
  const priorWorker=process.env.TALA_DELIVERY_WORKER_APPROVAL;
  try{
   delete process.env.TALA_DELIVERY_WORKER_APPROVAL;
   const workerAuth={authenticated:true,canRunDeliveryWorker:true};
   await assert.rejects(runVerifiedDeliveryWorkerTick(downstream,workerAuth,[first.orderId]),isError('M11_DELIVERY_WORKER_DISABLED'));
   process.env.TALA_DELIVERY_WORKER_APPROVAL='I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY';
   const absent=id();
   const batch=await runVerifiedDeliveryWorkerTick(downstream,workerAuth,[absent,first.orderId]);
   assert.deepEqual(batch.results,[{orderId:absent,state:'needs_review'},{orderId:first.orderId,state:'completed'}]);
   assert.equal(batch.withdrawable,false);
   assert.equal((await runVerifiedDeliveryWorkerTick(downstream,workerAuth,[first.orderId])).results[0]?.state,'completed');
   await assert.rejects(runVerifiedDeliveryWorkerTick(downstream,workerAuth,[first.orderId,first.orderId]),isError('M11_DELIVERY_WORKER_SCOPE_INVALID'));
  }finally{if(priorWorker===undefined)delete process.env.TALA_DELIVERY_WORKER_APPROVAL;else process.env.TALA_DELIVERY_WORKER_APPROVAL=priorWorker;}
  const runtimeFlags={CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_DELIVERY_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TALA_LOGISTICS_RUNTIME_APPROVAL:'I_APPROVE_ISOLATED_LOGISTICS_RUNTIME_ONLY'};
  const runtimePrior=Object.fromEntries(Object.keys(runtimeFlags).map(k=>[k,process.env[k]]));
  Object.assign(process.env,runtimeFlags);
  try{
   const controller=new AbortController();let cycles=0;
   const runtime=await runLogisticsRuntimeLab(downstream,scope,{intervalMs:5000,signal:controller.signal,onFailure:()=>controller.abort(),onCycle:r=>{cycles++;controller.abort();assert.equal(r.delivery[0]?.state,'completed');}});
   assert.equal(runtime.ticks,1);assert.equal(cycles,1);
   const restarted=new AbortController();const second=await runLogisticsRuntimeLab(downstream,scope,{intervalMs:5000,signal:restarted.signal,onFailure:()=>restarted.abort(),onCycle:r=>{restarted.abort();assert.equal(r.delivery[0]?.state,'completed');}});
   assert.equal(second.ticks,1);
  }finally{for(const [k,v] of Object.entries(runtimePrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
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
   retrieveChargeBalance:provider.client.retrieveChargeBalance!.bind(provider.client),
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
  for(const [k,v] of Object.entries(telegramPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  if(previousPublic===undefined)delete process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED;else process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=previousPublic;
  if(previousGateway===undefined)delete process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED;
  else process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED=previousGateway;
  await Promise.all([locationsPool.end(),securityPool.end()]);
  if(previous===undefined)delete process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED;
  else process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED=previous;
  await Promise.all([f.close(),paymentsPool.end(),notificationPool.end(),analyticsPool.end(),financePool.end()]);
 }
});


test('5I.3 admin snapshot reads actual isolated order and checkout counts without customer data',{skip:!enabled},async()=>{
 const {readAdminSnapshotLab}=await import('../src/admin-view-lab.js');
 const f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const snapshot=await readAdminSnapshotLab(f.config);
  const expectedOrders=await f.config.ordersPool.query<{state:string;count:number}>("SELECT status AS state,count(*)::int AS count FROM tala_core_v2.orders WHERE payment_method='stripe' GROUP BY status");
  const expectedCheckout=await f.config.integrationPool.query<{state:string;count:number}>("SELECT state,count(*)::int AS count FROM tala_integration_v2.stripe_test_checkout_intents GROUP BY state");
  for(const row of expectedOrders.rows)assert.equal(snapshot.orders[row.state],row.count,row.state);
  for(const row of expectedCheckout.rows)assert.equal(snapshot.checkout[row.state],row.count,row.state);
  assert.equal(snapshot.testOnly,true);assert.equal(snapshot.commercialReady,false);
  assert.doesNotMatch(JSON.stringify(snapshot),/buyer_id|customer_id|address|session_id|payment_id|token/i);
  await assert.rejects(readAdminSnapshotLab({...f.config,ordersPool:f.config.restaurantsPool}),/ADMIN_DB_ONLY/);
  delete process.env.TALA_ADMIN_VIEW_APPROVAL;
  await assert.rejects(readAdminSnapshotLab(f.config),/ADMIN_DISABLED/);
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('5I.2 M6 primary photo presentation rechecks live metadata, digest and retirement',{skip:!enabled},async()=>{
 const {createTelegramCatalogPresentationLab,createLocalCatalogPhotoReader}=await import('../adapters/telegram-catalog-presentation-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {prepareProductPhoto,verifyProductPhoto,selectPrimaryPhoto,retireProductPhoto}=await import('../../restaurants/src/media.js');
 const {mkdtemp,mkdir,writeFile,rm,realpath,symlink}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join,dirname}=await import('node:path');const {createHash}=await import('node:crypto');
 const root=await realpath(await mkdtemp(join(tmpdir(),'tala-catalog-'))),f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_MEDIA_APPROVAL:'I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Tacos Foto DEMO '+id().slice(0,8)),pool=f.config.restaurantsPool,base=createWhatsAppFoodCatalogLab(pool);
  const offer=await base.read(row);assert.ok(offer);
  const product=(await pool.query<{product_id:string}>('SELECT product_id FROM tala_restaurants_v2.variants WHERE id=$1',[row.variantId])).rows[0]!.product_id;
  const reader=await createLocalCatalogPhotoReader(root),present=createTelegramCatalogPresentationLab(pool,base,reader);
  assert.deepEqual(await present(offer),{category:'Verduras',description:''});
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX3sAAAAASUVORK5CYII=','base64'),sha256=createHash('sha256').update(bytes).digest('hex');
  const p=await prepareProductPhoto(pool,row.actor,{storeId:row.storeId,productId:product,sha256,contentType:'image/png'});
  const path=join(root,p.objectKey);await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);
  assert.equal((await present(offer))?.photo,undefined);
  await verifyProductPhoto(pool,{storeId:row.storeId,photoId:p.id,verify:async proof=>Boolean(await reader({object_key:proof.objectKey,content_sha256:proof.sha256,content_type:proof.contentType}))});
  await selectPrimaryPhoto(pool,row.actor,{storeId:row.storeId,productId:product,photoId:p.id});
  assert.equal((await present(offer))?.photo,'data:image/png;base64,'+bytes.toString('base64'));
  const proof={object_key:p.objectKey,content_sha256:sha256,content_type:'image/png'};
  assert.equal(await reader({...proof,content_type:'image/jpeg'}),null);
  assert.equal(await reader({...proof,object_key:'../'+p.objectKey}),null);
  const outside=join(root,'outside.png');await writeFile(outside,bytes);await rm(path);await symlink(outside,path);assert.equal(await reader(proof),null);assert.equal((await present(offer))?.photo,undefined);await rm(path);await writeFile(path,bytes);
  const oversized=Buffer.concat([bytes,Buffer.alloc(128*1024)]);await writeFile(path,oversized);assert.equal(await reader({...proof,content_sha256:createHash('sha256').update(oversized).digest('hex')}),null);
  await writeFile(path,Buffer.concat([bytes,Buffer.from('tampered')]));assert.equal((await present(offer))?.photo,undefined);
  await writeFile(path,bytes);delete process.env.TALA_TELEGRAM_MEDIA_APPROVAL;assert.equal((await present(offer))?.photo,undefined);process.env.TALA_TELEGRAM_MEDIA_APPROVAL=flags.TALA_TELEGRAM_MEDIA_APPROVAL;
  await retireProductPhoto(pool,row.actor,{storeId:row.storeId,productId:product,photoId:p.id});assert.equal((await present(offer))?.photo,undefined);
  assert.equal(await present({...offer,priceMinor:'9999'}),null);
 }finally{await f.close();await rm(root,{recursive:true,force:true});for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('5I.2 restaurant directory and menus use current scoped M6 availability',{skip:!enabled},async()=>{
 const {createTelegramRestaurantDirectoryLab}=await import('../adapters/telegram-restaurant-directory-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {createHash}=await import('node:crypto');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const first=await setup(f.config,4,'AAA Directorio '+id().slice(0,8)),second=await setup(f.config,4,'AAA Menú '+id().slice(0,8));
  const pool=f.config.restaurantsPool,base=createWhatsAppFoodCatalogLab(pool),port=createTelegramRestaurantDirectoryLab(pool,base);
  const selector=(x:{storeId:string;branchId:string})=>createHash('sha256').update(JSON.stringify([x.storeId,x.branchId])).digest('hex').slice(0,24);
  // Fresh names sort ahead of the other synthetic fixture restaurants.
  await pool.query("UPDATE tala_restaurants_v2.stores SET display_name='AAA Directorio '||id::text WHERE id=ANY($1::uuid[])",[[first.storeId,second.storeId]]);
  const directory=await port.directory();assert.ok(directory.some(x=>x.key===selector(first)));assert.ok(directory.some(x=>x.key===selector(second)));
  const menu=await port.menu(selector(first));assert.ok(menu);assert.equal(menu.offers.length,1);assert.equal(menu.offers[0]?.variantId,first.variantId);assert.equal(menu.offers[0]?.branchId,first.branchId);assert.ok(menu.offers.every(o=>o.storeId===first.storeId));
  assert.equal(await port.menu('f'.repeat(24)),null);
  const product=(await pool.query<{product_id:string}>('SELECT product_id FROM tala_restaurants_v2.variants WHERE id=$1',[first.variantId])).rows[0]!.product_id;
  for(let i=0;i<9;i++)await createVariant(pool,first.actor,{storeId:first.storeId,productId:product,operationId:id(),label:'Variante '+i,priceCents:3500+i,stockQuantity:2,trackStock:true});
  const page1=await port.menu(selector(first),0),page2=await port.menu(selector(first),page1!.nextOffset!);assert.ok(page1&&page2);assert.equal(page1.offers.length,8);assert.equal(page2.offers.length,2);assert.equal(page2.nextOffset,null);assert.equal(new Set([...page1.offers,...page2.offers].map(o=>o.variantId)).size,10);assert.ok([...page1.offers,...page2.offers].every(o=>o.branchId===first.branchId));
  const search=await port.menu(selector(first),0,'variante 3');assert.equal(search?.offers.length,1);assert.equal(search?.offers[0]?.label,'Variante 3');assert.equal((await port.menu(selector(first),0,'no existe'))?.offers.length,0);await assert.rejects(port.menu(selector(first),-1),/PAGE_INVALID/);
  await pool.query('UPDATE tala_restaurants_v2.branches SET is_active=false WHERE id=$1',[first.branchId]);
  assert.equal(await port.menu(selector(first)),null);
  assert.ok(!(await port.directory()).some(x=>x.key===selector(first)));
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 global M6 search handles accents and variant labels without surfacing unavailable stock',{skip:!enabled},async()=>{
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const suffix=id().slice(0,8),row=await setup(f.config,4,'Café '+suffix),pool=f.config.restaurantsPool,port=createWhatsAppFoodCatalogLab(pool);
  const product=(await pool.query<{product_id:string}>('SELECT product_id FROM tala_restaurants_v2.variants WHERE id=$1',[row.variantId])).rows[0]!.product_id;
  const variant=await createVariant(pool,row.actor,{storeId:row.storeId,productId:product,operationId:id(),label:'Tamaño '+suffix,priceCents:4500,stockQuantity:2,trackStock:true});
  const unavailable=await createVariant(pool,row.actor,{storeId:row.storeId,productId:product,operationId:id(),label:'Tamaño agotado '+suffix,priceCents:4500,stockQuantity:0,trackStock:true});
  const result=await port.search('CAFE '+suffix);assert.ok(result.some(o=>o.variantId===row.variantId));assert.ok(result.some(o=>o.variantId===variant.id));assert.ok(!result.some(o=>o.variantId===unavailable.id));
  const byVariant=await port.search('tamano '+suffix);assert.equal(byVariant.length,1);assert.equal(byVariant[0]?.variantId,variant.id);
  await pool.query('UPDATE tala_restaurants_v2.branches SET is_active=false WHERE id=$1',[row.branchId]);assert.equal((await port.search('café '+suffix)).length,0);
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 host-only modifier preview uses persisted schema, canonical prices and stock without writing an order',{skip:!enabled},async()=>{
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Taco Personalizable '+id().slice(0,8)),pool=f.config.ordersPool,port=createWhatsAppFoodCatalogLab(f.config.restaurantsPool);
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await pool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row.storeId,row.branchId,row.variantId,JSON.stringify(groups)]);
  const svc=createTelegramModifierPreviewLab(pool,port),schema=await svc.describe(row);
  assert.deepEqual(schema.groups,groups);assert.equal(schema.previewOnly,true);
  const input={ref:row,expectedVersion:schema.version,expectedBaseUnitMinor:schema.baseUnitMinor,schemaDigest:schema.schemaDigest,quantity:2,selections:[{groupId:'salsa',optionIds:['especial']}]};
  const before=(await pool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders')).rows[0]?.n;
  const result=await svc.preview(input);
  assert.equal(result.extraUnitMinor,'500');assert.equal(result.itemsMinor,'8000');assert.equal(result.serviceFeeMinor,'560');assert.equal(result.illustrativeTotalMinor,'8560');assert.equal(result.commercialReady,false);assert.equal(result.cartChanged,false);assert.equal(result.stockReserved,false);assert.equal(result.paymentConfirmed,false);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders')).rows[0]?.n,before);
  await assert.rejects(svc.preview({...input,selections:[]}),/MODIFIER_REQUIRED/);
  await assert.rejects(svc.preview({...input,quantity:5}),/MODIFIER_STOCK/);
  await assert.rejects(svc.preview({...input,expectedBaseUnitMinor:'1'}),/MODIFIER_STALE/);
  await assert.rejects(svc.preview({...input,selections:[{groupId:'salsa',optionIds:['unknown']}]}),/MODIFIER_INVALID/);
  await pool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[row.storeId,row.branchId,row.variantId,JSON.stringify([{...groups[0],options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}])]);
  await assert.rejects(svc.preview(input),/MODIFIER_STALE/);
  delete process.env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL;await assert.rejects(svc.describe(row),/MODIFIER_LAB_ONLY/);
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 coupon preview uses pinned Crece rule and actual mapped M6/M1 quote without reserving or redeeming',{skip:!enabled},async()=>{
 const {createTelegramCouponPreviewLab}=await import('../adapters/telegram-coupon-preview-lab.js');
 const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Taco cupón '+id().slice(0,8)),pool=f.config.integrationPool,draftId=id(),owner=id(),proposal={code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'};
  await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,row.storeId,owner]);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify(proposal)]);
  const lab=createCreceCouponReservationLab(pool),rule=await lab.registerRule({storeId:row.storeId,draftId,revision:1}),preview=createTelegramCouponPreviewLab(f.config);
  const q=await preview(row.cart,'lab10');assert.equal(q.discountMinor,'350');assert.equal(q.originalTotalMinor,'3745');assert.equal(q.illustrativeTotalMinor,'3395');assert.equal(q.illustrativeMerchantPayableMinor,'2905');assert.equal(q.serviceFeeMinor,'245');assert.equal(q.usageReserved,false);assert.equal(q.redeemed,false);assert.equal(q.cartChanged,false);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId])).rows[0]?.n,0);
  await assert.rejects(preview(row.cart,'BADCODE'),/COUPON_UNAVAILABLE/);
  const hold=await lab.reserve({storeId:row.storeId,ruleId:rule.ruleId,checkoutRef:id(),operationId:id()});
  await assert.rejects(preview(row.cart,'LAB10'),/COUPON_LIMIT_REACHED/);
  await lab.release({storeId:row.storeId,ruleId:rule.ruleId,holdId:hold.holdId,operationId:id()});
  assert.equal((await preview(row.cart,'LAB10')).discountMinor,'350');
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,2,$4)',[draftId,id(),owner,JSON.stringify({...proposal,percentBps:2000})]);
  await assert.rejects(preview(row.cart,'LAB10'),/COUPON_UNAVAILABLE/);
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 combined customized pickup checkout review binds options, Crece coupon and canonical allocations',{skip:!enabled},async()=>{
 const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
 const {createTelegramCustomCheckoutEvidenceLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Taco combinado '+id().slice(0,8)),pool=f.config.integrationPool,orders=f.config.ordersPool,owner=id(),draftId=id(),actor=id();
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await orders.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row.storeId,row.branchId,row.variantId,JSON.stringify(groups)]);
  const schema=await createTelegramModifierPreviewLab(orders,createWhatsAppFoodCatalogLab(f.config.restaurantsPool)).describe(row);
  await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,row.storeId,owner]);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify({code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'})]);
  const lab=createCreceCouponReservationLab(pool),rule=await lab.registerRule({storeId:row.storeId,draftId,revision:1}),config={...f.config,reviewKey:randomBytes(32)},svc=createTelegramCustomizedCheckoutLab(config);
  const input={cart:{...row.cart,lines:[{...row.cart.lines[0]!,quantity:2}]},choices:[{variantId:row.variantId,schemaDigest:schema.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}],couponCode:'LAB10'};
  const before=(await orders.query('SELECT count(*)::int AS n FROM tala_core_v2.orders')).rows[0]?.n;
  const q=await svc.preview(actor,input);
  assert.equal(q.baseItemsMinor,'7000');assert.equal(q.modifierExtrasMinor,'1000');assert.equal(q.totals.itemsMinor,'8000');assert.equal(q.totals.serviceFeeMinor,'560');assert.equal(q.totals.merchantCommissionMinor,'1360');assert.equal(q.coupon?.discountMinor,'800');assert.equal(q.finalTotalMinor,'7760');assert.equal(q.merchantPayableMinor,'6640');assert.equal(q.platformNetMinor,'1120');
  const confirmed=await svc.confirm(actor,input,q.review);assert.equal(confirmed.reviewConfirmed,true);assert.equal(confirmed.orderCreated,false);assert.equal(confirmed.paymentAuthorized,false);assert.equal(confirmed.usageReserved,false);assert.equal(confirmed.stockReserved,false);
  const evidence=createTelegramCustomCheckoutEvidenceLab(config),operation=id();
  const records=await Promise.all([evidence.record(actor,operation,input,q.review),evidence.record(actor,operation,input,q.review)]);
  assert.equal(records[0]!.evidenceId,records[1]!.evidenceId);assert.equal(records.filter(x=>!x.replayed).length,1);assert.equal(records[0]!.snapshot.finalTotalMinor,'7760');assert.equal(records[0]!.executable,false);
  const restarted=createTelegramCustomCheckoutEvidenceLab(config);
  assert.equal((await restarted.read(actor,records[0]!.evidenceId))?.snapshot.finalTotalMinor,'7760');assert.equal(await restarted.read(id(),records[0]!.evidenceId),null);
  await assert.rejects(restarted.record(actor,id(),input,q.review),/EVIDENCE_CONFLICT/);
  await assert.rejects(restarted.record(actor,operation,{...input,couponCode:'OTHER'},q.review),/EVIDENCE_CONFLICT/);
  await assert.rejects(pool.query('UPDATE tala_integration_v2.telegram_custom_checkout_reviews SET snapshot=snapshot WHERE id=$1',[records[0]!.evidenceId]));
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE id=$1',[records[0]!.evidenceId]));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE actor_id=$1',[actor])).rows[0]?.n,1);
  await assert.rejects(svc.confirm(id(),input,q.review),/CHECKOUT_REVIEW_CHANGED/);
  await assert.rejects(svc.confirm(actor,input,{...q.review,signature:'0'.repeat(64)}),/CHECKOUT_REVIEW_INVALID/);
  await assert.rejects(svc.confirm(actor,input,{...q.review,expires:Date.now()-1}),/CHECKOUT_REVIEW_INVALID/);
  await assert.rejects(svc.confirm(actor,{...input,choices:[{...input.choices[0]!,selections:[{groupId:'salsa',optionIds:['verde']}]}]},q.review),/CHECKOUT_REVIEW_CHANGED/);
  await assert.rejects(svc.preview(actor,{...input,choices:[]}),/CHECKOUT_INPUT_INVALID/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId])).rows[0]?.n,0);
  const hold=await lab.reserve({storeId:row.storeId,ruleId:rule.ruleId,checkoutRef:id(),operationId:id()});
  await assert.rejects(svc.confirm(actor,input,q.review),/COUPON_LIMIT_REACHED/);
  await lab.release({storeId:row.storeId,ruleId:rule.ruleId,holdId:hold.holdId,operationId:id()});
  await orders.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[row.storeId,row.branchId,row.variantId,JSON.stringify([{...groups[0],options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}])]);
  await assert.rejects(svc.confirm(actor,input,q.review),/MODIFIER_STALE/);
  assert.equal((await orders.query('SELECT count(*)::int AS n FROM tala_core_v2.orders')).rows[0]?.n,before);
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 persisted custom review creates one existing M1 pending pickup order with frozen modifiers and M6 hold, no provider call',{skip:!enabled||!(process.env.PAYMENTS_CI_URL??'').includes('/tala_payments_v2_test'),timeout:120000},async(t)=>{
 const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
 const {createTelegramCustomCheckoutEvidenceLab,recordNativeFoodCustomReviewLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {prepareCustomizedStripeTestLabPickup}=await import('../adapters/stripe-test-checkout-lab.js');
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL!}),config={...f.config,paymentsPool,reviewKey:randomBytes(32)};
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY',TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_EVIDENCE_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(config,4,'Taco orden personalizada '+id().slice(0,8)),buyer=await customer(config),other=await customer(config);
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row.storeId,row.branchId,row.variantId,JSON.stringify(groups)]);
  const m=await createTelegramModifierPreviewLab(config.ordersPool,createWhatsAppFoodCatalogLab(config.restaurantsPool)).describe(row);
  const input={cart:{...row.cart,lines:[{...row.cart.lines[0]!,quantity:2}]},choices:[{variantId:row.variantId,schemaDigest:m.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}]};
  const quote=await createTelegramCustomizedCheckoutLab(config).preview(buyer.m4Id,input);
  await assert.rejects(recordNativeFoodCustomReviewLab(config,other.sessionToken,input,quote.review),/CHECKOUT_REVIEW_CHANGED/);
  await assert.rejects(recordNativeFoodCustomReviewLab(config,buyer.sessionToken,input,{...quote.review,expires:Date.now()-1}),/NATIVE|INPUT_INVALID/);
  const receipt=await recordNativeFoodCustomReviewLab(config,buyer.sessionToken,input,quote.review);
  assert.equal(receipt.reviewConfirmed,true);assert.equal(receipt.replayed,false);assert.equal(receipt.finalTotalMinor,'8560');
  const duplicate=await recordNativeFoodCustomReviewLab(config,buyer.sessionToken,input,quote.review);
  assert.equal(duplicate.evidenceId,receipt.evidenceId);assert.equal(duplicate.replayed,true);
  await assert.rejects(recordNativeFoodCustomReviewLab(config,buyer.sessionToken,{...input,cart:row.cart},quote.review),/EVIDENCE_CONFLICT/);
  assert.equal((await createTelegramCustomCheckoutEvidenceLab(config).read(buyer.m4Id,receipt.evidenceId))?.snapshot.finalTotalMinor,'8560');
  assert.equal(await createTelegramCustomCheckoutEvidenceLab(config).read(other.m4Id,receipt.evidenceId),null);
  assert.deepEqual(await physical(config,row),{m6:4,m1:4});
  assert.equal((await config.ordersPool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rows[0]?.n,0);
  await assert.rejects(prepareCustomizedStripeTestLabPickup(config,{m4SessionToken:other.sessionToken,evidenceId:receipt.evidenceId}),/CUSTOM_ORDER_EVIDENCE_REQUIRED/);
  const args={m4SessionToken:buyer.sessionToken,evidenceId:receipt.evidenceId};
  const first=await prepareCustomizedStripeTestLabPickup(config,args),retry=await prepareCustomizedStripeTestLabPickup(config,args);
  assert.equal(first.orderId,retry.orderId);assert.equal(first.paymentId,retry.paymentId);assert.equal(first.intentId,retry.intentId);assert.equal(first.orderStatus,'awaiting_payment');assert.equal(first.providerSessionCreated,false);assert.equal(first.paymentConfirmed,false);
  const stored=(await config.ordersPool.query<{total_minor:string;price_snapshot:{customizationEvidenceId:string;lines:Array<{modifierLabels:string[];unitMinor:string;baseUnitMinor:string}>}}>('SELECT total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[first.orderId])).rows[0]!;
  assert.equal(stored.total_minor,'8560');assert.equal(stored.price_snapshot.customizationEvidenceId,receipt.evidenceId);assert.equal(stored.price_snapshot.lines[0]?.baseUnitMinor,'3500');assert.equal(stored.price_snapshot.lines[0]?.unitMinor,'4000');assert.deepEqual(stored.price_snapshot.lines[0]?.modifierLabels,['Salsa: Especial']);
  const line=(await config.ordersPool.query('SELECT unit_minor::text,quantity FROM tala_core_v2.order_lines WHERE order_id=$1',[first.orderId])).rows[0];assert.equal(line.unit_minor,'4000');assert.equal(line.quantity,2);
  assert.deepEqual(await physical(config,row),{m6:2,m1:2});assert.equal((await inspectM6StockHold(config.restaurantsPool,first.intentId))?.state,'reserved');
  assert.equal((await config.ordersPool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rows[0]?.n,1);
  const {verifyBoundCustomPickupLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
  const evidenceDb=await config.integrationPool.connect();
  try{
   const intent={intent_id:first.intentId,m4_customer_id:buyer.m4Id,m1_buyer_id:buyer.buyerId,m1_order_id:first.orderId,idempotency_key:'custom-review-'+receipt.evidenceId,store_id:row.storeId,branch_id:row.branchId};
   const order={id:first.orderId,buyer_id:buyer.buyerId,total_minor:stored.total_minor,price_snapshot:stored.price_snapshot};
   const hold=await inspectM6StockHold(config.restaurantsPool,first.intentId);assert.ok(hold);
   assert.equal((await verifyBoundCustomPickupLab(evidenceDb,config.restaurantsPool,intent,order,hold)).evidenceId,receipt.evidenceId);
   await assert.rejects(verifyBoundCustomPickupLab(evidenceDb,config.restaurantsPool,{...intent,m4_customer_id:other.m4Id},order,hold),/BOUND_MISMATCH/);
   const changed=structuredClone(order);changed.price_snapshot.lines[0]!.modifierLabels=['Salsa: otra'];
   await assert.rejects(verifyBoundCustomPickupLab(evidenceDb,config.restaurantsPool,intent,changed,hold),/BOUND_MISMATCH/);
   await assert.rejects(verifyBoundCustomPickupLab(evidenceDb,config.restaurantsPool,intent,order,{...hold,lines:hold.lines.map(l=>({...l,variantVersion:l.variantVersion+1}))}),/BOUND_MISMATCH/);
   await assert.rejects(verifyBoundCustomPickupLab(evidenceDb,config.restaurantsPool,{...intent,branch_id:id()},order,hold),/BOUND_MISMATCH/);
  }finally{evidenceDb.release();}
  const {simulateCustomizedPickupPaymentLab}=await import('../adapters/telegram-offline-payment-lab.js');
  const key=randomBytes(32),originalApproval=process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL;
  try{
   delete process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL;
   await assert.rejects(simulateCustomizedPickupPaymentLab(config,args,key),/OFFLINE_PAYMENT_DISABLED/);
   process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY';
   await assert.rejects(simulateCustomizedPickupPaymentLab(config,{m4SessionToken:other.sessionToken,evidenceId:receipt.evidenceId},key),/CUSTOM_ORDER_EVIDENCE_REQUIRED/);
   const result=await simulateCustomizedPickupPaymentLab(config,args,key);
   assert.equal(result.orderId,first.orderId);assert.equal(result.totalMinor,'8560');assert.equal(result.status,'received');assert.equal(result.remotePaymentVerified,false);assert.equal(result.providerSessionCreated,false);
   const paid=(await config.ordersPool.query('SELECT status,payment_status,total_minor::text FROM tala_core_v2.orders WHERE id=$1',[first.orderId])).rows[0];assert.deepEqual(paid,{status:'received',payment_status:'paid',total_minor:'8560'});
   assert.equal((await inspectM6StockHold(config.restaurantsPool,first.intentId))?.state,'confirmed');assert.deepEqual(await physical(config,row),{m6:2,m1:2});
   const again=await simulateCustomizedPickupPaymentLab(config,args,key);assert.equal(again.orderId,first.orderId);assert.deepEqual(await physical(config,row),{m6:2,m1:2});
   assert.equal((await config.ordersPool.query("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.payment.verified.test'",[first.orderId])).rows[0]?.n,1);
   assert.equal((await paymentsPool.query('SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1',[first.paymentId])).rows[0]?.n,1);
  }finally{if(originalApproval===undefined)delete process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL;else process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL=originalApproval;}

  const {prepareOwnedCustomHostedPickupLab}=await import('../adapters/owned-checkout-plan-lab.js');
  const {cancelUnissuedHostedCustomCheckoutLab,cancelUnissuedCustomCheckoutLab}=await import('../adapters/stripe-test-checkout-lab.js');
  const hostFlags={TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY',TALA_HOSTED_CUSTOM_PLAN_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY',TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL:'I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'};
  const previous=Object.fromEntries(Object.keys(hostFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,hostFlags);
  try{
   const hostedConfig={...config,returnOrigin:'https://checkout.example.test'};
   const fresh=await createTelegramCustomizedCheckoutLab(config).preview(other.m4Id,input);
   const e=await recordNativeFoodCustomReviewLab(config,other.sessionToken,input,fresh.review);
   const args2={sessionToken:other.sessionToken,evidenceId:e.evidenceId};
   await assert.rejects(prepareOwnedCustomHostedPickupLab(hostedConfig,{...args2,sessionToken:buyer.sessionToken}),/EVIDENCE_REQUIRED/);
   const {reserveHostedStripeTestLabPickup:reservePlain}=await import('../adapters/stripe-test-checkout-lab.js');
   const plainRow=await setup(config,4,'Taco compra transversal '+id().slice(0,8));
   const plainArgs={m4SessionToken:other.sessionToken,cart:plainRow.cart,idempotencyKey:'native-food-pickup-'+id(),expectedTotalMinor:'3745',reviewExpires:Date.now()+240000};
   const another=await createTelegramCustomizedCheckoutLab(config).preview(other.m4Id,{...input,cart:{...input.cart,lines:[{...input.cart.lines[0]!,quantity:1}]}});
   const anotherEvidence=await createTelegramCustomCheckoutEvidenceLab(config).record(other.m4Id,id(),{...input,cart:{...input.cart,lines:[{...input.cart.lines[0]!,quantity:1}]}},another.review);
   const {reserveHostedCustomizedStripeTestLabPickup}=await import('../adapters/stripe-test-checkout-lab.js');
   const {recoverOwnedCustomHostedPickupLab}=await import('../adapters/owned-checkout-plan-lab.js');
   const incomplete=await reserveHostedCustomizedStripeTestLabPickup(hostedConfig,{m4SessionToken:other.sessionToken,evidenceId:e.evidenceId});
   const originalHold=await inspectM6StockHold(config.restaurantsPool,incomplete.intentId);
   assert.ok(originalHold);
   assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[incomplete.intentId])).rowCount,0);
   assert.equal(await recoverOwnedCustomHostedPickupLab(hostedConfig,buyer.sessionToken),null);
   await assert.rejects(recoverOwnedCustomHostedPickupLab(hostedConfig,other.sessionToken),/RECONCILIATION_REQUIRED/);
   await assert.rejects(recoverOwnedCustomHostedPickupLab(hostedConfig,other.sessionToken,true),/WINDOW_RECOVERY_DISABLED/);
   const {repairCommittedCustomHostedPickupLab}=await import('../adapters/stripe-test-checkout-lab.js');
   const committedFlag=process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL;
   await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[incomplete.intentId]);
   await assert.rejects(repairCommittedCustomHostedPickupLab(hostedConfig,{sessionToken:other.sessionToken,intentId:incomplete.intentId}),/RECOVERY_DISABLED/);
   process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL='I_APPROVE_ISOLATED_HOSTED_CUSTOM_COMMITTED_RECOVERY_ONLY';
   try{
    await assert.rejects(repairCommittedCustomHostedPickupLab(hostedConfig,{sessionToken:buyer.sessionToken,intentId:incomplete.intentId}),/RECOVERY_REQUIRED/);
    const recovered=await repairCommittedCustomHostedPickupLab(hostedConfig,{sessionToken:other.sessionToken,intentId:incomplete.intentId});
    assert.equal(recovered.orderId,incomplete.orderId);assert.equal(recovered.paymentId,incomplete.paymentId);
    assert.equal(recovered.totalMinor,'8560');
    assert.deepEqual(await physical(config,row),{m6:0,m1:0});
    assert.deepEqual(await repairCommittedCustomHostedPickupLab(hostedConfig,{sessionToken:other.sessionToken,intentId:incomplete.intentId}),recovered);
    assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[incomplete.intentId])).rowCount,0);
   }finally{if(committedFlag===undefined)delete process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL;else process.env.TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL=committedFlag;}
   const oldRecoveryFlag=process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL;
   process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL='I_APPROVE_ISOLATED_HOSTED_CUSTOM_WINDOW_RECOVERY_ONLY';
   try{
    const recovered=await recoverOwnedCustomHostedPickupLab(hostedConfig,other.sessionToken,true);
    assert.ok(recovered);assert.equal(recovered.orderId,incomplete.orderId);assert.equal(recovered.paymentId,incomplete.paymentId);
    assert.equal(Date.parse(recovered.checkoutExpiresAt),Math.floor(Date.parse(originalHold.expiresAt)/1000)*1000-300000);
    assert.deepEqual(await recoverOwnedCustomHostedPickupLab(hostedConfig,other.sessionToken,true),recovered);
    assert.equal((await inspectM6StockHold(config.restaurantsPool,incomplete.intentId))?.expiresAt,originalHold.expiresAt);
    assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[incomplete.intentId])).rowCount,0);
   }finally{if(oldRecoveryFlag===undefined)delete process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL;else process.env.TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL=oldRecoveryFlag;}
   const firstHosted=await prepareOwnedCustomHostedPickupLab(hostedConfig,args2);
   await assert.rejects(reservePlain(hostedConfig,plainArgs),/PENDING_CHECKOUT_EXISTS/);
   assert.deepEqual(await physical(config,plainRow),{m6:4,m1:4});
   await assert.rejects(prepareOwnedCustomHostedPickupLab(hostedConfig,{sessionToken:other.sessionToken,evidenceId:anotherEvidence.evidenceId}),/PENDING_CHECKOUT_EXISTS/);
   const original=(await config.integrationPool.query<{m1_buyer_id:string;m4_customer_id:string;store_id:string;branch_id:string}>('SELECT m1_buyer_id,m4_customer_id,store_id,branch_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[firstHosted.intentId])).rows[0]!;
   await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.stripe_test_checkout_intents(m1_buyer_id,m4_customer_id,idempotency_key,request_hash,store_id,branch_id) VALUES($1,$2,$3,$4,$5,$6)',[original.m1_buyer_id,original.m4_customer_id,plainArgs.idempotencyKey,'a'.repeat(64),original.store_id,original.branch_id]),/ux_food_pickup_buyer_pending/);
   const replayHosted=await prepareOwnedCustomHostedPickupLab(hostedConfig,args2);
   assert.equal(firstHosted.orderId,replayHosted.orderId);assert.equal(firstHosted.paymentId,replayHosted.paymentId);assert.equal(firstHosted.checkoutExpiresAt,replayHosted.checkoutExpiresAt);
   assert.equal(firstHosted.totalMinor,'8560');assert.equal(firstHosted.providerSessionCreated,false);assert.equal(firstHosted.paymentConfirmed,false);
   assert.equal((await paymentsPool.query('SELECT method FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1',[firstHosted.paymentId])).rows[0]?.method,'hosted_checkout');
   assert.deepEqual(await physical(config,row),{m6:0,m1:0});
   await assert.rejects(prepareCustomizedStripeTestLabPickup(config,{m4SessionToken:other.sessionToken,evidenceId:e.evidenceId}),/IDEMPOTENCY_CONFLICT/);
   const host={authenticated:true,canCancelUnissuedCustom:true};
   await assert.rejects(cancelUnissuedCustomCheckoutLab(config,host,firstHosted.intentId),/PROVIDER_UNCERTAIN/);
   await assert.rejects(cancelUnissuedHostedCustomCheckoutLab(config,host,firstHosted.intentId,'expired'),/WINDOW_STILL_ACTIVE/);
   const cancelled=await cancelUnissuedHostedCustomCheckoutLab(config,host,firstHosted.intentId,'cancel_before_issue');
   assert.equal(cancelled.status,'cancelled');
   assert.equal((await cancelUnissuedHostedCustomCheckoutLab(config,host,firstHosted.intentId,'cancel_before_issue')).replayed,true);
   assert.deepEqual(await physical(config,row),{m6:2,m1:2});
   await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[firstHosted.intentId]),/NONISSUANCE_CONFLICT/);
   await assert.rejects(prepareOwnedCustomHostedPickupLab(hostedConfig,args2));
   const {expireUncommittedCustomHostedPickupLab}=await import('../adapters/stripe-test-checkout-lab.js');
   const expiredEvidence=id(),partialId=id(),partialKey='custom-review-'+expiredEvidence;
   const saved=await createTelegramCustomCheckoutEvidenceLab(config).read(other.m4Id,e.evidenceId);
   assert.ok(saved);
   const frozen={evidenceId:expiredEvidence,storeId:row.storeId,branchId:row.branchId,lines:saved.snapshot.lines.map(l=>({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,schemaDigest:l.schemaDigest,selections:l.selections,labels:l.labels}))};
   const cart={storeId:row.storeId,branchId:row.branchId,lines:saved.snapshot.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.version}))};
   const hash=createHash('sha256').update(JSON.stringify({...cart,lines:[...cart.lines].sort((a,b)=>a.variantId.localeCompare(b.variantId)),paymentMethod:'stripe_test',fulfillment:'pickup',customization:frozen,customHosted:true})).digest('hex');
   await config.integrationPool.query(`INSERT INTO tala_integration_v2.telegram_custom_checkout_reviews(id,actor_id,operation_id,fingerprint,signature_digest,input_digest,recorded_at,expires_at,snapshot)
    VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '7 minutes',clock_timestamp()-interval '3 minutes',$7::jsonb)`,[expiredEvidence,other.m4Id,id(),randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),JSON.stringify(saved.snapshot)]);
   await config.integrationPool.query(`INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,'reserved')`,[partialId,other.m4Id,other.buyerId,partialKey,hash,row.storeId,row.branchId]);
   await reserveM6BranchStock(config.restaurantsPool,{holdId:partialId,storeId:row.storeId,branchId:row.branchId,fulfillment:'pickup',lines:saved.snapshot.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVersion:l.version,expectedPriceMinor:l.baseUnitMinor,expectedName:l.name}))});
   assert.deepEqual(await physical(config,row),{m6:0,m1:2});
   const expiryFlag=process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL;
   await assert.rejects(expireUncommittedCustomHostedPickupLab(config,host,partialId),/NONISSUANCE_DISABLED/);
   process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY';
   try{
    await assert.rejects(expireUncommittedCustomHostedPickupLab(config,host,partialId),/REVIEW_STILL_ACTIVE/);
    await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET created_at=clock_timestamp()-interval '6 minutes',updated_at=clock_timestamp()-interval '6 minutes' WHERE intent_id=$1",[partialId]);
    const {tickFoodPickupLocalMaintenanceLab}=await import('../adapters/hosted-recovery-worker-lab.js');
    const maintenanceFlag=process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL;
    const maintenanceHost={authenticated:true,canReconcileHostedTest:true};
    const predecessor=(BigInt('0x'+partialId.replaceAll('-',''))-1n).toString(16).padStart(32,'0');
    const cursor=[predecessor.slice(0,8),predecessor.slice(8,12),predecessor.slice(12,16),predecessor.slice(16,20),predecessor.slice(20)].join('-');
    const options={config,host:maintenanceHost,custom:true,limit:1,afterIntentId:cursor};
    await assert.rejects(tickFoodPickupLocalMaintenanceLab(options),/MAINTENANCE_DISABLED/);
    process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL='I_APPROVE_ISOLATED_FOOD_PICKUP_LOCAL_MAINTENANCE_ONLY';
    try{
     const stopped=new AbortController();stopped.abort();
     assert.equal((await tickFoodPickupLocalMaintenanceLab({...options,signal:stopped.signal})).scanned,0);
     const tick=await tickFoodPickupLocalMaintenanceLab(options);
     assert.equal(tick.scanned,1);assert.equal(tick.expired,1);assert.equal(tick.failed,0);
     assert.equal((await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND state='expired'",[partialId])).rowCount,1);
    }finally{if(maintenanceFlag===undefined)delete process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL;else process.env.TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL=maintenanceFlag;}
    assert.equal((await expireUncommittedCustomHostedPickupLab(config,host,partialId)).replayed,true);
    assert.deepEqual(await physical(config,row),{m6:2,m1:2});
    assert.equal((await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1",[partialId])).rowCount,0);
   }finally{if(expiryFlag===undefined)delete process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL;else process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL=expiryFlag;}
   // A committed order and local M8 payment can survive lost pointers and a missing window.
   const committedQuote=await createTelegramCustomizedCheckoutLab(config).preview(other.m4Id,input);
   const committedReview=await recordNativeFoodCustomReviewLab(config,other.sessionToken,input,committedQuote.review);
   const stranded=await reserveHostedCustomizedStripeTestLabPickup(hostedConfig,{m4SessionToken:other.sessionToken,evidenceId:committedReview.evidenceId});
   await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[stranded.intentId]);
   await assert.rejects(cancelUnissuedHostedCustomCheckoutLab(config,host,stranded.intentId,'expired'),/HOLD_STILL_ACTIVE/);
   assert.deepEqual(await physical(config,row),{m6:0,m1:0});
   const expiredAt=Math.floor(Date.now()/1000)-60;
   const {tickFoodPickupLocalMaintenanceLab}=await import('../adapters/hosted-recovery-worker-lab.js');
   const flagsMaintenance={TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL:'I_APPROVE_ISOLATED_FOOD_PICKUP_LOCAL_MAINTENANCE_ONLY',TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY'};
   const priorMaintenance=Object.fromEntries(Object.keys(flagsMaintenance).map(k=>[k,process.env[k]]));Object.assign(process.env,flagsMaintenance);
   try{
    await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET created_at=clock_timestamp()-interval '6 minutes',updated_at=clock_timestamp()-interval '6 minutes' WHERE intent_id=$1",[stranded.intentId]);
    const predecessor=(BigInt('0x'+stranded.intentId.replaceAll('-',''))-1n).toString(16).padStart(32,'0');
    const cursor=[predecessor.slice(0,8),predecessor.slice(8,12),predecessor.slice(12,16),predecessor.slice(16,20),predecessor.slice(20)].join('-');
    const options={config,host:{authenticated:true,canReconcileHostedTest:true},custom:true,limit:1,afterIntentId:cursor};
    const waiting=await tickFoodPickupLocalMaintenanceLab(options);
    assert.equal(waiting.scanned,1);assert.equal(waiting.waiting,1);assert.equal(waiting.expired,0);assert.equal(waiting.failed,0);
    assert.deepEqual(await physical(config,row),{m6:0,m1:0});
    await config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=to_timestamp($2) WHERE hold_id=$1',[stranded.intentId,expiredAt]);
    const recovered=await tickFoodPickupLocalMaintenanceLab(options);
    assert.equal(recovered.scanned,1);assert.equal(recovered.expired,1);assert.equal(recovered.failed,0);
   }finally{for(const [k,v] of Object.entries(priorMaintenance)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   assert.equal((await cancelUnissuedHostedCustomCheckoutLab(config,host,stranded.intentId,'expired')).replayed,true);
   assert.deepEqual(await physical(config,row),{m6:2,m1:2});
   assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[stranded.paymentId])).rowCount,1);
   assert.equal((await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND state='expired' AND m1_order_id=$2 AND m8_payment_id=$3",[stranded.intentId,stranded.orderId,stranded.paymentId])).rowCount,1);
   assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 AND hold_expires_at=to_timestamp($2)',[stranded.intentId,expiredAt])).rowCount,1);
   await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[stranded.intentId]),/NONISSUANCE_CONFLICT/);
   const {reconcileHostedPaidLab,reconcileHostedExpiredLab}=await import('../adapters/hosted-paid-reconcile-lab.js');
   const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
   const terminalFlags={TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY',TALA_HOSTED_CUSTOM_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_DURABLE_INBOX_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY',TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'};
   const savedFlags=Object.fromEntries(Object.keys(terminalFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,terminalFlags);
   try{
    const secret='whsec_'+randomBytes(24).toString('hex'),authority={authenticated:true,canReconcileHostedTest:true};
    const sign=(type:string,obj:Record<string,unknown>)=>{
     const raw=Buffer.from(JSON.stringify({id:'evt_'+randomBytes(12).toString('hex'),type,livemode:false,data:{object:obj}}));
     const t=Math.floor(Date.now()/1000),signature='t='+t+',v1='+createHmac('sha256',secret).update(String(t)+'.').update(raw).digest('hex');
     return {raw,signature};
    };
    const {createCustomHostedSignedInboxLab,receiveCustomHostedWebhookIfScopedLab}=await import('../adapters/telegram-native-food-signed-inbox-lab.js');
    const {tickCustomHostedRecoveryLab}=await import('../adapters/hosted-recovery-worker-lab.js');
    const inbox=createCustomHostedSignedInboxLab(config.integrationPool,authority,secret);
    for(const terminal of ['expired','paid'] as const){
     const q=await createTelegramCustomizedCheckoutLab(config).preview(other.m4Id,input);
     const evidence=await createTelegramCustomCheckoutEvidenceLab(config).record(other.m4Id,id(),input,q.review);
     const pending=await prepareOwnedCustomHostedPickupLab(hostedConfig,{sessionToken:other.sessionToken,evidenceId:evidence.evidenceId});
     const sessionId='cs_test_'+randomBytes(12).toString('hex'),pi='pi_'+randomBytes(12).toString('hex'),metadata={order_id:pending.orderId,m8_payment_id:pending.paymentId};
     const remote={id:sessionId,object:'checkout.session',livemode:false,mode:'payment',currency:'mxn',client_reference_id:pending.orderId,metadata,amount_total:8560,expires_at:Math.floor(Date.parse(pending.checkoutExpiresAt)/1000),status:terminal==='paid'?'complete':'expired',payment_status:terminal==='paid'?'paid':'unpaid',payment_intent:terminal==='paid'?pi:null};
     let mismatch=true;
     const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
      assert.equal(options?.method,'GET');return Response.json(mismatch?{...remote,amount_total:8559}:remote);
     }});
     const common={intentId:pending.intentId,secret,customPickupRecovery:true as const,sessionEvent:sign(terminal==='paid'?'checkout.session.completed':'checkout.session.expired',remote)};
     const settle=()=>terminal==='paid'?reconcileHostedPaidLab(hostedConfig,client,authority,{...common,intentEvent:piEvent}):reconcileHostedExpiredLab(hostedConfig,client,authority,common);
     const piEvent=sign('payment_intent.succeeded',{id:pi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:8560,amount_received:8560,metadata});
     await assert.rejects(settle(),/SESSION_NOT_BOUND/);
     await config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[pending.intentId]);
     await assert.rejects(settle(),/RESPONSE_INVALID/);
     assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[pending.intentId])).rowCount,0);
     mismatch=false;
     const receive=(e:{raw:Buffer;signature:string})=>receiveCustomHostedWebhookIfScopedLab(config.integrationPool,authority,secret,e.raw,e.signature,inbox);
     await assert.rejects(receiveCustomHostedWebhookIfScopedLab(config.integrationPool,authority,secret,common.sessionEvent.raw,common.sessionEvent.signature),/INBOX_DISABLED/);
     await assert.rejects(receive({...common.sessionEvent,signature:'invalid'}));
     assert.equal((await receive(common.sessionEvent))?.recorded,true);
     assert.equal((await receive(common.sessionEvent))?.recorded,false);
     if(terminal==='paid'){
      assert.equal(await inbox.read(pending.intentId),null);
      assert.equal((await receive(piEvent))?.recorded,true);
     }
     const proof=await inbox.read(pending.intentId);assert.ok(proof);
     const worker={config:hostedConfig,client,host:authority,webhookSecret:secret};
     const later=Date.now()+360000,clock=t.mock.method(Date,'now',()=>later);
     try{
      await assert.rejects(settle());
      const fake={...common,sessionEvent:{...proof.sessionEvent,receivedAt:proof.sessionEvent.receivedAt+1}};
      await assert.rejects(terminal==='paid'&&proof.kind==='paid'?reconcileHostedPaidLab(hostedConfig,client,authority,{...fake,intentEvent:proof.intentEvent}):reconcileHostedExpiredLab(hostedConfig,client,authority,fake),/RECEIPT_REQUIRED/);
      const processed=await tickCustomHostedRecoveryLab(worker);assert.equal(processed.reconciled,1);assert.equal(processed.failed,0);
      assert.equal(await inbox.read(pending.intentId),null);
     }finally{clock.mock.restore();}
     const done=await settle();assert.equal(done.status,terminal==='paid'?'received':'cancelled');
     assert.equal((await settle()).status,done.status);
     assert.deepEqual(await physical(config,row),terminal==='paid'?{m6:0,m1:0}:{m6:2,m1:2});
     if(terminal==='paid'){
      const financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL,max:8});
      const ops={TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_PICKUP_HELD_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY',TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY',TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_ONLY',TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL:'I_APPROVE_ISOLATED_CUSTOM_PICKUP_HELD_ONLY',TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_WORKER_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false'};
      const priorOps=Object.fromEntries(Object.keys(ops).map(k=>[k,process.env[k]]));Object.assign(process.env,ops);
      try{
       const merchant=await merchantM1(config,row);
       const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url');
       const opConfig={...hostedConfig,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321']),financePool};
       const proofFor=(n:number,sessionToken:string)=>{
        const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};
        const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
        return {initData:new URLSearchParams({...data,hash}).toString(),sessionToken};
       };
       const mp=proofFor(123456789,merchant.sessionToken),cp=proofFor(987654321,other.sessionToken);
       await linkTelegramOperatorLab(opConfig,mp);await linkTelegramCustomerLab(opConfig,cp);
       const queue=await listTelegramOperatorOrdersLab(opConfig,mp,{details:true}),own=queue.orders.find(o=>o.orderId===pending.orderId);assert.ok(own);
       let version=own.version;
       for(const target of ['confirmed','preparing','ready'] as const){
        const advanced=await advanceTelegramMerchantLab(opConfig,{...mp,orderId:pending.orderId,target,expectedVersion:version,commandKey:id()});version=advanced.version;assert.equal(advanced.status,target);
       }
       const pin=await issueTelegramDigitalPickupPinLab(opConfig,{...cp,orderId:pending.orderId});
       assert.equal((await finishTelegramDigitalPickupLab(opConfig,{...mp,orderId:pending.orderId,expectedVersion:version,commandKey:id(),pin:pin.pin})).status,'delivered');
       const heldHost={authenticated:true,canRecordHeldFinance:true};
       delete process.env.TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL;
       await assert.rejects(recordCompletedDigitalPickupHeldLab(opConfig,heldHost,pending.orderId),/CUSTOM_PICKUP_HELD_DISABLED/);
       process.env.TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL=ops.TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL;
       const {tickNativePickupHeldWorkerLab}=await import('../adapters/native-pickup-held-worker-lab.js');
       const cursor=(await config.integrationPool.query<{intent_id:string}>('SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id<$1 ORDER BY intent_id DESC LIMIT 1',[pending.intentId])).rows[0]?.intent_id??null;
       assert.ok((await tickNativePickupHeldWorkerLab(opConfig,cursor)).posted>=1);
       assert.equal((await recordCompletedDigitalPickupHeldLab(opConfig,heldHost,pending.orderId)).replayed,true);
       const journal=(await financePool.query<{snapshot:{totalMinor:string;merchantPayableMinor:string;platformGrossMinor:string};lines:{side:string;amountMinor:string}[]}>('SELECT snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rows;
       assert.equal(journal.length,1);assert.equal(journal[0]!.snapshot.totalMinor,'8560');assert.equal(journal[0]!.snapshot.merchantPayableMinor,'6640');assert.equal(journal[0]!.snapshot.platformGrossMinor,'1920');
       assert.equal(journal[0]!.lines.reduce((n,l)=>n+(l.side==='debit'?1n:-1n)*BigInt(l.amountMinor),0n),0n);
       const {readNativeFoodOrderLab}=await import('../adapters/telegram-native-food-order-read-lab.js');
       const receipt=await readNativeFoodOrderLab(hostedConfig,other.sessionToken,'pickup',pending.orderId.slice(0,8));
       assert.equal(receipt?.status,'delivered');assert.equal(receipt?.totalMinor,'8560');assert.ok(receipt?.lines.some(l=>l.modifierLabels?.length));
       assert.deepEqual(await physical(config,row),{m6:0,m1:0});
      }finally{await financePool.end();for(const [k,v] of Object.entries(priorOps)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
     }
    }
   }finally{for(const [k,v] of Object.entries(savedFlags)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

  }finally{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 }finally{await paymentsPool.end();await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 authenticated persisted coupon review reserves one limited use and denies stale rule or foreign actor',{skip:!enabled,timeout:120000},async()=>{
 const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
 const {createTelegramCustomCheckoutEvidenceLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
 const {reserveCustomizedCouponLab}=await import('../adapters/telegram-custom-coupon-reservation-lab.js');
 const f=fixture(),config={...f.config,reviewKey:randomBytes(32)},flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_COUPON_HOLD_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(config,4,'Taco cupón durable '+id().slice(0,8)),a=await customer(config),b=await customer(config),pool=config.integrationPool,owner=id(),draftId=id(),proposal={code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'};
  await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,row.storeId,owner]);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify(proposal)]);
  const rule=await createCreceCouponReservationLab(pool).registerRule({storeId:row.storeId,draftId,revision:1});
  const schema=await createTelegramModifierPreviewLab(config.ordersPool,createWhatsAppFoodCatalogLab(config.restaurantsPool)).describe(row);
  const input={cart:row.cart,choices:[{variantId:row.variantId,schemaDigest:schema.schemaDigest,selections:[]}],couponCode:'LAB10'};
  const svc=createTelegramCustomizedCheckoutLab(config),evidence=createTelegramCustomCheckoutEvidenceLab(config);
  const qa=await svc.preview(a.m4Id,input),qb=await svc.preview(b.m4Id,input);
  const ea=await evidence.record(a.m4Id,id(),input,qa.review),eb=await evidence.record(b.m4Id,id(),input,qb.review);
  await assert.rejects(reserveCustomizedCouponLab(config,{m4SessionToken:b.sessionToken,evidenceId:ea.evidenceId}),/COUPON_EVIDENCE_REQUIRED/);
  const args={m4SessionToken:a.sessionToken,evidenceId:ea.evidenceId};
  const hold=await reserveCustomizedCouponLab(config,args),retry=await reserveCustomizedCouponLab(config,args);
  assert.equal(hold.holdId,retry.holdId);assert.equal(retry.replayed,true);assert.equal(hold.usageReserved,true);assert.equal(hold.redeemed,false);assert.equal(hold.discountMinor,'350');assert.equal(hold.reviewedTotalMinor,'3395');assert.equal(hold.orderCreated,false);
  await assert.rejects(reserveCustomizedCouponLab(config,{m4SessionToken:b.sessionToken,evidenceId:eb.evidenceId}),/COUPON_LIMIT_REACHED/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId])).rows[0]?.n,1);
  await createCreceCouponReservationLab(pool).release({storeId:row.storeId,ruleId:rule.ruleId,holdId:hold.holdId,operationId:id()});
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,2,$4)',[draftId,id(),owner,JSON.stringify({...proposal,percentBps:2000})]);
  await assert.rejects(reserveCustomizedCouponLab(config,{m4SessionToken:b.sessionToken,evidenceId:eb.evidenceId}),/COUPON_RULE_CHANGED/);
  assert.deepEqual(await physical(config,row),{m6:4,m1:4});
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 coupon applied to canonical personalized pending order binds capacity and exact discounted M8 amount',{skip:!enabled||!(process.env.PAYMENTS_CI_URL??'').includes('/tala_payments_v2_test'),timeout:120000},async()=>{
 const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
 const {createTelegramCustomCheckoutEvidenceLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
 const {prepareCustomizedStripeTestLabPickup}=await import('../adapters/stripe-test-checkout-lab.js');
 const {requireCouponOrderSnapshot}=await import('../src/crece-coupon-order-policy.js');
 const {requireApprovedV4Snapshot}=await import('../src/policy-v3.js');
 const {readM8TestPayment}=await import('../adapters/m8-test-boundary.js');
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL!}),botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']),config={...f.config,paymentsPool,reviewKey:randomBytes(32),botToken,allowed,subjectKey:randomBytes(32)};
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_COUPON_HOLD_ONLY',TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY',TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>;close:()=>Promise<void>}|undefined;
 try{
  const row=await setup(config,4,'Taco cupón aplicado '+id().slice(0,8)),buyer=await customer(config),other=await customer(config),pool=config.integrationPool,owner=id(),draftId=id();
  await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,row.storeId,owner]);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify({code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'})]);
  const crece=createCreceCouponReservationLab(pool),rule=await crece.registerRule({storeId:row.storeId,draftId,revision:1});
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row.storeId,row.branchId,row.variantId,JSON.stringify(groups)]);
  const schema=await createTelegramModifierPreviewLab(config.ordersPool,createWhatsAppFoodCatalogLab(config.restaurantsPool)).describe(row);
  const input={cart:{...row.cart,lines:[{...row.cart.lines[0]!,quantity:2}]},choices:[{variantId:row.variantId,schemaDigest:schema.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}],couponCode:'LAB10'};
  const {createTelegramAuthenticatedCustomCheckoutLab}=await import('../adapters/telegram-authenticated-custom-checkout-lab.js');
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  const signed=(userId:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:userId})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:buyer.sessionToken},foreign={initData:signed(987654321),sessionToken:other.sessionToken};
  const bridge=createTelegramAuthenticatedCustomCheckoutLab(config,randomBytes(32));
  await linkTelegramCustomerLab(config,proof);await linkTelegramCustomerLab(config,foreign);
  await assert.rejects(bridge.preview(proof,input),/CURRENT_CONSENT_REQUIRED/);
  await state!.commit(123456789,1,{onboarding:consent});await state!.commit(987654321,1,{onboarding:consent});
  await assert.rejects(bridge.preview({...proof,sessionToken:other.sessionToken},input),/LINK_DENIED/);
  const q=await bridge.preview(proof,input);
  assert.equal(q.totalMinor,'7760');assert.equal(q.discountMinor,'800');assert.equal(q.paymentConfirmed,false);assert.deepEqual(q.lines[0]?.labels,['Salsa: Especial']);
  assert.equal('merchantPayableMinor' in q,false);assert.equal('platformNetMinor' in q,false);
  await assert.rejects(bridge.confirm(foreign,input,q.review,id()),/CHECKOUT_REVIEW_CHANGED/);
  const op=id(),e=await bridge.confirm(proof,input,q.review,op);
  assert.equal((await bridge.confirm(proof,input,q.review,op)).evidenceId,e.evidenceId);
  assert.equal(e.totalMinor,'7760');assert.equal(e.paymentConfirmed,false);
  const args={m4SessionToken:buyer.sessionToken,evidenceId:e.evidenceId};
  delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL;
  await assert.rejects(prepareCustomizedStripeTestLabPickup(config,args),/COUPON_NOT_SUPPORTED/);
  process.env.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL=flags.TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL;
  await assert.rejects(prepareCustomizedStripeTestLabPickup(config,{m4SessionToken:other.sessionToken,evidenceId:e.evidenceId}),/EVIDENCE_REQUIRED/);
  const first=await prepareCustomizedStripeTestLabPickup(config,args),retry=await prepareCustomizedStripeTestLabPickup(config,args);
  assert.equal(first.orderId,retry.orderId);assert.equal(first.paymentId,retry.paymentId);assert.equal(first.orderStatus,'awaiting_payment');assert.equal(first.providerSessionCreated,false);
  const order=(await config.ordersPool.query<{total_minor:string;price_snapshot:Record<string,unknown>}>('SELECT total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[first.orderId])).rows[0]!;
  assert.equal(order.total_minor,'7760');
  const money=requireCouponOrderSnapshot(order.price_snapshot,order.total_minor);assert.equal(money.base.itemsMinor,'8000');assert.equal(money.base.merchantPayableMinor,'6640');assert.equal(money.base.serviceFeeMinor,'560');assert.equal(money.discountMinor,'800');assert.equal(money.platformNetMinor,'1120');
  assert.throws(()=>requireApprovedV4Snapshot(order.price_snapshot,'pickup',order.total_minor));
  assert.throws(()=>requireCouponOrderSnapshot({...order.price_snapshot,totalMinor:'7759'},'7759'));
  const payment=await readM8TestPayment(paymentsPool,{actorId:buyer.m4Id,canReadPayments:true},first.paymentId);assert.equal(payment.amountCents,7760);assert.equal(payment.state,'pending');assert.equal(payment.provider,'simulated_lab');
  const binding=(await pool.query<{hold_id:string;intent_id:string}>('SELECT hold_id,intent_id FROM tala_integration_v2.crece_coupon_lab_applications WHERE evidence_id=$1',[e.evidenceId])).rows[0]!;
  assert.equal(binding.intent_id,first.intentId);assert.equal(binding.hold_id,money.application.holdId);
  await assert.rejects(crece.release({storeId:row.storeId,ruleId:rule.ruleId,holdId:binding.hold_id,operationId:id()}),/COUPON_APPLICATION_BOUND/);
  await assert.rejects(crece.reserve({storeId:row.storeId,ruleId:rule.ruleId,checkoutRef:id(),operationId:id()}),/COUPON_LIMIT_REACHED/);
  assert.deepEqual(await physical(config,row),{m6:2,m1:2});
  assert.equal((await config.ordersPool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rows[0]?.n,1);
  const financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL??''}),previousOffline=process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL,previousSettlement=process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL;
  try{
   const {simulateCustomizedPickupPaymentLab}=await import('../adapters/telegram-offline-payment-lab.js');
   const key=randomBytes(32);
   process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY';
   delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL;
   await assert.rejects(simulateCustomizedPickupPaymentLab({...config,financePool},args,key),/COUPON_SETTLEMENT_DISABLED/);
   process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL='I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY';
   await assert.rejects(simulateCustomizedPickupPaymentLab({...config,financePool:config.ordersPool},args,key),/COUPON_FINANCE_DB_ONLY/);
   assert.equal((await readM8TestPayment(paymentsPool,{actorId:buyer.m4Id,canReadPayments:true},first.paymentId)).state,'pending');
   const paymentBridge=createTelegramAuthenticatedCustomCheckoutLab({...config,financePool},key);
   await assert.rejects(paymentBridge.simulate(foreign,e.evidenceId),/EVIDENCE_REQUIRED/);
   await state!.commit(123456789,2,{onboarding:{...consent,role:'merchant'}});
   await assert.rejects(paymentBridge.simulate(proof,e.evidenceId),/CURRENT_CONSENT_REQUIRED/);
   await state!.commit(123456789,3,{onboarding:consent});
   const paid=await paymentBridge.simulate(proof,e.evidenceId);
   assert.equal(paid.status,'received');assert.equal(paid.totalMinor,'7760');assert.equal(paid.remotePaymentVerified,false);
   const again=await paymentBridge.simulate(proof,e.evidenceId);assert.equal(again.orderId,paid.orderId);
   const consumption=(await pool.query('SELECT order_id,payment_id,journal_id FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[binding.hold_id])).rows[0];assert.equal(consumption.order_id,first.orderId);assert.equal(consumption.payment_id,first.paymentId);
   const journal=(await financePool.query('SELECT snapshot,lines FROM tala_finance_v2.journals WHERE id=$1',[consumption.journal_id])).rows[0];
   assert.equal(journal.snapshot.originalTotalMinor,'8560');assert.equal(journal.snapshot.discountMinor,'800');assert.equal(journal.snapshot.totalMinor,'7760');assert.equal(journal.snapshot.merchantPayableMinor,'6640');assert.equal(journal.snapshot.platformGrossMinor,'1120');
   assert.equal(journal.lines.reduce((sum:number,l:{side:string;amountMinor:string})=>sum+(l.side==='debit'?1:-1)*Number(l.amountMinor),0),0);
   assert.equal((await financePool.query('SELECT count(*)::int AS n FROM tala_finance_v2.journals WHERE order_id=$1',[first.orderId])).rows[0]?.n,1);
   assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE order_id=$1',[first.orderId])).rows[0]?.n,1);
   assert.equal((await inspectM6StockHold(config.restaurantsPool,first.intentId))?.state,'confirmed');
   assert.deepEqual(await physical(config,row),{m6:2,m1:2});
   const hostedFlags={CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY',TALA_HOSTED_CUSTOM_PLAN_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_PLAN_ONLY',TALA_HOSTED_COUPON_CONTRACT_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY',TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL:'I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY',TALA_HOSTED_CUSTOM_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_DURABLE_INBOX_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY',TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY',TALA_HOSTED_CUSTOM_LINK_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CUSTOM_LINK_ONLY'};
   const beforeHosted=Object.fromEntries(Object.keys(hostedFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,hostedFlags);
   try{
    const draft2=id(),row2=await setup(config,2,'Taco cupón hosted '+id().slice(0,8));
    await config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[row2.storeId,row2.branchId,row2.variantId,JSON.stringify(groups)]);
    const schema2=await createTelegramModifierPreviewLab(config.ordersPool,createWhatsAppFoodCatalogLab(config.restaurantsPool)).describe(row2);
    await pool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draft2,row2.storeId,owner]);
    await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draft2,id(),owner,JSON.stringify({code:'LAB20',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'})]);
    await crece.registerRule({storeId:row2.storeId,draftId:draft2,revision:1});
    const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
    const {createTelegramCustomCheckoutEvidenceLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
    const {prepareOwnedCustomHostedPickupLab}=await import('../adapters/owned-checkout-plan-lab.js');
    const {reconcileHostedPaidLab,reconcileHostedExpiredLab}=await import('../adapters/hosted-paid-reconcile-lab.js');
    const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
    const {issueCustomHostedPickupLinkLab}=await import('../adapters/telegram-hosted-session-lab.js');
    const cfg={...config,financePool,returnOrigin:'https://checkout.example.test'},secret='whsec_'+randomBytes(24).toString('hex'),host={authenticated:true,canReconcileHostedTest:true,canCreateHostedTest:true};
    const sign=(type:string,obj:Record<string,unknown>)=>{
     const raw=Buffer.from(JSON.stringify({id:'evt_'+randomBytes(12).toString('hex'),type,livemode:false,data:{object:obj}}));
     const t=Math.floor(Date.now()/1000),signature='t='+t+',v1='+createHmac('sha256',secret).update(String(t)+'.').update(raw).digest('hex');
     return {raw,signature};
    };
    // A coupon bound before the M1 commit must not retain capacity forever.
    const {expireUncommittedCustomHostedPickupLab}=await import('../adapters/stripe-test-checkout-lab.js');
    const abandonedInput={cart:{...row2.cart,lines:[{...row2.cart.lines[0]!,quantity:2}]},choices:[{variantId:row2.variantId,schemaDigest:schema2.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}],couponCode:'LAB20'};
    const abandonedPreview=await createTelegramCustomizedCheckoutLab(cfg).preview(other.m4Id,abandonedInput);
    const confirmed=await createTelegramCustomizedCheckoutLab(cfg).confirm(other.m4Id,abandonedInput,abandonedPreview.review);
    const {review:discardReview,...snapshot}=confirmed;
    assert.ok(snapshot.coupon);
    const evidenceId=id(),intentId=id(),holdId=id(),rule=snapshot.coupon;
    await pool.query(`INSERT INTO tala_integration_v2.telegram_custom_checkout_reviews(id,actor_id,operation_id,fingerprint,signature_digest,input_digest,recorded_at,expires_at,snapshot)
      VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '7 minutes',clock_timestamp()-interval '3 minutes',$7::jsonb)`,[evidenceId,other.m4Id,id(),randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),JSON.stringify(snapshot)]);
    await pool.query("INSERT INTO tala_integration_v2.crece_coupon_lab_holds(id,rule_id,checkout_ref,operation_id,created_at,expires_at) VALUES($1,$2,$3,$3,clock_timestamp()-interval '6 minutes',clock_timestamp()+interval '8 minutes')",[holdId,rule.ruleId,evidenceId]);
    const coupon={holdId,ruleId:rule.ruleId,revision:rule.revision,code:rule.code,percentBps:rule.percentBps,discountMinor:rule.discountMinor,originalTotalMinor:snapshot.totals.totalMinor,customerTotalMinor:snapshot.finalTotalMinor,platformNetMinor:snapshot.platformNetMinor};
    const customization={evidenceId,storeId:row2.storeId,branchId:row2.branchId,lines:snapshot.lines.map(l=>({productId:l.productId,variantId:l.variantId,baseUnitMinor:l.baseUnitMinor,unitMinor:l.unitMinor,schemaDigest:l.schemaDigest,selections:l.selections,labels:l.labels})),coupon};
    const frozenCart={storeId:row2.storeId,branchId:row2.branchId,lines:snapshot.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.version})).sort((a,b)=>a.variantId.localeCompare(b.variantId))};
    const digest=createHash('sha256').update(JSON.stringify({...frozenCart,paymentMethod:'stripe_test',fulfillment:'pickup',customization,customHosted:true})).digest('hex');
    await pool.query("INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,'started',clock_timestamp()-interval '6 minutes',clock_timestamp()-interval '6 minutes')",[intentId,other.m4Id,other.buyerId,'custom-review-'+evidenceId,digest,row2.storeId,row2.branchId]);
    await pool.query('INSERT INTO tala_integration_v2.crece_coupon_lab_applications(hold_id,evidence_id,intent_id,rule_id,actor_id,original_total_minor,discount_minor,customer_total_minor,platform_net_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[holdId,evidenceId,intentId,rule.ruleId,other.m4Id,coupon.originalTotalMinor,coupon.discountMinor,coupon.customerTotalMinor,coupon.platformNetMinor]);
    const expiryFlag=process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL;
    process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL='I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY';
    try{
     const expiryHost={authenticated:true,canCancelUnissuedCustom:true};
     assert.equal((await expireUncommittedCustomHostedPickupLab(cfg,expiryHost,intentId)).state,'expired');
     assert.equal((await expireUncommittedCustomHostedPickupLab(cfg,expiryHost,intentId)).replayed,true);
     assert.equal((await pool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[holdId])).rows[0]?.operation_id,intentId);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[holdId])).rowCount,0);
    }finally{if(expiryFlag===undefined)delete process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL;else process.env.TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL=expiryFlag;}
    // A committed coupon purchase with missing pointers and expired stock
    // must release both ledgers, never consume the coupon or create a session.
    const {reserveHostedCustomizedStripeTestLabPickup,cancelUnissuedHostedCustomCheckoutLab}=await import('../adapters/stripe-test-checkout-lab.js');
    const lostQuote=await createTelegramCustomizedCheckoutLab(cfg).preview(other.m4Id,abandonedInput);
    const lostReview=await createTelegramCustomCheckoutEvidenceLab(cfg).record(other.m4Id,id(),abandonedInput,lostQuote.review);
    const lost=await reserveHostedCustomizedStripeTestLabPickup(cfg,{m4SessionToken:other.sessionToken,evidenceId:lostReview.evidenceId});
    const lostApplication=(await pool.query<{hold_id:string}>('SELECT hold_id FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[lost.intentId])).rows[0]!;
    await pool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[lost.intentId]);
    const cancelHost={authenticated:true,canCancelUnissuedCustom:true};
    await assert.rejects(cancelUnissuedHostedCustomCheckoutLab(cfg,cancelHost,lost.intentId,'expired'),/HOLD_STILL_ACTIVE/);
    await config.restaurantsPool.query("UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=clock_timestamp()-interval '1 minute' WHERE hold_id=$1",[lost.intentId]);
    assert.equal((await cancelUnissuedHostedCustomCheckoutLab(cfg,cancelHost,lost.intentId,'expired')).replayed,false);
    assert.equal((await cancelUnissuedHostedCustomCheckoutLab(cfg,cancelHost,lost.intentId,'expired')).replayed,true);
    assert.deepEqual(await physical(config,row2),{m6:2,m1:2});
    assert.equal((await pool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[lostApplication.hold_id])).rows[0]?.operation_id,lost.intentId);
    assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[lostApplication.hold_id])).rowCount,0);
    assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[lost.paymentId])).rowCount,1);
    for(const terminal of ['expired','paid'] as const){
     const payload={cart:{...row2.cart,lines:[{...row2.cart.lines[0]!,quantity:2}]},choices:[{variantId:row2.variantId,schemaDigest:schema2.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}],couponCode:'LAB20'};
     const preview=await createTelegramCustomizedCheckoutLab(cfg).preview(other.m4Id,payload);
     const evidence=await createTelegramCustomCheckoutEvidenceLab(cfg).record(other.m4Id,id(),payload,preview.review);
     const pending=await prepareOwnedCustomHostedPickupLab(cfg,{sessionToken:other.sessionToken,evidenceId:evidence.evidenceId});
     assert.equal(pending.totalMinor,'7760');
     const a=(await pool.query<{hold_id:string}>('SELECT hold_id FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[pending.intentId])).rows[0]!;
     const pi='pi_'+randomBytes(12).toString('hex'),metadata={order_id:pending.orderId,m8_payment_id:pending.paymentId};
     const remote={id:'cs_test_'+randomBytes(12).toString('hex'),object:'checkout.session',livemode:false,mode:'payment',currency:'mxn',client_reference_id:pending.orderId,metadata,amount_total:7760,expires_at:Math.floor(Date.parse(pending.checkoutExpiresAt)/1000),status:terminal==='paid'?'complete':'expired',payment_status:terminal==='paid'?'paid':'unpaid',payment_intent:terminal==='paid'?pi:null};
     const open={...remote,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+remote.id};
     let posts=0,terminalReady=false,requestBody:string|undefined;
     const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
      if(options?.method==='POST'){
       posts++;const body=String(options.body),params=new URLSearchParams(body);
       assert.equal(params.get('line_items[0][price_data][unit_amount]'),'7760');
       assert.equal(params.get('expires_at'),String(remote.expires_at));
       assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+pending.paymentId);
       assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[pending.intentId])).rowCount,1);
       if(requestBody===undefined){requestBody=body;throw Error('synthetic lost provider response');}
       assert.equal(body,requestBody);return Response.json(open);
      }
      assert.equal(options?.method,'GET');return Response.json(terminalReady?remote:open);
     }});
     const issue={sessionToken:other.sessionToken,orderId:pending.orderId,webhookSecret:secret};
     await assert.rejects(issueCustomHostedPickupLinkLab(cfg,client,host,{...issue,sessionToken:buyer.sessionToken}),/ORDER_UNAVAILABLE/);
     await assert.rejects(issueCustomHostedPickupLinkLab(cfg,client,{authenticated:true},issue),/LINK_DISABLED/);
     assert.equal(posts,0);
     await assert.rejects(issueCustomHostedPickupLinkLab(cfg,client,host,issue),/NETWORK_UNCERTAIN/);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[pending.intentId])).rowCount,0);
     const link=await issueCustomHostedPickupLinkLab(cfg,client,host,issue);
     assert.equal(link.sessionId,remote.id);assert.equal(link.totalMinor,'7760');assert.equal(link.paymentConfirmed,false);
     assert.equal((await issueCustomHostedPickupLinkLab(cfg,client,host,issue)).url,link.url);assert.equal(posts,2);
     terminalReady=true;
     const common={intentId:pending.intentId,secret,customPickupRecovery:true as const,sessionEvent:sign(terminal==='paid'?'checkout.session.completed':'checkout.session.expired',remote)};
     const piEvent=sign('payment_intent.succeeded',{id:pi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:7760,amount_received:7760,metadata});
     const settle=()=>terminal==='paid'?reconcileHostedPaidLab(cfg,client,host,{...common,intentEvent:piEvent}):reconcileHostedExpiredLab(cfg,client,host,common);
     const result=await settle();assert.equal(result.status,terminal==='paid'?'received':'cancelled');assert.equal((await settle()).status,result.status);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.hold_id])).rowCount,terminal==='expired'?1:0);
     assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[a.hold_id])).rowCount,terminal==='paid'?1:0);
     assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rowCount,terminal==='paid'?1:0);
     assert.deepEqual(await physical(config,row2),terminal==='paid'?{m6:0,m1:0}:{m6:2,m1:2});
     if(terminal==='paid'){
      const ops={TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_PICKUP_HELD_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY',TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY',TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_ONLY',TALA_HOSTED_CUSTOM_PICKUP_HELD_APPROVAL:'I_APPROVE_ISOLATED_CUSTOM_PICKUP_HELD_ONLY',TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_WORKER_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false'};
      const priorOps=Object.fromEntries(Object.keys(ops).map(k=>[k,process.env[k]]));Object.assign(process.env,ops);
      try{
       const merchant=await merchantM1(config,row2),foreignMerchant=await merchantM1(config,row);
       const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url');
       const opConfig={...cfg,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','123456788'])};
       const proofFor=(n:number,sessionToken:string)=>{
        const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};
        const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
        return {initData:new URLSearchParams({...data,hash}).toString(),sessionToken};
       };
       const mp=proofFor(123456789,merchant.sessionToken),cp=proofFor(987654321,other.sessionToken),fp=proofFor(123456788,foreignMerchant.sessionToken);
       await linkTelegramOperatorLab(opConfig,mp);await linkTelegramCustomerLab(opConfig,cp);await linkTelegramOperatorLab(opConfig,fp);
       const journalBefore=(await financePool.query<{id:string;snapshot:{totalMinor:string;discountMinor:string;merchantPayableMinor:string;platformGrossMinor:string};lines:{side:string;amountMinor:string}[]}>('SELECT id,snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rows[0]!;
       assert.equal(journalBefore.snapshot.totalMinor,'7760');assert.equal(journalBefore.snapshot.discountMinor,'800');assert.equal(journalBefore.snapshot.merchantPayableMinor,'6640');assert.equal(journalBefore.snapshot.platformGrossMinor,'1120');
       const queue=await listTelegramOperatorOrdersLab(opConfig,mp,{details:true}),own=queue.orders.find(o=>o.orderId===pending.orderId);assert.ok(own);
       assert.ok(!(await listTelegramOperatorOrdersLab(opConfig,fp)).orders.some(o=>o.orderId===pending.orderId));
       let version=own.version;
       await assert.rejects(advanceTelegramMerchantLab(opConfig,{...fp,orderId:pending.orderId,target:'confirmed',expectedVersion:version,commandKey:id()}));
       for(const target of ['confirmed','preparing','ready'] as const){
        const advanced=await advanceTelegramMerchantLab(opConfig,{...mp,orderId:pending.orderId,target,expectedVersion:version,commandKey:id()});version=advanced.version;assert.equal(advanced.status,target);
       }
       const pin=await issueTelegramDigitalPickupPinLab(opConfig,{...cp,orderId:pending.orderId});
       const command={...mp,orderId:pending.orderId,expectedVersion:version,commandKey:id(),pin:pin.pin};
       assert.equal((await finishTelegramDigitalPickupLab(opConfig,command)).status,'delivered');
       assert.equal((await finishTelegramDigitalPickupLab(opConfig,command)).replayed,true);
       const {readNativeFoodOrderLab}=await import('../adapters/telegram-native-food-order-read-lab.js');
       const receipt=await readNativeFoodOrderLab(cfg,other.sessionToken,'pickup',pending.orderId.slice(0,8));
       assert.equal(receipt?.status,'delivered');assert.equal(receipt?.totalMinor,'7760');assert.equal(receipt?.discountMinor,'800');assert.ok(receipt?.lines.some(l=>l.modifierLabels?.length));
       assert.equal(await readNativeFoodOrderLab(cfg,buyer.sessionToken,'pickup',pending.orderId.slice(0,8)),null);
       await assert.rejects(recordCompletedDigitalPickupHeldLab(opConfig,{authenticated:true,canRecordHeldFinance:true},pending.orderId),/PICKUP_HELD_POLICY_OUT_OF_SCOPE/);
       const {tickNativePickupHeldWorkerLab}=await import('../adapters/native-pickup-held-worker-lab.js');
       const cursor=(await pool.query<{intent_id:string}>('SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id<$1 ORDER BY intent_id DESC LIMIT 1',[pending.intentId])).rows[0]?.intent_id??null;
       await tickNativePickupHeldWorkerLab(opConfig,cursor);
       const journalAfter=(await financePool.query('SELECT id,snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rows;
       assert.deepEqual(journalAfter,[journalBefore]);
       assert.equal(journalBefore.lines.reduce((n,l)=>n+(l.side==='debit'?1n:-1n)*BigInt(l.amountMinor),0n),0n);
       assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1 AND order_id=$2 AND journal_id=$3',[a.hold_id,pending.orderId,journalBefore.id])).rowCount,1);
       assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.hold_id])).rowCount,0);
       assert.deepEqual(await physical(config,row2),{m6:0,m1:0});
      }finally{for(const [k,v] of Object.entries(priorOps)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
     }
    }
   }finally{for(const [k,v] of Object.entries(beforeHosted)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  }finally{await financePool.end();if(previousOffline===undefined)delete process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL;else process.env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL=previousOffline;if(previousSettlement===undefined)delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL;else process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL=previousSettlement;}
 }finally{await state?.close();await paymentsPool.end();await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 authorized M6 PNG upload decodes bytes, resumes idempotently and exposes verified primary only',{skip:!enabled,timeout:120000},async()=>{
 const {createTelegramCatalogPhotoUploadLab,normalizeCatalogPng}=await import('../adapters/telegram-catalog-photo-upload-lab.js');
 const {createTelegramCatalogPresentationLab,createLocalCatalogPhotoReader}=await import('../adapters/telegram-catalog-presentation-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {mkdtemp,rm,realpath}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{crc32,deflateSync}=await import('node:zlib');
 const root=await realpath(await mkdtemp(join(tmpdir(),'tala-photo-upload-'))),f=fixture();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_MEDIA_APPROVAL:'I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY',TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL:'I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Taco carga foto '+id().slice(0,8)),pool=f.config.restaurantsPool;
  const productId=(await pool.query<{product_id:string}>('SELECT product_id FROM tala_restaurants_v2.variants WHERE id=$1',[row.variantId])).rows[0]!.product_id;
  const chunk=(type:string,data:Buffer)=>{const b=Buffer.alloc(8);b.writeUInt32BE(data.length);b.write(type,4);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([b.subarray(4),data])));return Buffer.concat([b,data,crc]);};
  const h=Buffer.alloc(13);h.writeUInt32BE(2);h.writeUInt32BE(1,4);h[8]=8;h[9]=2;
  const png=(raw:Buffer,header=h)=>Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
  const bytes=png(Buffer.from([1,255,0,0,0,255,0])),normalized=normalizeCatalogPng(bytes);
  assert.equal(normalized.width,2);assert.equal(normalized.height,1);assert.equal(normalizeCatalogPng(normalized.bytes).sha256,normalized.sha256);
  const colored=Buffer.concat([bytes.subarray(0,33),chunk('sRGB',Buffer.from([0])),bytes.subarray(33)]);
  assert.equal(normalizeCatalogPng(colored).sha256,normalized.sha256);
  const textChunk=Buffer.concat([bytes.subarray(0,33),chunk('tEXt',Buffer.from('secret metadata')),bytes.subarray(33)]);
  assert.throws(()=>normalizeCatalogPng(textChunk),/FORMAT_UNSUPPORTED/);
  assert.throws(()=>normalizeCatalogPng(Buffer.concat([bytes.subarray(0,33),chunk('sRGB',Buffer.from([4])),bytes.subarray(33)])),/IMAGE_INVALID/);
  const upload=await createTelegramCatalogPhotoUploadLab(pool,root),input={storeId:row.storeId,productId,contentType:'image/png',bytes,makePrimary:true};
  await assert.rejects(upload({actorId:id()},input),/M6_FORBIDDEN/);
  await assert.rejects(upload(row.actor,{...input,contentType:'image/jpeg'}),/FORMAT_UNSUPPORTED/);
  await assert.rejects(upload(row.actor,{...input,bytes:Buffer.concat([bytes,Buffer.from('junk')])}),/IMAGE_INVALID/);
  await assert.rejects(upload(row.actor,{...input,bytes:png(Buffer.from([5,255,0,0,0,255,0]))}),/IMAGE_INVALID/);
  const big=Buffer.from(h);big.writeUInt32BE(50000);await assert.rejects(upload(row.actor,{...input,bytes:png(Buffer.from([0]),big)}),/FORMAT_UNSUPPORTED/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_restaurants_v2.product_photos WHERE product_id=$1',[productId])).rows[0]?.n,0);
  const results=await Promise.all([upload(row.actor,input),upload(row.actor,input)]);
  assert.equal(results[0]!.photoId,results[1]!.photoId);assert.equal(results.filter(x=>!x.replayed).length,1);assert.ok(results.every(x=>x.status==='ready'&&x.primary&&x.commercialReady===false));
  const catalog=createWhatsAppFoodCatalogLab(pool),offer=await catalog.read(row);assert.ok(offer);
  const present=createTelegramCatalogPresentationLab(pool,catalog,await createLocalCatalogPhotoReader(root));
  assert.equal((await present(offer))?.photo,'data:image/png;base64,'+normalized.bytes.toString('base64'));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_restaurants_v2.product_photos WHERE product_id=$1',[productId])).rows[0]?.n,1);
  const {telegramMerchantPhotoLab}=await import('../adapters/telegram-operator-lab.js');
  const {requireTelegramRoleConsentLab}=await import('../adapters/telegram-account-onboarding-lab.js');
  const {revokeTelegramOperatorLab}=await import('../adapters/telegram-operator-lab.js');
  const merchant=await merchantM1(f.config,row),foreignRow=await setup(f.config,2,'Otro restaurante '+id().slice(0,8));
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url');
  const config={...f.config,botToken,allowed:new Set(['123456789']),subjectKey:randomBytes(32),photoRoot:root};
  const extraFlags={TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL:'I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
  const extraOld=Object.fromEntries(Object.keys(extraFlags).map(k=>[k,process.env[k]]));Object.assign(process.env,extraFlags);
  let state:{commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>;close:()=>Promise<void>}|undefined;
  try{
   const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
   const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
   state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed:config.allowed});
   const d={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123456789})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+d.auth_date+'\nuser='+d.user).digest('hex');
   const proof={initData:new URLSearchParams({...d,hash}).toString(),sessionToken:merchant.sessionToken};
   const command={action:'photo-upload' as const,storeId:row.storeId,productId,pngBase64:bytes.toString('base64')};
   await linkTelegramOperatorLab(config,proof);
   await assert.rejects(requireTelegramRoleConsentLab(config,proof.initData,'merchant'),/CURRENT_CONSENT_REQUIRED/);
   await state!.commit(123456789,1,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'merchant'}});
   await requireTelegramRoleConsentLab(config,proof.initData,'merchant');
   const list=async()=>{const x=await telegramMerchantPhotoLab(config,proof,{action:'photo-products'});assert.ok('products' in x);return x.products;};
   assert.deepEqual(await list(),[]);
   await assert.rejects(telegramMerchantPhotoLab(config,proof,command),/M6_FORBIDDEN/);
   // Trusted fixture assignment, never an automatic permission grant by the UI.
   await pool.query("INSERT INTO tala_restaurants_v2.store_staff(store_id,actor_id,role) VALUES($1,$2,'editor')",[row.storeId,merchant.id]);
   await pool.query("INSERT INTO tala_restaurants_v2.store_staff(store_id,actor_id,role) VALUES($1,$2,'editor')",[foreignRow.storeId,merchant.id]);
   assert.deepEqual((await list()).map(x=>x.productId),[productId]);
   await assert.rejects(telegramMerchantPhotoLab(config,proof,{...command,storeId:foreignRow.storeId}),/PHOTO_DENIED/);
   const uploaded=await telegramMerchantPhotoLab(config,proof,command);assert.ok('photoId' in uploaded);assert.equal(uploaded.photoId,results[0]!.photoId);
   await revokeTelegramOperatorLab(config,proof);
   await assert.rejects(telegramMerchantPhotoLab(config,proof,command),/LINK_DENIED/);
  }finally{await state?.close();for(const [k,v] of Object.entries(extraOld)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  delete process.env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL;await assert.rejects(upload(row.actor,input),/UPLOAD_DISABLED/);
 }finally{await f.close();await rm(root,{recursive:true,force:true});for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 durable multi-product Telegram basket survives restart and reconciles one paid discounted order',{skip:!enabled||!(process.env.PAYMENTS_CI_URL??'').includes('/tala_payments_v2_test')||!(process.env.FINANCE_CI_URL??'').includes('/tala_finance_v2_test'),timeout:150000},async()=>{
 const {createTelegramAuthenticatedCustomCheckoutLab}=await import('../adapters/telegram-authenticated-custom-checkout-lab.js');
 const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const {createCreceCouponReservationLab}=await import('../adapters/crece-coupon-reservation-lab.js');
 const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
 const {runCatalogView}=await import(new URL('../../../src/modules/telegram/catalog-view.mjs',import.meta.url).href);
 const {catalogChoiceKey}=await import(new URL('../../../src/modules/telegram/catalog-cart.mjs',import.meta.url).href);
 const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL!}),financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL!});
 const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789']);
 const config={...f.config,paymentsPool,financePool,botToken,allowed,subjectKey:randomBytes(32),reviewKey:randomBytes(32)};
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_COUPON_HOLD_ONLY',TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY',TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY',TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{get:(id:number)=>unknown;commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>;close:()=>Promise<void>}|undefined;
 try{
  const suffix=id().slice(0,8).replace(/[0-9]/g,n=>String.fromCharCode(103+Number(n))),first=await setup(config,4,'Taco multiple '+suffix),buyer=await customer(config),pool=config.restaurantsPool,owner=first.actor.actorId,draftId=id();
  const product=await createProduct(pool,first.actor,{storeId:first.storeId,operationId:id(),name:'Agua '+suffix,category:'Bebidas'});
  const variant=await createVariant(pool,first.actor,{storeId:first.storeId,productId:product.id,operationId:id(),label:'Vaso',priceCents:1500,stockQuantity:0,trackStock:true});
  await enableBranchInventory(pool,first.actor,{storeId:first.storeId,variantId:variant.id,expectedVersion:1});
  await adjustBranchStock(pool,first.actor,{storeId:first.storeId,branchId:first.branchId,variantId:variant.id,operationId:id(),delta:4,reason:'restock'});
  const m1=(await config.ordersPool.query<{id:string}>('INSERT INTO tala_core_v2.catalog_products(restaurant_id,name,price_minor,stock,is_available) VALUES($1,$2,1500,4,true) RETURNING id',[first.restaurantId,'Agua '+suffix+' — Vaso'])).rows[0]!;
  await linkM6VariantToM1Catalog(config,labStaff,{storeId:first.storeId,branchId:first.branchId,variantId:variant.id,m1RestaurantId:first.restaurantId,m1ProductId:m1.id});
  const second={...first,variantId:variant.id,m1ProductId:m1.id};
  await config.integrationPool.query("INSERT INTO tala_integration_v2.crece_feature_drafts(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,first.storeId,owner]);
  await config.integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[draftId,id(),owner,JSON.stringify({code:'LAB10',percentBps:1000,maxUses:1,expiresOn:'2099-01-01'})]);
  await createCreceCouponReservationLab(config.integrationPool).registerRule({storeId:first.storeId,draftId,revision:1});
  const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}];
  await config.ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[first.storeId,first.branchId,first.variantId,JSON.stringify(groups)]);
  const base=createWhatsAppFoodCatalogLab(pool),modifierPreview=createTelegramModifierPreviewLab(config.ordersPool,base),port={...base,modifierPreview};
  const offer=await base.read(first);assert.ok(offer);
  const proofData={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123456789})};
  const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+proofData.auth_date+'\nuser='+proofData.user).digest('hex');
  const proof={initData:new URLSearchParams({...proofData,hash}).toString(),sessionToken:buyer.sessionToken};
  await linkTelegramCustomerLab(config,proof);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  const choices={offers:[offer],expires:Date.now()+300000};
  await state!.commit(123456789,1,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},role:'customer',catalogChoices:choices});
  const bridge=createTelegramAuthenticatedCustomCheckoutLab(config,randomBytes(32));
  type Request={input:Parameters<typeof bridge.preview>[1];review?:Parameters<typeof bridge.confirm>[2];operationId?:string;evidenceId?:string};
  const customCheckout=async(action:string,r:Request)=>{
   if(action==='custom-quote')return bridge.preview(proof,r.input);
   if(!r.review||!r.operationId)throw Error('TEST_REVIEW_REQUIRED');
   const saved=await bridge.confirm(proof,r.input,r.review,r.operationId);
   if(action==='custom-confirm')return saved;
   if(saved.evidenceId!==r.evidenceId)throw Error('TEST_REVIEW_REQUIRED');
   return bridge.simulate(proof,saved.evidenceId);
  };
  const run=(payload:Record<string,unknown>)=>runCatalogView({state,port,userId:123456789,payload,customCheckout});
  const v=await run({action:'view',key:catalogChoiceKey(choices)});
  const staged=await run({action:'customStage',key:v.key,revision:v.revision,index:1,quantity:2,schemaDigest:v.offers[0].modifier.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]});
  assert.equal(staged.customBasket.length,1);
  const found=await run({action:'search',key:staged.key,revision:staged.revision,query:'agua '+suffix});
  assert.equal(found.offers.length,1);assert.equal(found.customBasket.length,1);
  const both=await run({action:'customStage',key:found.key,revision:found.revision,index:1,quantity:1,schemaDigest:found.offers[0].plainSchemaDigest,selections:[]});
  assert.equal(both.customBasket.length,2);
  await state!.close();state=undefined;state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  const restored=await run({action:'view',key:'cart'});assert.equal(restored.customBasket.length,2);assert.equal(restored.offers.length,0);
  const request={key:'cart',revision:restored.revision,basket:true,couponCode:'LAB10'};
  const q=(await run({...request,action:'customQuote'})).customQuote;
  assert.equal(q.itemsMinor,'9500');assert.equal(q.serviceFeeMinor,'665');assert.equal(q.discountMinor,'950');assert.equal(q.totalMinor,'9215');assert.equal(q.lines.length,2);
  const confirmed=(await run({...request,action:'customConfirm',review:q.review})).customConfirmation;
  assert.equal(confirmed.totalMinor,'9215');assert.equal(confirmed.paymentConfirmed,false);
  const beforeRecovery=await bridge.recover(proof,confirmed.evidenceId);
  assert.equal(beforeRecovery.status,'not_observed');assert.equal(beforeRecovery.executionAuthorized,false);
  assert.equal(beforeRecovery.order,null);
  await assert.rejects(bridge.recover(proof,id()),/RECOVERY_NOT_FOUND/);
  assert.deepEqual(await physical(config,first),{m6:4,m1:4});assert.deepEqual(await physical(config,second),{m6:4,m1:4});
  const receipt=await run({...request,action:'customSimulate',review:q.review,evidenceId:confirmed.evidenceId});
  assert.equal(receipt.customReceipt.status,'received');assert.equal(receipt.customReceipt.totalMinor,'9215');assert.equal(receipt.customReceipt.remotePaymentVerified,false);assert.equal(receipt.customBasket,undefined);
  assert.deepEqual(await physical(config,first),{m6:2,m1:2});assert.deepEqual(await physical(config,second),{m6:3,m1:3});
  const orderId=receipt.customReceipt.orderId;
  const {readTelegramBuyerReceiptLab,listTelegramBuyerReceiptsLab}=await import('../adapters/telegram-tracking-lab.js');
  const fromHistory=await listTelegramBuyerReceiptsLab(config,proof);
  assert.equal(fromHistory.orders.length,1);
  assert.equal(fromHistory.orders[0]?.orderId,orderId);
  assert.equal(fromHistory.orders[0]?.discountMinor,'950');
  assert.equal(fromHistory.orders[0]?.totalMinor,'9215');
  assert.deepEqual(fromHistory.orders[0]?.lines.find(l=>l.name.includes('Taco multiple'))?.modifierLabels,['Salsa: Especial']);
  assert.equal(fromHistory.orders[0]?.lines.find(l=>l.name.includes('Agua '))?.modifierLabels,undefined);
  assert.equal(JSON.stringify(fromHistory).includes('modifierSelections'),false);
  assert.equal((await readTelegramBuyerReceiptLab(config,{...proof,orderId})).paymentStatus,'paid');
  const recovered=await createTelegramAuthenticatedCustomCheckoutLab(config,randomBytes(32)).recover(proof,confirmed.evidenceId);
  assert.equal(recovered.status,'verified_lab');assert.equal(recovered.order?.orderId,orderId);
  assert.equal(recovered.order?.discountMinor,'950');assert.equal(recovered.executionAuthorized,false);assert.equal(recovered.remotePaymentVerified,false);
  assert.equal((await bridge.recoverLatest(proof))?.order?.orderId,orderId);
  const lines=(await config.ordersPool.query<{product_id:string;quantity:number;unit_minor:string}>('SELECT product_id,quantity,unit_minor::text FROM tala_core_v2.order_lines WHERE order_id=$1 ORDER BY product_id',[orderId])).rows;
  assert.equal(lines.length,2);assert.equal(lines.find(x=>x.product_id===first.m1ProductId)?.unit_minor,'4000');assert.equal(lines.find(x=>x.product_id===second.m1ProductId)?.unit_minor,'1500');
  const journal=(await financePool.query('SELECT snapshot FROM tala_finance_v2.journals WHERE order_id=$1',[orderId])).rows[0];
  assert.equal(journal.snapshot.totalMinor,'9215');assert.equal(journal.snapshot.merchantPayableMinor,'7885');assert.equal(journal.snapshot.platformGrossMinor,'1330');
  assert.equal((await config.integrationPool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE order_id=$1',[orderId])).rows[0]?.n,1);
  await assert.rejects(run({...request,action:'customSimulate',review:q.review,evidenceId:confirmed.evidenceId}),/CART_CHANGED/);
  assert.equal((await config.ordersPool.query('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyer.buyerId])).rows[0]?.n,1);
  const {requestFullStripeTestCancellation,reconcileFullStripeTestCancellation}=await import('../adapters/stripe-test-checkout-lab.js');
  const linked=(await config.integrationPool.query<{intent_id:string;m8_payment_id:string}>('SELECT intent_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1',[orderId])).rows[0]!;
  const paymentIntent='pi_TalaOffline'+linked.m8_payment_id.replace(/-/g,'');
  const refundClient=await createM8StripeTestClient({apiKey:'sk_test_TALA_OFFLINE_REFUND_ONLY',transport:async(url,opts)=>{
   assert.equal(String(url),'https://api.stripe.com/v1/refunds');assert.equal(opts?.method,'POST');
   const params=new URLSearchParams(String(opts?.body)),refundId=params.get('metadata[m8_refund_id]')!;
   assert.equal(params.get('payment_intent'),paymentIntent);assert.equal(params.get('amount'),'9215');
   return new Response(JSON.stringify({id:'re_TalaOffline'+refundId.replace(/-/g,''),object:'refund',livemode:false,amount:9215,currency:'mxn',status:'pending',payment_intent:paymentIntent,metadata:{m8_refund_id:refundId}}));
  }});
  const host={authenticated:true,canRequestFullStripeTestCancellation:true,canReconcileStripeTest:true},refundConfig={...config,couponFinance:financePool};
  const priorApproval=process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL;
  try{
   delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL;
   await assert.rejects(requestFullStripeTestCancellation(refundConfig,refundClient,host,linked.intent_id),/COUPON_REFUND_DISABLED/);
   process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL='I_APPROVE_SYNTHETIC_FULL_COUPON_REFUND_ONLY';
   const pending=await requestFullStripeTestCancellation(refundConfig,refundClient,host,linked.intent_id);
   await assert.rejects(reconcileFullStripeTestCancellation(refundConfig,host,linked.intent_id),/FULL_REFUND_PROOF_REQUIRED/);
   const {auditCompletedCouponRefundWalletLab}=await import('../adapters/crece-wallet-refund-audit-lab.js');
   const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
   const auditScope={storeId:first.storeId,branchId:first.branchId};
   const exactRefund={...auditScope,orderId,restaurantId:first.restaurantId};
   const auditConfig={...config,financePool,paymentsPool};
   // The test uses explicit TEST-only audit gates, not payment execution gates.
   const gatePrior={live:process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED,payouts:process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED};
   process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED='false';process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED='false';
   try{
    await assert.rejects(auditCompletedCouponRefundWalletLab(auditConfig,exactRefund),/REFUND_AUDIT_DENIED/);
    const pendingWallet=await auditCreceBranchWalletLab(auditConfig,{authenticated:true,canAuditHeldFinance:true},auditScope);
    assert.equal(pendingWallet.state,'needs_review');assert.equal(pendingWallet.refundMatched,0);
   }finally{
    if(gatePrior.live===undefined)delete process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED;else process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED=gatePrior.live;
    if(gatePrior.payouts===undefined)delete process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED;else process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED=gatePrior.payouts;
   }
   assert.deepEqual(await physical(config,first),{m6:2,m1:2});
   const event={id:'evt_TalaRefund'+pending.refundId.replace(/-/g,''),type:'refund.updated',livemode:false,data:{object:{id:pending.stripeRefundId,object:'refund',livemode:false,amount:9215,currency:'mxn',status:'succeeded',payment_intent:paymentIntent,metadata:{m8_refund_id:pending.refundId}}}};
   const raw=Buffer.from(JSON.stringify(event)),secret='whsec_'+randomBytes(32).toString('hex'),ts=String(Math.floor(Date.now()/1000));
   await ingestM8StripeTestWebhook(paymentsPool,secret,raw,'t='+ts+',v1='+createHmac('sha256',secret).update(ts).update('.').update(raw).digest('hex'));
   const cancelled=await reconcileFullStripeTestCancellation(refundConfig,host,linked.intent_id),retry=await reconcileFullStripeTestCancellation(refundConfig,host,linked.intent_id);
   assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.paymentStatus,'refunded');
   const refundedReceipt=await readTelegramBuyerReceiptLab(config,{...proof,orderId});
   assert.equal(refundedReceipt.paymentStatus,'refunded');assert.equal(refundedReceipt.totalMinor,'9215');assert.equal(refundedReceipt.discountMinor,'950');
   const refundedRecovery=await bridge.recover(proof,confirmed.evidenceId);
   assert.equal(refundedRecovery.status,'review_required');assert.equal(refundedRecovery.order?.paymentStatus,'refunded');
   assert.equal(refundedRecovery.executionAuthorized,false);assert.equal(cancelled.couponCompensation?.couponCapacityRestored,true);assert.equal(retry.couponCompensation?.reversalId,cancelled.couponCompensation?.reversalId);
   assert.deepEqual(await physical(config,first),{m6:4,m1:4});assert.deepEqual(await physical(config,second),{m6:4,m1:4});
   assert.equal((await financePool.query('SELECT count(*)::int AS n FROM tala_finance_v2.held_reversals WHERE order_id=$1',[orderId])).rows[0]?.n,1);
   assert.equal((await config.integrationPool.query('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE order_id=$1',[orderId])).rows[0]?.n,1);
   const capacity=(await config.integrationPool.query<{hold_id:string}>('SELECT hold_id FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE order_id=$1',[orderId])).rows[0]!;
   assert.equal((await config.integrationPool.query('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[capacity.hold_id])).rows[0]?.operation_id,pending.refundId);
   const ro=(url:string)=>new pg.Pool({connectionString:url,options:'-c default_transaction_read_only=on',max:2});
   const readonlyAudit={ordersPool:ro(urls.orders),restaurantsPool:ro(urls.restaurants),integrationPool:ro(urls.integration),paymentsPool:ro(process.env.PAYMENTS_CI_URL!),financePool:ro(process.env.FINANCE_CI_URL!)};
   process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED='false';process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED='false';
   try{
    // A refund audit can run with the refund-operation approval absent.
    delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL;
    const audited=await auditCompletedCouponRefundWalletLab(readonlyAudit,exactRefund);
    assert.equal(audited.source,'synthetic_offline_test');assert.equal(audited.availableMinor,'0');assert.equal(audited.remoteStripeTestCertified,false);
    const wallet=await auditCreceBranchWalletLab(readonlyAudit,{authenticated:true,canAuditHeldFinance:true},auditScope);
    assert.equal(wallet.state,'recent_wallet_sample_matched');assert.equal(wallet.sampledOrders,1);assert.equal(wallet.refundMatched,1);assert.equal(wallet.offlineRefundMatched,1);assert.equal(wallet.hostedRefundMatched,0);
    assert.equal(wallet.sampledMovements,2);assert.equal(wallet.completeReconciliation,false);assert.equal(wallet.financialWrites,false);
    const missing=new Proxy(readonlyAudit.paymentsPool,{get(target,key){
     if(key==='query')return async(...args:unknown[])=>{
      if(typeof args[0]==='string'&&args[0].includes('stripe_test_refunds'))return {rows:[],rowCount:0};
      return Reflect.apply(target.query,target,args);
     };
     const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
    }});
    const unresolved=await auditCreceBranchWalletLab({...readonlyAudit,paymentsPool:missing},{authenticated:true,canAuditHeldFinance:true},auditScope);
    assert.equal(unresolved.state,'needs_review');assert.equal(unresolved.refundMatched,0);assert.equal(unresolved.needsReview,1);
    assert.equal((await financePool.query('SELECT count(*)::int AS n FROM tala_finance_v2.held_reversals WHERE order_id=$1',[orderId])).rows[0]?.n,1);
   }finally{
    await Promise.all(Object.values(readonlyAudit).map(p=>p.end()));
    if(gatePrior.live===undefined)delete process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED;else process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED=gatePrior.live;
    if(gatePrior.payouts===undefined)delete process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED;else process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED=gatePrior.payouts;
   }
  }finally{if(priorApproval===undefined)delete process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL;else process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL=priorApproval;}
  const {createTelegramCustomizedCheckoutLab}=await import('../adapters/telegram-customized-checkout-lab.js');
  const {createTelegramCustomCheckoutEvidenceLab}=await import('../adapters/telegram-custom-checkout-evidence-lab.js');
  const {prepareCustomizedStripeTestLabPickup,cancelUnissuedCustomCheckoutLab}=await import('../adapters/stripe-test-checkout-lab.js');
  const another=await customer(config),schema=await modifierPreview.describe(first);
  await assert.rejects(readTelegramBuyerReceiptLab(config,{...proof,sessionToken:another.sessionToken,orderId}));
  await assert.rejects(bridge.recover({...proof,sessionToken:another.sessionToken},confirmed.evidenceId));
  const customInput={cart:first.cart,choices:[{variantId:first.variantId,schemaDigest:schema.schemaDigest,selections:[{groupId:'salsa',optionIds:['especial']}]}],couponCode:'LAB10'};
  const quote=await createTelegramCustomizedCheckoutLab(config).preview(buyer.m4Id,customInput);
  const pendingOp=id();
  const evidence=await createTelegramCustomCheckoutEvidenceLab(config).record(buyer.m4Id,pendingOp,customInput,quote.review);
  const pendingOrder=await prepareCustomizedStripeTestLabPickup(config,{m4SessionToken:buyer.sessionToken,evidenceId:evidence.evidenceId});
  assert.equal(pendingOrder.orderStatus,'awaiting_payment');assert.deepEqual(await physical(config,first),{m6:3,m1:3});
  // An unfinished intent survives adapter recreation and fences a distinct
  // confirmation or payment, while exact confirmation replay remains valid.
  const reopened= createTelegramAuthenticatedCustomCheckoutLab(config,randomBytes(32));
  await assert.rejects(reopened.assertNoUnresolvedCustom(proof),/CUSTOM_RECOVERY_REQUIRED/);
  await assert.rejects(reopened.confirm(proof,customInput,quote.review,id()),/CUSTOM_RECOVERY_REQUIRED/);
  await assert.rejects(reopened.simulate(proof,confirmed.evidenceId),/CUSTOM_RECOVERY_REQUIRED/);
  const replay=await reopened.confirm(proof,customInput,quote.review,pendingOp);
  assert.equal(replay.evidenceId,evidence.evidenceId);assert.equal(replay.replayed,true);
  const pendingRecovery=await reopened.recoverLatest(proof);
  assert.equal(pendingRecovery?.evidenceId,evidence.evidenceId);assert.equal(pendingRecovery?.status,'review_required');
  assert.equal(pendingRecovery?.order?.orderId,pendingOrder.orderId);
  assert.equal(pendingRecovery?.executionAuthorized,false);
  const oldCancel=process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL;
  try{
   delete process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL;
   const host={authenticated:true,canCancelUnissuedCustom:true};
   await assert.rejects(cancelUnissuedCustomCheckoutLab(config,host,pendingOrder.intentId),/CANCEL_DISABLED/);
   process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL='I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY';
   const cancelled=await cancelUnissuedCustomCheckoutLab(config,host,pendingOrder.intentId),repeat=await cancelUnissuedCustomCheckoutLab(config,host,pendingOrder.intentId);
   assert.equal(cancelled.couponCapacityRestored,true);assert.equal(repeat.replayed,true);assert.deepEqual(await physical(config,first),{m6:4,m1:4});
   assert.equal((await config.paymentsPool.query('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[pendingOrder.paymentId])).rows[0]?.state,'canceled');
   assert.equal((await financePool.query('SELECT count(*)::int AS n FROM tala_finance_v2.journals WHERE order_id=$1',[pendingOrder.orderId])).rows[0]?.n,0);
   await assert.rejects(prepareCustomizedStripeTestLabPickup(config,{m4SessionToken:buyer.sessionToken,evidenceId:evidence.evidenceId}));
   await reopened.assertNoUnresolvedCustom(proof);
   await assert.rejects(cancelUnissuedCustomCheckoutLab(config,host,linked.intent_id),/UNPAID_NOT_FOUND/);
  }finally{if(oldCancel===undefined)delete process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL;else process.env.TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL=oldCancel;}
 }finally{await state?.close();await Promise.all([paymentsPool.end(),financePool.end(),f.close()]);for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('5I.2 synthetic sponsor approval is immutable, revocable, bounded and never changes organic order',{skip:!enabled,timeout:120000},async()=>{
 const {createSponsoredDirectoryLab}=await import('../adapters/telegram-sponsored-directory-lab.js');
 const {createTelegramRestaurantDirectoryLab}=await import('../adapters/telegram-restaurant-directory-lab.js');
 const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
 const f=fixture(),flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_SPONSORED_APPROVAL:'I_APPROVE_SYNTHETIC_SPONSORED_DIRECTORY_ONLY'},old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const row=await setup(f.config,4,'Patrocinio DEMO '+id().slice(0,8)),base=createWhatsAppFoodCatalogLab(f.config.restaurantsPool),s=createSponsoredDirectoryLab(f.config.integrationPool),d=createTelegramRestaurantDirectoryLab(f.config.restaurantsPool,base,()=>s.read());
  const host={authenticated:true,canApproveSyntheticSponsorship:true},now=Date.now(),input={storeId:row.storeId,branchId:row.branchId,operationId:id(),approved:true,priority:1,startsAt:new Date(now-60000).toISOString(),endsAt:new Date(now+600000).toISOString()};
  const organic=(await d.directoryPage(0)).restaurants;
  await assert.rejects(s.record({...host,canApproveSyntheticSponsorship:false},input),/SPONSORED_FORBIDDEN/);
  assert.equal((await s.record(host,input)).billed,false);assert.equal((await s.record(host,input)).replayed,true);
  await assert.rejects(s.record(host,{...input,priority:2}),/OPERATION_CONFLICT/);
  const p=await d.directoryPage(0);assert.deepEqual(p.restaurants,organic);assert.ok(p.sponsored?.some(x=>x.name.includes('Patrocinio DEMO')));
  const expired={...input,storeId:id(),branchId:id(),operationId:id(),startsAt:new Date(now-120000).toISOString(),endsAt:new Date(now-60000).toISOString()};
  await s.record(host,expired);assert.ok(!(await s.read()).some(x=>x.storeId===expired.storeId));
  await s.record(host,{...input,operationId:id(),approved:false});assert.ok(!(await s.read()).some(x=>x.storeId===row.storeId));assert.ok(!(await d.directoryPage(0)).sponsored?.some(x=>x.name.includes('Patrocinio DEMO')));
  await assert.rejects(f.config.integrationPool.query('UPDATE tala_integration_v2.crece_sponsored_directory_events SET approved=true WHERE operation_id=$1',[input.operationId]));
 }finally{await f.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('Native Food pickup prepares one owned pending TEST order and durable window without a provider call',{skip:!enabled,timeout:180000},async(t)=>{
 const f=fixture(),paymentsPool=new pg.Pool({connectionString:process.env.PAYMENTS_CI_URL??'',max:8});
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY',TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_PICKUP_PREPARATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY',TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY',TALA_TELEGRAM_NATIVE_FOOD_DURABLE_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_DURABLE_EVIDENCE_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY',TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY',TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_COMMITTED_RECOVERY_ONLY',TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_RECOVERY_ONLY'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const {createNativeFoodPickupPreparationLab}=await import('../adapters/telegram-native-food-pickup-preparation-lab.js');
  const ownerEmail='native-food-merchant-'+id()+'@example.test',ownerEmailSecret=randomBytes(32);
  const owner=await registerCredentialedPendingUser(f.config.usersPool,{email:ownerEmail,displayName:'Native Food merchant LAB',password,secret:f.config.usersPasswordPepper,idempotencyKey:id()});
  const ownerChallenge=await issueLabEmailChallenge(f.config.usersPool,{userId:owner.user.id,secret:ownerEmailSecret});
  await verifyLabEmailChallenge(f.config.usersPool,{userId:owner.user.id,actorId:owner.user.id,token:ownerChallenge.token,secret:ownerEmailSecret,expectedVersion:1,idempotencyKey:id()});
  await f.config.usersPool.query("UPDATE tala_users_v2.account_roles SET role='merchant' WHERE account_id=$1",[owner.user.id]);
  const ownerLogin=await loginLabUser(f.config.usersPool,{email:ownerEmail,password,secret:f.config.usersPasswordPepper});
  const s=await setup(f.config,4,'Tacos nativo DEMO '+id().slice(0,8),false,owner.user.id),buyer=await customer(f.config);
  const config={...f.config,paymentsPool,returnOrigin:'https://example.test'};
  const preparation=createNativeFoodPickupPreparationLab(config);
  const other=await customer(f.config);
  assert.equal(await preparation.recover(buyer.sessionToken),null);
  await assert.rejects(preparation.recover('not-a-session'));
  await assert.rejects(preparation.recover(buyer.sessionToken,'bad-id'),/ORDER_INVALID/);
  const review={id:id(),status:'confirmed' as const,expires:Date.now()+240000,totalMinor:'3745'};
  const input={cart:s.cart,review,confirmed:true as const};
  assert.throws(()=>createNativeFoodPickupPreparationLab({...config,returnOrigin:'http://example.test'}),/RETURN_ORIGIN_INVALID/);
  delete process.env.TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL;
  await assert.rejects(preparation.prepare(buyer.sessionToken,input),/PREPARATION_DISABLED/);
  process.env.TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL=flags.TALA_TELEGRAM_NATIVE_FOOD_PICKUP_PREPARATION_APPROVAL;
  await assert.rejects(preparation.prepare('not-a-session',input));
  await assert.rejects(preparation.prepare(buyer.sessionToken,{...input,review:{...review,status:'reviewed'}}),/REVIEW_REQUIRED/);
  await assert.rejects(preparation.prepare(buyer.sessionToken,{...input,review:{...review,expires:Date.now()-1}}),/REVIEW_REQUIRED/);
  await assert.rejects(preparation.prepare(buyer.sessionToken,{...input,review:{...review,totalMinor:'1'}}),/REVIEW_TOTAL_CHANGED/);
  assert.deepEqual(await physical(f.config,s),{m6:4,m1:4});
  assert.equal((await config.ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE restaurant_id=$1',[s.restaurantId])).rows[0]!.n,0);
  const pending=await preparation.prepare(buyer.sessionToken,input);
  assert.equal(pending.totalMinor,'3745');assert.equal(pending.status,'awaiting_payment');assert.equal(pending.paymentConfirmed,false);assert.equal(pending.providerSessionCreated,false);assert.equal(pending.executable,false);
  const replay=await preparation.prepare(buyer.sessionToken,input);
  assert.deepEqual(replay,pending);
  const restarted=createNativeFoodPickupPreparationLab(config);
  assert.deepEqual(await restarted.recover(buyer.sessionToken),pending);
  assert.deepEqual(await restarted.recover(buyer.sessionToken,pending.orderId),pending);
  assert.equal(await restarted.recover(other.sessionToken,pending.orderId),null);
  assert.equal(await restarted.recover(buyer.sessionToken,id()),null);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  const rows=await config.integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1 AND payment_id=$2',[pending.intentId,pending.paymentId]);
  assert.equal(rows.rows[0]!.n,1);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[pending.intentId])).rowCount,0);
  const order=(await config.ordersPool.query<{status:string;payment_status:string}>('SELECT status,payment_status FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0]!;
  assert.equal(order.status,'awaiting_payment');assert.equal(order.payment_status,'pending');
  const second=await setup(f.config,4,'Tacos otro nativo DEMO '+id().slice(0,8));
  const secondInput={cart:second.cart,review:{...review,id:id(),expires:Date.now()+240000},confirmed:true as const};
  await assert.rejects(preparation.prepare(buyer.sessionToken,secondInput),/PENDING_CHECKOUT_EXISTS/);
  await assert.rejects(config.integrationPool.query(`INSERT INTO tala_integration_v2.stripe_test_checkout_intents(m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id)
   SELECT m4_customer_id,m1_buyer_id,$2,request_hash,store_id,branch_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1`,[pending.intentId,'native-food-pickup-'+id()]),/ux_food_pickup_buyer_pending/);
  assert.deepEqual(await physical(f.config,second),{m6:4,m1:4});
  assert.deepEqual(await restarted.recover(buyer.sessionToken),pending);
  const {issueNativeFoodPickupHostedLinkLab}=await import('../adapters/telegram-hosted-session-lab.js');
  const sessionId='cs_test_Tala'+randomBytes(12).toString('hex'),expires=Math.floor(Date.parse(pending.checkoutExpiresAt)/1000);
  const url='https://checkout.stripe.com/c/pay/'+sessionId;
  const response={id:sessionId,object:'checkout.session',livemode:false,mode:'payment',currency:'mxn',amount_total:3745,client_reference_id:pending.orderId,metadata:{order_id:pending.orderId,m8_payment_id:pending.paymentId},expires_at:expires,status:'open',payment_status:'unpaid',payment_intent:null,url};
  let posts=0,gets=0,uncertain=true,paid=false;
  const transport:typeof fetch=async(path,options)=>{
   assert.equal(options?.redirect,'error');
   if(options?.method==='POST'){
    posts++;assert.equal(String(path),'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+pending.paymentId);
    assert.equal(new URLSearchParams(String(options.body)).get('expires_at'),String(expires));
    if(uncertain){uncertain=false;throw Error('synthetic lost response');}
   }else{gets++;assert.equal(String(path),'https://api.stripe.com/v1/checkout/sessions/'+sessionId);}
   return Response.json(paid?{...response,status:'complete',payment_status:'paid',payment_intent:'pi_Tala12345678'}:response);
  };
  const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport});
  const host={authenticated:true,canCreateHostedTest:true},request={sessionToken:buyer.sessionToken,orderId:pending.orderId};
  await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,client,{authenticated:true},request),/HOSTED_DISABLED/);
  await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,client,host,{...request,sessionToken:other.sessionToken}),/ORDER_UNAVAILABLE/);
  assert.equal(posts,0);assert.equal(gets,0);
  await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,client,host,request),/NETWORK_UNCERTAIN/);
  assert.equal(posts,1);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[pending.intentId])).rowCount,1);
  const link=await issueNativeFoodPickupHostedLinkLab(config,client,host,request);
  assert.equal(link.url,url);assert.equal(link.paymentConfirmed,false);assert.equal(link.testOnly,true);assert.equal(link.totalMinor,'3745');
  assert.equal(posts,2);
  const recovered=await issueNativeFoodPickupHostedLinkLab(config,client,host,request);
  assert.deepEqual(recovered,link);assert.equal(posts,2);
  paid=true;await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,client,host,request));
  assert.equal(posts,2);
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  assert.equal((await config.ordersPool.query<{payment_status:string}>('SELECT payment_status FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0]!.payment_status,'pending');
  const {reconcileNativeFoodPickupPaidLab,reconcileNativeFoodPickupExpiredLab,reconcileNativeFoodPickupInboxLab}=await import('../adapters/telegram-native-food-pickup-reconcile-lab.js');
  const secret='whsec_talaNativeFoodFixture0000000000',piId='pi_Tala12345678';
  const sign=(type:string,o:unknown)=>{
   const raw=Buffer.from(JSON.stringify({id:'evt_Tala'+randomBytes(12).toString('hex'),livemode:false,type,data:{object:o}})),timestamp=Math.floor(Date.now()/1000);
   return {raw,signature:'t='+timestamp+',v1='+createHmac('sha256',secret).update(timestamp+'.').update(raw).digest('hex')};
  };
  const sessionEvent=sign('checkout.session.completed',{...response,status:'complete',payment_status:'paid',payment_intent:piId});
  const intentEvent=sign('payment_intent.succeeded',{id:piId,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:3745,amount_received:3745,metadata:response.metadata});
  const reconcileHost={authenticated:true,canReconcileHostedTest:true},reconcileInput={intentId:pending.intentId,secret,sessionEvent,intentEvent};
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,client,{authenticated:true},reconcileInput),/RECONCILE_DISABLED/);
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,client,reconcileHost,{...reconcileInput,intentId:id()}),/TERMINAL_BINDING_REQUIRED/);
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,client,reconcileHost,{...reconcileInput,intentEvent:{...intentEvent,signature:'invalid'}}));
  paid=false;await assert.rejects(reconcileNativeFoodPickupPaidLab(config,client,reconcileHost,reconcileInput),/REMOTE_PROOF_REQUIRED/);
  paid=true;
  assert.equal((await reconcileNativeFoodPickupPaidLab(config,client,reconcileHost,reconcileInput)).status,'received');
  const paidReplay=await reconcileNativeFoodPickupPaidLab(config,client,reconcileHost,reconcileInput);
  assert.equal(paidReplay.status,'received');assert.equal('replayed' in paidReplay&&paidReplay.replayed,true);
  assert.equal((await inspectM6StockHold(config.restaurantsPool,pending.intentId))?.state,'confirmed');
  assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  assert.equal((await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1'",[pending.paymentId])).rows[0]!.n,1);
  assert.equal(await restarted.recover(buyer.sessionToken,pending.orderId),null);
  // Native hosted pickup uses the exact reconciled order, not the older
  // offline-payment fixture. Exercise merchant, PIN, owned receipt and M3.
  const pickupOps={TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL:'I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:urls.integration,TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_PICKUP_HELD_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY',TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY',TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_ONLY'};
  const pickupPrior=Object.fromEntries(Object.keys(pickupOps).map(k=>[k,process.env[k]]));
  Object.assign(process.env,pickupOps);
  const pickupFinance=new pg.Pool({connectionString:process.env.FINANCE_CI_URL,max:8});
  let operatorState:{close:()=>Promise<void>;commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>}|undefined;
  try{
   const merchant=await merchantM1(f.config,s,ownerEmail),foreign=await merchantM1(f.config,second);
   const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url');
   const opConfig={...config,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321','123456788']),financePool:pickupFinance};
   const proofFor=(n:number,sessionToken:string)=>{
    const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:n})};
    const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
    return {initData:new URLSearchParams({...data,hash}).toString(),sessionToken};
   };
   const mp=proofFor(123456789,merchant.sessionToken),fp=proofFor(987654321,foreign.sessionToken),cp=proofFor(123456788,buyer.sessionToken);
   const {createMerchantIdentityBridgeLab}=await import('../adapters/merchant-identity-bridge-lab.js');
   const {linkTelegramIndependentOperatorLab,runTelegramIndependentFoodOperatorLab}=await import('../adapters/telegram-operator-lab.js');
   const scope={storeId:s.storeId,branchId:s.branchId};
   await createMerchantIdentityBridgeLab(opConfig).link({...scope,m4SessionToken:ownerLogin.sessionToken,m1SessionToken:merchant.sessionToken});
   const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
   const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
   operatorState=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed:opConfig.allowed});
   assert.ok(operatorState);
   await operatorState.commit(123456789,1,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'merchant'},role:'merchant'});
   const independent={...scope,...mp,role:'merchant' as const,m4SessionToken:ownerLogin.sessionToken};
   await linkTelegramIndependentOperatorLab(opConfig,independent);
   await linkTelegramOperatorLab(opConfig,fp);await linkTelegramCustomerLab(opConfig,cp);
   const authority={authenticated:true,canRecordHeldFinance:true};
   await assert.rejects(recordCompletedDigitalPickupHeldLab(opConfig,authority,pending.orderId),/PICKUP_HELD_PROOF_REQUIRED/);
   const queue=await runTelegramIndependentFoodOperatorLab(opConfig,independent,{action:'queue'});
   assert.ok('orders' in queue);
   const own=queue.orders.find(o=>o.orderId===pending.orderId);assert.ok(own);
   assert.ok(!(await listTelegramOperatorOrdersLab(opConfig,fp)).orders.some(o=>o.orderId===pending.orderId));
   let version=own.version;
   await assert.rejects(advanceTelegramMerchantLab(opConfig,{...fp,orderId:pending.orderId,target:'confirmed',expectedVersion:version,commandKey:id()}));
   for(const target of ['confirmed','preparing','ready'] as const){
    const result=await runTelegramIndependentFoodOperatorLab(opConfig,independent,{action:'advance',orderId:pending.orderId,target,expectedVersion:version,operationId:id()});assert.ok('version' in result&&typeof result.version==='string'&&'status' in result);version=result.version;assert.equal(result.status,target);
   }
   const {issueNativeFoodHandoffPinLab}=await import('../adapters/telegram-native-food-order-read-lab.js');
   const handoffFlag=process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL;
   const pin=await (async()=>{
    try{
     delete process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL;
     await assert.rejects(issueNativeFoodHandoffPinLab(config,buyer.sessionToken,'pickup',pending.orderId.slice(0,8)),/HANDOFF_DISABLED/);
     process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL='I_APPROVE_ISOLATED_NATIVE_FOOD_HANDOFF_ONLY';
     assert.equal(await issueNativeFoodHandoffPinLab(config,other.sessionToken,'pickup',pending.orderId.slice(0,8)),null);
     const issued=await issueNativeFoodHandoffPinLab(config,buyer.sessionToken,'pickup',pending.orderId.slice(0,8));
     assert.ok(issued);assert.equal(issued.fulfillment,'pickup');assert.equal(issued.expiresInSeconds,600);
     return issued;
    }finally{if(handoffFlag===undefined)delete process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL;else process.env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL=handoffFlag;}
   })();
   const done=await runTelegramIndependentFoodOperatorLab(opConfig,independent,{action:'finish',orderId:pending.orderId,expectedVersion:version,operationId:id(),pin:pin.pin});assert.ok('status' in done);assert.equal(done.status,'delivered');
   const {readNativeFoodOrderLab}=await import('../adapters/telegram-native-food-order-read-lab.js');
   const receipt=await readNativeFoodOrderLab(config,buyer.sessionToken,'pickup',pending.orderId.slice(0,8));
   assert.equal(receipt?.status,'delivered');assert.equal(receipt?.paymentStatus,'paid');assert.equal(receipt?.totalMinor,'3745');
   assert.equal(await readNativeFoodOrderLab(config,other.sessionToken,'pickup',pending.orderId.slice(0,8)),null);
   delete process.env.TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL;
   await assert.rejects(recordCompletedDigitalPickupHeldLab(opConfig,authority,pending.orderId),/NATIVE_PICKUP_HELD_DISABLED/);
   process.env.TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL=pickupOps.TALA_HOSTED_NATIVE_PICKUP_HELD_APPROVAL;
   const {nativePickupHeldWorkerRequested,tickNativePickupHeldWorkerLab,runNativePickupHeldWorkerLab}=await import('../adapters/native-pickup-held-worker-lab.js');
   const workerFlags={TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_PICKUP_HELD_WORKER_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false'};
   const workerPrior=Object.fromEntries(Object.keys(workerFlags).map(k=>[k,process.env[k]]));
   try{
    delete process.env.TALA_HOSTED_NATIVE_PICKUP_HELD_WORKER_APPROVAL;
    await assert.rejects(tickNativePickupHeldWorkerLab(opConfig),/WORKER_DISABLED/);
    Object.assign(process.env,workerFlags);
    assert.throws(()=>nativePickupHeldWorkerRequested(process.env,false),/WORKER_DISABLED/);
    assert.throws(()=>nativePickupHeldWorkerRequested({...process.env,CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'},true),/WORKER_DISABLED/);
    const before=(await config.integrationPool.query<{intent_id:string}>("SELECT intent_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id<$1 ORDER BY intent_id DESC LIMIT 1",[pending.intentId])).rows[0]?.intent_id??null;
    const failedFinance=new Proxy(pickupFinance,{get(target,key){if(key==='connect')return async()=>{throw Error('CI_FINANCE_UNAVAILABLE');};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
    const failed=await tickNativePickupHeldWorkerLab({...opConfig,financePool:failedFinance},before);
    assert.ok(failed.retry>=1);
    assert.equal((await pickupFinance.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rowCount,0);
    const recovered=await tickNativePickupHeldWorkerLab(opConfig,before);assert.ok(recovered.posted>=1);
    const replay=await tickNativePickupHeldWorkerLab(opConfig,before);assert.ok(replay.present>=1);
    const results=await Promise.all([recordCompletedDigitalPickupHeldLab(opConfig,authority,pending.orderId),recordCompletedDigitalPickupHeldLab(opConfig,authority,pending.orderId)]);
    assert.ok(results.every(x=>x.replayed&&!x.withdrawable));
    const controller=new AbortController();let cycles=0;
    const stopped=await runNativePickupHeldWorkerLab(opConfig,{intervalMs:5000,signal:controller.signal,onCycle:()=>{cycles++;controller.abort();},onFailure:()=>controller.abort()});
    assert.equal(stopped.ticks,1);assert.equal(cycles,1);
   }finally{for(const [k,v] of Object.entries(workerPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   const journals=(await pickupFinance.query<{snapshot:{totalMinor:string;merchantPayableMinor:string;platformGrossMinor:string};lines:{side:string;amountMinor:string}[]}>('SELECT snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[pending.orderId])).rows;
   assert.equal(journals.length,1);const journal=journals[0]!;
   assert.equal(journal.snapshot.totalMinor,'3745');assert.equal(journal.snapshot.merchantPayableMinor,'2905');assert.equal(journal.snapshot.platformGrossMinor,'840');
   const {auditCompletedNativeHostedFoodLab}=await import('../adapters/native-food-hosted-audit-lab.js');
   const audited=await auditCompletedNativeHostedFoodLab(opConfig,pending.orderId.slice(0,8));assert.equal(audited.status,'HOSTED_FOOD_INTERNAL_AUDIT_PASS');assert.equal(audited.driverMinor,'0');assert.equal(audited.totalMinor,'3745');
   const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
   const branchAudit=await auditCreceBranchWalletLab(opConfig,{authenticated:true,canAuditHeldFinance:true},{storeId:s.storeId,branchId:s.branchId});
   assert.equal(branchAudit.state,'recent_hosted_sample_matched');assert.equal(branchAudit.matched,1);
   assert.equal(branchAudit.sampledOrders,1);assert.equal(branchAudit.needsReview,0);assert.equal(branchAudit.remoteStripeTestCertified,false);assert.equal(branchAudit.crossDatabaseAtomic,false);
   const balance=await runTelegramIndependentFoodOperatorLab(opConfig,independent,{action:'balance'});
   assert.ok('pendingMinor' in balance&&'stores' in balance&&'withdrawable' in balance);assert.equal(balance.pendingMinor,'2905');assert.equal(balance.stores?.length,1);assert.equal(balance.withdrawable,false);
   assert.equal(journal.lines.filter(l=>l.side==='debit').reduce((n,l)=>n+BigInt(l.amountMinor),0n),3745n);
   assert.equal(journal.lines.filter(l=>l.side==='credit').reduce((n,l)=>n+BigInt(l.amountMinor),0n),3745n);
   assert.deepEqual(await physical(f.config,s),{m6:3,m1:3});
  }finally{await operatorState?.close();for(const [k,v] of Object.entries(pickupPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pickupFinance.end();}
  const secondPending=await preparation.prepare(buyer.sessionToken,{...secondInput,review:{...secondInput.review,expires:Date.now()+240000}});
  assert.deepEqual(await restarted.recover(buyer.sessionToken),secondPending);
  const expId='cs_test_Tala'+randomBytes(12).toString('hex'),expBase={...response,id:expId,client_reference_id:secondPending.orderId,metadata:{order_id:secondPending.orderId,m8_payment_id:secondPending.paymentId},expires_at:Math.floor(Date.parse(secondPending.checkoutExpiresAt)/1000),url:'https://checkout.stripe.com/c/pay/'+expId};
  let expired=false,ambiguous=false;
  let expiryPosts=0;
  const expTransport:typeof fetch=async(_url,options)=>{
   if(options?.method==='POST'){expiryPosts++;throw Error('synthetic lost expiry session response');}
   return Response.json({...expBase,status:expired?'expired':'open',payment_status:'unpaid',payment_intent:ambiguous?piId:null});
  };
  const expClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:expTransport});
  await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,expClient,host,{sessionToken:buyer.sessionToken,orderId:secondPending.orderId}),/NETWORK_UNCERTAIN/);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[secondPending.intentId])).rowCount,0);
  const expiredInput={intentId:secondPending.intentId,secret,sessionEvent:sign('checkout.session.expired',{...expBase,status:'expired',payment_status:'unpaid',payment_intent:null})};
  await assert.rejects(reconcileNativeFoodPickupExpiredLab(config,expClient,reconcileHost,expiredInput),/EXPIRY_UNPROVEN/);
  expired=true;ambiguous=true;
  await assert.rejects(reconcileNativeFoodPickupExpiredLab(config,expClient,reconcileHost,expiredInput),/EXPIRY_UNPROVEN/);
  assert.deepEqual(await physical(f.config,second),{m6:3,m1:3});
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[secondPending.intentId])).rowCount,0);
  ambiguous=false;
  const cancelled=await reconcileNativeFoodPickupExpiredLab(config,expClient,reconcileHost,expiredInput);
  assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.inventoryRestored,true);
  assert.equal((await reconcileNativeFoodPickupExpiredLab(config,expClient,reconcileHost,expiredInput)).replayed,true);
  assert.deepEqual(await physical(f.config,second),{m6:4,m1:4});
  assert.equal((await inspectM6StockHold(config.restaurantsPool,secondPending.intentId))?.state,'released');
  assert.equal(await restarted.recover(buyer.sessionToken),null);
  assert.equal(expiryPosts,1);
  assert.equal((await config.integrationPool.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[secondPending.intentId])).rows[0]!.session_id,expId);
  // A completed payment can likewise arrive before the remote session response is saved.
  const third=await setup(f.config,4,'Tacos pago recuperado DEMO '+id().slice(0,8));
  const thirdPending=await preparation.prepare(buyer.sessionToken,{cart:third.cart,review:{...review,id:id(),expires:Date.now()+240000},confirmed:true});
  const thirdSession='cs_test_Tala'+randomBytes(12).toString('hex'),thirdPi='pi_Tala'+randomBytes(12).toString('hex');
  const thirdBase={...response,id:thirdSession,client_reference_id:thirdPending.orderId,metadata:{order_id:thirdPending.orderId,m8_payment_id:thirdPending.paymentId},expires_at:Math.floor(Date.parse(thirdPending.checkoutExpiresAt)/1000),url:'https://checkout.stripe.com/c/pay/'+thirdSession};
  let thirdPosts=0,thirdPaid=false;
  const thirdTransport:typeof fetch=async(_url,options)=>{
   if(options?.method==='POST'){thirdPosts++;throw Error('synthetic lost paid session response');}
   return Response.json(thirdPaid?{...thirdBase,status:'complete',payment_status:'paid',payment_intent:thirdPi}:thirdBase);
  };
  const thirdClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:thirdTransport});
  const thirdInput={intentId:thirdPending.intentId,secret,sessionEvent:sign('checkout.session.completed',{...thirdBase,status:'complete',payment_status:'paid',payment_intent:thirdPi}),intentEvent:sign('payment_intent.succeeded',{id:thirdPi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:3745,amount_received:3745,metadata:thirdBase.metadata})};
  // Signed events without a durable issuance claim must not attach a session.
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,thirdClient,reconcileHost,thirdInput),/TERMINAL_BINDING_REQUIRED/);
  await assert.rejects(issueNativeFoodPickupHostedLinkLab(config,thirdClient,host,{sessionToken:buyer.sessionToken,orderId:thirdPending.orderId}),/NETWORK_UNCERTAIN/);
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,thirdClient,reconcileHost,thirdInput),/REMOTE_PROOF_REQUIRED/);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[thirdPending.intentId])).rowCount,0);
  const {createNativeFoodSignedInboxLab,receiveNativeFoodWebhookIfScopedLab}=await import('../adapters/telegram-native-food-signed-inbox-lab.js');
  assert.throws(()=>createNativeFoodSignedInboxLab(config.integrationPool,{authenticated:true},secret),/INBOX_DISABLED/);
  const inbox=createNativeFoodSignedInboxLab(config.integrationPool,reconcileHost,secret);
  await assert.rejects(inbox.receive(thirdInput.intentEvent.raw,'invalid'));
  await assert.rejects(reconcileNativeFoodPickupPaidLab(config,thirdClient,reconcileHost,{...thirdInput,intentEvent:{...thirdInput.intentEvent,receivedAt:Date.now()}}),/RECEIPT_REQUIRED/);
  const receive=(e:{raw:Buffer;signature:string})=>receiveNativeFoodWebhookIfScopedLab(config.integrationPool,reconcileHost,secret,e.raw,e.signature,inbox);
  await assert.rejects(receive({...thirdInput.intentEvent,signature:'invalid'}));
  await assert.rejects(receiveNativeFoodWebhookIfScopedLab(config.integrationPool,reconcileHost,secret,thirdInput.intentEvent.raw,thirdInput.intentEvent.signature),/INBOX_DISABLED/);
  const unrelated=sign('payment_intent.succeeded',{id:thirdPi,object:'payment_intent',livemode:false,status:'succeeded',metadata:{order_id:id(),m8_payment_id:id()}});
  assert.equal(await receive(unrelated),null);
  const wrongOrder=sign('payment_intent.succeeded',{id:thirdPi,object:'payment_intent',livemode:false,status:'succeeded',metadata:{...thirdBase.metadata,order_id:id()}});
  await assert.rejects(receive(wrongOrder),/INBOX_SCOPE/);
  const firstReceipt=await receive(thirdInput.intentEvent);
  assert.ok(firstReceipt);assert.equal(firstReceipt.intentId,thirdPending.intentId);assert.equal(firstReceipt.recorded,true);
  assert.equal(await inbox.read(thirdPending.intentId),null);
  assert.equal(await reconcileNativeFoodPickupInboxLab(config,thirdClient,reconcileHost,{intentId:thirdPending.intentId,secret}),null);
  const {tickNativeFoodHostedRecoveryLab}=await import('../adapters/hosted-recovery-worker-lab.js');
  const {listNativeFoodHostedRecoveryLab}=await import('../adapters/hosted-recovery-queue-lab.js');
  const worker={config,client:thirdClient,host:reconcileHost,webhookSecret:secret};
  await assert.rejects(tickNativeFoodHostedRecoveryLab({...worker,host:{authenticated:true}}),/RECOVERY_WORKER_DISABLED/);
  await assert.rejects(listNativeFoodHostedRecoveryLab(config.integrationPool,reconcileHost,{limit:0}),/RECOVERY_LIMIT/);
  const page=await listNativeFoodHostedRecoveryLab(config.integrationPool,reconcileHost,{limit:1});
  assert.deepEqual(page.items,[{intentId:thirdPending.intentId}]);
  assert.equal(page.nextCursor,null);
  assert.deepEqual((await listNativeFoodHostedRecoveryLab(config.integrationPool,reconcileHost,{afterIntentId:thirdPending.intentId})).items,[]);
  assert.deepEqual(await tickNativeFoodHostedRecoveryLab(worker),{scanned:1,reconciled:0,waiting:1,failed:0,nextCursor:null});
  const aborted=new AbortController();aborted.abort();
  assert.deepEqual(await tickNativeFoodHostedRecoveryLab({...worker,signal:aborted.signal}),{scanned:0,reconciled:0,waiting:0,failed:0,nextCursor:null});
  assert.equal((await receive(thirdInput.intentEvent))?.recorded,false);
  const conflict=sign('payment_intent.succeeded',{id:thirdPi,object:'payment_intent',livemode:false,status:'succeeded',currency:'mxn',amount:3745,amount_received:3745,metadata:thirdBase.metadata});
  await assert.rejects(inbox.receive(conflict.raw,conflict.signature),/INBOX_CONFLICT/);
  assert.equal((await receive(thirdInput.sessionEvent))?.recorded,true);
  const read=await inbox.read(thirdPending.intentId);
  assert.ok(read?.kind==='paid');assert.deepEqual(read.intentEvent.raw,thirdInput.intentEvent.raw);
  const stored=(await config.integrationPool.query<{sealed:Buffer;received_at_ms:string;body_sha256:string}>('SELECT sealed,received_at_ms,body_sha256 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1 AND kind=$2',[thirdPending.intentId,'payment_intent.succeeded'])).rows[0]!;
  assert.ok(!stored.sealed.includes(thirdInput.intentEvent.raw));assert.ok(Number(stored.received_at_ms)>0);assert.match(stored.body_sha256,/^[a-f0-9]{64}$/);
  thirdPaid=true;
  // Delay only the test clock; original receipt time remains authenticated.
  const later=Date.now()+360000;
  const clock=t.mock.method(Date,'now',()=>later);
  try{
   await assert.rejects(reconcileNativeFoodPickupPaidLab(config,thirdClient,reconcileHost,thirdInput));
   const restartedInbox=createNativeFoodSignedInboxLab(config.integrationPool,reconcileHost,secret);
   assert.equal((await restartedInbox.read(thirdPending.intentId))?.kind,'paid');
   const delayed=await tickNativeFoodHostedRecoveryLab(worker);
   assert.deepEqual(delayed,{scanned:1,reconciled:1,waiting:0,failed:0,nextCursor:null});
   assert.deepEqual(await tickNativeFoodHostedRecoveryLab(worker),{scanned:0,reconciled:0,waiting:0,failed:0,nextCursor:null});
  }finally{clock.mock.restore();}
  assert.equal(await inbox.read(thirdPending.intentId),null);
  assert.deepEqual(await receive(thirdInput.intentEvent),{intentId:thirdPending.intentId,recorded:false,terminal:true});
  assert.equal((await config.integrationPool.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[thirdPending.intentId])).rows[0]!.session_id,thirdSession);
  assert.equal((await reconcileNativeFoodPickupPaidLab(config,thirdClient,reconcileHost,thirdInput)).status,'received');
  assert.equal(thirdPosts,1);
  assert.deepEqual(await physical(f.config,third),{m6:3,m1:3});
  assert.equal((await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1'",[thirdPending.paymentId])).rows[0]!.n,1);
  const {cancelUnissuedNativeFoodPickupLab,reserveHostedStripeTestLabPickup:reserveNative}=await import('../adapters/stripe-test-checkout-lab.js');
  const {prepareOwnedCheckoutPlanLab}=await import('../adapters/owned-checkout-plan-lab.js');
  const cancelHost={authenticated:true,canCancelNativeFoodUnissued:true};
  const fourth=await setup(f.config,4,'Tacos sin emisión DEMO '+id().slice(0,8));
  const fourthReview={...review,id:id(),expires:Date.now()+240000};
  const fourthInput={cart:fourth.cart,review:fourthReview,confirmed:true as const};
  const fourthPending=await preparation.prepare(buyer.sessionToken,fourthInput);
  await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,{authenticated:true},fourthPending.intentId,'cancel_before_issue'),/NONISSUANCE_DISABLED/);
  await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,cancelHost,fourthPending.intentId,'expired'),/WINDOW_STILL_ACTIVE/);
  assert.deepEqual(await physical(f.config,fourth),{m6:3,m1:3});
  const cancelledLocal=await cancelUnissuedNativeFoodPickupLab(config,cancelHost,fourthPending.intentId,'cancel_before_issue');
  assert.equal(cancelledLocal.status,'cancelled');assert.equal(cancelledLocal.inventoryRestored,true);assert.equal(cancelledLocal.replayed,false);
  assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,fourthPending.intentId,'cancel_before_issue')).replayed,true);
  assert.deepEqual(await physical(f.config,fourth),{m6:4,m1:4});
  await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[fourthPending.intentId]),/NATIVE_FOOD_NONISSUANCE_CONFLICT/);
  await assert.rejects(preparation.prepare(buyer.sessionToken,fourthInput));
  assert.equal(await restarted.recover(buyer.sessionToken,fourthPending.orderId),null);
  assert.equal((await paymentsPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1 AND intent_id=$2',[fourthPending.paymentId,fourthPending.intentId])).rows[0]!.n,1);
  const fifth=await setup(f.config,4,'Tacos ventana histórica DEMO '+id().slice(0,8));
  // Fixture models a genuinely expired window without changing any immutable window row.
  const old=await reserveNative(config,{m4SessionToken:buyer.sessionToken,cart:fifth.cart,idempotencyKey:'native-food-pickup-'+id(),expectedTotalMinor:'3745',reviewExpires:Date.now()+240000});
  const oldPlan=await prepareOwnedCheckoutPlanLab(config,{sessionToken:buyer.sessionToken,orderId:old.orderId,paymentId:old.paymentId});
  const expiredAt=Math.floor(Date.now()/1000)-301;
  await config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=to_timestamp($2) WHERE hold_id=$1',[old.intentId,expiredAt+300]);
  const oldBody=new URLSearchParams(oldPlan.request.body);oldBody.set('expires_at',String(expiredAt));
  const oldHash=createHash('sha256').update(JSON.stringify([oldPlan.request.idempotencyKey,oldBody.toString()])).digest('hex');
  await config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_windows(intent_id,payment_id,request_hash,expires_at) VALUES($1,$2,$3,to_timestamp($4))',[old.intentId,old.paymentId,oldHash,expiredAt]);
  assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,old.intentId,'expired')).inventoryRestored,true);
  assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,old.intentId,'expired')).replayed,true);
  assert.deepEqual(await physical(f.config,fifth),{m6:4,m1:4});
  const sixth=await setup(f.config,4,'Tacos claim incierto DEMO '+id().slice(0,8));
  const claimed=await preparation.prepare(buyer.sessionToken,{cart:sixth.cart,review:{...review,id:id(),expires:Date.now()+240000},confirmed:true});
  // Claim alone means possible remote issuance; never infer no payment.
  await config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[claimed.intentId]);
  await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,cancelHost,claimed.intentId,'cancel_before_issue'),/NONISSUANCE_CONFLICT/);
  assert.deepEqual(await physical(f.config,sixth),{m6:3,m1:3});

  // Concurrent different reviews, even from two adapter instances, must
  // produce only one reservation and one pending order.
  const concurrent=await setup(f.config,4,'Tacos compras simultáneas DEMO '+id().slice(0,8));
  const attempts=[preparation,restarted].map(port=>port.prepare(other.sessionToken,{cart:concurrent.cart,review:{...review,id:id(),expires:Date.now()+240000},confirmed:true}));
  const outcomes=await Promise.allSettled(attempts);
  const winners=outcomes.filter(x=>x.status==='fulfilled');
  const losers=outcomes.filter(x=>x.status==='rejected');
  assert.equal(winners.length,1);assert.equal(losers.length,1);
  assert.match(String(losers[0]!.reason),/PENDING_CHECKOUT_EXISTS/);
  const winner=winners[0]!.value;
  assert.deepEqual(await preparation.recover(other.sessionToken),winner);
  assert.deepEqual(await physical(f.config,concurrent),{m6:3,m1:3});
  assert.equal((await config.ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE restaurant_id=$1',[concurrent.restaurantId])).rows[0]!.n,1);
  await cancelUnissuedNativeFoodPickupLab(config,cancelHost,winner.intentId,'cancel_before_issue');
  assert.deepEqual(await physical(f.config,concurrent),{m6:4,m1:4});

  const {expireUncommittedNativeFoodPickupLab}=await import('../adapters/stripe-test-checkout-lab.js');
  const partial=await setup(f.config,4,'Tacos intento interrumpido DEMO '+id().slice(0,8));
  const partialId=id(),partialKey='native-food-pickup-'+id();
  await config.integrationPool.query(`INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state)
   VALUES($1,$2,$3,$4,$5,$6,$7,'reserved')`,[partialId,other.m4Id,other.buyerId,partialKey,'a'.repeat(64),partial.storeId,partial.branchId]);
  await reserveM6BranchStock(config.restaurantsPool,{holdId:partialId,storeId:partial.storeId,branchId:partial.branchId,fulfillment:'pickup',lines:[{variantId:partial.variantId,quantity:1,expectedVersion:2,expectedPriceMinor:'3500',expectedName:(await config.ordersPool.query<{name:string}>('SELECT name FROM tala_core_v2.catalog_products WHERE id=$1',[partial.m1ProductId])).rows[0]!.name}]});
  assert.deepEqual(await physical(f.config,partial),{m6:3,m1:4});
  await assert.rejects(expireUncommittedNativeFoodPickupLab(config,cancelHost,partialId),/REVIEW_STILL_ACTIVE/);
  await assert.rejects(restarted.recover(other.sessionToken),/RECONCILIATION_REQUIRED/);
  await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET created_at=clock_timestamp()-interval '6 minutes',updated_at=clock_timestamp()-interval '6 minutes' WHERE intent_id=$1",[partialId]);
  const restored=await expireUncommittedNativeFoodPickupLab(config,cancelHost,partialId);
  assert.equal(restored.reservationReleased,true);assert.equal(restored.replayed,false);
  assert.equal((await expireUncommittedNativeFoodPickupLab(config,cancelHost,partialId)).replayed,true);
  assert.deepEqual(await physical(f.config,partial),{m6:4,m1:4});
  assert.equal(await restarted.recover(other.sessionToken),null);
  const next=await preparation.prepare(other.sessionToken,{cart:partial.cart,review:{...review,id:id(),expires:Date.now()+240000},confirmed:true});
  await assert.rejects(expireUncommittedNativeFoodPickupLab(config,cancelHost,next.intentId),/PARTIAL_RECONCILIATION_REQUIRED/);
  await cancelUnissuedNativeFoodPickupLab(config,cancelHost,next.intentId,'cancel_before_issue');
  assert.deepEqual(await physical(f.config,partial),{m6:4,m1:4});

  // Crash after local M1 and M8 commits, before their pointers/window reach M11.
  const committedFixture=await setup(f.config,4,'Tacos recuperación local DEMO '+id().slice(0,8));
  const original=await reserveNative(config,{m4SessionToken:other.sessionToken,cart:committedFixture.cart,idempotencyKey:'native-food-pickup-'+id(),expectedTotalMinor:'3745',reviewExpires:Date.now()+240000});
  const originalHold=await inspectM6StockHold(config.restaurantsPool,original.intentId);
  assert.ok(originalHold);
  await assert.rejects(restarted.recover(other.sessionToken),/RECONCILIATION_REQUIRED/);
  await assert.rejects(restarted.repairCommitted(buyer.sessionToken,original.intentId),/COMMITTED_RECOVERY_REQUIRED/);
  // Disposable CI fixture simulates missing pointers, never changes immutable evidence.
  await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[original.intentId]);
  delete process.env.TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL;
  await assert.rejects(restarted.repairCommitted(other.sessionToken,original.intentId),/COMMITTED_RECOVERY_DISABLED/);
  process.env.TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL=flags.TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL;
  const repaired=await restarted.repairCommitted(other.sessionToken,original.intentId);
  assert.equal(repaired.orderId,original.orderId);assert.equal(repaired.paymentId,original.paymentId);
  assert.equal(repaired.checkoutExpiresAt,new Date((Math.floor(Date.parse(originalHold.expiresAt)/1000)-300)*1000).toISOString());
  assert.deepEqual(await restarted.repairCommitted(other.sessionToken,original.intentId),repaired);
  assert.deepEqual(await restarted.recover(other.sessionToken),repaired);
  assert.deepEqual(await physical(f.config,committedFixture),{m6:3,m1:3});
  assert.equal((await config.ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE restaurant_id=$1',[committedFixture.restaurantId])).rows[0]!.n,1);
  assert.equal((await paymentsPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_payments_v2.payments WHERE order_ref=$1',[original.orderId])).rows[0]!.n,1);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[original.intentId])).rowCount,0);
  assert.equal((await inspectM6StockHold(config.restaurantsPool,original.intentId))?.expiresAt,originalHold.expiresAt);
  await cancelUnissuedNativeFoodPickupLab(config,cancelHost,original.intentId,'cancel_before_issue');
  assert.deepEqual(await physical(f.config,committedFixture),{m6:4,m1:4});
  await assert.rejects(restarted.repairCommitted(other.sessionToken,original.intentId),/COMMITTED_RECOVERY_REQUIRED/);

  // Local M1/M8 pointers exist, but the crash prevented window persistence.
  const noWindow=await setup(f.config,4,'Tacos sin ventana expirada DEMO '+id().slice(0,8));
  const stranded=await reserveNative(config,{m4SessionToken:other.sessionToken,cart:noWindow.cart,idempotencyKey:'native-food-pickup-'+id(),expectedTotalMinor:'3745',reviewExpires:Date.now()+240000});
  await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,cancelHost,stranded.intentId,'expired'),/HOLD_STILL_ACTIVE/);
  await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,cancelHost,stranded.intentId,'cancel_before_issue'),/WINDOW_STILL_ACTIVE/);
  assert.deepEqual(await physical(f.config,noWindow),{m6:3,m1:3});
  const expiredHoldAt=Math.floor(Date.now()/1000)-60;
  await config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=to_timestamp($2) WHERE hold_id=$1',[stranded.intentId,expiredHoldAt]);
  await assert.rejects(restarted.repairCommitted(other.sessionToken,stranded.intentId),/COMMITTED_RECOVERY_REQUIRED/);
  assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,stranded.intentId,'expired')).inventoryRestored,true);
  assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,stranded.intentId,'expired')).replayed,true);
  assert.deepEqual(await physical(f.config,noWindow),{m6:4,m1:4});
  assert.equal(await restarted.recover(other.sessionToken),null);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 AND hold_expires_at=to_timestamp($2)',[stranded.intentId,expiredHoldAt])).rowCount,1);
  assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[stranded.intentId])).rowCount,0);
  assert.equal((await paymentsPool.query("SELECT 1 FROM tala_payments_v2.payments WHERE id=$1 AND state='canceled'",[stranded.paymentId])).rowCount,1);
  await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_windows(intent_id,payment_id,request_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval \'35 minutes\')',[stranded.intentId,stranded.paymentId,'a'.repeat(64)]));
  await assert.rejects(config.integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[stranded.intentId]),/NATIVE_FOOD_NONISSUANCE_CONFLICT/);

  const {createM8TestPayment}=await import('../adapters/m8-test-boundary.js');
  // Exercise three durable crash boundaries without deleting immutable M8 evidence.
  for(const stage of ['pointers_lost','before_payment','before_method'] as const){
   const broken=await setup(f.config,4,'Tacos recuperación vencida '+stage+' '+id().slice(0,8));
   const key='native-food-pickup-'+id();
   let intentId:string,orderId:string,knownPayment:string|undefined;
   if(stage==='pointers_lost'){
    const pending=await reserveNative(config,{m4SessionToken:other.sessionToken,cart:broken.cart,idempotencyKey:key,expectedTotalMinor:'3745',reviewExpires:Date.now()+240000});
    intentId=pending.intentId;orderId=pending.orderId;knownPayment=pending.paymentId;
    await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='reserved',m1_order_id=NULL,m8_payment_id=NULL WHERE intent_id=$1",[intentId]);
   }else{
    intentId=id();
    const hash=createHash('sha256').update(JSON.stringify({...broken.cart,paymentMethod:'stripe_test',fulfillment:'pickup'})).digest('hex');
    await config.integrationPool.query("INSERT INTO tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,m1_buyer_id,idempotency_key,request_hash,store_id,branch_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,'reserved')",[intentId,other.m4Id,other.buyerId,key,hash,broken.storeId,broken.branchId]);
    const name=(await config.ordersPool.query<{name:string}>('SELECT name FROM tala_core_v2.catalog_products WHERE id=$1',[broken.m1ProductId])).rows[0]!.name;
    await reserveM6BranchStock(config.restaurantsPool,{holdId:intentId,storeId:broken.storeId,branchId:broken.branchId,fulfillment:'pickup',lines:[{variantId:broken.variantId,quantity:1,expectedVersion:2,expectedPriceMinor:'3500',expectedName:name}]});
    const order=await createLabM1StripeAwaitingPayment(config.ordersPool,other.buyerId,{restaurantId:broken.restaurantId,lines:[{productId:broken.m1ProductId,quantity:1,name,unitMinor:'3500'}],idempotencyKey:key,fulfillment:'pickup'});
    orderId=order.orderId;assert.equal(order.totalMinor,'3745');
    if(stage==='before_method'){
     const pay=await createM8TestPayment(paymentsPool,{actorId:other.m4Id,canCreatePayments:true},{operationId:intentId,orderRef:orderId,customerRef:other.m4Id,amountCents:3745,currency:'MXN'});
     knownPayment=pay.id;
     await config.integrationPool.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='payment_created',m1_order_id=$2,m8_payment_id=$3 WHERE intent_id=$1",[intentId,orderId,knownPayment]);
    }
   }
   await assert.rejects(cancelUnissuedNativeFoodPickupLab(config,cancelHost,intentId,'expired'),/HOLD_STILL_ACTIVE/);
   assert.deepEqual(await physical(f.config,broken),{m6:3,m1:3});
   await config.restaurantsPool.query('UPDATE tala_restaurants_v2.order_stock_holds SET expires_at=clock_timestamp()-interval \'1 minute\' WHERE hold_id=$1',[intentId]);
   assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,intentId,'expired')).replayed,false);
   assert.equal((await cancelUnissuedNativeFoodPickupLab(config,cancelHost,intentId,'expired')).replayed,true);
   const rows=(await paymentsPool.query<{id:string;state:string}>('SELECT id,state FROM tala_payments_v2.payments WHERE order_ref=$1',[orderId])).rows;
   assert.equal(rows.length,1);assert.equal(rows[0]!.state,'canceled');
   if(knownPayment)assert.equal(rows[0]!.id,knownPayment);
   assert.equal((await paymentsPool.query('SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1 AND intent_id=$2',[rows[0]!.id,intentId])).rowCount,1);
   assert.equal((await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND state='expired' AND m1_order_id=$2 AND m8_payment_id=$3",[intentId,orderId,rows[0]!.id])).rowCount,1);
   assert.equal((await config.integrationPool.query('SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[intentId])).rowCount,0);
   assert.deepEqual(await physical(f.config,broken),{m6:4,m1:4});
   assert.equal(await restarted.recover(other.sessionToken),null);
  }

 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([paymentsPool.end(),f.close()]);}
});
