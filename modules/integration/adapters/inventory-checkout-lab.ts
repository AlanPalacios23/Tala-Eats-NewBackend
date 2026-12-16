/** M11 LAB6 checkout coordinator. Strictly TEST databases and no LIVE HTTP.
 * M6 branch inventory is the source of truth for HOLD; M1 remains a
 * legacy mirror with independent stock. This is not atomic across DBs.
 * Durable M11 intent + M6 hold allow recovery from process failure.
 */
import {createHash} from 'node:crypto';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {listPlaces} from '../../locations/src/places.js';
import {checkCoverageV2} from '../../locations/src/polygon-zones.js';
import type {PrivateLocationCipher} from '../../locations/src/crypto.js';
import type {Pool,PoolClient} from 'pg';
import {createCashOrder,type CreateInput,type OrderView} from
 '../../../src/modules/orders/checkout.ts';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {cancelLinkedM4CashOrderLab,type CustomerCancellationLabConfig} from './customer-cancel-lab.js';
import {normalizedCart,resolveLinkedBuyer,previewLinkedM6M1Checkout,normalizeLinkedDeliveryAddress,
 type CatalogLabConfig,type LinkedPickupCart,type LinkedFulfillment} from './catalog-checkout-lab.js';
import {reserveM6BranchStock,confirmM6BranchStock,
 releaseM6BranchStock,releaseCancelledCashHold,inspectM6StockHold,
 type ReserveLine} from '../m6-extension/reservations.js';

type IntentState='started'|'reserved'|'confirmed'|'released'|'review';
type IntentRow={intent_id:string,buyer_m1_id:string,
 idempotency_key:string,request_hash:string,store_id:string,
 branch_id:string,state:IntentState,m1_order_id:string|null};
type MappedLine={variantId:string,productId:string,quantity:number,
 expectedVersion:number};
