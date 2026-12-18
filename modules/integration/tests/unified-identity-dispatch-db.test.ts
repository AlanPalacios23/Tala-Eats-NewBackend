import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {createTelegramDineInMenuLab} from '../adapters/telegram-dine-in-menu-lab.js';
import {linkM6VariantToM1Catalog} from '../adapters/catalog-checkout-lab.js';
import {recordCompletedDineInHeldLab} from '../adapters/completed-digital-pickup-finance-lab.js';
import {createDineInGroupCartLab,aggregateDineInGroupLines} from '../adapters/dine-in-group-cart-lab.js';
import {createDineInHostedSessionLab,readTelegramDineInHostedLinkLab} from '../adapters/telegram-hosted-session-lab.js';
import {linkTelegramCustomerLab,revokeTelegramCustomerLab} from '../adapters/telegram-identity-lab.js';
import {listDineInHostedRecoveryLab} from '../adapters/hosted-recovery-queue-lab.js';
import {tickDineInHostedRecoveryLab,tickDineInMaintenanceLab} from '../adapters/hosted-recovery-worker-lab.js';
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
import {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';
import {linkTelegramIndependentOperatorLab,readTelegramIndependentOperatorLab,runTelegramIndependentFoodOperatorLab} from '../adapters/telegram-operator-lab.js';

const urls={finance:process.env.FINANCE_CI_URL??'',users:process.env.USERS_CI_URL??'',orders:process.env.CORE_CI_URL??'',restaurants:process.env.RESTAURANTS_CI_URL??'',integration:process.env.INTEGRATION_CI_URL??'',payments:process.env.PAYMENTS_CI_URL??''};
const names={finance:'tala_finance_v2_test',users:'tala_users_v2_test',orders:'tala_core_v2_test',restaurants:'tala_restaurants_v2_test',integration:'tala_integration_v2_test',payments:'tala_payments_v2_test'};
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
test('unified M4/M1/M6/M11 identity bridge uses authorized merchant and driver accounts, revocation and guarded dispatch',{skip:!enabled,timeout:1200000},async()=>{
 const usersPool=new pg.Pool({connectionString:urls.users}),ordersPool=new pg.Pool({connectionString:urls.orders}),restaurantsPool=new pg.Pool({connectionString:urls.restaurants}),integrationPool=new pg.Pool({connectionString:urls.integration}),paymentsPool=new pg.Pool({connectionString:urls.payments});
 const financePool=new pg.Pool({connectionString:urls.finance});
 const config={usersPool,ordersPool,restaurantsPool,integrationPool,paymentsPool,financePool,usersPasswordPepper:pepper};
 const flags={TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL:'',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'',TALA_DINE_IN_MAINTENANCE_APPROVAL:'',TALA_DINE_IN_HELD_APPROVAL:'',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL:'',TALA_DINE_IN_CONFIGURED_CANCEL_APPROVAL:'',TALA_DINE_IN_CONFIGURED_PENDING_APPROVAL:'',TALA_DINE_IN_CONFIGURED_RESERVE_APPROVAL:'',TALA_DINE_IN_CONFIGURED_BIND_APPROVAL:'',TALA_DINE_IN_CONFIGURED_M1_APPROVAL:'',TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL:'',TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'',TALA_TELEGRAM_DINE_IN_MENU_APPROVAL:'',TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL:'',TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL:'',TALA_DINE_IN_GROUP_RESTORE_APPROVAL:'',TALA_DINE_IN_GROUP_CHECKOUT_APPROVAL:'',TALA_DINE_IN_GROUP_REVIEW_APPROVAL:'',TALA_DINE_IN_GROUP_CART_APPROVAL:'',TALA_DINE_IN_CLOSE_APPROVAL:'',TALA_DINE_IN_KITCHEN_APPROVAL:'',TALA_DINE_IN_HOSTED_LINK_APPROVAL:'',TALA_DINE_IN_HOSTED_RECOVERY_WORKER_APPROVAL:'',TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY',TALA_DINE_IN_NONISSUANCE_APPROVAL:'',TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_DINE_IN_HOSTED_WINDOW_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY',TALA_DINE_IN_HOSTED_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RESERVATION_ONLY',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_DINE_IN_UNISSUED_CANCEL_APPROVAL:'I_APPROVE_ISOLATED_UNISSUED_DINE_IN_CANCEL_ONLY',TALA_DINE_IN_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_UNCOMMITTED_DINE_IN_EXPIRY_ONLY',TALA_DINE_IN_PENDING_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_CHECKOUT_ONLY',TALA_DINE_IN_M1_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_PENDING_ORDER_ONLY',TALA_DINE_IN_STOCK_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_STOCK_ONLY',TALA_DINE_IN_INTENT_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_INTENT_ONLY',TALA_DINE_IN_TABLES_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_TABLES_ONLY',NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TALA_TELEGRAM_OPERATOR_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TELEGRAM_STATE_DB_URL:urls.integration};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let state:{close:()=>Promise<void>;commit:(id:number,updateId:number,session:unknown)=>Promise<boolean>}|undefined;
 try{
  const owner=await account(usersPool,'merchant'),courier=await account(usersPool,'courier'),foreign=await account(usersPool,'customer');
  const unverifiedOwnerSession=owner.session;
  const {newTotpSecret,sealTotp,totpCode}=await import('../../users/src/totp.js');
  const {requireLabOperatorMfa}=await import('../../users/src/auth.js');
  const totpSecret=randomBytes(32);
   const seedMfa=async(account:{id:string,email:string,session:string},role:'merchant'|'courier')=>{
    const secret=newTotpSecret(),sealed=sealTotp(account.id,secret,totpSecret);
    await usersPool.query("INSERT INTO tala_users_v2.user_totp(account_id,secret_iv_hex,secret_cipher_hex,secret_tag_hex,enabled_at,last_counter,failed_attempts) VALUES($1,$2,$3,$4,clock_timestamp(),-1,0)",[account.id,sealed.iv,sealed.cipher,sealed.tag]);
    let last=Math.floor(Date.now()/30000)-1;
    const existing=await loginLabUser(usersPool,{email:account.email,password,secret:pepper,totpSecret,totpCode:totpCode(secret,last)});
    account.session=existing.sessionToken;
    assert.equal((await requireLabOperatorMfa(usersPool,{sessionToken:account.session,secret:pepper,role})).userId,account.id);
    return ()=>{last=Math.max(last+1,Math.floor(Date.now()/30000)-1);return totpCode(secret,last);};
   };
  const merchantCode=await seedMfa(owner,'merchant');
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
  const secureTables=createDineInExistingIdentityService({...config,qrKey:randomBytes(32),requireAdmissionProof:true});
  const beforeAdmission=await integrationPool.query('SELECT 1 FROM tala_integration_v2.dine_in_participants WHERE session_id=$1',[service.sessionId]);
  assert.equal(beforeAdmission.rowCount,0);
  const admission=await secureTables.previewTable(foreign.session,table.qrToken);
  assert.ok(admission.admissionProof&&admission.admissionOperationId);
  await assert.rejects(secureTables.joinSession(foreign.session,join),denied('DINE_IN_ADMISSION_REQUIRED'));
  const approvedAdmission={...join,operationId:admission.admissionOperationId,admissionProof:admission.admissionProof};
  const wrong=approvedAdmission.admissionProof.slice(0,-1)+(approvedAdmission.admissionProof.endsWith('0')?'1':'0');
  await assert.rejects(secureTables.joinSession(foreign.session,{...approvedAdmission,admissionProof:wrong}),denied('DINE_IN_ADMISSION_REQUIRED'));
  await assert.rejects(secureTables.joinSession(foreign.session,{...approvedAdmission,operationId:uid()}),denied('DINE_IN_ADMISSION_REQUIRED'));
  await assert.rejects(secureTables.joinSession(foreign.session,{...approvedAdmission,admissionProof:'1000000000000.'+approvedAdmission.admissionProof.split('.')[1]}),denied('DINE_IN_ADMISSION_REQUIRED'));
  assert.equal((await integrationPool.query('SELECT 1 FROM tala_integration_v2.dine_in_participants WHERE session_id=$1',[service.sessionId])).rowCount,0);
  assert.equal((await secureTables.joinSession(foreign.session,approvedAdmission)).joined,true);
  assert.equal((await secureTables.joinSession(foreign.session,approvedAdmission)).joined,true);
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
  // Model independently authenticated deliveries older than the ingress window.
  // The ordinary webhook port must reject them; only the gated durable host
  // may replay the exact receipt time with unchanged raw bytes.
  const oldReceipt=Date.now()-360000;
  const signedAt=(event:{raw:Buffer;signature:string})=>{
   const ts=String(Math.floor(oldReceipt/1000));
   return {raw:event.raw,signature:'t='+ts+',v1='+createHmac('sha256',secret).update(ts+'.').update(event.raw).digest('hex'),receivedAt:oldReceipt};
  };
  const durableLate={...lateInput,sessionEvent:signedAt(lateInput.sessionEvent),intentEvent:signedAt(lateInput.intentEvent)};
  await assert.rejects(reconcileHostedPaidLab(config,lateClient,host,{...lateInput,sessionEvent:{raw:durableLate.sessionEvent.raw,signature:durableLate.sessionEvent.signature}}),/SIGNATURE_INVALID/);
  await assert.rejects(reconcileHostedPaidLab(config,lateClient,host,durableLate),/DURABLE_EVIDENCE_DENIED/);
  process.env.TALA_DINE_IN_DURABLE_INBOX_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY';
  const recovered=await tickDineInHostedRecoveryLab({...workerOptions,readEvidence:async item=>item.intentId===lateOrder.intentId?{kind:'paid' as const,sessionEvent:durableLate.sessionEvent,intentEvent:durableLate.intentEvent}:null});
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

  // Pagination and direct order selection cannot bypass merchant scope.
  const firstKitchenPage=await merchant.listDineInKitchenOrders({...kitchenInput,limit:1});
  assert.equal(firstKitchenPage.orders.length,1);assert.ok(firstKitchenPage.nextOrderCursor);
  const secondKitchenPage=await merchant.listDineInKitchenOrders({...kitchenInput,limit:1,afterOrderId:firstKitchenPage.nextOrderCursor!});
  assert.equal(secondKitchenPage.orders.length,1);assert.notEqual(secondKitchenPage.orders[0]!.orderId,firstKitchenPage.orders[0]!.orderId);
  assert.equal((await merchant.listDineInKitchenOrders({...kitchenInput,limit:1,orderId:secondKitchenPage.orders[0]!.orderId})).orders[0]!.orderId,secondKitchenPage.orders[0]!.orderId);
  await assert.rejects(merchant.listDineInKitchenOrders({...kitchenInput,afterOrderId:uid()}),denied('M11_MERCHANT_CURSOR_INVALID'));
  await assert.rejects(merchant.listDineInKitchenOrders({...kitchenInput,sessionToken:foreign.session,orderId:paidOrder.orderId}),denied('M11_MERCHANT_SESSION_REQUIRED'));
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
  // Reuse a different, already-paid order to certify a rejected refund.
  // The authorized merchant must explicitly review signed failure before
  // preparation resumes; neither inventory nor the successful payment changes.
  {
   const {requestFullStripeTestCancellation,reconcileFullStripeTestCancellation}=await import('../adapters/stripe-test-checkout-lab.js');
   const {createM8StripeTestClient,ingestM8StripeTestWebhook}=await import('../adapters/m8-test-boundary.js');
   const {createServer}=await import('node:http');
   const {createDineInStaffHandler}=await import(new URL('../adapters/dine-in-staff-http.mjs',import.meta.url).href);
   const prior=process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL;
   process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY';
   let handler:((req:any,res:any)=>Promise<void>)|undefined;
   const http=createServer((req,res)=>{if(handler)void handler(req,res);else{res.statusCode=503;res.end();}});
   try{
    const stock=async()=>({m1:(await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,m6:(await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]!.quantity});
    const initialStock=await stock();
    let posts=0;
    const client=await createM8StripeTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,opts)=>{
     posts++;assert.equal(String(url),'https://api.stripe.com/v1/refunds');assert.equal(opts?.method,'POST');
     const params=new URLSearchParams(String(opts?.body)),refundId=params.get('metadata[m8_refund_id]')!;
     assert.equal(params.get('payment_intent'),latePI);assert.equal(params.get('amount'),String(lateTotal));
     return Response.json({id:'re_Tala'+refundId.replace(/-/g,''),object:'refund',livemode:false,amount:lateTotal,currency:'mxn',status:'pending',payment_intent:latePI,metadata:{m8_refund_id:refundId}});
    }});
    const refundHost={authenticated:true,canRequestFullStripeTestCancellation:true,canReconcileStripeTest:true};
    const refund=await requestFullStripeTestCancellation(config,client,refundHost,lateOrder.intentId);
    await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
    const addr=http.address();assert.ok(addr&&typeof addr!=='string');const port=addr.port,origin='http://127.0.0.1:'+port;
    handler=await createDineInStaffHandler({...config,qrKey:randomBytes(32),botUsername:'SyntheticTalaBot'},port,async()=>{throw Error('UNEXPECTED_REFUND_RETRY');},null);
    const staff=(body:Record<string,unknown>)=>fetch(origin+'/mesa/personal',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({sessionToken:owner.session,...scope,...body})});
    const review={action:'refund-reviewed',orderId:lateOrder.orderId};
    assert.notEqual((await staff(review)).status,200);
    const failed=signProviderEvent('refund.failed',{id:refund.stripeRefundId,object:'refund',livemode:false,amount:lateTotal,currency:'mxn',status:'failed',payment_intent:latePI,metadata:{m8_refund_id:refund.refundId}});
    await assert.rejects(ingestM8StripeTestWebhook(paymentsPool,secret,failed.raw,'invalid'));
    assert.notEqual((await staff(review)).status,200);
    await ingestM8StripeTestWebhook(paymentsPool,secret,failed.raw,failed.signature);
    await ingestM8StripeTestWebhook(paymentsPool,secret,failed.raw,failed.signature);
    assert.notEqual((await staff({...review,sessionToken:foreign.session})).status,200);
    const queue=await staff({action:'list'});assert.equal(queue.status,200);
    const listed=(await queue.json() as {orders:{orderId:string;refund?:string}[]}).orders.find(o=>o.orderId===lateOrder.orderId);
    assert.equal(listed?.refund,'failed');
    await assert.rejects(reconcileFullStripeTestCancellation(config,refundHost,lateOrder.intentId),/FULL_REFUND_PROOF_REQUIRED/);
    const pending=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(o=>o.orderId===lateOrder.orderId);
    assert.ok(pending);
    await assert.rejects(merchant.advanceDineInKitchenOrder({...command,orderId:lateOrder.orderId,expectedVersion:pending.version,operationId:uid()}),denied('M11_MERCHANT_REFUND_IN_PROGRESS'));
    assert.equal((await staff(review)).status,200);
    assert.notEqual((await staff(review)).status,200);
    assert.equal(posts,1);
    assert.deepEqual(await stock(),initialStock);
    assert.equal((await inspectM6StockHold(restaurantsPool,lateOrder.intentId))?.state,'confirmed');
    assert.equal((await ordersPool.query<{payment_status:string}>('SELECT payment_status FROM tala_core_v2.orders WHERE id=$1',[lateOrder.orderId])).rows[0]?.payment_status,'paid');
    assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.dine_in.refund.failed.reviewed.test'",[lateOrder.orderId])).rows[0]?.n,1);
   }finally{
    if(http.listening)await new Promise<void>(resolve=>http.close(()=>resolve()));
    if(prior===undefined)delete process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL;else process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL=prior;
   }
  }
  const remaining=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(x=>x.orderId===lateOrder.orderId);
  assert.ok(remaining);
  let remainingVersion=remaining.version;
  for(const target of ['confirmed','preparing','ready','delivered'] as const){
   const next=await merchant.advanceDineInKitchenOrder({...command,orderId:lateOrder.orderId,operationId:uid(),expectedVersion:remainingVersion,target});
   remainingVersion=next.version;
  }
  // A distinct one-unit paid order exercises real M1/M6/M8/M11 compensation.
  // Preserve the two served orders above for kitchen and ledger coverage.
  const refundCart={...scope,lines:[oneLine]};
  const refundQuote=await tables.previewQuote(foreign.session,{sessionId:service.sessionId,cart:refundCart});
  const refundReview={...hostedReview,cart:refundCart,idempotencyKey:uid(),reviewDigest:refundQuote.reviewDigest,expectedTotalMinor:refundQuote.quote.totalMinor,reviewExpires:Date.now()+30000};
  const refundStock=async()=>({
   m1:(await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,
   m6:(await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]!.quantity});
  const beforeRefund=await refundStock();
  await bindDineInCheckoutIntentLab(config,refundReview);
  const refundOrder=await prepareDineInPendingCheckoutLab(config,refundReview);
  const refundInput={sessionToken:foreign.session,orderId:refundOrder.orderId,paymentId:refundOrder.paymentId,fulfillment:'dine_in' as const};
  const refundWindow=await persistOwnedHostedWindowLab(planConfig,refundInput);
  const refundSession='cs_test_Tala'+randomBytes(12).toString('hex'),refundPI='pi_Tala'+randomBytes(12).toString('hex'),refundTotal=Number(refundQuote.quote.totalMinor);
  const refundMeta={order_id:refundOrder.orderId,m8_payment_id:refundOrder.paymentId};
  const refundBase={...base,id:refundSession,client_reference_id:refundOrder.orderId,metadata:refundMeta,amount_total:refundTotal,expires_at:Math.floor(Date.parse(refundWindow.expiresAt)/1000)};
  let refundPaid=false;
  const refundCheckoutClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async()=>Response.json({...refundBase,status:refundPaid?'complete':'open',payment_status:refundPaid?'paid':'unpaid',payment_intent:refundPaid?refundPI:null,url:refundPaid?null:'https://checkout.stripe.com/c/pay/'+refundSession})});
  await createDineInHostedSessionLab(planConfig,refundCheckoutClient,executeHost,refundInput);
  refundPaid=true;
  await reconcileHostedPaidLab(config,refundCheckoutClient,host,{intentId:refundOrder.intentId,secret,fulfillment:'dine_in',
   sessionEvent:signProviderEvent('checkout.session.completed',{...refundBase,status:'complete',payment_status:'paid',payment_intent:refundPI}),
   intentEvent:signProviderEvent('payment_intent.succeeded',{object:'payment_intent',id:refundPI,livemode:false,status:'succeeded',amount:refundTotal,amount_received:refundTotal,currency:'mxn',metadata:refundMeta})});
  const {requestFullStripeTestCancellation,reconcileFullStripeTestCancellation}=await import('../adapters/stripe-test-checkout-lab.js');
  const {createM8StripeTestClient,ingestM8StripeTestWebhook}=await import('../adapters/m8-test-boundary.js');
  const {tickDineInRefundRecoveryLab}=await import('../adapters/hosted-recovery-worker-lab.js');
  let refundPosts=0;
  const refundTransport=await createM8StripeTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,opts)=>{
   refundPosts++;assert.equal(String(url),'https://api.stripe.com/v1/refunds');assert.equal(opts?.method,'POST');
   const params=new URLSearchParams(String(opts?.body)),refundId=params.get('metadata[m8_refund_id]')!;
   assert.equal(params.get('payment_intent'),refundPI);assert.equal(params.get('amount'),String(refundTotal));
   assert.equal(new Headers(opts?.headers).get('Idempotency-Key'),'m8-re-'+refundId);
   return Response.json({id:'re_Tala'+refundId.replace(/-/g,''),object:'refund',livemode:false,amount:refundTotal,currency:'mxn',status:'pending',payment_intent:refundPI,metadata:{m8_refund_id:refundId}});
  }});
  const refundHost={authenticated:true,canRequestFullStripeTestCancellation:true,canReconcileStripeTest:true};
  const previousHostedApproval=process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL;
  try{
   process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY';
   const {inspectPendingCreceRefundWalletLab}=await import('../adapters/crece-wallet-pending-refund-audit-lab.js');
   const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
   const pendingAuditScope={...scope,orderId:refundOrder.orderId,restaurantId};
   // Stop after the real M1 fence, before the first M8 refund request.
   const {reserveStripeTestRefundFence}=await import('../../../src/modules/orders/cancel.ts');
   const {m1OutboxEventUuid}=await import('../adapters/pickup-lifecycle-lab.js');
   const {createHash}=await import('node:crypto');
   const operationId=m1OutboxEventUuid(createHash('sha256').update('full-stripe-test-cancel|'+refundOrder.intentId).digest('hex'));
   await reserveStripeTestRefundFence(ordersPool,{orderId:refundOrder.orderId,buyerId,paymentId:refundOrder.paymentId,operationId,amountCents:refundTotal});
   assert.equal((await inspectPendingCreceRefundWalletLab(config,pendingAuditScope)).state,'fence_only');
   const fencedSample=await auditCreceBranchWalletLab(config,{authenticated:true,canAuditHeldFinance:true},scope);
   assert.ok(fencedSample.pendingSampleFenceOnly>=1);
   assert.equal(refundPosts,0);
   const pendingRefund=await requestFullStripeTestCancellation(config,refundTransport,refundHost,refundOrder.intentId);
   const repeatedRefund=await requestFullStripeTestCancellation(config,refundTransport,refundHost,refundOrder.intentId);
   assert.equal(repeatedRefund.refundId,pendingRefund.refundId);assert.equal(refundPosts,1);

   const waiting=await inspectPendingCreceRefundWalletLab(config,pendingAuditScope);
   assert.equal(waiting.state,'awaiting_provider');assert.equal(waiting.completeReconciliation,false);assert.equal(waiting.financialWrites,false);
   const waitingSample=await auditCreceBranchWalletLab(config,{authenticated:true,canAuditHeldFinance:true},scope);
   assert.ok(waitingSample.pendingSampleAwaitingProvider>=1);
   assert.ok(['refunds_pending','needs_review'].includes(waitingSample.state));
   await assert.rejects(inspectPendingCreceRefundWalletLab(config,{...pendingAuditScope,branchId:uid()}),/PENDING_REFUND_AUDIT_DENIED/);
   const fencedOrder=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(x=>x.orderId===refundOrder.orderId);
   assert.ok(fencedOrder);
   await assert.rejects(merchant.advanceDineInKitchenOrder({...command,orderId:refundOrder.orderId,expectedVersion:fencedOrder.version,operationId:uid()}),denied('M11_MERCHANT_REFUND_IN_PROGRESS'));
   await assert.rejects(reconcileFullStripeTestCancellation(config,refundHost,refundOrder.intentId),/FULL_REFUND_PROOF_REQUIRED/);
   assert.deepEqual(await refundStock(),{m1:beforeRefund.m1-1,m6:beforeRefund.m6-1});
   const refundEvent=signProviderEvent('refund.updated',{id:pendingRefund.stripeRefundId,object:'refund',livemode:false,amount:refundTotal,currency:'mxn',status:'succeeded',payment_intent:refundPI,metadata:{m8_refund_id:pendingRefund.refundId}});
   await assert.rejects(ingestM8StripeTestWebhook(paymentsPool,secret,refundEvent.raw,'invalid'));
   await ingestM8StripeTestWebhook(paymentsPool,secret,refundEvent.raw,refundEvent.signature);
   await ingestM8StripeTestWebhook(paymentsPool,secret,refundEvent.raw,refundEvent.signature);
   const confirmedPending=await inspectPendingCreceRefundWalletLab(config,pendingAuditScope);
   assert.equal(confirmedPending.state,'confirmed_waiting_compensation');
   const confirmedSample=await auditCreceBranchWalletLab(config,{authenticated:true,canAuditHeldFinance:true},scope);
   assert.equal(confirmedSample.state,'needs_review');assert.ok(confirmedSample.pendingSampleConfirmedWaitingCompensation>=1);
   // Interrupt only M6's release transaction, after the real M1 refund commit.
   const interruptedStock=new Proxy(restaurantsPool,{get(target,key){
    if(key==='connect')return async()=>{
     const connection=await target.connect();
     return new Proxy(connection,{get(client,member){
      if(member==='query')return async(sql:string,args?:unknown[])=>{
       if(sql.includes("UPDATE tala_restaurants_v2.order_stock_holds SET state='released'"))throw Error('INJECTED_M6_REFUND_RELEASE_FAILURE');
       return client.query(sql,args);
      };
      const value=Reflect.get(client,member,client);return typeof value==='function'?value.bind(client):value;
     }});
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
   }});
   await assert.rejects(reconcileFullStripeTestCancellation({...config,restaurantsPool:interruptedStock},refundHost,refundOrder.intentId),/INJECTED_M6_REFUND_RELEASE_FAILURE/);
   assert.deepEqual(await refundStock(),{m1:beforeRefund.m1,m6:beforeRefund.m6-1});
   assert.equal((await inspectM6StockHold(restaurantsPool,refundOrder.intentId))?.state,'confirmed');
   const {auditCompletedUnpostedRefundWalletLab}=await import('../adapters/crece-wallet-refund-audit-lab.js');
   const refundAuditScope={...scope,orderId:refundOrder.orderId,restaurantId};
   await assert.rejects(auditCompletedUnpostedRefundWalletLab(config,refundAuditScope),/REFUND_AUDIT_DENIED/);
   const incomplete=await auditCreceBranchWalletLab(config,{authenticated:true,canAuditHeldFinance:true},scope);
   assert.equal(incomplete.state,'needs_review');assert.ok(incomplete.refundSampleNeedsReview>=1);
   await assert.rejects(tables.closeSession(owner.session,{...closeInput,operationId:uid()}),denied('DINE_IN_CLOSE_PENDING_COMPENSATION'));
   const recoveredRefund=await tickDineInRefundRecoveryLab({config,client:refundCheckoutClient,host,webhookSecret:secret,readEvidence:async()=>null,limit:100});
   assert.equal(recoveredRefund.failed,0);
   assert.deepEqual(await refundStock(),beforeRefund);
   const replayRefund=await reconcileFullStripeTestCancellation(config,refundHost,refundOrder.intentId);
   assert.equal(replayRefund.paymentStatus,'refunded');assert.equal(replayRefund.m6Replayed,true);
   assert.equal((await inspectM6StockHold(restaurantsPool,refundOrder.intentId))?.state,'released');
   assert.deepEqual(await refundStock(),beforeRefund);
   const ro=(key:keyof typeof urls)=>new pg.Pool({connectionString:urls[key],options:'-c default_transaction_read_only=on',max:2});
   const readonlyAudit={ordersPool:ro('orders'),restaurantsPool:ro('restaurants'),integrationPool:ro('integration'),paymentsPool:ro('payments'),financePool:ro('finance')};
   try{
    const proof=await auditCompletedUnpostedRefundWalletLab(readonlyAudit,refundAuditScope);
    assert.equal(proof.status,'FULL_UNPOSTED_REFUND_INTERNAL_AUDIT_PASS');assert.equal(proof.source,'hosted_test');assert.equal(proof.allocation,'never_posted');assert.equal(proof.availableMinor,'0');
    const sample=await auditCreceBranchWalletLab(readonlyAudit,{authenticated:true,canAuditHeldFinance:true},scope);
    assert.ok(sample.refundSampleUnpostedMatched>=1);assert.equal(sample.completeReconciliation,false);
    assert.ok(sample.pendingSampleConfirmedWaitingCompensation<confirmedSample.pendingSampleConfirmedWaitingCompensation);
    await assert.rejects(inspectPendingCreceRefundWalletLab(readonlyAudit,pendingAuditScope),/PENDING_REFUND_AUDIT_DENIED/);
    assert.ok(!JSON.stringify(sample).includes(refundOrder.orderId));
    await assert.rejects(auditCompletedUnpostedRefundWalletLab(readonlyAudit,{...refundAuditScope,branchId:uid()}),/REFUND_AUDIT_DENIED/);
    assert.equal((await financePool.query('SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1',[refundOrder.orderId])).rowCount,0);
   }finally{await Promise.all(Object.values(readonlyAudit).map(p=>p.end()));}
   const {readBuyerReceipt}=await import('../../../src/modules/orders/orders-read.js');
   const refundedReceipt=await readBuyerReceipt(ordersPool,buyerId,refundOrder.orderId);
   assert.equal(refundedReceipt.paymentStatus,'refunded');assert.equal(refundedReceipt.totalMinor,String(refundTotal));
   assert.equal((await paymentsPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_payments_v2.stripe_test_facts WHERE refund_id=$1 AND fact_type='ProviderRefundConfirmed.v1'",[pendingRefund.refundId])).rows[0]?.n,1);
  }finally{if(previousHostedApproval===undefined)delete process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL;else process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL=previousHostedApproval;}

  // Inject the observable M1-committed/M6-not-restored intermediate read,
  // using the real existing hold, without falsifying persistent payment state.
  const interruptedRefundOrders=new Proxy(ordersPool,{get(target,key){
   if(key==='query')return async(sql:string,args?:unknown[])=>{
    if(sql.includes("SELECT id FROM tala_core_v2.orders WHERE fulfillment='dine_in'")&&sql.includes("payment_status='refunded'"))return {rows:[{id:lateOrder.orderId}],rowCount:1};
    return target.query(sql,args);
   };
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  const refundBlockedTables=createDineInExistingIdentityService({...config,ordersPool:interruptedRefundOrders,qrKey:randomBytes(32)});
  await assert.rejects(refundBlockedTables.closeSession(owner.session,{...closeInput,operationId:uid()}),denied('DINE_IN_CLOSE_PENDING_COMPENSATION'));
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
  assert.ok(Date.parse(frozen[0].expiresAt)-Date.now()>180000);assert.ok(Date.parse(frozen[0].expiresAt)-Date.now()<=240000);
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
  // Add a different participant's customization after terminal expiry.
  // The original guest's consumed plain draft must restore without touching it.
  const third=await account(usersPool,'customer');
  const thirdBuyer=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Mixed LAB',$2,'customer') RETURNING id",[third.email,await hashPassword(password)])).rows[0]!.id;
  await linkControlledCustomerAccounts(config,{m4SessionToken:third.session,m1SessionToken:await issueSession(ordersPool,thirdBuyer)});
  await tables.joinSession(third.session,{...join,confirmedSessionId:nextVisit.sessionId,operationId:uid()});
  const extraProduct=await createProduct(restaurantsPool,{actorId:owner.id},{storeId:store.id,operationId:uid(),name:'Extra LAB',category:'Comida'});
  const extraVariant=await createVariant(restaurantsPool,{actorId:owner.id},{storeId:store.id,productId:extraProduct.id,operationId:uid(),label:'Porción',priceCents:3500,stockQuantity:0,trackStock:true});
  await enableBranchInventory(restaurantsPool,{actorId:owner.id},{storeId:store.id,variantId:extraVariant.id,expectedVersion:1});
  await adjustBranchStock(restaurantsPool,{actorId:owner.id},{...scope,variantId:extraVariant.id,operationId:uid(),delta:20,reason:'restock'});
  const extraM1=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.catalog_products(restaurant_id,name,price_minor,stock,is_available) VALUES($1,'Extra LAB — Porción',3500,20,true) RETURNING id",[restaurantId])).rows[0]!.id;
  await linkM6VariantToM1Catalog(config,{authenticated:true,canLinkCatalog:true},{...scope,variantId:extraVariant.id,m1RestaurantId:restaurantId,m1ProductId:extraM1});
  const extraGroups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'500'}]}];
  await ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[scope.storeId,scope.branchId,extraVariant.id,JSON.stringify(extraGroups)]);
  const {readModifierGroups,schemaDigest}=await import('../../../src/modules/whatsapp/modifiers.js');
  const extraDb=await ordersPool.connect();let extraDigest:string;
  try{extraDigest=schemaDigest(await readModifierGroups(extraDb,{...scope,variantId:extraVariant.id}));}finally{extraDb.release();}
  process.env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CUSTOM_DRAFT_ONLY';
  const extraSaved=await group.saveOwnCustomization(third.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:0,line:{variantId:extraVariant.id,quantity:1,expectedVariantVersion:2,schemaDigest:extraDigest,selections:[{groupId:'salsa',optionIds:['verde']}],expectedTotalMinor:'4280'}});
  const restored=await Promise.all([group.restoreOwnExpired(guest.session,restoreInput,paymentsPool),group.restoreOwnExpired(guest.session,restoreInput,paymentsPool)]);
  assert.equal(restored.filter(x=>!x.replayed).length,1);assert.equal(restored[0]!.version,3);
  assert.equal((await group.readOwnDraft(guest.session,nextVisit.sessionId)).ownLines[0]?.quantity,1);
  assert.equal((await group.readOwnDraft(third.session,nextVisit.sessionId)).customLines[0]?.configurationId,extraSaved.line.configurationId);
  assert.equal((await group.previewConfiguredDraft(guest.session,nextVisit.sessionId)).groupTotalMinor,'8025');
  // A stale unrelated item may invalidate a quote but cannot trap a draft.
  await ordersPool.query('UPDATE tala_core_v2.catalog_products SET is_available=false WHERE id=$1',[extraM1]);
  try{
   await group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:3,lines:[]});
   assert.equal((await group.readOwnDraft(guest.session,nextVisit.sessionId)).ownLines.length,0);
   await assert.rejects(group.previewConfiguredDraft(third.session,nextVisit.sessionId));
   await assert.rejects(group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:4,lines:[oneLine]}));
  }finally{await ordersPool.query('UPDATE tala_core_v2.catalog_products SET is_available=true WHERE id=$1',[extraM1]);}
  await group.replaceOwn(guest.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:4,lines:[oneLine]});
  await group.removeOwnCustomization(third.session,{sessionId:nextVisit.sessionId,operationId:uid(),expectedVersion:extraSaved.version,configurationId:extraSaved.line.configurationId});
  process.env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL='';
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
  const {createNativeTableChat}=await import(new URL('../../../src/modules/telegram/native-table-chat.mjs',import.meta.url).href);
  const tableChat=createNativeTableChat({tables,registration:restarted,allowed});
  const nativeTable=await tables.registerTable(owner.session,{...scope,label:'Mesa visual LAB',capacity:10,operationId:uid()});
  const nativeVisit=await tables.openSession(owner.session,{...scope,tableId:nativeTable.tableId,operationId:uid()});
  const qrPrompt=await tableChat.handle(contactUpdate(contactA,40,{text:'/start '+nativeTable.qrToken}));
  assert.ok(!JSON.stringify(qrPrompt).includes(nativeTable.qrToken));
  const confirmText=qrPrompt.reply_markup.keyboard[0][0].text;
  assert.match((await tableChat.handle(contactUpdate(contactB,41,{text:confirmText}))).text,/caducó/);
  const joinedFromChat=await tableChat.handle(contactUpdate(contactA,42,{text:confirmText}));
  assert.match(joinedFromChat.text,/Ya estás/);
  // One native registration, one M4 identity, one M1 buyer. Use the real
  // Food entry and table QR entry with fresh internal sessions, not new users.
  const {createNativeFoodEntry,NATIVE_FOOD_APPROVAL}=await import(new URL('../../../src/modules/telegram/native-food-entry.mjs',import.meta.url).href);
  const {createWhatsAppFoodCatalogLab}=await import('../adapters/whatsapp-food-catalog-lab.js');
  const {resolveLinkedBuyer}=await import('../adapters/catalog-checkout-lab.js');
  const foodPort=createWhatsAppFoodCatalogLab(restaurantsPool);
  const identityBefore=(await integrationPool.query<{m1_customer_id:string}>('SELECT m1_customer_id FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1',[aId])).rows[0]!;
  const foodTokens:string[]=[];
  const sharedRegistration={withCustomer:(update:unknown,work:(token:string)=>Promise<unknown>)=>restarted.withCustomer(update,async(token:string)=>{
   foodTokens.push(token);
   assert.equal((await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper})).id,aId);
   const db=await integrationPool.connect();
   try{assert.equal(await resolveLinkedBuyer(config,token,db),identityBefore.m1_customer_id);}finally{db.release();}
   return work(token);
  })};
  const foodEnv={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
  const foodEntry=createNativeFoodEntry({env:foodEnv,registration:sharedRegistration,allowed});
  const sharedState:Record<string,unknown>={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'}};
  const foodReply=await foodEntry.handle(contactUpdate(contactA,44,{text:'TALA EATS Food'}),foodPort,sharedState);
  assert.equal(sharedState.nativeFoodMode,'pickup');assert.ok(foodTokens.length===1);
  assert.doesNotMatch(JSON.stringify(foodReply),/Registrar mi cuenta|internal-token/);
  const returnReply=await foodEntry.handle(contactUpdate(contactA,45,{text:'Volver al menú de mesa'}),foodPort,sharedState);
  assert.match(returnReply.text,/Volviste al servicio en mesa/);
  assert.equal(sharedState.nativeFoodMode,undefined);
  const reentered=await restarted.withCustomer(contactUpdate(contactA,46,{text:'Ver menú'}),async(token:string)=>{
   assert.equal((await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper})).id,aId);
   return tables.readCustomerSession(token,nativeVisit.sessionId);
  });
  assert.equal(reentered.sessionId,nativeVisit.sessionId);
  for(const token of foodTokens)await assert.rejects(readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper}),/USERS_SESSION_INVALID/);
  assert.equal((await usersPool.query('SELECT 1 FROM tala_users_v2.accounts WHERE telegram_registration_id=$1 AND id=$1',[aId])).rowCount,1);
  assert.equal((await ordersPool.query('SELECT 1 FROM tala_core_v2.telegram_demo_customer_projections WHERE m4_user_id=$1 AND account_id=$2',[aId,identityBefore.m1_customer_id])).rowCount,1);
  assert.equal((await integrationPool.query('SELECT 1 FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1 AND m1_customer_id=$2',[aId,identityBefore.m1_customer_id])).rowCount,1);
  assert.equal((await integrationPool.query('SELECT 1 FROM tala_integration_v2.telegram_contact_bindings WHERE bot_id=$1 AND registration_id=$2',[botId,aId])).rowCount,1);

  const nativeProfile=await restarted.withCustomer(contactUpdate(contactA,22,{text:'Mi cuenta'}),async(token:string)=>{
   internalToken=token;
   const profile=await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper});
   assert.equal(profile.id,aId);
   const visit=await tables.readCustomerSession(token,nativeVisit.sessionId);
   assert.equal(visit.sessionId,nativeVisit.sessionId);
   assert.equal((await tables.readCustomerSession(token,nativeVisit.sessionId)).sessionId,nativeVisit.sessionId);
   const scopedMenu=createTelegramDineInMenuLab(config);
   await assert.rejects(scopedMenu.forCustomer(token),denied('DINE_IN_MENU_DISABLED'));
   process.env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_MENU_ONLY';
   const menu=await scopedMenu.forCustomer(token);
   const page=await menu.page();
   assert.equal(menu.visit.sessionId,nativeVisit.sessionId);
   assert.ok(page.offers.some(o=>o.variantId===variant.id&&o.priceMinor==='3500'));
   assert.ok(page.offers.every(o=>o.storeId===scope.storeId&&o.branchId===scope.branchId));
   assert.equal(await menu.read({...scope,branchId:uid(),variantId:variant.id}),null);
   const {nativeMenuReply}=await import(new URL('../../../src/modules/telegram/native-menu.mjs',import.meta.url).href);
   const visual=await nativeMenuReply('Ver menú',{},menu,null);
   assert.ok(visual.menuCards.some((x:{caption:string})=>x.caption.includes('$35.00 MXN')));
   assert.ok(visual.menuCards.every((x:{photo:unknown})=>x.photo===null));
   assert.equal((await menu.page('zzzz inexistente')).offers.length,0);
   process.env.TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL='I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY';
   const {createTelegramModifierPreviewLab}=await import('../adapters/telegram-modifier-preview-lab.js');
   const modifiers=createTelegramModifierPreviewLab(ordersPool,menu,'dine_in');
   const {nativeSelectionReply}=await import(new URL('../../../src/modules/telegram/native-menu-selection.mjs',import.meta.url).href);
   const chatPort={...menu,cartPreview:()=>group.preview(token,nativeVisit.sessionId),readOwnDraft:()=>group.readOwnDraft(token,nativeVisit.sessionId),cartReplace:(input:Parameters<typeof group.replaceOwn>[1])=>group.replaceOwn(token,{...input,sessionId:nativeVisit.sessionId}),describeModifiers:modifiers.describe,previewModifiers:modifiers.preview};
   const chatState:{nativeMenuSelection?:{code:string;offers:{variantId:string}[]};nativeCartEdit?:{code:string}}={};
   await nativeMenuReply('Ver menú',chatState,chatPort,null);
   const selected=chatState.nativeMenuSelection!;
   const index=selected.offers.findIndex(o=>o.variantId===variant.id)+1;
   assert.ok(index>0);
   const picked=await nativeSelectionReply('Elegir '+index+' '+selected.code+' cantidad 1',chatState,chatPort,43);
   assert.match(picked.text,/Guardé/);
   assert.equal((await group.readOwnDraft(token,nativeVisit.sessionId)).ownLines[0]?.quantity,1);
   await nativeSelectionReply('Mi carrito',chatState,chatPort,44);
   const edited=await nativeSelectionReply('Editar 1 '+chatState.nativeCartEdit!.code+' cantidad 2',chatState,chatPort,45);
   assert.match(edited.text,/Actualicé/);
   assert.equal((await group.readOwnDraft(token,nativeVisit.sessionId)).ownLines[0]?.quantity,2);
   const removed=await nativeSelectionReply('Quitar 1 '+chatState.nativeCartEdit!.code,chatState,chatPort,46);
   assert.match(removed.text,/Quité/);
   assert.equal((await group.readOwnDraft(token,nativeVisit.sessionId)).ownLines.length,0);
   const beforeGuard=await group.readOwnDraft(token,nativeVisit.sessionId);
   const requiredGroups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'500'},{id:'roja',title:'Roja',extraMinor:'0'}]}];
   await ordersPool.query('INSERT INTO tala_whatsapp_v2.food_modifier_schemas(store_id,branch_id,variant_id,groups) VALUES($1,$2,$3,$4::jsonb)',[scope.storeId,scope.branchId,variant.id,JSON.stringify(requiredGroups)]);
   try{
    await assert.rejects(menu.quoteCombination([oneLine]),denied('DINE_IN_MODIFIER_CHECKOUT_NOT_SUPPORTED'));
    await assert.rejects(group.replaceOwn(token,{sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:beforeGuard.ownVersion,lines:[oneLine]}),denied('DINE_IN_MODIFIER_CHECKOUT_NOT_SUPPORTED'));
    assert.deepEqual(await group.readOwnDraft(token,nativeVisit.sessionId),beforeGuard);
    const schema=await modifiers.describe({...scope,variantId:variant.id});
    const customInput={sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:beforeGuard.ownVersion,line:{variantId:variant.id,quantity:1,expectedVariantVersion:schema.version,schemaDigest:schema.schemaDigest,selections:[{groupId:'salsa',optionIds:['verde']}],expectedTotalMinor:'4280'}};
    await assert.rejects(group.saveOwnCustomization(token,customInput),denied('DINE_IN_CUSTOM_DRAFT_DISABLED'));
    process.env.TALA_DINE_IN_CUSTOM_DRAFT_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CUSTOM_DRAFT_ONLY';
    await assert.rejects(group.saveOwnCustomization(token,{...customInput,line:{...customInput.line,expectedTotalMinor:'1'}}),denied('DINE_IN_CUSTOM_DRAFT_PRICE_CHANGED'));
    const saved=await Promise.all([group.saveOwnCustomization(token,customInput),group.saveOwnCustomization(token,customInput)]);
    assert.equal(saved.filter(x=>!x.replayed).length,1);
    assert.equal(saved[0]!.line.unitMinor,'4000');
    const reopened=await group.readOwnDraft(token,nativeVisit.sessionId);
    assert.equal(reopened.customLines.length,1);assert.equal(reopened.customLines[0]?.expectedTotalMinor,'4280');
    assert.equal(reopened.ownLines.length,0);
    await assert.rejects(group.preview(token,nativeVisit.sessionId),denied('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE'));
    const alternate=await group.saveOwnCustomization(token,{...customInput,operationId:uid(),expectedVersion:reopened.ownVersion,line:{...customInput.line,selections:[{groupId:'salsa',optionIds:['roja']}],expectedTotalMinor:'3745'}});
    assert.notEqual(alternate.line.configurationId,reopened.customLines[0]!.configurationId);
    const both=await group.readOwnDraft(token,nativeVisit.sessionId);
    assert.equal(both.customLines.length,2);
    const mixed=await group.previewConfiguredDraft(token,nativeVisit.sessionId);
    assert.equal(mixed.ownQuote?.itemsMinor,'7500');assert.equal(mixed.ownQuote?.serviceFeeMinor,'525');assert.equal(mixed.ownQuote?.totalMinor,'8025');
    assert.equal(mixed.groupTotalMinor,'8025');assert.equal(mixed.checkoutAuthorized,false);
    const removal={sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:both.ownVersion,configurationId:reopened.customLines[0]!.configurationId};
    await group.removeOwnCustomization(token,removal);
    assert.equal((await group.removeOwnCustomization(token,removal)).replayed,true);
    const remaining=await group.readOwnDraft(token,nativeVisit.sessionId);
    assert.equal(remaining.customLines.length,1);
    await group.removeOwnCustomization(token,{...removal,operationId:uid(),expectedVersion:remaining.ownVersion,configurationId:alternate.line.configurationId});
    assert.equal((await group.readOwnDraft(token,nativeVisit.sessionId)).customLines.length,0);
    // The final M1 transaction must independently refuse a product whose
    // schema was introduced after review/reservation, without stock writes.
    const {createLabM1StripeAwaitingPayment}=await import('../m1-extension/stripe-test-orders.js');
    const actorLink=(await integrationPool.query<{m1_customer_id:string}>('SELECT m1_customer_id FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1',[aId])).rows[0]!;
    const stockBefore=(await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock;
    const direct={restaurantId,lines:[{productId:m1ProductId,name:'Platillo LAB — Porción',unitMinor:'3500',quantity:1}],idempotencyKey:uid(),fulfillment:'dine_in' as const,dineInContext:{...scope,tableId:nativeTable.tableId,sessionId:nativeVisit.sessionId}};
    await assert.rejects(createLabM1StripeAwaitingPayment(ordersPool,actorLink.m1_customer_id,direct),denied('DINE_IN_M1_VARIANT_REFS_REQUIRED'));
    await assert.rejects(createLabM1StripeAwaitingPayment(ordersPool,actorLink.m1_customer_id,{...direct,dineInVariantRefs:[{productId:m1ProductId,variantId:variant.id}]}),denied('DINE_IN_MODIFIER_CHECKOUT_NOT_SUPPORTED'));
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore);
    assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.orders WHERE buyer_id=$1 AND idempotency_key=$2',[actorLink.m1_customer_id,direct.idempotencyKey])).rows[0]?.n,0);
    const draft=await group.readOwnDraft(token,nativeVisit.sessionId);
    await group.saveOwnCustomization(token,{...customInput,operationId:uid(),expectedVersion:draft.ownVersion});
    const preview=await group.previewConfiguredReview(token,nativeVisit.sessionId,'group');
    assert.equal(preview.totalMinor,'4280');assert.equal(preview.lines[0]?.labels[0],'Salsa: Verde');
    const freeze={sessionId:nativeVisit.sessionId,operationId:uid(),mode:'group' as const,expectedDraftDigest:preview.draftDigest};
    await assert.rejects(group.freezeConfiguredReview(token,{...freeze,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_GROUP_REVIEW_CHANGED'));
    const frozen=await group.freezeConfiguredReview(token,freeze);
    assert.equal(frozen.reviewComplete,true);assert.equal(frozen.checkoutAuthorized,false);
    assert.equal((await group.freezeConfiguredReview(token,freeze)).replayed,true);
    assert.equal((await group.readConfiguredReview(token,nativeVisit.sessionId,frozen.reviewId)).quote.totalMinor,'4280');
    assert.equal((await group.approveConfiguredReview(token,{sessionId:nativeVisit.sessionId,reviewId:frozen.reviewId,expectedDraftDigest:frozen.draftDigest})).approvedCount,1);
    const planInput={sessionId:nativeVisit.sessionId,reviewId:frozen.reviewId,expectedDraftDigest:frozen.draftDigest};
    await assert.rejects(group.inspectConfiguredOrderPlan(token,planInput),denied('DINE_IN_CONFIGURED_M1_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_M1_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_ORDER_ONLY';
    await assert.rejects(group.inspectConfiguredOrderPlan(token,{...planInput,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_GROUP_REVIEW_CHANGED'));
    const plan=await group.inspectConfiguredOrderPlan(token,planInput);
    assert.equal(plan.restaurantId,restaurantId);assert.equal(plan.scope.sessionId,nativeVisit.sessionId);
    assert.equal(plan.evidence.reviewId,frozen.reviewId);assert.equal(plan.evidence.expectedTotalMinor,'4280');
    assert.deepEqual(plan.variantRefs,[{productId:m1ProductId,variantId:variant.id}]);
    assert.equal(plan.baseLines[0]?.unitMinor,'3500');assert.equal(plan.reserveLines[0]?.expectedPriceMinor,'3500');
    assert.equal(plan.evidence.lines[0]?.unitMinor,'4000');assert.equal(plan.evidence.lines[0]?.quantity,1);
    assert.equal(plan.stockReserved,false);assert.equal(plan.checkoutAuthorized,false);assert.equal(plan.paymentAuthorized,false);
    assert.deepEqual(await group.inspectConfiguredOrderPlan(token,planInput),plan);
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore);
    await assert.rejects(group.readReview(token,nativeVisit.sessionId,frozen.reviewId),denied('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE'));
    await assert.rejects(bindReviewedGroupCheckoutLab(config,{m4SessionToken:token,sessionId:nativeVisit.sessionId,reviewId:frozen.reviewId,confirmed:true}),denied('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE'));
    const savedDraft=await group.readOwnDraft(token,nativeVisit.sessionId);
    await assert.rejects(group.removeOwnCustomization(token,{sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:savedDraft.ownVersion,configurationId:savedDraft.customLines[0]!.configurationId}),denied('DINE_IN_GROUP_REVIEW_FROZEN'));
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify([{...requiredGroups[0],options:[{id:'verde',title:'Verde',extraMinor:'600'}]}])]);
    await assert.rejects(group.approveConfiguredReview(token,{sessionId:nativeVisit.sessionId,reviewId:frozen.reviewId,expectedDraftDigest:frozen.draftDigest}),denied('DINE_IN_CUSTOM_DRAFT_SCHEMA_CHANGED'));
    await assert.rejects(group.inspectConfiguredOrderPlan(token,planInput),denied('DINE_IN_CUSTOM_DRAFT_SCHEMA_CHANGED'));
    const bindInput={...planInput,confirmed:true as const};
    await assert.rejects(group.bindConfiguredOrderPlan(token,bindInput),denied('DINE_IN_CONFIGURED_BIND_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_BIND_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_BIND_ONLY';
    await assert.rejects(group.bindConfiguredOrderPlan(token,{...bindInput,confirmed:false as unknown as true}),denied('DINE_IN_GROUP_CHECKOUT_CONFIRMATION_REQUIRED'));
    await assert.rejects(group.bindConfiguredOrderPlan(token,bindInput),denied('DINE_IN_CUSTOM_DRAFT_SCHEMA_CHANGED'));
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify(requiredGroups)]);
    const bound=await Promise.all([group.bindConfiguredOrderPlan(token,bindInput),group.bindConfiguredOrderPlan(token,bindInput)]);
    assert.equal(bound.filter(x=>!x.replayed).length,1);assert.equal(bound[0]!.intentId,bound[1]!.intentId);
    const binding=bound[0]!;
    assert.deepEqual(binding.plan,plan);assert.equal(binding.paymentCreated,false);
    await assert.rejects(group.bindConfiguredOrderPlan(token,{...bindInput,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_CONFIGURED_BIND_CONFLICT'));
    assert.deepEqual(await group.readOwnDraft(token,nativeVisit.sessionId),savedDraft);
    const ordinary={m4SessionToken:token,cart:{...scope,lines:[oneLine]},idempotencyKey:'configured-review-'+frozen.reviewId,sessionId:nativeVisit.sessionId,sessionVersion:plan.sessionVersion,reviewDigest:plan.evidence.draftDigest,reviewExpires:plan.reviewExpires,expectedTotalMinor:plan.evidence.expectedTotalMinor};
    await assert.rejects(bindDineInCheckoutIntentLab(config,ordinary),denied('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE'));
    await assert.rejects(prepareDineInPendingCheckoutLab(config,ordinary),denied('DINE_IN_CUSTOM_DRAFT_NOT_EXECUTABLE'));
    await assert.rejects(readBoundGroupCheckoutLab(config,{m4SessionToken:token,sessionId:nativeVisit.sessionId,reviewId:frozen.reviewId}),denied('DINE_IN_GROUP_REVIEW_UNAVAILABLE'));
    await assert.rejects(expireUncommittedDineInCheckoutLab(config,{authenticated:true,canExpireDineIn:true},binding.intentId),denied('DINE_IN_REVIEW_STILL_ACTIVE'));
    await assert.rejects(group.removeOwnCustomization(token,{sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:savedDraft.ownVersion,configurationId:savedDraft.customLines[0]!.configurationId}),denied('DINE_IN_GROUP_CHECKOUT_PENDING'));
    assert.equal(await inspectM6StockHold(restaurantsPool,binding.intentId),null);
    const savedIntent=(await integrationPool.query<{state:string;m1_order_id:string|null;m8_payment_id:string|null}>('SELECT state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[binding.intentId])).rows[0]!;
    assert.deepEqual(savedIntent,{state:'started',m1_order_id:null,m8_payment_id:null});
    await assert.rejects(group.reserveConfiguredOrderPlan(token,bindInput),denied('DINE_IN_CONFIGURED_RESERVE_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_RESERVE_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_RESERVE_ONLY';
    await assert.rejects(group.reserveConfiguredOrderPlan(token,{...bindInput,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_CONFIGURED_BIND_CONFLICT'));
    const stockM6=async()=>(await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[scope.branchId,variant.id])).rows[0]!.quantity;
    // The earlier individual checkout is intentionally still pending. The
    // global maintenance tick must compensate BOTH expired orders, not just
    // this configured order; the stock baseline already excludes its unit.
    const earlierHold=await inspectM6StockHold(restaurantsPool,individualPending.intentId);
    assert.equal(earlierHold?.state,'reserved');
    assert.deepEqual(earlierHold?.lines.map(l=>({variantId:l.variantId,quantity:l.quantity})),[{variantId:variant.id,quantity:1}]);
    assert.deepEqual((await ordersPool.query('SELECT status,payment_status FROM tala_core_v2.orders WHERE id=$1',[individualPending.orderId])).rows[0],{status:'awaiting_payment',payment_status:'pending'});
    const beforeM6=await stockM6();
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify([{...requiredGroups[0],options:[{id:'verde',title:'Verde',extraMinor:'600'}]}])]);
    await assert.rejects(group.reserveConfiguredOrderPlan(token,bindInput),denied('DINE_IN_CUSTOM_DRAFT_SCHEMA_CHANGED'));
    assert.equal(await inspectM6StockHold(restaurantsPool,binding.intentId),null);assert.equal(await stockM6(),beforeM6);
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify(requiredGroups)]);
    const reservations=await Promise.all([group.reserveConfiguredOrderPlan(token,bindInput),group.reserveConfiguredOrderPlan(token,bindInput)]);
    assert.equal(reservations.filter(x=>!x.replayed).length,1);
    assert.ok(reservations.every(x=>x.stockReserved&&!x.orderCreated&&!x.paymentCreated&&!x.checkoutAuthorized));
    assert.equal(await stockM6(),beforeM6-1);
    const hold=await inspectM6StockHold(restaurantsPool,binding.intentId);
    assert.equal(hold?.state,'reserved');assert.equal(hold?.lines[0]?.priceMinor,'3500');assert.equal(hold?.lines[0]?.quantity,1);
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore);
    assert.deepEqual(await group.readOwnDraft(token,nativeVisit.sessionId),savedDraft);
    assert.equal((await group.bindConfiguredOrderPlan(token,bindInput)).stockReserved,true);
    assert.deepEqual((await integrationPool.query<{state:string;m1_order_id:string|null;m8_payment_id:string|null}>('SELECT state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[binding.intentId])).rows[0],{state:'reserved',m1_order_id:null,m8_payment_id:null});
    assert.equal((await integrationPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_integration_v2.stripe_test_intent_events WHERE intent_id=$1 AND event_type='stripe.reserved'",[binding.intentId])).rows[0]?.n,1);
    await assert.rejects(group.commitConfiguredPendingOrder(token,bindInput),denied('DINE_IN_CONFIGURED_PENDING_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_PENDING_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_PENDING_ONLY';
    await assert.rejects(group.commitConfiguredPendingOrder(token,{...bindInput,expectedDraftDigest:'0'.repeat(64)}),denied('DINE_IN_CONFIGURED_BIND_CONFLICT'));
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify([{...requiredGroups[0],options:[{id:'verde',title:'Verde',extraMinor:'600'}]}])]);
    await assert.rejects(group.commitConfiguredPendingOrder(token,bindInput),denied('DINE_IN_CONFIGURED_M1_SCHEMA_CHANGED'));
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore);
    assert.equal(await stockM6(),beforeM6-1);
    await ordersPool.query('UPDATE tala_whatsapp_v2.food_modifier_schemas SET groups=$4::jsonb WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id,JSON.stringify(requiredGroups)]);
    const committed=await Promise.all([group.commitConfiguredPendingOrder(token,bindInput),group.commitConfiguredPendingOrder(token,bindInput)]);
    assert.equal(committed.filter(x=>!x.replayed).length,1);assert.equal(committed[0]!.orderId,committed[1]!.orderId);
    assert.ok(committed.every(x=>x.totalMinor==='4280'&&!x.paymentCreated&&!x.paymentAuthorized));
    const pending=committed[0]!;
    assert.equal(await stockM6(),beforeM6-1);
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore-1);
    assert.deepEqual(await group.readOwnDraft(token,nativeVisit.sessionId),savedDraft);
    const persisted=(await ordersPool.query<{status:string;payment_status:string;price_snapshot:{dineInConfiguredReview:{reviewId:string};lines:{unitMinor:string;modifierLabels:string[]}[]}}>('SELECT status,payment_status,price_snapshot FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0]!;
    assert.equal(persisted.status,'awaiting_payment');assert.equal(persisted.payment_status,'pending');
    assert.equal(persisted.price_snapshot.dineInConfiguredReview.reviewId,frozen.reviewId);
    assert.equal(persisted.price_snapshot.lines[0]?.unitMinor,'4000');
    assert.deepEqual(persisted.price_snapshot.lines[0]?.modifierLabels,['Salsa: Verde']);
    assert.deepEqual((await integrationPool.query<{state:string;m1_order_id:string;m8_payment_id:string|null}>('SELECT state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[binding.intentId])).rows[0],{state:'order_created',m1_order_id:pending.orderId,m8_payment_id:null});
    const {assertConfiguredOrderEvidence}=await import('../adapters/configured-order-evidence-lab.js');
    const storedOrder={restaurant_id:restaurantId,total_minor:'4280',price_snapshot:persisted.price_snapshot};
    assert.ok(hold);
    assert.equal(assertConfiguredOrderEvidence(plan,storedOrder,hold).totalMinor,'4280');
    const forged={...storedOrder,price_snapshot:{...persisted.price_snapshot,lines:persisted.price_snapshot.lines.map(l=>({...l,modifierLabels:['Salsa: Roja']}))}};
    assert.throws(()=>assertConfiguredOrderEvidence(plan,forged,hold),denied('DINE_IN_CONFIGURED_ORDER_EVIDENCE_MISMATCH'));
    assert.throws(()=>assertConfiguredOrderEvidence(plan,storedOrder,{...hold,lines:hold.lines.map(l=>({...l,quantity:2}))}),denied('DINE_IN_CONFIGURED_ORDER_EVIDENCE_MISMATCH'));
    await assert.rejects(group.prepareConfiguredLocalPayment(token,bindInput),denied('DINE_IN_CONFIGURED_PENDING_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_CANCEL_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_CANCEL_ONLY';
    const paymentResults=await Promise.all([group.prepareConfiguredLocalPayment(token,bindInput),group.prepareConfiguredLocalPayment(token,bindInput)]);
    assert.equal(paymentResults.filter(x=>!x.replayed).length,1);assert.equal(paymentResults[0]!.paymentId,paymentResults[1]!.paymentId);
    assert.ok(paymentResults.every(x=>x.totalMinor==='4280'&&!x.providerIssued&&!x.paymentAuthorized));
    const paymentId=paymentResults[0]!.paymentId;
    const payment=(await paymentsPool.query<{provider:string;provider_ref:string|null;state:string;amount_cents:string}>('SELECT provider,provider_ref,state,amount_cents::text FROM tala_payments_v2.payments WHERE id=$1',[paymentId])).rows[0]!;
    assert.deepEqual(payment,{provider:'simulated_lab',provider_ref:null,state:'pending',amount_cents:'4280'});
    assert.equal((await group.bindConfiguredOrderPlan(token,bindInput)).paymentCreated,true);
    await assert.rejects(cancelExpiredUnissuedDineInCheckoutLab(config,{authenticated:true,canExpireDineIn:true},binding.intentId),denied('DINE_IN_REVIEW_STILL_ACTIVE'));
    assert.equal(await stockM6(),beforeM6-1);
    // Wait for actual immutable review expiry; never disable database triggers.
    // The existing coordinator must release stock and retain the original draft.
    await delay(Math.max(0,plan.reviewExpires-Date.now())+150);
    await assert.rejects(tickDineInMaintenanceLab({config,host}),/DINE_IN_MAINTENANCE_DISABLED/);
    process.env.TALA_DINE_IN_MAINTENANCE_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_MAINTENANCE_ONLY';
    const maintenance=await tickDineInMaintenanceLab({config,host,limit:100});
    assert.ok(maintenance.expired>=1);
    const recovered=await Promise.all([cancelExpiredUnissuedDineInCheckoutLab(config,{authenticated:true,canExpireDineIn:true},binding.intentId),cancelExpiredUnissuedDineInCheckoutLab(config,{authenticated:true,canExpireDineIn:true},binding.intentId)]);
    assert.ok(recovered.every(x=>x.replayed));
    assert.ok(recovered.every(x=>x.inventoryRestored&&!x.paymentConfirmed));
    assert.ok(maintenance.expired>=2);
    assert.equal((await inspectM6StockHold(restaurantsPool,individualPending.intentId))?.state,'released');
    assert.deepEqual((await ordersPool.query('SELECT status,payment_status FROM tala_core_v2.orders WHERE id=$1',[individualPending.orderId])).rows[0],{status:'cancelled',payment_status:'failed'});
    assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[individualPending.paymentId])).rows[0]?.state,'canceled');
    assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[individualPending.intentId])).rows[0]?.state,'expired');
    // Two one-unit holds were released: the configured unit reserved after
    // the baseline, and the individual unit already reserved at baseline.
    assert.equal(await stockM6(),beforeM6+1);
    assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[m1ProductId])).rows[0]!.stock,stockBefore+1);
    assert.deepEqual((await ordersPool.query('SELECT status,payment_status FROM tala_core_v2.orders WHERE id=$1',[pending.orderId])).rows[0],{status:'cancelled',payment_status:'failed'});
    assert.equal((await paymentsPool.query<{state:string}>('SELECT state FROM tala_payments_v2.payments WHERE id=$1',[paymentId])).rows[0]?.state,'canceled');
    assert.equal((await inspectM6StockHold(restaurantsPool,binding.intentId))?.state,'released');
    assert.deepEqual((await integrationPool.query<{version:number;custom_lines:unknown[]}>('SELECT version,custom_lines FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$1 AND customer_id=$2',[nativeVisit.sessionId,aId])).rows[0],{version:savedDraft.ownVersion,custom_lines:savedDraft.customLines});
    assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[binding.intentId])).rows[0]?.state,'expired');
    // Same retained personalized draft, new explicit review, hosted TEST route.
    const freshPreview=await group.previewConfiguredReview(token,nativeVisit.sessionId,'group');
    const freshReview=await group.freezeConfiguredReview(token,{sessionId:nativeVisit.sessionId,operationId:uid(),mode:'group',expectedDraftDigest:freshPreview.draftDigest});
    const hostedInput={sessionId:nativeVisit.sessionId,reviewId:freshReview.reviewId,expectedDraftDigest:freshReview.draftDigest,confirmed:true as const,hosted:true as const};
    const newBinding=await group.bindConfiguredOrderPlan(token,hostedInput);
    await assert.rejects(group.reserveConfiguredOrderPlan(token,hostedInput),denied('DINE_IN_CONFIGURED_HOSTED_DISABLED'));
    process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY';
    await group.reserveConfiguredOrderPlan(token,hostedInput);
    const configuredOrder=await group.commitConfiguredPendingOrder(token,hostedInput);
    const configuredPayment=await group.prepareConfiguredLocalPayment(token,hostedInput);
    const checkoutInput={sessionToken:token,orderId:configuredOrder.orderId,paymentId:configuredPayment.paymentId,fulfillment:'dine_in' as const};
    const configuredWindow=await persistOwnedHostedWindowLab(planConfig,checkoutInput);
    const cs='cs_test_Configured'+randomBytes(12).toString('hex'),pi='pi_Configured'+randomBytes(12).toString('hex');
    const meta={order_id:configuredOrder.orderId,m8_payment_id:configuredPayment.paymentId};
    const hostedBase={...base,id:cs,amount_total:4280,client_reference_id:configuredOrder.orderId,metadata:meta,expires_at:Math.floor(Date.parse(configuredWindow.expiresAt)/1000)};
    let remotePaid=false,configuredPosts=0;
    const configuredClient=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(_url,options)=>{
     if(options?.method==='POST'){configuredPosts++;assert.equal(new Headers(options.headers).get('Idempotency-Key'),'te-checkout-'+configuredPayment.paymentId);}
     return Response.json({...hostedBase,status:remotePaid?'complete':'open',payment_status:remotePaid?'paid':'unpaid',payment_intent:remotePaid?pi:null,url:remotePaid?null:'https://checkout.stripe.com/c/pay/'+cs});
    }});
    assert.equal((await createDineInHostedSessionLab(planConfig,configuredClient,executeHost,checkoutInput)).sessionId,cs);
    assert.equal(configuredPosts,1);
    assert.ok(!(await merchant.listDineInKitchenOrders(kitchenInput)).orders.some(x=>x.orderId===configuredOrder.orderId));
    const terminal={intentId:newBinding.intentId,secret,fulfillment:'dine_in' as const,
     sessionEvent:signProviderEvent('checkout.session.completed',{...hostedBase,status:'complete',payment_status:'paid',payment_intent:pi}),
     intentEvent:signProviderEvent('payment_intent.succeeded',{object:'payment_intent',id:pi,livemode:false,status:'succeeded',amount:4280,amount_received:4280,currency:'mxn',metadata:meta})};
    await assert.rejects(reconcileHostedPaidLab(config,configuredClient,host,terminal),/REMOTE_PROOF_REQUIRED/);
    remotePaid=true;
    assert.equal((await reconcileHostedPaidLab(config,configuredClient,host,terminal)).status,'received');
    const repeated=await reconcileHostedPaidLab(config,configuredClient,host,terminal);
    assert.ok('replayed' in repeated&&repeated.replayed);
    assert.equal((await inspectM6StockHold(restaurantsPool,newBinding.intentId))?.state,'confirmed');
    const consumed=await group.readOwnDraft(token,nativeVisit.sessionId);
    assert.equal(consumed.customLines.length,0);assert.equal(consumed.ownVersion,savedDraft.ownVersion+1);
    const dish=(await merchant.listDineInKitchenOrders(kitchenInput)).orders.find(x=>x.orderId===configuredOrder.orderId);
    assert.ok(dish);assert.equal(dish.status,'received');assert.deepEqual(dish.lines[0]?.modifierLabels,['Salsa: Verde']);
    await assert.rejects(recordCompletedDineInHeldLab(config,{authenticated:true,canRecordHeldFinance:true},configuredOrder.orderId),denied('M11_PICKUP_HELD_DISABLED'));
    process.env.TALA_DINE_IN_HELD_APPROVAL='I_APPROVE_ISOLATED_DINE_IN_HELD_ONLY';
    await assert.rejects(recordCompletedDineInHeldLab(config,{authenticated:true,canRecordHeldFinance:true},configuredOrder.orderId),denied('M11_PICKUP_HELD_PROOF_REQUIRED'));
    let orderVersion=dish.version;
    for(const target of ['confirmed','preparing','ready','delivered'] as const){
     const next=await merchant.advanceDineInKitchenOrder({...kitchenInput,orderId:configuredOrder.orderId,tableId:nativeTable.tableId,sessionId:nativeVisit.sessionId,operationId:uid(),expectedVersion:orderVersion,target});
     assert.equal(next.status,target);orderVersion=next.version;
    }
    assert.equal((await integrationPool.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[newBinding.intentId])).rows[0]?.state,'verified');
    const accounting=await tickDineInMaintenanceLab({config,host,limit:100});
    assert.ok(accounting.accounted>=1);
    const allocations=await Promise.all([recordCompletedDineInHeldLab(config,{authenticated:true,canRecordHeldFinance:true},configuredOrder.orderId),recordCompletedDineInHeldLab(config,{authenticated:true,canRecordHeldFinance:true},configuredOrder.orderId)]);
    assert.ok(allocations.every(x=>x.replayed));assert.ok(allocations.every(x=>!x.withdrawable));
    const journal=(await financePool.query<{snapshot:{fulfillment:string;merchantPayableMinor:string;platformGrossMinor:string;totalMinor:string}}>('SELECT snapshot FROM tala_finance_v2.journals WHERE order_id=$1',[configuredOrder.orderId])).rows[0]!;
    assert.equal(journal.snapshot.fulfillment,'dine_in');assert.equal(journal.snapshot.merchantPayableMinor,'3320');assert.equal(journal.snapshot.platformGrossMinor,'960');assert.equal(journal.snapshot.totalMinor,'4280');
    // Run the real assembled proof through database-enforced read-only clients,
    // exactly the privilege boundary expected for the Kali audit CLI.
    const ro=(key:keyof typeof urls)=>new pg.Pool({connectionString:urls[key],options:'-c default_transaction_read_only=on',max:2});
    const readOnlyPools={ordersPool:ro('orders'),restaurantsPool:ro('restaurants'),integrationPool:ro('integration'),paymentsPool:ro('payments'),financePool:ro('finance')};
    try{
     const {auditCompletedDineInWalletLab}=await import('../adapters/dine-in-wallet-audit-lab.js');
     const {auditCreceBranchWalletLab}=await import('../adapters/crece-wallet-reconciliation-lab.js');
     const exactScope={...scope,orderId:configuredOrder.orderId,restaurantId};
     const before=(await financePool.query("SELECT id,snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1",[configuredOrder.orderId])).rows;
     assert.equal((await auditCompletedDineInWalletLab(readOnlyPools,exactScope)).status,'HOSTED_DINE_IN_INTERNAL_AUDIT_PASS');
     await assert.rejects(auditCompletedDineInWalletLab(readOnlyPools,{...exactScope,branchId:uid()}),/AUDIT_DENIED/);
     const auditHost={authenticated:true,canAuditHeldFinance:true};
     const wallet=await auditCreceBranchWalletLab(readOnlyPools,auditHost,scope);
     assert.ok(wallet.dineInMatched>=1);assert.equal(wallet.matched,wallet.dineInMatched+wallet.hostedFoodMatched);
     assert.equal(wallet.availableMinor,'0');assert.equal(wallet.completeReconciliation,false);assert.equal(wallet.remoteStripeTestCertified,false);
     assert.ok(!JSON.stringify(wallet).includes(configuredOrder.orderId));
     const missingM8=new Proxy(readOnlyPools.paymentsPool,{get(target,key){
      if(key==='query')return async(...args:unknown[])=>{
       if(typeof args[0]==='string'&&args[0].includes('hosted_test_terminal_evidence'))throw Error('CI_DINE_IN_M8_PROOF_MISSING');
       return Reflect.apply(target.query,target,args);
      };
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
     }});
     await assert.rejects(auditCompletedDineInWalletLab({...readOnlyPools,paymentsPool:missingM8},exactScope),/CI_DINE_IN_M8_PROOF_MISSING/);
     const unresolved=await auditCreceBranchWalletLab({...readOnlyPools,paymentsPool:missingM8},auditHost,scope);
     assert.equal(unresolved.state,'needs_review');assert.ok(unresolved.needsReview>=1);assert.equal(unresolved.dineInMatched,0);
     assert.deepEqual((await financePool.query("SELECT id,snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1",[configuredOrder.orderId])).rows,before);
    }finally{await Promise.all(Object.values(readOnlyPools).map(p=>p.end()));}



   }finally{
    await ordersPool.query('DELETE FROM tala_whatsapp_v2.food_modifier_schemas WHERE store_id=$1 AND branch_id=$2 AND variant_id=$3',[scope.storeId,scope.branchId,variant.id]);
   }
   assert.equal((await integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_checkout_bindings WHERE session_id=$1',[nativeVisit.sessionId])).rows[0]?.n,2);
   return {id:profile.id};
  });
  assert.equal(nativeProfile.id,aId);
  // Test the actual notification port with durable PostgreSQL, real scoped
  // identities and a deliberately failing Telegram transport, never network.
  const {createDineInTelegramNotifier}=await import(new URL('../adapters/dine-in-telegram-notices.mjs',import.meta.url).href);
  const recipients=new Set([String(contactA),String(contactB)]);
  const notifications:{recipient:number;text:string}[]=[];
  const notify=createDineInTelegramNotifier(config,restarted,recipients);
  let injected=false;
  await notify(async(recipient:number,message:{text:string})=>{assert.equal(recipient,contactA);if(!injected&&message.text.includes('Cocina confirmó')){injected=true;throw Error('INJECTED_NOTICE_TRANSPORT');}notifications.push({recipient,text:message.text});});
  assert.ok(injected);
  const restartNotifier=createDineInTelegramNotifier(config,restarted,recipients);
  await restartNotifier(async(recipient:number,message:{text:string})=>{assert.equal(recipient,contactA);notifications.push({recipient,text:message.text});});
  assert.ok(notifications.some(n=>n.text.includes('Cocina confirmó')));
  const receiptNotice=notifications.find(n=>n.text.includes('Tu pedido fue servido.'));
  assert.ok(receiptNotice);const ref=receiptNotice.text.match(/Mi comprobante de mesa ([a-f0-9]{8})/)?.[1];assert.ok(ref);
  const count=notifications.length;
  await restartNotifier(async(recipient:number,message:{text:string})=>{notifications.push({recipient,text:message.text});});
  assert.equal(notifications.length,count);
  const nativeReceiptBuyerId=(await integrationPool.query<{m1_customer_id:string}>('SELECT m1_customer_id FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1',[aId])).rows[0]!.m1_customer_id;
  const receiptOrders=(await ordersPool.query<{id:string}>("SELECT id FROM tala_core_v2.orders WHERE buyer_id=$1 AND dine_in_session_id=$2 AND status='delivered'",[nativeReceiptBuyerId,nativeVisit.sessionId])).rows;
  assert.equal(receiptOrders.length,1);assert.ok(receiptOrders[0]!.id.startsWith(ref));
  const {readBuyerReceipt}=await import('../../../src/modules/orders/orders-read.js');
  const receipt=await readBuyerReceipt(ordersPool,nativeReceiptBuyerId,receiptOrders[0]!.id);
  assert.equal(receipt.totalMinor,'4280');assert.deepEqual(receipt.lines[0]?.modifierLabels,['Salsa: Verde']);
  const otherBuyer=(await integrationPool.query<{m1_customer_id:string}>('SELECT m1_customer_id FROM tala_integration_v2.customer_identity_links WHERE m4_user_id=$1',[bId])).rows[0]!.m1_customer_id;
  await assert.rejects(readBuyerReceipt(ordersPool,otherBuyer,receiptOrders[0]!.id),/ORDER_NOT_FOUND/);
  // Exercise the real staff HTTP entrypoint, not only its domain service.
  const {createServer}=await import('node:http');
  const {createDineInStaffHandler}=await import(new URL('../adapters/dine-in-staff-http.mjs',import.meta.url).href);
  let staffHandler:((req:any,res:any)=>Promise<void>)|undefined;
  const staffServer=createServer((req,res)=>{if(staffHandler)void staffHandler(req,res);else{res.statusCode=503;res.end();}});
  await new Promise<void>(resolve=>staffServer.listen(0,'127.0.0.1',resolve));
  try{
   const addr=staffServer.address();assert.ok(addr&&typeof addr!=='string');const port=addr.port,origin='http://127.0.0.1:'+port;
   staffHandler=await createDineInStaffHandler({...config,qrKey:randomBytes(32),botUsername:'SyntheticTalaBot'},port,async()=>{throw Error('NO_REFUND_NETWORK');},null);
   const page=await fetch(origin+'/mesa/personal');assert.equal(page.status,200);assert.match(await page.text(),/Cocina y mesas/);
   const command=(body:Record<string,unknown>,requestOrigin=origin)=>fetch(origin+'/mesa/personal',{method:'POST',headers:{'Content-Type':'application/json',Origin:requestOrigin},body:JSON.stringify({sessionToken:owner.session,...scope,...body})});
   assert.equal((await command({action:'list'},'https://example.test')).status,404);
   assert.equal((await command({action:'list',sessionToken:guest.session})).status,403);
   for(const action of ['list','pending-payments','inspect-payment','advance','refund-retry','refund-reviewed','register-table','rotate-qr','open','close']){
    assert.equal((await command({action,sessionToken:unverifiedOwnerSession})).status,403,action);
   }
   const registered=await command({action:'register-table',label:'Mesa HTTP LAB '+uid().slice(0,8),capacity:12,operationId:uid()});
   assert.equal(registered.status,200);const created=await registered.json() as {tableId:string;version:number;qrLink:string};assert.match(created.qrLink,/^https:\/\/t.me\/SyntheticTalaBot\?start=t1_/);
   const list=await command({action:'list'});assert.equal(list.status,200);assert.ok(!(await list.text()).includes(created.qrLink));
   const rotate=await command({action:'rotate-qr',tableId:created.tableId,expectedVersion:created.version,operationId:uid()});assert.equal(rotate.status,200);const rotated=await rotate.json() as {qrLink:string;version:number};assert.notEqual(rotated.qrLink,created.qrLink);assert.equal(rotated.version,created.version+1);
   assert.notEqual((await command({action:'rotate-qr',tableId:created.tableId,expectedVersion:created.version,operationId:uid()})).status,200);
  }finally{await new Promise<void>(resolve=>staffServer.close(()=>resolve()));}

  await assert.rejects(readAuthenticatedProfile(usersPool,{sessionToken:internalToken,secret:pepper}),/USERS_SESSION_INVALID/);
  await restarted.withCustomer(contactUpdate(contactB,23,{text:'Mi cuenta'}),async(token:string)=>{
   assert.equal((await readAuthenticatedProfile(usersPool,{sessionToken:token,secret:pepper})).id,bId);
   await assert.rejects(tables.readCustomerSession(token,nativeVisit.sessionId),denied('DINE_IN_SESSION_UNAVAILABLE'));
   await assert.rejects(createTelegramDineInMenuLab(config).forCustomer(token),denied('DINE_IN_MENU_VISIT_REQUIRED'));
   return true;
  });
  const {createNativeIdentityChatHandler,nativeIdentityAction}=await import(new URL('../adapters/telegram-native-identity-runtime.mjs',import.meta.url).href);
  const chat= createNativeIdentityChatHandler(contactConfig,restarted);
  assert.equal(nativeIdentityAction('Quiero registrarme por favor'),'Registrar mi cuenta');
  assert.equal(nativeIdentityAction('Consultar mi perfil'),'Mi cuenta');
  assert.equal(nativeIdentityAction('No quiero registrarme'),null);
  assert.equal(nativeIdentityAction('Quiero tres tacos'),null);
  const naturalProfile=await chat(contactUpdate(contactA,31,{text:'Consultar mi perfil'}));
  assert.match(naturalProfile.text,/cuenta de prueba está activa/);
  const nativePrompt=await chat(contactUpdate(contactA,32,{text:'Quiero registrarme por favor'}));
  assert.equal(nativePrompt.reply_markup.keyboard[0][0].request_contact,true);
  const cancelledPrompt=await chat(contactUpdate(contactA,33,{text:'Cancelar registro'}));
  assert.equal(cancelledPrompt.reply_markup.remove_keyboard,true);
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
  const afterRevocation=await foodEntry.handle(contactUpdate(contactA,47,{text:'TALA EATS Food'}),foodPort,sharedState);
  assert.match(afterRevocation.text,/Primero acepta|No pude verificar|vincula tu cuenta/);
  assert.equal(sharedState.nativeFoodMode,undefined);
  assert.equal((await tableChat.handle(contactUpdate(contactA,48,{text:'/start '+nativeTable.qrToken}))).text.includes('registra tu cuenta'),true);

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
  await assert.rejects(readTelegramIndependentOperatorLab(tc,td),/LINK_DENIED/);
  assert.equal((await readTelegramIndependentOperatorLab(tc,tm)).mutationAuthorized,false);
  // Driver association is created through the explicit reviewed enrollment below.
  await assert.rejects(readTelegramIndependentOperatorLab(tc,{...td,initData:tm.initData}),/CURRENT_CONSENT_REQUIRED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,tm,{action:'queue'}),/OPERATOR_DISABLED/);
  process.env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY';
  const {createReviewedOperatorLoginPort,inspectReviewedOperatorRoster}=await import(new URL('../adapters/telegram-independent-operator-runtime.mjs',import.meta.url).href);
  const loginEnv={...process.env,TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL:'I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY',TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL:'I_APPROVE_REVIEWED_EXISTING_OPERATOR_LINK_ONLY',TELEGRAM_INDEPENDENT_OPERATOR_KEY:tc.subjectKey.toString('hex'),TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY:totpSecret.toString('hex')};
  const roster=[{telegramId:String(merchantSubject),role:'merchant',m4UserId:owner.id,...scope},{telegramId:String(driverSubject),role:'driver',m4UserId:courier.id,enrollmentAllowed:true}];
  const rosterCheck=await inspectReviewedOperatorRoster(loginEnv,tc,roster);
  assert.deepEqual(rosterCheck,{operators:2,merchants:1,drivers:1,linked:1,pendingEnrollment:1,status:'REVIEWED_ROSTER_SCOPE_MATCH',testOnly:true,commercialReady:false,sessionVerified:false});
  await assert.rejects(inspectReviewedOperatorRoster(loginEnv,tc,[{...roster[0],branchId:uid()},roster[1]]),/OPERATOR_DENIED/);
  await assert.rejects(inspectReviewedOperatorRoster(loginEnv,tc,[{...roster[0],m4UserId:foreign.id},roster[1]]),/OPERATOR_DENIED/);
  // Compose the actual Crece gateway with the existing signed operator login.
  // No new application is written in this shared identity fixture.
  const securityUrl=new URL(process.env.SECURITY_CI_URL??'');
  assert.equal(securityUrl.hostname,'127.0.0.1');
  assert.equal(securityUrl.pathname,'/tala_security_v2_test');
  const creceSecurityPool=new pg.Pool({connectionString:securityUrl.toString()});
  const creceGateway=createCreceEnrollmentLab({...tc,security:{pool:creceSecurityPool,keyring:{crece01:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'crece01'});
  const creceEnv={...loginEnv,TALA_TELEGRAM_CRECE_OWNER_APPROVAL:'I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY'};
  let operatorLogin;
  try{
   operatorLogin=await createReviewedOperatorLoginPort(creceEnv,{...tc,creceOwnerGateway:creceGateway},roster);
   const init=signed(merchantSubject),credentials={email:owner.email,password,totpCode:'000000'};
   // The courier still lacks enrollment; the pre-enrollment merchant token is also insufficient.
   await assert.rejects(operatorLogin.login(signed(driverSubject),'driver',{email:courier.email,password,totpCode:'000000'}),/OPERATOR_DENIED/);
   await assert.rejects(requireLabOperatorMfa(usersPool,{sessionToken:unverifiedOwnerSession,secret:pepper,role:'merchant'}),/USERS_MFA_REQUIRED/);
   const driverCode=await seedMfa(courier,'courier');td.m4SessionToken=courier.session;
   await assert.rejects(operatorLogin.login(init,'merchant',{...credentials,totpCode:''}),/OPERATOR_DENIED/);
   assert.equal(await operatorLogin.canLogin(init,'merchant'),true);
   assert.equal(await operatorLogin.authorize(init,'merchant'),false);
   await assert.rejects(operatorLogin.runCreceOwner(init,'status',{}),/OPERATOR_DENIED/);
   const foreignAuth=async()=>({credentials:(await usersPool.query('SELECT failed_attempts,locked_until,updated_at FROM tala_users_v2.password_credentials WHERE account_id=$1',[foreign.id])).rows[0],sessions:(await usersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_users_v2.sessions WHERE account_id=$1',[foreign.id])).rows[0]?.n});
   const foreignBefore=await foreignAuth();
   await assert.rejects(operatorLogin.login(init,'merchant',{...credentials,email:foreign.email}),/OPERATOR_DENIED/);
   await assert.rejects(operatorLogin.login(init,'merchant',{...credentials,email:foreign.email,password:'Wrong-synthetic-password'}),/OPERATOR_DENIED/);
   assert.deepEqual(await foreignAuth(),foreignBefore);
   const m4ShortSessions=async()=> (await usersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_users_v2.sessions WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND expires_at-created_at=interval '5 minutes' AND mfa_verified",[owner.id])).rows[0]?.n;
   const m4Before=await m4ShortSessions();
   const m1SessionsBefore=(await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.sessions WHERE account_id=$1',[merchantId])).rows[0]?.n;
   credentials.totpCode=merchantCode();
   assert.deepEqual(await operatorLogin.login(init,'merchant',credentials),{authenticated:true,testOnly:true,commercialReady:false});
   assert.equal(await operatorLogin.authorize(init,'merchant'),true);
   assert.equal(await m4ShortSessions(),(m4Before??0)+1);
   assert.equal(await operatorLogin.authorize(init,'driver'),false);
   const reordered=new URLSearchParams([...new URLSearchParams(init)].reverse()).toString();
   assert.notEqual(reordered,init);assert.equal(await operatorLogin.authorize(reordered,'merchant'),false);
   assert.equal(await operatorLogin.authorize(init,'merchant'),true);
   const scopedSessions=(await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.sessions WHERE account_id=$1',[merchantId])).rows[0]?.n;
   assert.equal(scopedSessions,(m1SessionsBefore??0)+1);
   assert.equal((await ordersPool.query<{n:number}>("SELECT count(*)::int AS n FROM tala_core_v2.sessions WHERE account_id=$1 AND expires_at>clock_timestamp() AND expires_at<=clock_timestamp()+interval '5 minutes'",[merchantId])).rows[0]?.n,1);
   assert.deepEqual((await operatorLogin.run(init,{initData:init,role:'merchant',action:'queue'})).orders,[]);
   assert.deepEqual(await operatorLogin.runCreceOwner(init,'status',{}),{status:'not_requested',founderSeatGranted:false,marketingOptIn:false});
   // Real signed Telegram proof + reviewed MFA session, not a fake gateway.
   // This owner has no founder seat. Reads stay private; writes must fail.
   const profile=await operatorLogin.runCreceOwner(init,'owner-profile',{});
   assert.equal(profile.name,'Unified LAB');assert.equal(profile.publicPublished,false);assert.equal(profile.shareUrl,null);assert.equal(profile.editable,false);
   const catalog=await operatorLogin.runCreceOwner(init,'catalog-details',{afterProductId:null});
   assert.equal(catalog.editable,false);assert.equal(catalog.recoveryScope,null);
   assert.ok(catalog.products.some((p:{productId:string})=>p.productId===product.id));
   const branches=await operatorLogin.runCreceOwner(init,'branch-overview',{afterBranchId:null});
   assert.ok(branches.branches.some((b:{branchId:string})=>b.branchId===scope.branchId));
   const schedule=await operatorLogin.runCreceOwner(init,'branch-schedule',{branchId:scope.branchId});
   assert.equal(schedule.branchId,scope.branchId);assert.equal(schedule.editable,false);assert.equal(schedule.capacityConfirmed,false);
   const localStock=await operatorLogin.runCreceOwner(init,'branch-stock',{branchId:scope.branchId,afterVariantId:null});
   assert.equal(localStock.editable,false);assert.equal(localStock.recoveryScope,null);assert.equal(localStock.sharedStockIncluded,false);
   const closures=await operatorLogin.runCreceOwner(init,'branch-closures',{branchId:scope.branchId});
   assert.equal(closures.branchId,scope.branchId);assert.equal(closures.editable,false);
   await assert.rejects(operatorLogin.runCreceOwner(init,'owner-profile',{storeId:scope.storeId}),/M11_CRECE_OWNER_BRIDGE_DENIED/);
   await assert.rejects(operatorLogin.runCreceOwner(init,'branch-schedule',{branchId:uid()}));
   await assert.rejects(operatorLogin.runCreceOwner(reordered,'owner-profile',{}),/OPERATOR_DENIED/);
   const approvalFlags={TALA_CRECE_CATALOG_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY',TALA_CRECE_SCHEDULE_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY',TALA_CRECE_PROFILE_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_PROFILE_ONLY'};
   const priorApproval=Object.fromEntries(Object.keys(approvalFlags).map(k=>[k,process.env[k]]));
   try{
    Object.assign(creceEnv,approvalFlags);Object.assign(process.env,approvalFlags);
    assert.equal((await operatorLogin.runCreceOwner(init,'owner-profile',{})).editable,false);
    assert.equal((await operatorLogin.runCreceOwner(init,'catalog-details',{afterProductId:null})).recoveryScope,null);
    const deniedActions=[
     ['owner-profile-save',{expectedVersion:profile.version,name:'Unauthorized edit',description:''}],
     ['catalog-price',{variantId:uid(),expectedVersion:1,priceCents:5000}],
     ['catalog-stock',{variantId:uid(),operationId:uid(),delta:1,reason:'restock'}],
     ['branch-stock-adjust',{branchId:scope.branchId,variantId:uid(),operationId:uid(),delta:1,reason:'restock'}],
     ['branch-schedule-save',{branchId:scope.branchId,expectedVersion:schedule.version,days:Array.from({length:7},(_,weekday)=>({weekday,closed:true}))}],
     ['branch-active',{branchId:scope.branchId,expectedVersion:schedule.version,active:false}],
     ['branch-closure-create',{branchId:scope.branchId,operationId:uid(),startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString(),reason:'maintenance'}],
     ['branch-closure-cancel',{branchId:scope.branchId,closureId:uid()}]
    ] as const;
    for(const [action,payload] of deniedActions)await assert.rejects(operatorLogin.runCreceOwner(init,action,payload),/M11_CRECE_OWNER_BRIDGE_DENIED/);
    assert.equal((await operatorLogin.runCreceOwner(init,'owner-profile',{})).name,profile.name);
   }finally{for(const [key,value] of Object.entries(priorApproval)){delete (creceEnv as NodeJS.ProcessEnv)[key];if(value===undefined)delete process.env[key];else process.env[key]=value;}}

   await assert.rejects(operatorLogin.runCreceOwner(reordered,'status',{}),/OPERATOR_DENIED/);
   await assert.rejects(operatorLogin.runCreceOwner(init,'status',{storeId:scope.storeId}),/M11_CRECE_OWNER_BRIDGE_DENIED/);
   await assert.rejects(operatorLogin.runCreceOwner(init,'review',{}),/OPERATOR_DENIED/);
   creceEnv.TALA_TELEGRAM_CRECE_OWNER_APPROVAL='';
   await assert.rejects(operatorLogin.runCreceOwner(init,'status',{}),/OPERATOR_DENIED/);
   creceEnv.TALA_TELEGRAM_CRECE_OWNER_APPROVAL='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY';
   assert.deepEqual(await operatorLogin.logout(init,'merchant'),{authenticated:false,testOnly:true,commercialReady:false});
   assert.equal(await m4ShortSessions(),m4Before);
   assert.equal(await operatorLogin.authorize(init,'merchant'),false);
   await assert.rejects(operatorLogin.runCreceOwner(init,'status',{}),/OPERATOR_DENIED/);
   await assert.rejects(operatorLogin.login(init,'merchant',credentials),/OPERATOR_DENIED/); // consumed TOTP cannot be replayed
   assert.equal((await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.sessions WHERE account_id=$1',[merchantId])).rows[0]?.n,m1SessionsBefore);
   await assert.rejects(operatorLogin.run(init,{initData:init,role:'merchant',action:'queue'}));
   const driverInit=signed(driverSubject);
   const driverCredentials={email:courier.email,password,totpCode:driverCode()};
   assert.equal(await operatorLogin.canEnroll(init,'merchant'),false);
   await assert.rejects(operatorLogin.login(init,'merchant',credentials,true),/OPERATOR_DENIED/);
   assert.equal(await operatorLogin.canEnroll(driverInit,'driver'),true);
   await assert.rejects(operatorLogin.login(driverInit,'driver',driverCredentials),/OPERATOR_DENIED/);
   assert.equal(await operatorLogin.authorize(driverInit,'driver'),false);
   driverCredentials.totpCode=driverCode();
   await operatorLogin.login(driverInit,'driver',driverCredentials,true);
   assert.equal((await inspectReviewedOperatorRoster(loginEnv,tc,roster)).linked,2);
   assert.equal((await readTelegramIndependentOperatorLab(tc,td)).sessionIssued,false);
   assert.equal(await operatorLogin.authorize(driverInit,'driver'),true);
   await assert.rejects(operatorLogin.runCreceOwner(driverInit,'status',{}),/OPERATOR_DENIED/);
   assert.equal((await operatorLogin.run(driverInit,{initData:driverInit,role:'driver',action:'presence'})).online,false);
  }finally{try{await operatorLogin?.close();}finally{await creceSecurityPool.end();}}
  const driverBalance=await runTelegramIndependentFoodOperatorLab(tc,td,{action:'balance'});
  assert.ok('pendingMinor' in driverBalance&&'availableMinor' in driverBalance);
  assert.equal(driverBalance.availableMinor,'0');
  const photoFlags={TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL:'I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY',TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL:'I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY',TALA_TELEGRAM_MEDIA_APPROVAL:'I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'};
  const photoPrior=Object.fromEntries(Object.keys(photoFlags).map(k=>[k,process.env[k]]));
  const {mkdtemp,rm,realpath}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join:joinPath}=await import('node:path'),{crc32,deflateSync}=await import('node:zlib');
  const photoRoot=await realpath(await mkdtemp(joinPath(tmpdir(),'tala-independent-photo-')));
  try{
   Object.assign(process.env,photoFlags);
   const mediaConfig={...tc,photoRoot};
   const photos=await runTelegramIndependentFoodOperatorLab(mediaConfig,tm,{action:'photo-products'});
   assert.ok('products' in photos);assert.ok(photos.products.some(x=>x.productId===product.id&&x.storeId===store.id));
   await assert.rejects(runTelegramIndependentFoodOperatorLab(mediaConfig,tm,{action:'photo-upload',storeId:uid(),productId:product.id,pngBase64:'AAAA'}),/PHOTO_DENIED/);
   await assert.rejects(runTelegramIndependentFoodOperatorLab(mediaConfig,td,{action:'photo-products'}),/ACTION_DENIED/);
   const chunk=(type:string,data:Buffer)=>{const h=Buffer.alloc(8);h.writeUInt32BE(data.length);h.write(type,4);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([h.subarray(4),data])));return Buffer.concat([h,data,crc]);};
   const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=2;
   const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,255,0,0]))),chunk('IEND',Buffer.alloc(0))]);
   const upload={action:'photo-upload' as const,storeId:store.id,productId:product.id,pngBase64:png.toString('base64')};
   const first=await runTelegramIndependentFoodOperatorLab(mediaConfig,tm,upload),again=await runTelegramIndependentFoodOperatorLab(mediaConfig,tm,upload);
   assert.ok('photoId' in first&&'photoId' in again);assert.equal(first.photoId,again.photoId);assert.equal(first.status,'ready');assert.equal(again.replayed,true);
   const after=await runTelegramIndependentFoodOperatorLab(mediaConfig,tm,{action:'photo-products'});assert.ok('products' in after);assert.equal(after.products.find(x=>x.productId===product.id)?.hasPhoto,true);
  }finally{await rm(photoRoot,{recursive:true,force:true});for(const [k,v] of Object.entries(photoPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  const queue=await runTelegramIndependentFoodOperatorLab(tc,tm,{action:'queue'});
  assert.ok('orders' in queue);assert.deepEqual(queue.orders,[]);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,tm,{action:'presence'}),/ACTION_DENIED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,td,{action:'queue'}),/ACTION_DENIED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,{...tm,branchId:uid()},{action:'queue'}),/MERCHANT_BRANCH_NOT_LINKED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,{...tm,m4SessionToken:foreign.session},{action:'queue'}));
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,tm,{action:'advance',orderId:individualPending.orderId,expectedVersion:'1',operationId:uid(),target:'confirmed'}),/ORDER_SCOPE/);
  const before=await runTelegramIndependentFoodOperatorLab(tc,td,{action:'presence'});
  assert.ok('presenceVersion' in before);assert.equal(before.online,false);
  await runTelegramIndependentFoodOperatorLab(tc,td,{action:'toggle',online:true,expectedVersion:before.presenceVersion,operationId:uid()});
  assert.equal((await driver.readLogistics({sessionToken:courier.session})).online,true);
  assert.deepEqual((await driver.listAssigned({sessionToken:courier.session})).orders,[]);
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_FORBIDDEN'));
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
  await driver.revoke({sessionToken:courier.session,operationId:uid()});
  await assert.rejects(inspectReviewedOperatorRoster(loginEnv,tc,roster),/OPERATOR_DENIED/);
  await assert.rejects(readTelegramIndependentOperatorLab(tc,td),/DRIVER_LINK_REVOKED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,td,{action:'presence'}),/DRIVER_LINK_REVOKED/);
  await assert.rejects(driver.readLogistics({sessionToken:courier.session}),denied('M11_DRIVER_LINK_REVOKED'));
  await merchant.revoke({sessionToken:owner.session,operationId:uid()});
  await assert.rejects(readTelegramIndependentOperatorLab(tc,tm),/IDENTITY_LINK_REVOKED/);
  await assert.rejects(runTelegramIndependentFoodOperatorLab(tc,tm,{action:'queue'}),/IDENTITY_LINK_REVOKED/);
  await assert.rejects(merchant.resolveReadScope({...scope,sessionToken:owner.session}),denied('M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(tables.rotateQr(owner.session,{...scope,tableId:table.tableId,expectedVersion:table.version,operationId:uid()}),denied('M11_IDENTITY_LINK_REVOKED'));
 }finally{await state?.close();for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([usersPool.end(),ordersPool.end(),restaurantsPool.end(),integrationPool.end(),paymentsPool.end(),financePool.end()]);}
});
