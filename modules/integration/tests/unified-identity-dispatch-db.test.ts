import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {createMerchantIdentityBridgeLab} from '../adapters/merchant-identity-bridge-lab.js';
import {createDriverIdentityBridgeLab} from '../adapters/driver-identity-bridge-lab.js';
import {dispatchVerifiedStripeTestOrder} from '../adapters/stripe-test-dispatch-lab.js';
import {registerCredentialedPendingUser,loginLabUser} from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge} from '../../users/src/store.js';
import {hashPassword,issueSession} from '../../../src/modules/orders/lab-auth.js';
import {createStore,createBranch} from '../../restaurants/src/stores.js';
import {IntegrationError} from '../src/events.js';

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
test('unified M4/M1/M6/M11 identity bridge uses authorized merchant and driver accounts, revocation and guarded dispatch',{skip:!enabled,timeout:120000},async()=>{
 const usersPool=new pg.Pool({connectionString:urls.users}),ordersPool=new pg.Pool({connectionString:urls.orders}),restaurantsPool=new pg.Pool({connectionString:urls.restaurants}),integrationPool=new pg.Pool({connectionString:urls.integration}),paymentsPool=new pg.Pool({connectionString:urls.payments});
 const config={usersPool,ordersPool,restaurantsPool,integrationPool,paymentsPool,usersPasswordPepper:pepper};
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'false'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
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
  await ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1,false)',[driverId]);
  const dp={m4SessionToken:courier.session,m1SessionToken:await issueSession(ordersPool,driverId)};
  await assert.rejects(driver.link(dp),denied('M11_DRIVER_NOT_APPROVED'));
  await ordersPool.query('UPDATE tala_core_v2.driver_profiles SET approved=true WHERE account_id=$1',[driverId]);
  assert.equal((await driver.link(dp)).linked,true);
  const before=await driver.readLogistics({sessionToken:courier.session});
  assert.equal(before.online,false);
  await driver.changePresence({sessionToken:courier.session,online:true,expectedVersion:before.presenceVersion,operationId:uid()});
  assert.equal((await driver.readLogistics({sessionToken:courier.session})).online,true);
  assert.deepEqual((await driver.listAssigned({sessionToken:courier.session})).orders,[]);
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_FORBIDDEN'));
  process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED='true';
  await assert.rejects(dispatchVerifiedStripeTestOrder(config,{authenticated:true,canDispatchStripeTest:true},uid(),[driverId]),denied('M11_STRIPE_DISPATCH_NOT_VERIFIED'));
  await driver.revoke({sessionToken:courier.session,operationId:uid()});
  await assert.rejects(driver.readLogistics({sessionToken:courier.session}),denied('M11_DRIVER_LINK_REVOKED'));
  await merchant.revoke({sessionToken:owner.session,operationId:uid()});
  await assert.rejects(merchant.resolveReadScope({...scope,sessionToken:owner.session}),denied('M11_IDENTITY_LINK_REVOKED'));
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await Promise.all([usersPool.end(),ordersPool.end(),restaurantsPool.end(),integrationPool.end(),paymentsPool.end()]);}
});