type MappedOrder={restaurantId:string,lines:MappedLine[]};
type Fault='after_reservation'|'after_m1_commit';
const integrationDb='tala_integration_v2_test';
function noLive(){
 if(process.env.NODE_ENV==='production')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
}
function keyValid(key:unknown):key is string{
 return typeof key==='string'&&/^[a-zA-Z0-9_.:-]{16,128}$/.test(key);
}
function hashCart(cart:LinkedPickupCart,mode:LinkedFulfillment){
 return createHash('sha256').update(JSON.stringify({
  storeId:cart.storeId,branchId:cart.branchId,
  lines:[...cart.lines].sort((a,b)=>a.variantId.localeCompare(b.variantId)),
  fulfillment:mode.fulfillment,paymentMethod:'cash',...(mode.fulfillment==='delivery'?{deliveryAddress:mode.deliveryAddress}:{})
 })).digest('hex');
}
async function ensureIntegration(c:PoolClient){
 noLive();
 const r=await c.query<{name:string}>('SELECT current_database() AS name');
 if(r.rows[0]?.name!==integrationDb)
  throw new IntegrationError('M11_LAB_ONLY');
}
async function getIntent(c:PoolClient,buyerId:string,key:string){
 const r=await c.query<IntentRow>(
  'SELECT intent_id,buyer_m1_id,idempotency_key,request_hash,store_id,'+
  'branch_id,state,m1_order_id FROM '+
  'tala_integration_v2.inventory_checkout_intents '+
  'WHERE buyer_m1_id=$1::uuid AND idempotency_key=$2',
  [buyerId,key]);
 return r.rows[0]??null;
}
async function ensureIntent(c:PoolClient,buyerId:string,key:string,
 cart:LinkedPickupCart,mode:LinkedFulfillment){
 const fingerprint=hashCart(cart,mode);
 await c.query(
  'INSERT INTO tala_integration_v2.inventory_checkout_intents '+
  '(buyer_m1_id,idempotency_key,request_hash,store_id,branch_id) '+
  'VALUES($1::uuid,$2,$3,$4::uuid,$5::uuid) '+
  'ON CONFLICT(buyer_m1_id,idempotency_key) DO NOTHING',
  [buyerId,key,fingerprint,cart.storeId,cart.branchId]);
 const intent=await getIntent(c,buyerId,key);
 if(!intent||intent.request_hash!==fingerprint||
  intent.store_id!==cart.storeId||intent.branch_id!==cart.branchId)
  throw new IntegrationError('M11_INTENT_IDEMPOTENCY_CONFLICT');
 await c.query(
  "INSERT INTO tala_integration_v2.inventory_intent_events "+
  "(intent_id,event_type) VALUES($1::uuid,'intent.started') "+
  "ON CONFLICT(intent_id,event_type) DO NOTHING",[intent.intent_id]);
 return intent;
}
async function stage(c:PoolClient,intent:IntentRow,
 next:IntentState,orderId:string|null=null){
 const r=await c.query(
  'UPDATE tala_integration_v2.inventory_checkout_intents SET '+
  'state=$2,m1_order_id=COALESCE($3::uuid,m1_order_id),'+
  'updated_at=clock_timestamp() WHERE intent_id=$1::uuid '+
  'AND state<>$2',[intent.intent_id,next,orderId]);
 if(r.rowCount){
  await c.query(
   'INSERT INTO tala_integration_v2.inventory_intent_events '+
   '(intent_id,event_type) VALUES($1::uuid,$2) '+
   'ON CONFLICT(intent_id,event_type) DO NOTHING',
   [intent.intent_id,'intent.'+next]);
 }
}
async function mapped(c:PoolClient,cart:LinkedPickupCart):Promise<MappedOrder>{
 const r=await c.query<{m6_variant_id:string,m1_product_id:string,
  m1_restaurant_id:string}>(
  'SELECT m6_variant_id,m1_product_id,m1_restaurant_id '+
  'FROM tala_integration_v2.variant_catalog_links '+
  'WHERE m6_store_id=$1::uuid AND m6_branch_id=$2::uuid '+
  'AND m6_variant_id=ANY($3::uuid[])',
  [cart.storeId,cart.branchId,cart.lines.map(x=>x.variantId)]);
 if(r.rows.length!==cart.lines.length)
  throw new IntegrationError('M11_VARIANT_NOT_MAPPED');
 const restaurantId=r.rows[0]!.m1_restaurant_id;
 if(r.rows.some(x=>x.m1_restaurant_id!==restaurantId))
  throw new IntegrationError('M11_MERCHANT_MAPPING_CONFLICT');
 const lookup=new Map(r.rows.map(x=>[x.m6_variant_id,x.m1_product_id]));
 return {restaurantId,
  lines:cart.lines.map(x=>{
   const productId=lookup.get(x.variantId);
   if(!productId)throw new IntegrationError('M11_VARIANT_NOT_MAPPED');
   return {variantId:x.variantId,productId,quantity:x.quantity,
    expectedVersion:x.expectedVariantVersion};
  })};
}
function m1Input(mappedOrder:MappedOrder,key:string,mode:LinkedFulfillment):CreateInput{
 return {restaurantId:mappedOrder.restaurantId,...mode,
  paymentMethod:'cash',
  lines:mappedOrder.lines.map(x=>({productId:x.productId,quantity:x.quantity})),
  idempotencyKey:key};
}
async function m1Committed(pool:Pool,buyerId:string,key:string){
 const db=await pool.query<{name:string}>('SELECT current_database() AS name');
 if(db.rows[0]?.name!=='tala_core_v2_test')
  throw new IntegrationError('M11_M1_LAB_ONLY');
 const r=await pool.query<{id:string}>(
  'SELECT id FROM tala_core_v2.orders '+
  'WHERE buyer_id=$1::uuid AND idempotency_key=$2',
  [buyerId,key]);
 return r.rows[0]?.id??null;
}
type Held=NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>;
function assertHoldMatches(hold:Held,order:MappedOrder){
 if(hold.lines.length!==order.lines.length)
  throw new IntegrationError('M11_HOLD_LINES_MISMATCH');
 const rows=new Map(hold.lines.map(x=>[x.variantId,x]));
 for(const line of order.lines){
  const saved=rows.get(line.variantId);
  if(!saved||saved.quantity!==line.quantity||
     saved.variantVersion!==line.expectedVersion)
   throw new IntegrationError('M11_HOLD_LINES_MISMATCH');
 }
}
async function verifyOrder(pool:Pool,order:OrderView,hold:Held,mappedOrder:MappedOrder,
 buyerId:string,mode:LinkedFulfillment){
 if(order.buyerId!==buyerId||
  order.restaurantId!==mappedOrder.restaurantId||
  order.paymentMethod!=='cash'||order.fulfillment!==mode.fulfillment||
  order.deliveryAddress!==(mode.fulfillment==='delivery'?mode.deliveryAddress:null)||
  order.paymentStatus!=='pending')
  throw new IntegrationError('M11_M1_ORDER_CONTRACT_DRIFT');
 if(order.lines.length!==hold.lines.length)
  throw new IntegrationError('M11_M1_ORDER_CONTRACT_DRIFT');
 const physical=new Map(mappedOrder.lines.map(x=>[
  x.productId,hold.lines.find(y=>y.variantId===x.variantId)
 ]));
 // M1 rows use the order's input line order; compare every M1 line.
 const expected=mappedOrder.lines.map(x=>{
  const h=physical.get(x.productId);
  if(!h)throw new IntegrationError('M11_HOLD_LINES_MISMATCH');
  return {quantity:x.quantity,name:h.name,unitMinor:h.priceMinor};
 });
 if(!order.lines.every((line,i)=>{
  const e=expected[i]!;
  return line.quantity===e.quantity&&
   line.name===e.name&&line.unitMinor===e.unitMinor;
 }))
  throw new IntegrationError('M11_M1_ORDER_CONTRACT_DRIFT');
 // Validate the immutable order's own policy, not today's quote on replay.
 const row=(await pool.query<{price_snapshot:unknown}>('SELECT price_snapshot FROM tala_core_v2.orders WHERE id=$1',[order.id])).rows[0];
 requireApprovedV4Snapshot(row?.price_snapshot,mode.fulfillment,order.totalMinor);
 await assertStoredM1OrderLines(pool,order.id,row?.price_snapshot);
}
function publicResult(order:OrderView,holdId:string,replayed:boolean){
 return Object.freeze({
  holdId,orderId:order.id,totalMinor:order.totalMinor,
  replayed,inventoryOwner:'m6_branch_stock' as const,
  m6StockHeld:true as const,holdConfirmed:true as const,
  m1LegacyMirror:true as const,m1RequiresRetirement:true as const,
  paymentConfirmed:false as const,policyApproved:false as const,
  commercialReady:false as const,source:'m11_lab6_recoverable' as const
 });
}
/** One durable coordinator lock across both DB transactions. Locks live
 * on the M11 connection, NOT in the individual M6/M1 databases. */
