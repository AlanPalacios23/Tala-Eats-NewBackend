import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {linkM6VariantToM1Catalog} from '../adapters/catalog-checkout-lab.js';
import {createDineInGroupCartLab,aggregateDineInGroupLines} from '../adapters/dine-in-group-cart-lab.js';
import {createDineInHostedSessionLab,readTelegramDineInHostedLinkLab} from '../adapters/telegram-hosted-session-lab.js';
import {linkTelegramCustomerLab,revokeTelegramCustomerLab} from '../adapters/telegram-identity-lab.js';
import {listDineInHostedRecoveryLab} from '../adapters/hosted-recovery-queue-lab.js';
import {tickDineInHostedRecoveryLab} from '../adapters/hosted-recovery-worker-lab.js';
import {createHostedTestClient} from '../adapters/hosted-test-client-lab.js';
import {reconcileHostedExpiredLab,reconcileHostedPaidLab} from '../adapters/hosted-paid-reconcile-lab.js';
import {prepareOwnedCheckoutPlanLab,persistOwnedHostedWindowLab} from '../adapters/owned-checkout-plan-lab.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {setTimeout as delay} from 'node:timers/promises';
import {reserveM6BranchStock} from '../m6-extension/reservations.js';
import {readBoundGroupCheckoutLab,bindReviewedGroupCheckoutLab,bindDineInCheckoutIntentLab,prepareDineInPendingCheckoutLab,expireUncommittedDineInCheckoutLab,cancelExpiredUnissuedDineInCheckoutLab,reconcileStripeTestLabDineIn} from '../adapters/stripe-test-checkout-lab.js';
import {createDineInExistingIdentityService} from '../adapters/dine-in-existing-identity.js';
import {linkControlledCustomerAccounts,revokeLinkedCustomerAccount} from '../adapters/order-ownership-lab.js';
import {createMerchantIdentityBridgeLab} from '../adapters/merchant-identity-bridge-lab.js';
import {createDriverIdentityBridgeLab} from '../adapters/driver-identity-bridge-lab.js';
import {dispatchVerifiedStripeTestOrder} from '../adapters/stripe-test-dispatch-lab.js';
import {registerCredentialedPendingUser,loginLabUser,readAuthenticatedProfile} from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge} from '../../users/src/store.js';
import {hashPassword,issueSession} from '../../../src/modules/orders/lab-auth.js';
import {enableBranchInventory,adjustBranchStock} from '../../restaurants/src/branch-stock.js';
import {createProduct,createVariant} from '../../restaurants/src/catalog.js';
import {createStore,createBranch,setBranchHours,changeStoreStatus} from '../../restaurants/src/stores.js';
import {IntegrationError} from '../src/events.js';
import {linkTelegramIndependentOperatorLab,readTelegramIndependentOperatorLab} from '../adapters/telegram-operator-lab.js';