async function withCoordinator<T>(config:CatalogLabConfig,
 sessionToken:string,key:string,
 task:(c:PoolClient,buyerId:string)=>Promise<T>){
 noLive();
 const c=await config.integrationPool.connect();
 let lockKey:string|null=null;
 try{
  await ensureIntegration(c);
  const buyerId=await resolveLinkedBuyer(config,sessionToken,c);
  lockKey=buyerId+'|'+key;
  await c.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',
   [lockKey]);
  return await task(c,buyerId);
 }finally{
  if(lockKey!==null){
   try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',
     [lockKey]);}catch{ /* connection closure releases session lock */ }
  }
  c.release();
 }
}
type CheckoutInput={sessionToken:string,cart:LinkedPickupCart,idempotencyKey:string,labFaultAfter?:Fault};
export async function createReservedLabPickup(config:CatalogLabConfig,input:CheckoutInput){
 return createReservedLabCash(config,input,{fulfillment:'pickup'});
}
export async function createReservedLabDelivery(config:CatalogLabConfig,input:CheckoutInput&{deliveryAddress:string}){
 return createReservedLabCash(config,input,{fulfillment:'delivery',deliveryAddress:normalizeLinkedDeliveryAddress(input.deliveryAddress)});
}
/** M7 owns addresses and coverage. Customer never sends an arbitrary address
 * or point to the checkout gateway. This is a preflight, not a cross-DB lock.
 */
export type CoveredLocationConfig=CatalogLabConfig&{locationsPool:Pool;locationCipher:PrivateLocationCipher};
export async function resolveCoveredDeliveryAddress(config:CoveredLocationConfig,
 input:{sessionToken:string;cart:LinkedPickupCart;placeId:string;expectedPlaceVersion:number}){
 noLive();
 if(process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
 const placeId=validUuid(input.placeId),cart=normalizedCart(input.cart);
 if(!Number.isSafeInteger(input.expectedPlaceVersion)||input.expectedPlaceVersion<1)
  throw new IntegrationError('M11_PLACE_VERSION_INVALID');
 const dbs:[Pool,string][]=[[config.locationsPool,'tala_locations_v2_test'],[config.usersPool,'tala_users_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.integrationPool,'tala_integration_v2_test']];
 if(!(await Promise.all(dbs.map(async([p,name])=>(await p.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db===name))).every(Boolean))
  throw new IntegrationError('M11_LAB_ONLY');
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const place=(await listPlaces(config.locationsPool,config.locationCipher,{actorId:actor.userId})).find(x=>x.id===placeId);
 if(!place)throw new IntegrationError('M11_PLACE_NOT_FOUND');
 if(place.version!==input.expectedPlaceVersion)throw new IntegrationError('M11_PLACE_VERSION_CONFLICT');
 const branch=(await config.restaurantsPool.query<{city:string}>('SELECT city FROM tala_restaurants_v2.branches WHERE id=$1 AND store_id=$2',[cart.branchId,cart.storeId])).rows[0];
 if(!branch||branch.city!==place.data.city)throw new IntegrationError('M11_DELIVERY_CITY_MISMATCH');
 const coverage=await checkCoverageV2(config.locationsPool,{city:place.data.city,point:place.data.point});
 if(!coverage.covered)throw new IntegrationError('M11_DELIVERY_OUTSIDE_COVERAGE');
 return {cart,deliveryAddress:place.data.addressLine,coverageModel:coverage.model,destination:place.data.point};
}
export async function createCoveredReservedLabDelivery(config:CoveredLocationConfig,input:CheckoutInput&{placeId:string;expectedPlaceVersion:number}){
 const resolved=await resolveCoveredDeliveryAddress(config,input);
 const result=await createReservedLabDelivery(config,{...input,cart:resolved.cart,deliveryAddress:resolved.deliveryAddress});
 return {...result,coverageChecked:true as const,coverageModel:resolved.coverageModel,operationallyVerified:false as const};
}
async function createReservedLabCash(config:CatalogLabConfig,input:CheckoutInput,mode:LinkedFulfillment){
 noLive();
 if(!keyValid(input.idempotencyKey))
  throw new IntegrationError('M11_CHECKOUT_KEY_INVALID');
 const cart=normalizedCart(input.cart);
 return withCoordinator(config,input.sessionToken,input.idempotencyKey,
  async(c,buyerId)=>{
   const stripe=await c.query('SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_buyer_id=$1 AND idempotency_key=$2',[buyerId,input.idempotencyKey]);
   if(stripe.rowCount)throw new IntegrationError('M11_CHECKOUT_PAYMENT_METHOD_CONFLICT');
   const intent=await ensureIntent(c,buyerId,input.idempotencyKey,cart,mode);
   if(intent.state==='released')
    throw new IntegrationError('M11_INTENT_RELEASED');
   if(intent.state==='review')
    throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
   const links=await mapped(c,cart),m1=m1Input(links,input.idempotencyKey,mode);
   let hold=await inspectM6StockHold(config.restaurantsPool,intent.intent_id);
   const existing=await m1Committed(config.ordersPool,buyerId,input.idempotencyKey);
   if(existing){
    await denyCancelledCheckout(config.ordersPool,existing);
    // M1's own idempotency compares the original payload before readback.
    const replay=await createCashOrder(config.ordersPool,buyerId,m1);
    if(replay.order.id!==existing||!hold||hold.state==='released'){
     await stage(c,intent,'review',existing);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    try{assertHoldMatches(hold,links);
     await verifyOrder(config.ordersPool,replay.order,hold,links,buyerId,mode);
    }catch{
     await stage(c,intent,'review',existing);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    await confirmM6BranchStock(config.restaurantsPool,intent.intent_id,existing);
    await stage(c,intent,'confirmed',existing);
    return publicResult(replay.order,intent.intent_id,true);
   }
   if(intent.state==='confirmed'){
    await stage(c,intent,'review');
    throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
   }
   if(hold){
    if(hold.state!=='reserved'){
     await stage(c,intent,'review');
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    assertHoldMatches(hold,links);
    if(new Date(hold.expiresAt).getTime()<=Date.now())
     throw new IntegrationError('M11_HOLD_EXPIRED_NEEDS_RECONCILIATION');
   }else{
    // No reservation yet: strict M6 / M1 price and stock equality check.
    const offer=await previewLinkedM6M1Checkout(config,cart,mode);
    const reservationLines:ReserveLine[]=offer.lines.map(x=>({
     variantId:x.variantId,quantity:x.quantity,
     expectedVersion:x.expectedVersion,
     expectedPriceMinor:x.unitMinor,expectedName:x.name
    }));
    const reserved=await reserveM6BranchStock(config.restaurantsPool,{
     holdId:intent.intent_id,storeId:cart.storeId,branchId:cart.branchId,
     lines:reservationLines,ttlSeconds:300,fulfillment:mode.fulfillment
    });
    if(reserved.state!=='reserved')
     throw new IntegrationError('M11_HOLD_NOT_RESERVED');
    hold=await inspectM6StockHold(config.restaurantsPool,intent.intent_id);
   }
   if(!hold)throw new IntegrationError('M11_HOLD_NOT_FOUND');
   await stage(c,intent,'reserved');
   if(input.labFaultAfter==='after_reservation')
    throw new IntegrationError('M11_TEST_INJECTED_CRASH');
   try{
    const result=await createCashOrder(config.ordersPool,buyerId,m1);
    if(input.labFaultAfter==='after_m1_commit')
     throw new IntegrationError('M11_TEST_INJECTED_CRASH');
    try{
     await verifyOrder(config.ordersPool,result.order,hold,links,buyerId,mode);
    }catch{
     await stage(c,intent,'review',result.order.id);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    await confirmM6BranchStock(config.restaurantsPool,
     intent.intent_id,result.order.id);
    await stage(c,intent,'confirmed',result.order.id);
    return publicResult(result.order,intent.intent_id,result.replayed);
   }catch(err){
    if(err instanceof IntegrationError&&
      (err.code==='M11_TEST_INJECTED_CRASH'||
       err.code==='M11_MANUAL_RECONCILIATION_REQUIRED'))
     throw err;
    // The M1 call can fail after its COMMIT. Never release the hold
    // until a successful M1 lookup has established NO order exists.
    let committed:string|null;
    try{committed=await m1Committed(config.ordersPool,buyerId,
     input.idempotencyKey);
    }catch{
     await stage(c,intent,'review');
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    if(committed){
     await stage(c,intent,'review',committed);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    try{
     await releaseM6BranchStock(config.restaurantsPool,intent.intent_id);
     await stage(c,intent,'released');
    }catch{
     await stage(c,intent,'review');
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    throw err;
   }
  });
}
/** Explicit recovery / TTL sweep: never use TTL alone as evidence of no M1
 * order. Reads M1 under same M11 session lock before releasing physical stock.
 */
type ReconcileInput={sessionToken:string,idempotencyKey:string,cart:LinkedPickupCart,releaseIfExpired?:boolean};
export async function reconcileReservedLabIntent(config:CatalogLabConfig,input:ReconcileInput){
 return reconcileReservedLabCash(config,input,{fulfillment:'pickup'});
}
export async function reconcileReservedLabDelivery(config:CatalogLabConfig,input:ReconcileInput&{deliveryAddress:string}){
 return reconcileReservedLabCash(config,input,{fulfillment:'delivery',deliveryAddress:normalizeLinkedDeliveryAddress(input.deliveryAddress)});
}
async function reconcileReservedLabCash(config:CatalogLabConfig,input:ReconcileInput,mode:LinkedFulfillment){
 noLive();
 if(!keyValid(input.idempotencyKey))
  throw new IntegrationError('M11_CHECKOUT_KEY_INVALID');
 const cart=normalizedCart(input.cart);
 return withCoordinator(config,input.sessionToken,input.idempotencyKey,
  async(c,buyerId)=>{
   const intent=await getIntent(c,buyerId,input.idempotencyKey);
   if(!intent||intent.request_hash!==hashCart(cart,mode))
    throw new IntegrationError('M11_INTENT_NOT_FOUND');
   if(intent.state==='released')
    return Object.freeze({state:'released' as const,replayed:true as const});
   const hold=await inspectM6StockHold(config.restaurantsPool,intent.intent_id);
   if(!hold)throw new IntegrationError('M11_HOLD_NOT_FOUND');
   const links=await mapped(c,cart),m1=m1Input(links,input.idempotencyKey,mode);
   const existing=await m1Committed(config.ordersPool,buyerId,
    input.idempotencyKey);
   if(existing){
    await denyCancelledCheckout(config.ordersPool,existing);
    if(hold.state==='released'){
     await stage(c,intent,'review',existing);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    const replay=await createCashOrder(config.ordersPool,buyerId,m1);
    try{assertHoldMatches(hold,links);
     await verifyOrder(config.ordersPool,replay.order,hold,links,buyerId,mode);
    }catch{
     await stage(c,intent,'review',existing);
     throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
    }
    await confirmM6BranchStock(config.restaurantsPool,intent.intent_id,existing);
    await stage(c,intent,'confirmed',existing);
    return Object.freeze({state:'confirmed' as const,
     orderId:existing,paid:false as const,commercialReady:false as const});
   }
   if(hold.state==='confirmed'||intent.state==='confirmed'){
    await stage(c,intent,'review');
    throw new IntegrationError('M11_MANUAL_RECONCILIATION_REQUIRED');
   }
   if(input.releaseIfExpired===true&&
      Date.now()>=new Date(hold.expiresAt).getTime()){
    await releaseM6BranchStock(config.restaurantsPool,intent.intent_id);
    await stage(c,intent,'released');
    return Object.freeze({state:'released' as const,
     restored:true as const,commercialReady:false as const});
   }
   return Object.freeze({state:'reserved' as const,
    pendingManualCheck:true as const,commercialReady:false as const});
  });
}

async function denyCancelledCheckout(pool:Pool,orderId:string){
 const r=await pool.query<{status:string}>('SELECT status FROM tala_core_v2.orders WHERE id=$1',[orderId]);
 if(r.rows[0]?.status==='cancelled')throw new IntegrationError('M11_CANCELLED_CHECKOUT_REQUIRES_RECONCILIATION');
}
/** Same checkout lock prevents a retry from re-confirming a released hold.
 * M1 and M6 commit separately; replay of the exact command recovers either
 * failure window without a second stock increment or reopening the order.
 */
export async function cancelReservedLabCashOrder(config:CatalogLabConfig&CustomerCancellationLabConfig,input:{
 sessionToken:string;orderId:string;expectedVersion:bigint;commandKey:string;
 labFaultAfter?:'after_m1_cancel'|'after_m6_release'
}){
 noLive();
 if(process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
 const orderId=validUuid(input.orderId);
 for(const [pool,name] of [[config.ordersPool,'tala_core_v2_test'],[config.integrationPool,'tala_integration_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.security.pool,'tala_security_v2_test']] as const){
  if((await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!==name)
   throw new IntegrationError('M11_LAB_ONLY');
 }
 const initial=(await config.integrationPool.query<{idempotency_key:string}>(
  "SELECT idempotency_key FROM tala_integration_v2.inventory_checkout_intents WHERE m1_order_id=$1 AND state IN ('confirmed','released')",[orderId])).rows[0];
 if(!initial)throw new IntegrationError('M11_CANCEL_INTENT_NOT_FOUND');
 return withCoordinator(config,input.sessionToken,initial.idempotency_key,async(c,buyerId)=>{
  const intent=await getIntent(c,buyerId,initial.idempotency_key);
  if(!intent||intent.m1_order_id!==orderId||!['confirmed','released'].includes(intent.state))
   throw new IntegrationError('M11_CANCEL_INTENT_NOT_FOUND');
  const confirmed=await config.restaurantsPool.query<{order_id:string}>(
   "SELECT order_id FROM tala_restaurants_v2.order_stock_hold_events WHERE hold_id=$1 AND event_type='inventory.confirmed'",[intent.intent_id]);
  if(confirmed.rows.length!==1||confirmed.rows[0]?.order_id!==orderId)
   throw new IntegrationError('M11_HOLD_ORDER_CONFLICT');
  const result=await cancelLinkedM4CashOrderLab(config,{m4SessionToken:input.sessionToken,orderId,expectedVersion:input.expectedVersion,commandKey:input.commandKey});
  if(input.labFaultAfter==='after_m1_cancel')throw new IntegrationError('M11_TEST_INJECTED_CRASH');
  const stock=await releaseCancelledCashHold(config.restaurantsPool,config.ordersPool,intent.intent_id,orderId);
  if(input.labFaultAfter==='after_m6_release')throw new IntegrationError('M11_TEST_INJECTED_CRASH');
  await c.query('BEGIN');
  try{
   await stage(c,intent,'released',orderId);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
  return {...result,holdId:intent.intent_id,m6Restored:true as const,m6Replayed:stock.replayed,
   inventoryCompensated:true as const,commercialReady:false as const};
 });
}