const urls={users:process.env.USERS_CI_URL??'',orders:process.env.CORE_CI_URL??'',restaurants:process.env.RESTAURANTS_CI_URL??'',integration:process.env.INTEGRATION_CI_URL??'',payments:process.env.PAYMENTS_CI_URL??''};
const names={users:'tala_users_v2_test',orders:'tala_core_v2_test',restaurants:'tala_restaurants_v2_test',integration:'tala_integration_v2_test',payments:'tala_payments_v2_test'};
const enabled=Object.entries(urls).every(([key,url])=>{try{const parsed=new URL(url);return parsed.hostname==='127.0.0.1'&&parsed.pathname==='/'+names[key as keyof typeof names];}catch{return false;}});
const denied=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
const pepper=randomBytes(32),emailSecret=randomBytes(32),password='Tala-Unified-LAB-Only!2026';
async function account(pool:pg.Pool,role:'merchant'|'courier'|'customer'){
 const email='unified-'+uid()+'@example.test';
 const created=await registerCredentialedPendingUser(pool,{email,displayName:'Unified LAB',password,secret:pepper,idempotencyKey:uid()});
 const id=created.user.id;
 const proof=await issueLabEmailChallenge(pool,{userId:id,secret:emailSecret});
 await verifyLabEmailChallenge(pool,{userId:id,actorId:id,token:proof.token,secret:emailSecret,expectedVersion:1,idempotencyKey:uid()});
 if(role!=='customer')await pool.query('UPDATE tala_users_v2.account_roles SET role=$2 WHERE account_id=$1::uuid',[id,role]);
 const login=await loginLabUser(pool,{email,password,secret:pepper});
 return {id,email,session:login.sessionToken};
}
test('unified M4/M1/M6/M11 identity bridge uses authorized merchant and driver accounts, revocation and guarded dispatch',{skip:!enabled,timeout:300000},async()=>{
 const usersPool=new pg.Pool({connectionString:urls.users}),ordersPool=new pg.Pool({connectionString:urls.orders}),restaurantsPool=new pg.Pool({connectionString:urls.restaurants}),integrationPool=new pg.Pool({connectionString:urls.integration}),paymentsPool=new pg.Pool({connectionString:urls.payments});
 const config={usersPool,ordersPool,restaurantsPool,integrationPool,paymentsPool,usersPasswordPepper:pepper};
 const flags={TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL:'',TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL:'',TALA_DINE_IN_GROUP_RESTORE_APPROVAL:'',TALA_DINE_IN_GROUP_CHECKOUT_APPROVAL:'',TALA_DINE_IN_GROUP_REVIEW_APPROVAL:'',TALA_DINE_IN_GROUP_CART_APPROVAL:'',TALA_DINE_IN_CLOSE_APPROVAL:'',TALA_DINE_IN_KITCHEN_APPROVAL:'',TALA_DINE_IN_HOSTED_LINK_APPROVAL:'',TALA_DINE_IN_HOSTED_RECOVERY_WORKER_APPROVAL:'',TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY',TALA_DINE_IN_NONISSUANCE_APPROVAL:'',TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_DINE_IN_HOSTED_WINDOW_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY',TALA_DINE_IN_HOSTED_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_DINE_IN_UNISSUED_CANCEL_APPROVAL:'I_APPROVE_ISOLATED_UNISSUED_DINE_IN_CANCEL_ONLY',TALA_DINE_IN_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_UNCOMMITTED_DINE_IN_EXPIRY_ONLY',TALA_DINE_IN_PENDING_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_CHECKOUT_ONLY',TALA_DINE_IN_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY',TALA_DINE_IN_STOCK_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY',TALA_DINE_IN_INTENT_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_INTENT_ONLY',TALA_DINE_IN_TABLES_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_TABLES_ONLY',NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{close:()=>Promise<void>;commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>}|undefined;
 try{
  const owner=await account(usersPool,'merchant'),courier=await account(usersPool,'courier'),foreign=await account(usersPool,'customer');
  const makeM1=async(email:string,role:'merchant'|'driver')=>(await ordersPool.query<{id:string}>('INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id',[email,'Unified LAB',await hashPassword(password),role])).rows[0]!.id;
  const merchantId=await makeM1(owner.email,'merchant'),driverId=await makeM1(courier.email,'driver');
  const store=await createStore(restaurantsPool,{actorId:owner.id},{operationId:uid(),slug:'unified-'+uid().slice(0,12),name:'Unified LAB',kind:'restaurant'});
  const branch=await createBranch(restaurantsPool,{actorId:owner.id},{storeId:store.id,operationId:uid(),name:'Sucursal LAB',address:'Calle Prueba 1, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:true});
  const restaurantId=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES('Unified LAB',true) RETURNING id")).rows[0]!.id;
  await integrationPool.query('INSERT INTO tala_integration_v2.branch_catalog_links(m6_store_id,m6_branch_id,m1_restaurant_id) VALUES($1,$2,$3)',[store.id,branch.id,restaurantId]);
  const merchant=createMerchantIdentityBridgeLab(config),driver=createDriverIdentityBridgeLab(config);
  const scope={storeId:store.id,branchId:branch.id},mp={...scope,m4SessionToken:owner.session,m1SessionToken:await issueSession(ordersPool,merchantId)};
  await assert.rejects(merchant.link(mp),denied('M11_MERCHANT_MEMBERSHIP_REQUIRED'));
  await ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1,$2,true)',[restaurantId,merchantId]);
  const linked=await Promise.all([merchant.link(mp),merchant.link(mp)]);
  assert.equal(linked.filter(x=>!x.replayed).length,1);
  assert.equal((await merchant.resolveReadScope({...scope,sessionToken:owner.session})).m1RestaurantId,restaurantId);
  await assert.rejects(merchant.resolveReadScope({...scope,sessionToken:foreign.session}),denied('M11_MERCHANT_SESSION_REQUIRED'));
  // Existing M4/M1/M6 fixture, no new order or alternate identity engine.
  const tables=createDineInExistingIdentityService({...config,qrKey:randomBytes(32)});
  const tableInput={...scope,label:'Mesa 10',capacity:10,operationId:uid()};
  await assert.rejects(tables.registerTable(foreign.session,tableInput));
  await assert.rejects(tables.registerTable(owner.session,{...tableInput,branchId:uid()}),denied('M11_MERCHANT_BRANCH_NOT_LINKED'));
  const table=await tables.registerTable(owner.session,tableInput);
  const service=await tables.openSession(owner.session,{...scope,tableId:table.tableId,operationId:uid()});
  await assert.rejects(tables.previewTable(foreign.session,table.qrToken),denied('M11_IDENTITY_LINK_REQUIRED'));
  const buyerId=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Unified LAB',$2,'customer') RETURNING id",[foreign.email,await hashPassword(password)])).rows[0]!.id;
  await linkControlledCustomerAccounts(config,{m4SessionToken:foreign.session,m1SessionToken:await issueSession(ordersPool,buyerId)});
  assert.equal((await tables.previewTable(foreign.session,table.qrToken)).sessionId,service.sessionId);
  const join={qrToken:table.qrToken,confirmedSessionId:service.sessionId,operationId:uid()};
  assert.equal((await tables.joinSession(foreign.session,join)).joined,true);
  assert.equal((await tables.joinSession(foreign.session,join)).joined,true);
  await assert.rejects(tables.joinSession(owner.session,join));
  const context=await tables.readCustomerSession(foreign.session,service.sessionId);
  assert.equal(context.tableId,table.tableId);
  await assert.rejects(tables.readCustomerSession(foreign.session,uid()),denied('DINE_IN_SESSION_UNAVAILABLE'));
  const staffPage=await tables.listStaffTables(owner.session,scope);
  assert.equal(staffPage.tables.length,1);
  assert.equal(staffPage.tables[0]?.guestCount,1);
  assert.equal(staffPage.tables[0]?.sessionId,service.sessionId);
  assert.equal(Object.hasOwn(staffPage.tables[0]!,'qrToken'),false);
  await assert.rejects(tables.listStaffTables(foreign.session,scope));
  await assert.rejects(tables.listStaffTables(owner.session,{...scope,afterTableId:uid()}),denied('DINE_IN_CURSOR_INVALID'));
  // Only context validation: the existing cart shape, no quote or stock write.
  const product=await createProduct(restaurantsPool,{actorId:owner.id},{storeId:store.id,operationId:uid(),name:'Platillo LAB',category:'Comida'});
  const variant=await createVariant(restaurantsPool,{actorId:owner.id},{storeId:store.id,productId:product.id,operationId:uid(),label:'Porción',priceCents:3500,stockQuantity:0,trackStock:true});
  await enableBranchInventory(restaurantsPool,{actorId:owner.id},{storeId:store.id,variantId:variant.id,expectedVersion:1});
  await adjustBranchStock(restaurantsPool,{actorId:owner.id},{...scope,variantId:variant.id,operationId:uid(),delta:20,reason:'restock'});
  const cart={...scope,lines:[{variantId:variant.id,quantity:10,expectedVariantVersion:2}]};
  await assert.rejects(tables.resolveCheckoutContext(foreign.session,{sessionId:service.sessionId,cart:{...cart,branchId:uid()}}),denied('DINE_IN_CART_SCOPE_MISMATCH'));
  await assert.rejects(tables.resolveCheckoutContext(foreign.session,{sessionId:service.sessionId,cart}),denied('DINE_IN_BRANCH_CLOSED'));
  await setBranchHours(restaurantsPool,{actorId:owner.id},{...scope,expectedVersion:1,days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
  await changeStoreStatus(restaurantsPool,{actorId:owner.id},{storeId:store.id,expectedVersion:1,status:'ready'});
  const checkout=await tables.resolveCheckoutContext(foreign.session,{sessionId:service.sessionId,cart});
  assert.equal(checkout.fulfillment,'dine_in');
  assert.equal(checkout.checkoutAuthorized,false);
  assert.deepEqual(checkout.cart,cart);
  const m1ProductId=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.catalog_products(restaurant_id,name,price_minor,stock,is_available) VALUES($1,'Platillo LAB — Porción',3500,20,true) RETURNING id",[restaurantId])).rows[0]!.id;
  await linkM6VariantToM1Catalog(config,{authenticated:true,canLinkCatalog:true},{...scope,variantId:variant.id,m1RestaurantId:restaurantId,m1ProductId});
  // Group drafts reuse the same visit and catalog; no stock/payment writes.
  const group=createDineInGroupCartLab(config);
  await assert.rejects(group.preview(foreign.session,service.sessionId),denied('DINE_IN_GROUP_CART_DISABLED'));
  process.env.TALA_DINE_IN_GROUP_CART_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_GROUP_CART_ONLY';
  const guest=await account(usersPool,'customer');
  const guestBuyer=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Group LAB',$2,'customer') RETURNING id",[guest.email,await hashPassword(password)])).rows[0]!.id;
  await linkControlledCustomerAccounts(config,{m4SessionToken:guest.session,m1SessionToken:await issueSession(ordersPool,guestBuyer)});
  await assert.rejects(group.preview(guest.session,service.sessionId),denied('DINE_IN_SESSION_UNAVAILABLE'));
  await tables.joinSession(guest.session,{...join,operationId:uid()});
  const oneLine={...cart.lines[0]!,quantity:1};
  for(const size of [6,7,10,12])assert.equal(aggregateDineInGroupLines(scope,Array.from({length:size},()=>[oneLine]))[0]?.quantity,size);
  assert.throws(()=>aggregateDineInGroupLines(scope,[[oneLine],[{...oneLine,expectedVariantVersion:3}]]),denied('DINE_IN_GROUP_VARIANT_CHANGED'));
  const firstDraft={sessionId:service.sessionId,operationId:uid(),expectedVersion:0,lines:[oneLine]};
  const both=await Promise.all([group.replaceOwn(foreign.session,firstDraft),group.replaceOwn(foreign.session,firstDraft)]);
  assert.equal(both.filter(x=>!x.replayed).length,1);
  await assert.rejects(group.replaceOwn(foreign.session,{...firstDraft,lines:[{...oneLine,quantity:2}]}),denied('DINE_IN_IDEMPOTENCY_CONFLICT'));
  await assert.rejects(group.replaceOwn(foreign.session,{...firstDraft,operationId:uid()}),denied('DINE_IN_GROUP_VERSION_CONFLICT'));
  const secondDraft={...firstDraft,operationId:uid(),lines:[{...oneLine,quantity:2}]};
  await group.replaceOwn(guest.session,secondDraft);
  const shared=await group.preview(foreign.session,service.sessionId);
  assert.equal(shared.contributors,2);assert.equal(shared.quote?.itemsMinor,'10500');assert.equal(shared.ownQuote?.itemsMinor,'3500');
  assert.equal(shared.stockReserved,false);assert.equal(shared.checkoutAuthorized,false);
  assert.equal((await group.preview(guest.session,service.sessionId)).ownQuote?.itemsMinor,'7000');
  assert.equal(Object.hasOwn(shared,'customer_id'),false);
  await group.replaceOwn(guest.session,{...secondDraft,operationId:uid(),expectedVersion:1,lines:[]});
  const changed=await group.preview(foreign.session,service.sessionId);
  assert.equal(changed.contributors,1);assert.notEqual(changed.draftDigest,shared.draftDigest);
  await group.replaceOwn(foreign.session,{...firstDraft,operationId:uid(),expectedVersion:1,lines:[]});
  assert.equal((await group.preview(guest.session,service.sessionId)).quote,null);
  const orderCount=await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyerId]);
  const quote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart});
  assert.equal(quote.quote.itemsMinor,'35000');
  assert.equal(quote.quote.serviceFeeMinor,'2450');
  assert.equal(quote.quote.totalMinor,'37450');
  assert.equal(quote.quote.stockReserved,false);
  assert.equal(quote.checkoutAuthorized,false);
  await assert.rejects(tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart:{...cart,lines:[{...cart.lines[0]!,quantity:21}]}}),denied('M11_M6_OFFER_UNAVAILABLE'));
  assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyerId])).rows[0]?.n,orderCount.rows[0]?.n);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);


  const reviewed={m4SessionToken:foreign.session,cart,idempotencyKey:uid(),sessionId:service.sessionId,sessionVersion:quote.session.sessionVersion,reviewDigest:quote.reviewDigest,reviewExpires:Date.now()+25000,expectedTotalMinor:quote.quote.totalMinor};
  await assert.rejects(bindDineInCheckoutIntentLab(config,{...reviewed,reviewDigest:'0'.repeat(64)}),denied('DINE_IN_REVIEW_CHANGED'));
  await assert.rejects(bindDineInCheckoutIntentLab(config,{...reviewed,sessionId:uid()}),denied('DINE_IN_SESSION_UNAVAILABLE'));
  await assert.rejects(bindDineInCheckoutIntentLab(config,{...reviewed,reviewExpires:Date.now()-1}),denied('DINE_IN_REVIEW_INVALID'));
  const results=await Promise.all([bindDineInCheckoutIntentLab(config,reviewed),bindDineInCheckoutIntentLab(config,reviewed)]);
  assert.deepEqual(results[0],results[1]);
  assert.equal(results[0].paymentCreated,false);
  assert.equal(results[0].stockReserved,false);
  assert.equal(results[0].checkoutAuthorized,false);
  const bound=await integrationPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=b.intent_id WHERE b.intent_id=$1 AND b.session_id=$2 AND b.customer_id=$3 AND i.state='started' AND i.m1_order_id IS NULL AND i.m8_payment_id IS NULL",[results[0].intentId,service.sessionId,foreign.id]);
  assert.equal(bound.rows[0]?.n,1);
  const closeInput={...scope,tableId:table.tableId,sessionId:service.sessionId,expectedVersion:context.sessionVersion,operationId:uid()};
  await assert.rejects(tables.closeSession(owner.session,closeInput),denied('DINE_IN_CLOSE_DISABLED'));
  process.env.TALA_DINE_IN_CLOSE_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CLOSE_ONLY';
  await assert.rejects(tables.closeSession(owner.session,closeInput),denied('DINE_IN_CLOSE_PENDING_CHECKOUT'));
  await assert.rejects(bindDineInCheckoutIntentLab(config,{...reviewed,reviewExpires:reviewed.reviewExpires+1000}),denied('M11_STRIPE_IDEMPOTENCY_CONFLICT'));
  assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyerId])).rows[0]?.n,orderCount.rows[0]?.n);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);

  // Expire a review interrupted before M1 commit; use existing catalog and session.
  const expiring={...reviewed,idempotencyKey:uid(),reviewExpires:Date.now()+5000};
  const provisional=await bindDineInCheckoutIntentLab(config,expiring);
  const expiryHost={authenticated:true,canExpireDineIn:true};
  await assert.rejects(expireUncommittedDineInCheckoutLab(config,{...expiryHost,canExpireDineIn:false},provisional.intentId),denied('DINE_IN_EXPIRY_DISABLED'));
  await assert.rejects(expireUncommittedDineInCheckoutLab(config,expiryHost,provisional.intentId),denied('DINE_IN_REVIEW_STILL_ACTIVE'));
  await reserveM6BranchStock(restaurantsPool,{holdId:provisional.intentId,...scope,fulfillment:'dine_in',lines:[{variantId:variant.id,quantity:10,expectedVersion:2,expectedName:'Platillo LAB — Porción',expectedPriceMinor:'3500'}]});
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,10);
  // Simulate interruption after M6 commit but before M11 state update.
  await delay(Math.max(0,expiring.reviewExpires-Date.now())+100);
  const expired=await Promise.all([expireUncommittedDineInCheckoutLab(config,expiryHost,provisional.intentId),expireUncommittedDineInCheckoutLab(config,expiryHost,provisional.intentId)]);
  assert.equal(expired.filter(x=>!x.replayed).length,1);
  assert.ok(expired.every(x=>x.state==='expired'&&x.reservationReleased&&!x.paymentConfirmed));
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,20);
  assert.equal((await integrationPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_integration_v2.stripe_test_intent_events WHERE intent_id=$1 AND event_type='stripe.expired'",[provisional.intentId])).rows[0]?.n,1);
  await assert.rejects(prepareDineInPendingCheckoutLab(config,expiring),denied('DINE_IN_REVIEW_INVALID'));
  await assert.rejects(bindDineInCheckoutIntentLab(config,{...expiring,reviewExpires:Date.now()+30000}),denied('M11_STRIPE_IDEMPOTENCY_CONFLICT'));
  await assert.rejects(prepareDineInPendingCheckoutLab(config,{...reviewed,idempotencyKey:uid()}),denied('DINE_IN_INTENT_BINDING_REQUIRED'));
  // Inject a failure after M1 has committed but before M8 creates its record.
  const failingPayments=new Proxy(paymentsPool,{get(target,key){
   if(key==='connect')return async()=>{throw Error('INJECTED_M8_CONNECT_FAILURE');};
   if(key==='query')return async(sql:string,args?:unknown[])=>{const client=await target.connect();try{return await client.query(sql,args);}finally{client.release();}};
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  await assert.rejects(prepareDineInPendingCheckoutLab({...config,paymentsPool:failingPayments},reviewed),/INJECTED_M8_CONNECT_FAILURE/);
  const intermediate=(await integrationPool.query<{state:string;m1_order_id:string;m8_payment_id:string|null}>('SELECT state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[results[0].intentId])).rows[0]!;
  assert.equal(intermediate.state,'order_created');
  assert.equal(intermediate.m8_payment_id,null);
  const prepared=await Promise.all([prepareDineInPendingCheckoutLab(config,reviewed),prepareDineInPendingCheckoutLab(config,reviewed)]);
  assert.equal(prepared[0].orderId,intermediate.m1_order_id);
  assert.equal(prepared[0].paymentId,prepared[1].paymentId);
  assert.equal(prepared[0].orderId,prepared[1].orderId);
  assert.equal(prepared[0].providerIssued,false);
  assert.equal(prepared[0].paymentConfirmed,false);
  assert.equal(prepared[0].orderStatus,'awaiting_payment');
  const m8=(await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.payments WHERE order_ref=$1 AND state='pending' AND provider_ref IS NULL AND amount_cents=37450",[prepared[0].orderId])).rows[0]!;
  assert.equal(m8.n,1);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,10);
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,10);
  assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1',[buyerId])).rows[0]?.n,(orderCount.rows[0]?.n??0)+1);
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.awaiting_payment'",[prepared[0].orderId])).rows[0]?.n,1);

  // Reuse the already prepared order. No additional purchase or provider call.
  await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,prepared[0].intentId),denied('DINE_IN_REVIEW_STILL_ACTIVE'));
  await delay(Math.max(0,reviewed.reviewExpires-Date.now())+100);
  await assert.rejects(expireUncommittedDineInCheckoutLab(config,expiryHost,prepared[0].intentId),denied('DINE_IN_PENDING_RECONCILIATION_REQUIRED'));
  const cancelled=await Promise.all([cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,prepared[0].intentId),cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,prepared[0].intentId)]);
  assert.equal(cancelled.filter(x=>!x.replayed).length,1);
  assert.ok(cancelled.every(x=>x.orderId===prepared[0].orderId&&x.status==='cancelled'&&x.inventoryRestored&&!x.paymentConfirmed));
  const localPayment=(await paymentsPool.query<{state:string;provider_ref:string|null}>('SELECT state,provider_ref FROM tala_payments_v2.payments WHERE id=$1',[prepared[0].paymentId])).rows[0];
  assert.deepEqual(localPayment,{state:'canceled',provider_ref:null});
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,20);
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.cancelled'",[prepared[0].orderId])).rows[0]?.n,1);
  assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[prepared[0].intentId])).rows[0]?.state,'expired');

  // Certify both ambiguous commits using the same branch/session/catalog.
  // Each order is isolated CI data; no provider request or Kali purchase.
  for(const failedState of ['order_created','payment_created'] as const){
   const fresh=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart});
   const interrupted={...reviewed,idempotencyKey:uid(),reviewDigest:fresh.reviewDigest,expectedTotalMinor:fresh.quote.totalMinor,reviewExpires:Date.now()+5000};
   const boundIntent=await bindDineInCheckoutIntentLab(config,interrupted);
   const interruptedIntegration=new Proxy(integrationPool,{get(target,key){
    if(key==='connect')return async()=>{
     const client=await target.connect();
     return new Proxy(client,{get(connection,member){
      if(member==='query')return async(sql:string,args?:unknown[])=>{
       if(sql.includes('UPDATE tala_integration_v2.stripe_test_checkout_intents')&&args?.[0]===boundIntent.intentId&&args?.[1]===failedState)throw Error('INJECTED_M11_POINTER_FAILURE');
       return connection.query(sql,args);
      };
      const value=Reflect.get(connection,member,connection);return typeof value==='function'?value.bind(connection):value;
     }});
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
   }});
   await assert.rejects(prepareDineInPendingCheckoutLab({...config,integrationPool:interruptedIntegration},interrupted),/INJECTED_M11_POINTER_FAILURE/);
   const partial=(await integrationPool.query<{state:string;m1_order_id:string|null;m8_payment_id:string|null}>('SELECT state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[boundIntent.intentId])).rows[0]!;
   const committed=(await ordersPool.query<{id:string}>('SELECT id FROM tala_core_v2.orders WHERE buyer_id=$1 AND idempotency_key=$2',[buyerId,interrupted.idempotencyKey])).rows[0]!;
   assert.ok(committed.id);
   assert.equal(partial.m8_payment_id,null);
   assert.equal(partial.state,failedState==='order_created'?'reserved':'order_created');
   assert.equal(partial.m1_order_id,failedState==='order_created'?null:committed.id);
   const before=(await paymentsPool.query<{id:string}>('SELECT id FROM tala_payments_v2.payments WHERE order_ref=$1',[committed.id])).rows;
   assert.equal(before.length,failedState==='order_created'?0:1);
   await delay(Math.max(0,interrupted.reviewExpires-Date.now())+100);
   await assert.rejects(expireUncommittedDineInCheckoutLab(config,expiryHost,boundIntent.intentId),denied('DINE_IN_PENDING_RECONCILIATION_REQUIRED'));
   const recovered=await Promise.all([cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,boundIntent.intentId),cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,boundIntent.intentId)]);
   assert.equal(recovered.filter(x=>!x.replayed).length,1);
   assert.ok(recovered.every(x=>x.orderId===committed.id&&x.inventoryRestored&&!x.paymentConfirmed));
   const after=(await paymentsPool.query<{id:string;state:string;provider_ref:string|null}>('SELECT id,state,provider_ref FROM tala_payments_v2.payments WHERE order_ref=$1',[committed.id])).rows;
   assert.equal(after.length,1);
   assert.equal(after[0]?.state,'canceled');
   assert.equal(after[0]?.provider_ref,null);
   if(before.length)assert.equal(after[0]?.id,before[0]?.id);
   assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);
   assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,20);
   assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.cancelled'",[committed.id])).rows[0]?.n,1);
  }

  // Hosted preflight only: existing session and catalog, no Stripe network request.
  const hostedQuote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart});
  const hostedReview={...reviewed,idempotencyKey:uid(),reviewDigest:hostedQuote.reviewDigest,expectedTotalMinor:hostedQuote.quote.totalMinor,reviewExpires:Date.now()+12000,hosted:true as const};
  const hostedIntent=await bindDineInCheckoutIntentLab(config,hostedReview);
  const {hosted:omittedHosted,...ordinaryReview}=hostedReview;
  assert.equal(omittedHosted,true);
  await assert.rejects(prepareDineInPendingCheckoutLab(config,ordinaryReview),denied('DINE_IN_INTENT_BINDING_REQUIRED'));
  const hosted=await prepareDineInPendingCheckoutLab(config,hostedReview);
  assert.equal(hosted.intentId,hostedIntent.intentId);
  assert.equal(hosted.methodReserved,true);
  assert.equal(hosted.providerIssued,false);
  const longHold=await inspectM6StockHold(restaurantsPool,hosted.intentId);
  assert.ok(longHold&&Date.parse(longHold.expiresAt)-Date.now()>2300000);
  const planConfig={...config,returnOrigin:'https://checkout.example.test'};
  const planInput={sessionToken:foreign.session,orderId:hosted.orderId,paymentId:hosted.paymentId,fulfillment:'dine_in' as const};
  const plan=await prepareOwnedCheckoutPlanLab(planConfig,planInput);
  assert.equal(plan.snapshot.quote.fulfillment,'dine_in');
  assert.equal(plan.snapshot.totalMinor,'37450');
  assert.equal(new URLSearchParams(plan.request.body).get('line_items[0][price_data][unit_amount]'),'37450');
  assert.equal(plan.executable,false);
  const priorWindowFlag=process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL;
  delete process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL;
  try{
   await assert.rejects(persistOwnedHostedWindowLab(planConfig,planInput),/DINE_IN_HOSTED_WINDOW_PERSISTENCE_DISABLED/);
   process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY';
   const windows=await Promise.all([persistOwnedHostedWindowLab(planConfig,planInput),persistOwnedHostedWindowLab(planConfig,planInput)]);
   assert.deepEqual(windows[0],windows[1]);
   assert.equal(windows[0].providerSessionCreated,false);
   assert.equal(windows[0].executable,false);
   assert.equal(Date.parse(windows[0].expiresAt),Math.floor(Date.parse(longHold!.expiresAt)/1000)*1000-300000);
   await assert.rejects(persistOwnedHostedWindowLab({...planConfig,returnOrigin:'https://other.example.test'},planInput),/M13_HOSTED_WINDOW_CONFLICT/);
   assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[hosted.intentId])).rows[0]?.n,1);
   assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[hosted.intentId])).rows[0]?.n,0);
  }finally{if(priorWindowFlag===undefined)delete process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL;else process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL=priorWindowFlag;}

  await delay(Math.max(0,hostedReview.reviewExpires-Date.now())+100);
  await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,hosted.intentId),denied('DINE_IN_HOSTED_TERMINAL_EVIDENCE_REQUIRED'));
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,10);
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,10);
  // Reuse the existing hosted order for the simulated terminal evidence test.
  // Simulate an accepted POST whose response was lost: durable claim, no local session.
  const remoteOrder=hosted;
  const window=(await integrationPool.query<{expires_at:Date}>('SELECT expires_at FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=$1',[hosted.intentId])).rows[0]!;
  const sessionId='cs_test_Tala'+randomBytes(12).toString('hex');
  const base={object:'checkout.session',id:sessionId,livemode:false,mode:'payment',currency:'mxn',amount_total:37450,client_reference_id:remoteOrder.orderId,metadata:{order_id:remoteOrder.orderId,m8_payment_id:remoteOrder.paymentId},expires_at:Math.floor(window.expires_at.getTime()/1000),payment_status:'unpaid'};
  let remoteExpired=false,ambiguous=false;
  const transport:typeof fetch=async()=>Response.json({...base,status:remoteExpired?'expired':'open',payment_intent:ambiguous?'pi_TestAmbiguous123':null});
  const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport});
  const secret='whsec_'+randomBytes(32).toString('hex');
  const raw=Buffer.from(JSON.stringify({id:'evt_Tala'+randomBytes(12).toString('hex'),livemode:false,type:'checkout.session.expired',data:{object:{...base,status:'expired',payment_intent:null}}}));
  const stamp=Math.floor(Date.now()/1000);
  const signature='t='+stamp+',v1='+createHmac('sha256',secret).update(stamp+'.').update(raw).digest('hex');
  const expiry={intentId:remoteOrder.intentId,secret,sessionEvent:{raw,signature},fulfillment:'dine_in' as const};
  const host={authenticated:true,canReconcileHostedTest:true};
  await assert.rejects(reconcileHostedExpiredLab(config,client,host,expiry),/SESSION_NOT_BOUND/);
  await integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[remoteOrder.intentId]);
  await assert.rejects(reconcileHostedExpiredLab(config,client,host,{...expiry,sessionEvent:{raw,signature:'invalid'}}));
  await assert.rejects(reconcileHostedExpiredLab(config,client,host,expiry),/EXPIRY_UNPROVEN/);
  remoteExpired=true;ambiguous=true;
  await assert.rejects(reconcileHostedExpiredLab(config,client,host,expiry),/EXPIRY_UNPROVEN/);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,10);
  await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,remoteOrder.intentId),denied('DINE_IN_PENDING_RECONCILIATION_REQUIRED'));
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[remoteOrder.intentId])).rows[0]?.n,0);
  ambiguous=false;
  const reconciled=await reconcileHostedExpiredLab(config,client,host,expiry);
  assert.equal((await integrationPool.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[remoteOrder.intentId])).rows[0]?.session_id,sessionId);
  assert.equal(reconciled.replayed,false);
  assert.equal(reconciled.inventoryRestored,true);
  assert.equal((await reconcileHostedExpiredLab(config,client,host,expiry)).replayed,true);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,20);
  assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[remoteOrder.paymentId])).rows[0]?.state,'canceled');
  assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[remoteOrder.intentId])).rows[0]?.state,'expired');

  // Separate nonissuance branch uses the same catalog, table and identity.
  // It must be mutually exclusive with provider issuance at the DB boundary.
  const localQuote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart});
  const localReview={...hostedReview,idempotencyKey:uid(),reviewDigest:localQuote.reviewDigest,expectedTotalMinor:localQuote.quote.totalMinor,reviewExpires:Date.now()+6000};
  await bindDineInCheckoutIntentLab(config,localReview);
  const localOrder=await prepareDineInPendingCheckoutLab(config,localReview);
  await persistOwnedHostedWindowLab(planConfig,{...planInput,orderId:localOrder.orderId,paymentId:localOrder.paymentId});
  process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY';
  await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,localOrder.intentId),denied('DINE_IN_REVIEW_STILL_ACTIVE'));
  await delay(Math.max(0,localReview.reviewExpires-Date.now())+100);
  const interruptedEvidence=new Proxy(paymentsPool,{get(target,key){
   if(key==='connect')return async()=>{
    const connection=await target.connect();
    return new Proxy(connection,{get(client,member){
     if(member==='query')return async(sql:string,args?:unknown[])=>{
      if(sql.startsWith('INSERT INTO tala_payments_v2.hosted_test_nonissuance'))throw Error('INJECTED_NONISSUANCE_M8_FAILURE');
      return client.query(sql,args);
     };
     const value=Reflect.get(client,member,client);return typeof value==='function'?value.bind(client):value;
    }});
   };
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab({...config,paymentsPool:interruptedEvidence},expiryHost,localOrder.intentId),/INJECTED_NONISSUANCE_M8_FAILURE/);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_hosted_nonissuance WHERE intent_id=$1',[localOrder.intentId])).rows[0]?.n,1);
  assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[localOrder.paymentId])).rows[0]?.state,'pending');
  await assert.rejects(integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[localOrder.intentId]),/DINE_IN_NONISSUANCE_CONFLICT/);
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,10);
  const localCancelled=await Promise.all([cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,localOrder.intentId),cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,localOrder.intentId)]);
  assert.equal(localCancelled.filter(x=>!x.replayed).length,1);
  assert.ok(localCancelled.every(x=>x.inventoryRestored&&!x.paymentConfirmed));
  await assert.rejects(integrationPool.query('INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1)',[localOrder.intentId]),/DINE_IN_NONISSUANCE_CONFLICT/);
  const fence=(await integrationPool.query<{order_id:string;payment_id:string}>('SELECT order_id,payment_id FROM tala_integration_v2.dine_in_hosted_nonissuance WHERE intent_id=$1',[localOrder.intentId])).rows[0];
  assert.deepEqual(fence,{order_id:localOrder.orderId,payment_id:localOrder.paymentId});
  const proofLocal=(await paymentsPool.query<{intent_id:string;order_id:string}>('SELECT intent_id,order_id FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[localOrder.paymentId])).rows[0];
  assert.deepEqual(proofLocal,{intent_id:localOrder.intentId,order_id:localOrder.orderId});
  assert.equal((await paymentsPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1',[localOrder.paymentId])).rows[0]?.n,0);
  assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[localOrder.paymentId])).rows[0]?.state,'canceled');
  assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]?.stock,20);
  assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,20);
  await assert.rejects(integrationPool.query('INSERT INTO tala_integration_v2.dine_in_hosted_nonissuance(intent_id,order_id,payment_id) VALUES($1,$2,$3)',[remoteOrder.intentId,remoteOrder.orderId,remoteOrder.paymentId]),/DINE_IN_NONISSUANCE_CONFLICT/);

  // Signed paid branch, using the same established visit and catalog.
  // This fixture exercises the shared executor through a mocked Stripe transport.
  const paidQuote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart});
  const paidReview={...hostedReview,idempotencyKey:uid(),reviewDigest:paidQuote.reviewDigest,expectedTotalMinor:paidQuote.quote.totalMinor,reviewExpires:Date.now()+30000};
  await bindDineInCheckoutIntentLab(config,paidReview);
  const paidOrder=await prepareDineInPendingCheckoutLab(config,paidReview);
  const paidWindow=await persistOwnedHostedWindowLab(planConfig,{...planInput,orderId:paidOrder.orderId,paymentId:paidOrder.paymentId});
  const paidSession='cs_test_Tala'+randomBytes(12).toString('hex'),paidPI='pi_Tala'+randomBytes(12).toString('hex');
  const paidMeta={order_id:paidOrder.orderId,m8_payment_id:paidOrder.paymentId};
  const paidBase={...base,id:paidSession,client_reference_id:paidOrder.orderId,metadata:paidMeta,expires_at:Math.floor(Date.parse(paidWindow.expiresAt)/1000)};
  const signProviderEvent=(type:string,obj:unknown)=>{
   const bytes=Buffer.from(JSON.stringify({id:'evt_Tala'+randomBytes(12).toString('hex'),livemode:false,type,data:{object:obj}})),ts=Math.floor(Date.now()/1000);
   return {raw:bytes,signature:'t='+ts+',v1='+createHmac('sha256',secret).update(ts+'.').update(bytes).digest('hex')};
  };
  const paidInput={intentId:paidOrder.intentId,secret,fulfillment:'dine_in' as const,
   sessionEvent:signProviderEvent('checkout.session.completed',{...paidBase,status:'complete',payment_status:'paid',payment_intent:paidPI}),
   intentEvent:signProviderEvent('payment_intent.succeeded',{object:'payment_intent',id:paidPI,livemode:false,status:'succeeded',amount:37450,amount_received:37450,currency:'mxn',metadata:paidMeta})};
  let providerPaid=false;
  let posts=0,gets=0,loseResponse=true,firstBody:string|undefined;
  let checkoutUrl='https://checkout.stripe.com/c/pay/'+paidSession;
  const paidClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,options)=>{
   if(options?.method==='POST'){
    posts++;
    assert.equal(String(url),'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+paidOrder.paymentId);
    const body=String(options.body);
    if(firstBody===undefined)firstBody=body;else assert.equal(body,firstBody);
    if(loseResponse){loseResponse=false;throw Error('simulated response loss');}
    return Response.json({...paidBase,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/c/pay/'+paidSession});
   }
   gets++;assert.equal(String(url),'https://api.stripe.com/v1/checkout/sessions/'+paidSession);
   return Response.json({...paidBase,status:providerPaid?'complete':'open',payment_status:providerPaid?'paid':'unpaid',payment_intent:providerPaid?paidPI:null,url:providerPaid?null:checkoutUrl});
  }});
  const executeHost={authenticated:true,canCreateHostedTest:true},executeInput={sessionToken:foreign.session,orderId:paidOrder.orderId,paymentId:paidOrder.paymentId};
  await assert.rejects(createDineInHostedSessionLab(planConfig,paidClient,{authenticated:true},executeInput),/HOST_DENIED/);
  await assert.rejects(createDineInHostedSessionLab(planConfig,paidClient,executeHost,executeInput),/NETWORK_UNCERTAIN/);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=$1',[paidOrder.intentId])).rows[0]?.n,1);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[paidOrder.intentId])).rows[0]?.n,0);
  const issued=await createDineInHostedSessionLab(planConfig,paidClient,executeHost,executeInput);
  assert.equal(issued.sessionId,paidSession);assert.equal(issued.paymentConfirmed,false);assert.equal(posts,2);
  assert.equal((await createDineInHostedSessionLab(planConfig,paidClient,executeHost,executeInput)).replayed,true);
  assert.equal(posts,2);assert.equal(gets,1);
  // Host-only private Telegram link handoff; never creates another session.
  const customerBotToken=(Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000)+':'+randomBytes(32).toString('base64url');
  const customerSubject=123456789;
  const telegramConfig={...planConfig,botToken:customerBotToken,allowed:new Set([String(customerSubject)]),subjectKey:randomBytes(32)};
  const proofData={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:customerSubject})};
  const proofHash=createHmac('sha256',createHmac('sha256','WebAppData').update(customerBotToken).digest()).update('auth_date='+proofData.auth_date+'\nuser='+proofData.user).digest('hex');
  const linkInput={...executeInput,initData:new URLSearchParams({...proofData,hash:proofHash}).toString()};
  const linkHost={authenticated:true,canReadHostedTestLink:true};
  await assert.rejects(readTelegramDineInHostedLinkLab(telegramConfig,paidClient,linkHost,linkInput),/LINK_DISABLED/);
  process.env.TALA_DINE_IN_HOSTED_LINK_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_HOSTED_LINK_ONLY';
  await assert.rejects(readTelegramDineInHostedLinkLab(telegramConfig,paidClient,linkHost,linkInput),/IDENTITY_LINK_DENIED/);
  await linkTelegramCustomerLab(telegramConfig,linkInput);
  await assert.rejects(readTelegramDineInHostedLinkLab(telegramConfig,paidClient,{authenticated:true},linkInput),/LINK_DISABLED/);
  checkoutUrl='https://example.test/c/pay/'+paidSession;
  await assert.rejects(readTelegramDineInHostedLinkLab(telegramConfig,paidClient,linkHost,linkInput),/RESPONSE_INVALID/);
  checkoutUrl='https://checkout.stripe.com/c/pay/'+paidSession;
  const linkResult=await readTelegramDineInHostedLinkLab(telegramConfig,paidClient,linkHost,linkInput);
  assert.equal(linkResult.url,checkoutUrl);assert.equal(linkResult.paymentConfirmed,false);assert.equal(posts,2);
  await revokeTelegramCustomerLab(telegramConfig,linkInput);
  await assert.rejects(readTelegramDineInHostedLinkLab(telegramConfig,paidClient,linkHost,linkInput),/IDENTITY_LINK_DENIED/);
  assert.equal((await ordersPool.query<{status:string}>('SELECT status FROM tala_core_v2.orders WHERE id=$1',[paidOrder.orderId])).rows[0]?.status,'awaiting_payment');
  const kitchenInput={...scope,sessionToken:owner.session};
  await assert.rejects(merchant.listDineInKitchenOrders(kitchenInput),denied('DINE_IN_KITCHEN_DISABLED'));
  process.env.TALA_DINE_IN_KITCHEN_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_KITCHEN_ONLY';
  await assert.rejects(merchant.listDineInKitchenOrders({...kitchenInput,sessionToken:foreign.session}),denied('M11_MERCHANT_SESSION_REQUIRED'));
  await assert.rejects(merchant.listDineInKitchenOrders({...kitchenInput,branchId:uid()}),denied('M11_MERCHANT_BRANCH_NOT_LINKED'));
  assert.ok(!(await merchant.listDineInKitchenOrders(kitchenInput)).orders.some(x=>x.orderId===paidOrder.orderId));
  const unpaidVersion=(await ordersPool.query<{version:string}>('SELECT version::text FROM tala_core_v2.orders WHERE id=$1',[paidOrder.orderId])).rows[0]!.version;
  await assert.rejects(merchant.advanceDineInKitchenOrder({...kitchenInput,orderId:paidOrder.orderId,tableId:table.tableId,sessionId:service.sessionId,operationId:uid(),expectedVersion:unpaidVersion,target:'confirmed'}),denied('M11_MERCHANT_PAYMENT_NOT_VERIFIED'));
  await assert.rejects(reconcileHostedPaidLab(config,paidClient,host,{...paidInput,intentEvent:{...paidInput.intentEvent,signature:'invalid'}}));
  await assert.rejects(reconcileHostedPaidLab(config,paidClient,host,paidInput),/REMOTE_PROOF_REQUIRED/);
  providerPaid=true;
  const failedConfirmation=new Proxy(restaurantsPool,{get(target,key){
   if(key==='connect')return async()=>{
    const connection=await target.connect();
    return new Proxy(connection,{get(client,member){
     if(member==='query')return async(sql:string,args?:unknown[])=>{
      if(sql.includes("UPDATE tala_restaurants_v2.order_stock_holds SET state='confirmed'"))throw Error('INJECTED_M6_CONFIRM_FAILURE');
      return client.query(sql,args);
     };
     const value=Reflect.get(client,member,client);return typeof value==='function'?value.bind(client):value;
    }});
   };
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  await assert.rejects(reconcileHostedPaidLab({...config,restaurantsPool:failedConfirmation},paidClient,host,paidInput),/INJECTED_M6_CONFIRM_FAILURE/);
  assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[paidOrder.paymentId])).rows[0]?.state,'succeeded');
  assert.equal((await ordersPool.query<{status:string}>('SELECT status FROM tala_core_v2.orders WHERE id=$1',[paidOrder.orderId])).rows[0]?.status,'awaiting_payment');
  assert.equal((await inspectM6StockHold(restaurantsPool,paidOrder.intentId))?.state,'reserved');
  const received=await reconcileStripeTestLabDineIn(config,{authenticated:true,canReconcileStripeTest:true},paidOrder.intentId);
  assert.equal(received.status,'received');
  const kitchen=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(x=>x.orderId===paidOrder.orderId);
  assert.ok(kitchen);assert.equal(kitchen.status,'received');assert.equal(kitchen.tableId,table.tableId);assert.equal(kitchen.sessionId,service.sessionId);assert.equal(kitchen.lines.reduce((n,l)=>n+l.quantity,0),10);assert.equal(Object.hasOwn(kitchen,'buyerId'),false);
  const replay=await reconcileHostedPaidLab(config,paidClient,host,paidInput);
  assert.equal(replay.status,'received');
  assert.ok('replayed' in replay&&replay.replayed);
  assert.equal((await inspectM6StockHold(restaurantsPool,paidOrder.intentId))?.state,'confirmed');
  assert.equal((await ordersPool.query<{payment_status:string}>('SELECT payment_status FROM tala_core_v2.orders WHERE id=$1',[paidOrder.orderId])).rows[0]?.payment_status,'paid');
  assert.equal((await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1'",[paidOrder.paymentId])).rows[0]?.n,1);
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.payment.verified.test'",[paidOrder.orderId])).rows[0]?.n,1);
  assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[paidOrder.intentId])).rows[0]?.state,'verified');

  // Distinct late-paid scenario: only POST accepted, response lost.
  // Expired review must not prevent terminal recovery.
  const lateCart={...cart,lines:cart.lines.map(line=>({...line,quantity:1}))};
  const lateQuote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart:lateCart});
  const lateReview={...hostedReview,cart:lateCart,idempotencyKey:uid(),reviewDigest:lateQuote.reviewDigest,expectedTotalMinor:lateQuote.quote.totalMinor,reviewExpires:Date.now()+6000};
  await bindDineInCheckoutIntentLab(config,lateReview);
  const lateOrder=await prepareDineInPendingCheckoutLab(config,lateReview);
  const lateWindow=await persistOwnedHostedWindowLab(planConfig,{...planInput,orderId:lateOrder.orderId,paymentId:lateOrder.paymentId});
  const lateSession='cs_test_Tala'+randomBytes(12).toString('hex'),latePI='pi_Tala'+randomBytes(12).toString('hex');
  const lateMeta={order_id:lateOrder.orderId,m8_payment_id:lateOrder.paymentId};
  const lateTotal=Number(lateQuote.quote.totalMinor);
  const lateBase={...base,id:lateSession,client_reference_id:lateOrder.orderId,metadata:lateMeta,amount_total:lateTotal,expires_at:Math.floor(Date.parse(lateWindow.expiresAt)/1000),status:'complete',payment_status:'paid',payment_intent:latePI};
  let latePosts=0,lateGets=0,wrongRemote=true;
  const lateClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,options)=>{
   if(options?.method==='POST'){
    latePosts++;assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+lateOrder.paymentId);
    throw Error('simulated accepted POST response loss');
   }
   lateGets++;assert.equal(String(url),'https://api.stripe.com/v1/checkout/sessions/'+lateSession);
   return Response.json({...lateBase,amount_total:wrongRemote?lateTotal+1:lateTotal});
  }});
  await assert.rejects(createDineInHostedSessionLab(planConfig,lateClient,executeHost,{sessionToken:foreign.session,orderId:lateOrder.orderId,paymentId:lateOrder.paymentId}),/NETWORK_UNCERTAIN/);
  await delay(Math.max(0,lateReview.reviewExpires-Date.now())+100);
  await assert.rejects(listDineInHostedRecoveryLab(integrationPool,{authenticated:true}),/RECOVERY_DISABLED/);
  await assert.rejects(listDineInHostedRecoveryLab(integrationPool,host,{limit:101}),/RECOVERY_LIMIT/);
  const unresolved=await listDineInHostedRecoveryLab(integrationPool,host);
  const candidate=unresolved.items.find(x=>x.intentId===lateOrder.intentId);
  assert.deepEqual(candidate,{intentId:lateOrder.intentId,sessionId:null,reviewExpired:true,windowExpired:false,action:'await_signed_session_evidence',paymentConfirmed:false});
  const lateInput={intentId:lateOrder.intentId,secret,fulfillment:'dine_in' as const,
   sessionEvent:signProviderEvent('checkout.session.completed',lateBase),
   intentEvent:signProviderEvent('payment_intent.succeeded',{object:'payment_intent',id:latePI,livemode:false,status:'succeeded',amount:lateTotal,amount_received:lateTotal,currency:'mxn',metadata:lateMeta})};
  await assert.rejects(reconcileHostedPaidLab(config,lateClient,host,lateInput),/RESPONSE_INVALID/);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[lateOrder.intentId])).rows[0]?.n,0);
  assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[lateOrder.paymentId])).rows[0]?.state,'pending');
  const workerOptions={config,client:lateClient,host,webhookSecret:secret,readEvidence:async()=>null};
  await assert.rejects(tickDineInHostedRecoveryLab(workerOptions),/RECOVERY_WORKER_DISABLED/);
  process.env.TALA_DINE_IN_HOSTED_RECOVERY_WORKER_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECOVERY_ONLY';
  const waiting=await tickDineInHostedRecoveryLab(workerOptions);
  assert.equal(waiting.reconciled,0);assert.ok(waiting.waiting>=1);
  assert.equal(lateGets,1);
  const stopped=new AbortController();stopped.abort();
  assert.equal((await tickDineInHostedRecoveryLab({...workerOptions,signal:stopped.signal})).scanned,0);
  wrongRemote=false;
  const recovered=await tickDineInHostedRecoveryLab({...workerOptions,readEvidence:async item=>item.intentId===lateOrder.intentId?{kind:'paid' as const,sessionEvent:lateInput.sessionEvent,intentEvent:lateInput.intentEvent}:null});
  assert.equal(recovered.reconciled,1);assert.equal(recovered.failed,0);
  assert.equal((await ordersPool.query<{status:string}>('SELECT status FROM tala_core_v2.orders WHERE id=$1',[lateOrder.orderId])).rows[0]?.status,'received');
  const lateReplay=await reconcileHostedPaidLab(config,lateClient,host,lateInput);
  assert.ok('replayed' in lateReplay&&lateReplay.replayed);
  assert.equal(latePosts,1);assert.equal(lateGets,3);
  assert.ok(!(await listDineInHostedRecoveryLab(integrationPool,host)).items.some(x=>x.intentId===lateOrder.intentId));
  assert.equal((await integrationPool.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[lateOrder.intentId])).rows[0]?.session_id,lateSession);
  assert.equal((await inspectM6StockHold(restaurantsPool,lateOrder.intentId))?.state,'confirmed');
  assert.equal((await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 AND fact_type='FundsConfirmed.v1'",[lateOrder.paymentId])).rows[0]?.n,1);
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.payment.verified.test'",[lateOrder.orderId])).rows[0]?.n,1);
  assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[lateOrder.intentId])).rows[0]?.state,'verified');

  // Reuse the original paid order; all staff transitions share the M1 outbox.
  const command={...kitchenInput,orderId:paidOrder.orderId,tableId:table.tableId,sessionId:service.sessionId,expectedVersion:kitchen.version,operationId:uid(),target:'confirmed' as const};
  await assert.rejects(merchant.advanceKitchenOrder(command),denied('M11_MERCHANT_DINE_IN_SCOPE_REQUIRED'));
  await assert.rejects(merchant.advanceDineInKitchenOrder({...command,sessionId:uid()}),denied('DINE_IN_KITCHEN_VISIT_UNAVAILABLE'));
  await assert.rejects(merchant.advanceDineInKitchenOrder({...command,sessionToken:foreign.session}),denied('M11_MERCHANT_SESSION_REQUIRED'));
  await assert.rejects(merchant.advanceDineInKitchenOrder({...command,target:'delivered'}),denied('M11_MERCHANT_TRANSITION_FORBIDDEN'));
  const confirmed=await Promise.all([merchant.advanceDineInKitchenOrder(command),merchant.advanceDineInKitchenOrder(command)]);
  assert.equal(confirmed.filter(x=>!x.replayed).length,1);assert.ok(confirmed.every(x=>x.status==='confirmed'));
  await assert.rejects(merchant.advanceDineInKitchenOrder({...command,operationId:uid(),target:'preparing'}),denied('M11_MERCHANT_ORDER_VERSION_CONFLICT'));
  const preparing=await merchant.advanceDineInKitchenOrder({...command,operationId:uid(),expectedVersion:confirmed[0]!.version,target:'preparing'});
  const ready=await merchant.advanceDineInKitchenOrder({...command,operationId:uid(),expectedVersion:preparing.version,target:'ready'});
  const servedCommand={...command,operationId:uid(),expectedVersion:ready.version,target:'delivered' as const};
  const served=await merchant.advanceDineInKitchenOrder(servedCommand);
  assert.equal(served.status,'delivered');
  assert.equal((await merchant.advanceDineInKitchenOrder(servedCommand)).replayed,true);
  assert.ok(!(await merchant.listDineInKitchenOrders(kitchenInput)).orders.some(x=>x.orderId===paidOrder.orderId));
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.status.changed'",[paidOrder.orderId])).rows[0]?.n,4);
  assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.order_events WHERE order_id=$1 AND new_status='delivered' AND data->>'serviceProof'='staff_confirmed_at_table'",[paidOrder.orderId])).rows[0]?.n,1);

  await assert.rejects(tables.closeSession(owner.session,closeInput),denied('DINE_IN_CLOSE_PENDING_ORDER'));
  const remaining=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(x=>x.orderId===lateOrder.orderId);
  assert.ok(remaining);
  let remainingVersion=remaining.version;
  for(const target of ['confirmed','preparing','ready','delivered'] as const){
   const next=await merchant.advanceDineInKitchenOrder({...command,orderId:lateOrder.orderId,operationId:uid(),expectedVersion:remainingVersion,target});
   remainingVersion=next.version;
  }
  await assert.rejects(tables.closeSession(foreign.session,closeInput));
  const closed=await Promise.all([tables.closeSession(owner.session,closeInput),tables.closeSession(owner.session,closeInput)]);
  assert.deepEqual(closed[0],closed[1]);assert.equal(closed[0].closed,true);
  await assert.rejects(tables.readCustomerSession(foreign.session,service.sessionId),denied('DINE_IN_SESSION_UNAVAILABLE'));
  await assert.rejects(tables.closeSession(owner.session,{...closeInput,operationId:uid()}),denied('DINE_IN_SESSION_CHANGED'));
  const nextVisit=await tables.openSession(owner.session,{...scope,tableId:table.tableId,operationId:uid()});
  assert.notEqual(nextVisit.sessionId,service.sessionId);
  await assert.rejects(group.preview(foreign.session,service.sessionId),denied('DINE_IN_SESSION_UNAVAILABLE'));
  await assert.rejects(tables.joinSession(foreign.session,{...join,operationId:uid()}),denied('DINE_IN_SESSION_CHANGED'));
  // New visit: two independent contributors approve the same frozen quote.
  await tables.joinSession(foreign.session,{...join,confirmedSessionId:nextVisit.sessionId,operationId:uid()});
  await tables.joinSession(guest.session,{...join,confirmedSessionId:nextVisit.sessionId,operationId:uid()});
  await group.replaceOwn(foreign.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:0,lines:[oneLine]});
  await group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:0,lines:[oneLine]});
  const currentDraft=await group.preview(foreign.session,nextVisit.sessionId);
  const freeze={sessionId:nextVisit.sessionId,operationId:uid(),mode:'group' as const,expectedDraftDigest:currentDraft.draftDigest};
  await assert.rejects(group.freezeReview(foreign.session,freeze),denied('DINE_IN_GROUP_REVIEW_DISABLED'));
  process.env.TALA_DINE_IN_GROUP_REVIEW_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_GROUP_REVIEW_ONLY';
  await assert.rejects(group.freezeReview(foreign.session,{...freeze,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_GROUP_REVIEW_CHANGED'));
  const frozen=await Promise.all([group.freezeReview(foreign.session,freeze),group.freezeReview(foreign.session,freeze)]);
  assert.equal(frozen.filter(x=>!x.replayed).length,1);
  assert.equal(frozen[0].requiredApprovals,2);assert.equal(frozen[0].approvedCount,1);assert.equal(frozen[0].reviewComplete,false);
  await assert.rejects(group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:1,lines:[]}),denied('DINE_IN_GROUP_REVIEW_FROZEN'));
  await assert.rejects(group.freezeReview(guest.session,{...freeze,operationId:uid()}),denied('DINE_IN_GROUP_REVIEW_FROZEN'));
  const groupBuy={m4SessionToken:foreign.session,sessionId:nextVisit.sessionId,reviewId:frozen[0].reviewId,confirmed:true as const};
  await assert.rejects(bindReviewedGroupCheckoutLab(config,groupBuy),denied('DINE_IN_GROUP_CHECKOUT_DISABLED'));
  process.env.TALA_DINE_IN_GROUP_CHECKOUT_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_GROUP_CHECKOUT_ONLY';
  await assert.rejects(bindReviewedGroupCheckoutLab(config,{...groupBuy,m4SessionToken:guest.session}),denied('DINE_IN_GROUP_REVIEW_UNAVAILABLE'));
  await assert.rejects(bindReviewedGroupCheckoutLab(config,groupBuy),denied('DINE_IN_GROUP_APPROVALS_REQUIRED'));
  const guestReview=await group.readReview(guest.session,nextVisit.sessionId,frozen[0].reviewId);
  assert.equal(guestReview.isPayer,false);assert.equal(guestReview.ownApproved,false);
  const approval={sessionId:nextVisit.sessionId,reviewId:frozen[0].reviewId,expectedDraftDigest:frozen[0].draftDigest};
  await assert.rejects(group.approveReview(guest.session,{...approval,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_GROUP_REVIEW_CHANGED'));
  const approved=await Promise.all([group.approveReview(guest.session,approval),group.approveReview(guest.session,approval)]);
  assert.ok(approved.every(x=>x.reviewComplete&&x.approvedCount===2&&!x.checkoutAuthorized&&!x.stockReserved&&!x.paymentConfirmed));
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_group_review_approvals WHERE review_id=$1',[approval.reviewId])).rows[0]?.n,2);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_checkout_bindings WHERE session_id=$1',[nextVisit.sessionId])).rows[0]?.n,0);
  // Consume exactly once; bind, then reuse the established M1/M6/M8 path.
  const groupBound=await Promise.all([bindReviewedGroupCheckoutLab(config,groupBuy),bindReviewedGroupCheckoutLab(config,groupBuy)]);
  assert.equal(groupBound[0].intentId,groupBound[1].intentId);
  assert.equal(groupBound[0].paymentCreated,false);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_group_checkout_claims WHERE review_id=$1',[groupBuy.reviewId])).rows[0]?.n,1);
  assert.equal((await group.preview(foreign.session,nextVisit.sessionId)).quote,null);
  assert.equal((await group.preview(guest.session,nextVisit.sessionId)).ownLines.length,0);
  await assert.rejects(group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:2,lines:[oneLine]}),denied('DINE_IN_GROUP_CHECKOUT_PENDING'));
  await assert.rejects(group.readReview(guest.session,nextVisit.sessionId,approval.reviewId),denied('DINE_IN_GROUP_REVIEW_UNAVAILABLE'));
  const groupPending=await Promise.all(groupBound.map(b=>prepareDineInPendingCheckoutLab(config,{...b.plan,m4SessionToken:foreign.session})));
  assert.equal(groupPending[0]!.orderId,groupPending[1]!.orderId);
  assert.equal(groupPending[0]!.paymentId,groupPending[1]!.paymentId);
  assert.equal(groupPending[0]!.paymentConfirmed,false);
  assert.equal(groupPending[0]!.providerIssued,false);
  const recoveryInput={m4SessionToken:foreign.session,sessionId:nextVisit.sessionId,reviewId:groupBuy.reviewId};
  const recoveredPlan=await readBoundGroupCheckoutLab(config,recoveryInput);
  assert.deepEqual(recoveredPlan.plan,groupBound[0].plan);
  assert.equal(recoveredPlan.paymentId,groupPending[0]!.paymentId);
  await assert.rejects(readBoundGroupCheckoutLab(config,{...recoveryInput,m4SessionToken:guest.session}),denied('DINE_IN_GROUP_REVIEW_UNAVAILABLE'));
  const restoreInput={sessionId:nextVisit.sessionId,reviewId:groupBuy.reviewId};
  await assert.rejects(group.restoreOwnExpired(guest.session,restoreInput,paymentsPool),denied('DINE_IN_GROUP_RESTORE_DISABLED'));
  process.env.TALA_DINE_IN_GROUP_RESTORE_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_GROUP_RESTORE_ONLY';
  await assert.rejects(group.restoreOwnExpired(guest.session,restoreInput,paymentsPool),denied('DINE_IN_GROUP_RESTORE_NOT_TERMINAL'));
  assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE dine_in_session_id=$1',[nextVisit.sessionId])).rows[0]?.n,1);
  await assert.rejects(tables.closeSession(owner.session,{...scope,tableId:table.tableId,sessionId:nextVisit.sessionId,expectedVersion:1,operationId:uid()}),denied('DINE_IN_CLOSE_PENDING_CHECKOUT'));
  // Observe the real review expiry, then use the existing canonical
  // nonissuance cancellation. No bypass of immutable timestamps or provider fences.
  await delay(Math.max(0,groupBound[0].plan.reviewExpires-Date.now())+150);
  await cancelExpiredUnissuedDineInCheckoutLab(config,expiryHost,groupBound[0].intentId);
  const terminalGroup=await readBoundGroupCheckoutLab(config,recoveryInput);
  assert.equal(terminalGroup.state,'expired');assert.equal(terminalGroup.plan,null);
  const restored=await Promise.all([group.restoreOwnExpired(guest.session,restoreInput,paymentsPool),group.restoreOwnExpired(guest.session,restoreInput,paymentsPool)]);
  assert.equal(restored.filter(x=>!x.replayed).length,1);assert.equal(restored[0]!.version,3);
  assert.equal((await group.preview(guest.session,nextVisit.sessionId)).ownLines[0]?.quantity,1);
  assert.equal((await group.preview(foreign.session,nextVisit.sessionId)).ownLines.length,0);
  await group.restoreOwnExpired(foreign.session,restoreInput,paymentsPool);
  const individualDraft=await group.preview(guest.session,nextVisit.sessionId);
  const individual=await group.freezeReview(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),mode:'individual',expectedDraftDigest:individualDraft.ownDraftDigest});
  assert.equal(individual.requiredApprovals,1);assert.equal(individual.reviewComplete,true);
  const individualBind=await bindReviewedGroupCheckoutLab(config,{m4SessionToken:guest.session,sessionId:nextVisit.sessionId,reviewId:individual.reviewId,confirmed:true});
  assert.equal((await group.preview(guest.session,nextVisit.sessionId)).ownLines.length,0);
  assert.equal((await group.preview(foreign.session,nextVisit.sessionId)).ownLines[0]?.quantity,1);
  const individualPending=await prepareDineInPendingCheckoutLab(config,{...individualBind.plan,m4SessionToken:guest.session});
  assert.notEqual(individualPending.orderId,groupPending[0]!.orderId);
  assert.equal(individualPending.paymentConfirmed,false);

  await revokeLinkedCustomerAccount(config,{authenticated:true,canRevokeIdentityLinks:true},foreign.id,'owner_request');
  await assert.rejects(tables.previewTable(foreign.session,table.qrToken),denied('M11_IDENTITY_LINK_REQUIRED'));

  await ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1,false)',[driverId]);
  const dp={m4SessionToken:courier.session,m1SessionToken:await issueSession(ordersPool,driverId)};
  await assert.rejects(driver.link(dp),denied('M11_DRIVER_NOT_APPROVED'));
  await ordersPool.query('UPDATE tala_core_v2.driver_profiles SET approved=true WHERE account_id=$1',[driverId]);
  assert.equal((await driver.link(dp)).linked,true);
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url');
  const merchantSubject=123456781,driverSubject=123456782,contactA=123456783,contactB=123456784,allowed=new Set([String(merchantSubject),String(driverSubject),String(contactA),String(contactB)]);
  const tc={...config,botToken,allowed,subjectKey:randomBytes(32)};
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed});
  const {createTelegramContactRegistrationLab}=await import(new URL('../adapters/telegram-contact-registration-lab.mjs',import.meta.url).href);
  const contactConfig={...config,botToken,allowed,phoneKey:randomBytes(32)};
  assert.throws(()=>createTelegramContactRegistrationLab(contactConfig),/TELEGRAM_CONTACT_REGISTRATION_DISABLED/);
  process.env.TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL='I_APPROVE_SYNTHETIC_NATIVE_CONTACT_REGISTRATION_ONLY';
  const enrollment=createTelegramContactRegistrationLab(contactConfig);
  const contactUpdate=(id:number,n:number,body:Record<string,unknown>)=>({update_id:n,message:{message_id:n,date:Math.floor(Date.now()/1000),from:{id,is_bot:false},chat:{id,type:'private'},...body}});
  const startA=()=>contactUpdate(contactA,10,{text:'Registrar mi cuenta'});
  await assert.rejects(enrollment.begin(startA()),/TELEGRAM_CURRENT_CONSENT_REQUIRED/);
  await state!.commit(contactA,11,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},role:'customer'});
  await state!.commit(contactB,12,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},role:'customer'});
  const requests=await Promise.all([enrollment.begin(startA()),enrollment.begin(startA())]);
  assert.equal(requests[0].requestId,requests[1].requestId);
  assert.equal(requests[0].prompt.reply_markup.keyboard[0][0].request_contact,true);
  const ownContact=contactUpdate(contactA,13,{contact:{user_id:contactA,phone_number:'+12025550123'}});
  await assert.rejects(enrollment.consume(contactUpdate(contactA,14,{contact:{user_id:contactB,phone_number:'+12025550123'}})),/TELEGRAM_CUSTOMER_CONTACT_DENIED/);
  const contactResults=await Promise.all([enrollment.consume(ownContact),enrollment.consume(ownContact)]);
  assert.equal(contactResults.filter((x:{replayed:boolean})=>!x.replayed).length,1);
  assert.equal(contactResults[0].registrationId,contactResults[1].registrationId);
  assert.equal(contactResults[0].authenticated,false);assert.equal(contactResults[0].accountCreated,false);
  const restarted=createTelegramContactRegistrationLab(contactConfig);
  assert.equal((await restarted.consume(ownContact)).replayed,true);
  await restarted.begin(contactUpdate(contactB,15,{text:'Registrar mi cuenta'}));
  await assert.rejects(restarted.consume(contactUpdate(contactB,16,{contact:{user_id:contactB,phone_number:'+12025550123'}})),/TELEGRAM_CONTACT_RECOVERY_REQUIRED/);
  await restarted.cancel(contactUpdate(contactB,17,{text:'Cancelar registro'}));
  await assert.rejects(restarted.consume(contactUpdate(contactB,18,{contact:{user_id:contactB,phone_number:'+12025550124'}})),/TELEGRAM_CONTACT_REQUEST_REQUIRED/);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.telegram_contact_bindings WHERE bot_id=$1',[botId])).rows[0]?.n,1);
  await assert.rejects(restarted.register(ownContact),/TELEGRAM_NATIVE_IDENTITY_DISABLED/);
  process.env.TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL='I_APPROVE_SYNTHETIC_TELEGRAM_NATIVE_IDENTITY_ONLY';
  const nativeA=await Promise.all([restarted.register(ownContact),restarted.register(ownContact)]);
  assert.equal(nativeA.filter((x:{replayed:boolean})=>!x.replayed).length,1);
  assert.ok(nativeA.every((x:{registered:boolean;emailVerified:boolean;smsVerified:boolean})=>x.registered&&!x.emailVerified&&!x.smsVerified));
  const aId=contactResults[0].registrationId;
  await restarted.begin(contactUpdate(contactB,20,{text:'Registrar mi cuenta'}));
  const ownB=contactUpdate(contactB,21,{contact:{user_id:contactB,phone_number:'+12025550124'}});
  await restarted.register(ownB);
  const bId=(await restarted.consume(ownB)).registrationId;
  assert.notEqual(aId,bId);
  assert.equal((await usersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_users_v2.accounts WHERE id=ANY($1::uuid[]) AND telegram_registration_id=id AND email_verified_at IS NULL AND status='active'",[[aId,bId]])).rows[0]?.n,2);
  assert.equal((await usersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_users_v2.password_credentials WHERE account_id=ANY($1::uuid[])",[[aId,bId]])).rows[0]?.n,0);
  assert.equal((await integrationPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=ANY($1::uuid[]) AND proof_method='native_telegram_projection_lab' AND NOT verified_email_match",[[aId,bId]])).rows[0]?.n,2);
  await assert.rejects(usersPool.query("UPDATE tala_users_v2.account_roles SET role='merchant' WHERE account_id=$1",[aId]),/USERS_TELEGRAM_CUSTOMER_ONLY/);
  let internalToken='';
  const nativeProfile=await restarted.withCustomer(contactUpdate(contactA,22,{text:'Mi cuenta'}),async(token:string)=>{
   internalToken=token;
   const profile=await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper});
   assert.equal(profile.id,aId);
   const visit=await tables.readCustomerSession(token,nextVisit.sessionId).catch(()=>null);
   assert.equal(visit,null);
   await tables.joinSession(token,{...join,confirmedSessionId:nextVisit.sessionId,operationId:uid()});
   assert.equal((await tables.readCustomerSession(token,nextVisit.sessionId)).sessionId,nextVisit.sessionId);
   return {id:profile.id};
  });
  assert.equal(nativeProfile.id,aId);
  await assert.rejects(readAuthenticatedProfile(usersPool,{sessionToken:internalToken,secret:pepper}),/USERS_SESSION_INVALID/);
  await restarted.withCustomer(contactUpdate(contactB,23,{text:'Mi cuenta'}),async(token:string)=>{
   assert.equal((await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper})).id,bId);
   await assert.rejects(tables.readCustomerSession(token,nextVisit.sessionId),denied('DINE_IN_SESSION_UNAVAILABLE'));
   return true;
  });
  const {createNativeIdentityChatHandler}=await import(new URL('../adapters/telegram-native-identity-runtime.mjs',import.meta.url).href);
  const chat= createNativeIdentityChatHandler(contactConfig,restarted);
  const profileReply=await chat(contactUpdate(contactA,26,{text:'Mi cuenta'}));
  assert.match(profileReply.text,/cuenta de prueba está activa/);
  assert.ok(!JSON.stringify(profileReply).includes(aId));
  assert.equal(await chat(contactUpdate(999999999,27,{text:'Mi cuenta'})),null);
  const unsupported=await chat(contactUpdate(contactB,28,{text:'Hola'}));
  assert.equal(unsupported,null);
  const realRejected=await chat(contactUpdate(contactB,29,{contact:{user_id:contactB,phone_number:'+525555555555'}}));
  assert.match(realRejected.text,/solo admite números ficticios/);
  await usersPool.query("UPDATE tala_users_v2.accounts SET status='suspended',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[bId]);
  await assert.rejects(restarted.withCustomer(contactUpdate(contactB,30,{text:'Mi cuenta'}),async()=>true),/TELEGRAM_NATIVE_ACCOUNT_DENIED/);
  await restarted.revoke(contactUpdate(contactA,19,{text:'Desvincular mi número'}));
  await restarted.revoke(contactUpdate(contactA,24,{text:'Desvincular mi número'}));
  await assert.rejects(restarted.withCustomer(contactUpdate(contactA,25,{text:'Mi cuenta'}),async()=>true),/TELEGRAM_NATIVE_CONTACT_REQUIRED/);
  assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.customer_link_revocations WHERE m4_user_id=$1',[aId])).rows[0]?.n,1);
  await assert.rejects(restarted.consume(ownContact),/TELEGRAM_CONTACT_RECOVERY_REQUIRED/);
  const signed=(id:number)=>{const d={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+d.auth_date+'\nuser='+d.user).digest('hex');return new URLSearchParams({...d,hash}).toString();};
  const tm={...scope,role:'merchant' as const,initData:signed(merchantSubject),sessionToken:mp.m1SessionToken,m4SessionToken:owner.session};
  const td={role:'driver' as const,initData:signed(driverSubject),sessionToken:dp.m1SessionToken,m4SessionToken:courier.session};
  await assert.rejects(linkTelegramIndependentOperatorLab(tc,tm),/CURRENT_CONSENT_REQUIRED/);
  await state!.commit(merchantSubject,1,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'merchant'},role:'merchant'});
  await state!.commit(driverSubject,2,{onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'driver'},role:'driver'});
  await assert.rejects(linkTelegramIndependentOperatorLab(tc,{...tm,m4SessionToken:foreign.session}));
  await assert.rejects(linkTelegramIndependentOperatorLab(tc,{...tm,sessionToken:dp.m1SessionToken}),/INDEPENDENT_OPERATOR_DENIED/);
  await assert.rejects(linkTelegramIndependentOperatorLab(tc,{...tm,branchId:uid()}),/MERCHANT_BRANCH_NOT_LINKED/);
  assert.equal((await linkTelegramIndependentOperatorLab(tc,tm)).linked,true);
  assert.equal((await linkTelegramIndependentOperatorLab(tc,td)).linked,true);
  assert.equal((await readTelegramIndependentOperatorLab(tc,tm)).mutationAuthorized,false);
  assert.equal((await readTelegramIndependentOperatorLab(tc,td)).sessionIssued,false);
  await assert.rejects(readTelegramIndependentOperatorLab(tc,{...td,initData:tm.initData}),/CURRENT_CONSENT_REQUIRED/);
  const before=await driver.readLogistics({sessionToken:courier.session});
  assert.equal(before.online,false);
  await driver.changePresence({sessionToken:courier.session,online:true,expectedVersion:before.presenceVersion,operationId:uid()});
  assert.equal((await driver.readLogistics({sessionToken:courier.session})).online,true);
  assert.deepEqual((await driver.listAssigned({sessionToken:courier.session})).orders,[]);
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_FORBIDDEN'));
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
  await driver.revoke({sessionToken:courier.session,operationId:uid()});
  await assert.rejects(readTelegramIndependentOperatorLab(tc,td),/DRIVER_LINK_REVOKED/);
  await assert.rejects(driver.readLogistics({sessionToken:courier.session}),denied('M11_DRIVER_LINK_REVOKED'));
  await merchant.revoke({sessionToken:owner.session,operationId:uid()});
  await assert.rejects(readTelegramIndependentOperatorLab(tc,tm),/IDENTITY_LINK_REVOKED/);
  await assert.rejects(merchant.resolveReadScope({...scope,sessionToken:owner.session}),denied('M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(tables.rotateQr(owner.session,{...scope,tableId:table.tableId,expectedVersion:table.version,operationId:uid()}),denied('M11_IDENTITY_LINK_REVOKED'));
 }finally{await state?.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([usersPool.end(),ordersPool.end(),restaurantsPool.end(),integrationPool.end(),paymentsPool.end()]);}
});
