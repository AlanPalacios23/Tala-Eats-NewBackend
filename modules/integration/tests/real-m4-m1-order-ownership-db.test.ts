import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {IntegrationError} from '../src/events.js';
import {createIdentitySecurityLabGate} from '../adapters/identity-security-lab.js';
import {cancelLinkedM4CashOrderLab} from '../adapters/customer-cancel-lab.js';
import {linkControlledCustomerAccounts,createVerifiedM1OwnershipResolver,
 revokeLinkedCustomerAccount,type IdentityLinkConfig}
 from '../adapters/order-ownership-lab.js';
import {registerCredentialedPendingUser,loginLabUser,logoutLabSession}
 from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge}
 from '../../users/src/store.js';
import {hashPassword,issueSession,resolveSession,tokenHash}
 from '../../../src/modules/orders/lab-auth.ts';
import {createCashOrder}
 from '../../../src/modules/orders/checkout.ts';
import type {SecurityConfig} from '../../security/src/gate.js';

const integrationUrl=process.env.INTEGRATION_CI_URL??'';
const usersUrl=process.env.USERS_CI_URL??'';
const coreUrl=process.env.CORE_CI_URL??'';
const securityUrl=process.env.SECURITY_CI_URL??'';
const enabled=integrationUrl.includes('/tala_integration_v2_test')&&
 usersUrl.includes('/tala_users_v2_test')&&
 coreUrl.includes('/tala_core_v2_test')&&
 securityUrl.includes('/tala_security_v2_test');
const uid=()=>randomUUID();
const password='Tala-M11-Owners#2026-Strong';
const errorCode=(error:unknown,code:string)=>
 error instanceof IntegrationError&&error.code===code;

async function makeM4Account(pool:pg.Pool,email:string,
 passwordPepper:Buffer,emailSecret:Buffer){
 const created=await registerCredentialedPendingUser(pool,{
  email,displayName:'Cliente M11 LAB4',password,
  secret:passwordPepper,idempotencyKey:uid()
 });
 const issued=await issueLabEmailChallenge(pool,{
  userId:created.user.id,secret:emailSecret
 });
 await verifyLabEmailChallenge(pool,{
  userId:created.user.id,actorId:created.user.id,
  token:issued.token,secret:emailSecret,expectedVersion:1,
  idempotencyKey:uid()
 });
 const logged=await loginLabUser(pool,{email,password,secret:passwordPepper});
 return {id:created.user.id,session:logged.sessionToken};
}
async function makeM1Customer(pool:pg.Pool,email:string){
 const hashed=await hashPassword(password);
 const rows=await pool.query<{id:string}>(
  'INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) '+
  "VALUES($1,'Cliente Legacy M1',$2,'customer') RETURNING id",[email,hashed]);
 const id=rows.rows[0]!.id;
 const session=await issueSession(pool,id);
 assert.equal((await resolveSession(pool,session))?.id,id);
 return {id,session};
}
async function makeM1Order(pool:pg.Pool,buyerId:string){
 const restaurant=await pool.query<{id:string}>(
  'INSERT INTO tala_core_v2.restaurants(name,is_open) '+
  "VALUES('LAB4 Tienda',true) RETURNING id");
 const restaurantId=restaurant.rows[0]!.id;
 const product=await pool.query<{id:string}>(
  'INSERT INTO tala_core_v2.catalog_products '+
  '(restaurant_id,name,price_minor,stock,is_available) '+
  "VALUES($1::uuid,'Producto LAB4',7500,20,true) RETURNING id",
  [restaurantId]);
 const order=await createCashOrder(pool,buyerId,{
  restaurantId,fulfillment:'pickup',paymentMethod:'cash',
  lines:[{productId:product.rows[0]!.id,quantity:1}],
  idempotencyKey:'m11-ownership-'+uid()
 });
 assert.equal(order.order.buyerId,buyerId);
 assert.equal(order.order.paymentStatus,'pending');
 return order.order.id;
}
function pools(){
 const integrationPool=new pg.Pool({connectionString:integrationUrl,max:12});
 const usersPool=new pg.Pool({connectionString:usersUrl,max:12});
 const ordersPool=new pg.Pool({connectionString:coreUrl,max:12});
 const securityPool=new pg.Pool({connectionString:securityUrl,max:12});
 const pepper=randomBytes(32),emailSecret=randomBytes(32);
 const config:IdentityLinkConfig={
  integrationPool,usersPool,ordersPool,usersPasswordPepper:pepper
 };
 const security:SecurityConfig={pool:securityPool,
  keyring:{gate01:randomBytes(32)},pseudonymKey:randomBytes(32)};
 return {config,security,pepper,emailSecret,
  close:()=>Promise.all([integrationPool.end(),usersPool.end(),
   ordersPool.end(),securityPool.end()])};
}

test('M11 LAB4: dual active M4/M1 sessions link customers; REAL M1 order scope + M9 grant',
 {skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 try{
  const emailA='owner.'+uid()+'@example.com';
  const emailB='owner.'+uid()+'@example.com';
  const m4a=await makeM4Account(lab.config.usersPool,emailA,
   lab.pepper,lab.emailSecret);
  const m4b=await makeM4Account(lab.config.usersPool,emailB,
   lab.pepper,lab.emailSecret);
  const m1a=await makeM1Customer(lab.config.ordersPool,emailA);
  const m1b=await makeM1Customer(lab.config.ordersPool,emailB);
  const orderA=await makeM1Order(lab.config.ordersPool,m1a.id);
  const orderB=await makeM1Order(lab.config.ordersPool,m1b.id);
  const linked=await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4a.session,m1SessionToken:m1a.session
  });
  assert.equal(linked.linked,true);
  assert.equal(linked.replayed,false);
  assert.equal(linked.m4UserId,m4a.id);
  assert.equal(linked.m1CustomerId,m1a.id);
  assert.equal((await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4a.session,m1SessionToken:m1a.session
  })).replayed,true);
  await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4b.session,m1SessionToken:m1b.session
  });

  const gate=createIdentitySecurityLabGate({
   usersPool:lab.config.usersPool,usersPasswordPepper:lab.pepper,
   security:lab.security,grantKeyId:'gate01',
   verifyOwnershipFromHost:createVerifiedM1OwnershipResolver(lab.config)
  });
  const authorized=await gate.authorizeLabOrderCancel({
   sessionToken:m4a.session,orderId:orderA
  });
  assert.equal(authorized.authorized,true);
  assert.equal(authorized.orderMutationPerformed,false);
  assert.equal(authorized.resourceId,orderA);
  await assert.rejects(gate.authorizeLabOrderCancel({
   sessionToken:m4a.session,orderId:orderB
  }),e=>errorCode(e,'M11_OWNERSHIP_NOT_VERIFIED'));
  await assert.rejects(gate.authorizeLabOrderCancel({
   sessionToken:m4b.session,orderId:orderA
  }),e=>errorCode(e,'M11_OWNERSHIP_NOT_VERIFIED'));
  await assert.rejects(gate.authorizeLabOrderCancel({
   sessionToken:m4a.session,orderId:uid()
  }),e=>errorCode(e,'M11_OWNERSHIP_NOT_VERIFIED'));
  const count=await lab.security.pool.query<{n:number}>(
   "SELECT count(*)::int AS n FROM tala_security_v2.audit_events "+
   "WHERE action='orders.cancel' AND decision='allow'");
  assert.ok(count.rows[0]!.n>=1);

  const rows=await lab.config.integrationPool.query<
   {m4_user_id:string,m1_customer_id:string,proof_method:string}>(
   'SELECT m4_user_id,m1_customer_id,proof_method '+
   'FROM tala_integration_v2.customer_identity_links '+
   'WHERE m4_user_id=$1::uuid',[m4a.id]);
  assert.equal(rows.rows[0]?.m1_customer_id,m1a.id);
  assert.equal(rows.rows[0]?.proof_method,'dual_active_sessions_lab');
  assert.ok(!JSON.stringify(rows.rows).includes(emailA));
  assert.ok(!JSON.stringify(rows.rows).includes(m4a.session));
  assert.ok(!JSON.stringify(rows.rows).includes(m1a.session));

  await logoutLabSession(lab.config.usersPool,{
   sessionToken:m4a.session,secret:lab.pepper
  });
  await assert.rejects(gate.authorizeLabOrderCancel({
   sessionToken:m4a.session,orderId:orderA
  }),e=>errorCode(e,'M11_IDENTITY_NOT_AUTHENTICATED'));
 }finally{await lab.close();}
});

test('M11 LAB4: email equality is insufficient; BOTH valid customer sessions required',
 {skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 try{
  const a='unmatched.'+uid()+'@example.com';
  const b='unmatched.'+uid()+'@example.com';
  const m4=await makeM4Account(lab.config.usersPool,a,
   lab.pepper,lab.emailSecret);
  const m1=await makeM1Customer(lab.config.ordersPool,b);
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:m1.session
  }),e=>errorCode(e,'M11_IDENTITY_EMAIL_MISMATCH'));
  const m1same=await makeM1Customer(lab.config.ordersPool,a);
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:'f'.repeat(64)
  }),e=>errorCode(e,'M11_DUAL_SESSION_REQUIRED'));
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:'invalid',m1SessionToken:m1same.session
  }),e=>errorCode(e,'M11_DUAL_SESSION_REQUIRED'));
  // A previously valid M1 session must not be usable after expiry.
  await lab.config.ordersPool.query(
   "UPDATE tala_core_v2.sessions SET expires_at=clock_timestamp()-interval '1 second' "+
   "WHERE token_hash=$1",[tokenHash(m1same.session)]);
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:m1same.session
  }),e=>errorCode(e,'M11_DUAL_SESSION_REQUIRED'));
  const freshM1Session=await issueSession(lab.config.ordersPool,m1same.id);
  const ok=await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:freshM1Session
  });
  assert.equal(ok.linked,true);

  // Independent second active M4 account cannot seize the existing M1 link.
  // Different emails are also rejected before hitting the unique constraint.
  const second=await makeM4Account(lab.config.usersPool,b,
   lab.pepper,lab.emailSecret);
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:second.session,m1SessionToken:freshM1Session
  }),e=>errorCode(e,'M11_IDENTITY_EMAIL_MISMATCH'));
  const stored=await lab.config.integrationPool.query<{n:number}>(
   'SELECT count(*)::int AS n FROM tala_integration_v2.customer_identity_links '+
   'WHERE m1_customer_id=$1::uuid',[m1same.id]);
  assert.equal(stored.rows[0]?.n,1);
 }finally{await lab.close();}
});

test('M11 LAB4: M1 disabled or revoked link denies even with active M4 session',
 {skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 try{
  const email='revocation.'+uid()+'@example.com';
  const m4=await makeM4Account(lab.config.usersPool,email,
   lab.pepper,lab.emailSecret);
  const m1=await makeM1Customer(lab.config.ordersPool,email);
  const owned=await makeM1Order(lab.config.ordersPool,m1.id);
  await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:m1.session
  });
  const owner=createVerifiedM1OwnershipResolver(lab.config);
  assert.equal((await owner({subjectId:m4.id,orderId:owned}))?.allowed,true);
  await lab.config.ordersPool.query(
   'UPDATE tala_core_v2.accounts SET is_active=false WHERE id=$1::uuid',
   [m1.id]);
  assert.equal(await owner({subjectId:m4.id,orderId:owned}),null);
  await lab.config.ordersPool.query(
   'UPDATE tala_core_v2.accounts SET is_active=true WHERE id=$1::uuid',
   [m1.id]);
  await assert.rejects(revokeLinkedCustomerAccount(lab.config,{
   authenticated:false,canRevokeIdentityLinks:true
  },m4.id,'owner_request'),e=>errorCode(e,'M11_FORBIDDEN'));
  const revoked=await revokeLinkedCustomerAccount(lab.config,{
   authenticated:true,canRevokeIdentityLinks:true
  },m4.id,'owner_request');
  assert.equal(revoked.revoked,true);
  assert.equal(revoked.replayed,false);
  assert.equal((await revokeLinkedCustomerAccount(lab.config,{
   authenticated:true,canRevokeIdentityLinks:true
  },m4.id,'owner_request')).replayed,true);
  assert.equal(await owner({subjectId:m4.id,orderId:owned}),null);
  await assert.rejects(linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:m1.session
  }),e=>errorCode(e,'M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(lab.config.integrationPool.query(
   'UPDATE tala_integration_v2.customer_identity_links '+
   'SET m1_customer_id=$1::uuid WHERE m4_user_id=$2::uuid',
   [uid(),m4.id]),/M11_EVENT_IMMUTABLE/);
  await assert.rejects(lab.config.integrationPool.query(
   'DELETE FROM tala_integration_v2.customer_link_revocations '+
   'WHERE m4_user_id=$1::uuid',[m4.id]),/M11_EVENT_IMMUTABLE/);
 }finally{await lab.close();}
});

test('M11 RC3: real M4/M9-authorized M1 CASH cancel is idempotent and restocks',
 {skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 try{
  const email='cancel.'+uid()+'@example.com';
  const m4=await makeM4Account(lab.config.usersPool,email,
   lab.pepper,lab.emailSecret);
  const m1=await makeM1Customer(lab.config.ordersPool,email);
  const orderId=await makeM1Order(lab.config.ordersPool,m1.id);
  await linkControlledCustomerAccounts(lab.config,{
   m4SessionToken:m4.session,m1SessionToken:m1.session
  });
  const old=await lab.config.ordersPool.query<{version:string}>(
   'SELECT version::text FROM tala_core_v2.orders WHERE id=$1::uuid',[orderId]);
  const version=BigInt(old.rows[0]!.version);
  const key='m11-rc3-cancel-'+uid();
  const input={m4SessionToken:m4.session,orderId,expectedVersion:version,
   commandKey:key};
  const config={...lab.config,security:lab.security,grantKeyId:'gate01'};
  const first=await cancelLinkedM4CashOrderLab(config,input);
  assert.equal(first.status,'cancelled');
  assert.equal(first.replayed,false);
  assert.equal(first.authorizedBy,'M4_M9_M1_LAB');
  assert.equal(first.commercialReady,false);
  assert.equal(first.paymentRefundPerformed,false);
  // Both stock compensation and order event/outbox happen once in M1 tx.
  const products=await lab.config.ordersPool.query<{stock:number}>(
   'SELECT c.stock FROM tala_core_v2.order_lines l '+
   'JOIN tala_core_v2.catalog_products c ON c.id=l.product_id '+
   'WHERE l.order_id=$1::uuid',[orderId]);
  assert.equal(products.rows[0]?.stock,20);
  const events=await lab.config.ordersPool.query<{count:number}>(
   'SELECT count(*)::int AS count FROM tala_core_v2.order_events '+
   "WHERE order_id=$1::uuid AND new_status='cancelled'",[orderId]);
  assert.equal(events.rows[0]?.count,1);
  const replay=await cancelLinkedM4CashOrderLab(config,input);
  assert.equal(replay.status,'cancelled');
  assert.equal(replay.replayed,true);
  const after=await lab.config.ordersPool.query<{stock:number}>(
   'SELECT c.stock FROM tala_core_v2.order_lines l '+
   'JOIN tala_core_v2.catalog_products c ON c.id=l.product_id '+
   'WHERE l.order_id=$1::uuid',[orderId]);
  assert.equal(after.rows[0]?.stock,20);
  // A different authenticated M4 user cannot inherit the buyer's rights.
  const stranger=await makeM4Account(lab.config.usersPool,
   'stranger.'+uid()+'@example.com',lab.pepper,lab.emailSecret);
  await assert.rejects(cancelLinkedM4CashOrderLab(config,{
   ...input,m4SessionToken:stranger.session
  }),e=>errorCode(e,'M11_OWNERSHIP_NOT_VERIFIED'));
  const revoked=await revokeLinkedCustomerAccount(lab.config,{
   authenticated:true,canRevokeIdentityLinks:true
  },m4.id,'owner_request');
  assert.equal(revoked.revoked,true);
  await assert.rejects(cancelLinkedM4CashOrderLab(config,input),
   e=>errorCode(e,'M11_OWNERSHIP_NOT_VERIFIED'));
 }finally{await lab.close();}
});

import {createHmac} from 'node:crypto';
import {linkTelegramCustomerLab,readTelegramCustomerLinkLab,revokeTelegramCustomerLab} from '../adapters/telegram-identity-lab.js';
import {readTelegramOrderTrackingLab} from '../adapters/telegram-tracking-lab.js';
test('Telegram LAB: dual proof, owned order tracking, account isolation and revocation',{skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB'};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const email='telegram.'+uid()+'@example.test';
  const a=await makeM4Account(lab.config.usersPool,email,lab.pepper,lab.emailSecret);
  const b=await makeM1Customer(lab.config.ordersPool,email);
  await linkControlledCustomerAccounts(lab.config,{m4SessionToken:a.session,m1SessionToken:b.session});
  const order=await makeM1Order(lab.config.ordersPool,b.id);
  const other=await makeM1Customer(lab.config.ordersPool,'other.'+uid()+'@example.test');
  const otherOrder=await makeM1Order(lab.config.ordersPool,other.id);
  const botToken='123456:'+randomBytes(32).toString('base64url');
  const config={...lab.config,botToken,subjectKey:randomBytes(32),allowed:new Set(['123456789','987654321'])};
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:a.session};
  await assert.rejects(readTelegramCustomerLinkLab(config,proof),/LINK_DENIED/);
  assert.equal((await linkTelegramCustomerLab(config,proof)).paymentAuthorized,false);
  assert.equal((await linkTelegramCustomerLab(config,proof)).linked,true);
  assert.equal((await readTelegramOrderTrackingLab(config,{...proof,orderId:order})).orderId,order);
  await assert.rejects(readTelegramOrderTrackingLab(config,{...proof,orderId:otherOrder}));
  await assert.rejects(linkTelegramCustomerLab(config,{...proof,initData:signed(987654321)}),/LINK_DENIED/);
  assert.equal((await revokeTelegramCustomerLab(config,proof)).revoked,true);
  await assert.rejects(readTelegramOrderTrackingLab(config,{...proof,orderId:order}),/LINK_DENIED/);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await lab.close();
 }
});

import {linkTelegramExistingAccountLab,readTelegramExistingAccountLab} from '../adapters/telegram-account-onboarding-lab.js';
test('Telegram LAB: onboarding existing customer requires durable current consent and independently authenticated accounts',{skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:integrationUrl};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 type StatePort={commit:(id:number,updateId:number,session:unknown,opts?:{withdrawal:boolean})=>Promise<boolean>;close:()=>Promise<void>};
 let state:StatePort|undefined;
 try{
  const email='onboarding.'+uid()+'@example.test',a=await makeM4Account(lab.config.usersPool,email,lab.pepper,lab.emailSecret),b=await makeM1Customer(lab.config.ordersPool,email);
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000;
  const botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']);
  const config={...lab.config,botToken,allowed,subjectKey:randomBytes(32)};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed}) as StatePort;
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789),sessionToken:a.session,m1SessionToken:b.session};
  await assert.rejects(linkTelegramExistingAccountLab(config,proof),/CURRENT_CONSENT_REQUIRED/);
  const acceptedAt=Date.now();
  await state.commit(123456789,1,{onboarding:{version:POLICY_VERSION,acceptedAt,role:'merchant'}});
  await assert.rejects(linkTelegramExistingAccountLab(config,proof),/CURRENT_CONSENT_REQUIRED/);
  await state.commit(123456789,2,{onboarding:{version:POLICY_VERSION,acceptedAt,role:'customer'}});
  await assert.rejects(linkTelegramExistingAccountLab(config,{...proof,m1SessionToken:'invalid'}));
  const result=await linkTelegramExistingAccountLab(config,proof);
  assert.equal(result.accountLinked,true);assert.equal(result.paymentAuthorized,false);assert.equal(result.displayName,'Cliente M11 LAB4');
  assert.equal((await readTelegramExistingAccountLab(config,proof)).identityVerified,true);
  await assert.rejects(readTelegramExistingAccountLab(config,{...proof,initData:signed(987654321)}),/CURRENT_CONSENT_REQUIRED/);
  await logoutLabSession(lab.config.usersPool,{sessionToken:a.session,secret:lab.pepper});
  await assert.rejects(readTelegramExistingAccountLab(config,proof));
  await state.commit(123456789,3,{}, {withdrawal:true});
  await assert.rejects(readTelegramExistingAccountLab(config,proof),/CURRENT_CONSENT_REQUIRED/);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await state?.close();await lab.close();
 }
});

import {createTelegramCustomerAccessLab} from '../adapters/telegram-customer-access-lab.js';
import {provisionTelegramEnrolledCustomerLab} from '../adapters/telegram-provision-customer-lab.js';
import {registerTelegramPendingCustomerLab,issueTelegramEnrollmentChallengeLab,verifyTelegramEnrollmentLab,loginTelegramEnrolledCustomerLab} from '../adapters/telegram-registration-lab.js';
import {readTelegramCustomerSpaceLab,updateTelegramCustomerProfileLab,saveTelegramAddressLab,updateTelegramAddressLab,defaultTelegramAddressLab,deleteTelegramAddressLab,updateTelegramPreferencesLab} from '../adapters/telegram-customer-space-lab.js';
test('Telegram LAB: new M4 registration, email fixture, login, linked profile and private address book',{skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_REGISTRATION_APPROVAL:'I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY',TALA_TELEGRAM_PROVISION_APPROVAL:'I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY',TALA_TELEGRAM_BROWSER_APPROVAL:'I_APPROVE_SYNTHETIC_LOOPBACK_CUSTOMER_ACCESS_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:integrationUrl};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 type StatePort={commit:(id:number,updateId:number,session:unknown,opts?:{withdrawal:boolean})=>Promise<boolean>;close:()=>Promise<void>};
 let state:StatePort|undefined;
 try{
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000;
  const botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']);
  const config={...lab.config,botToken,allowed,subjectKey:randomBytes(32),emailSecret:lab.emailSecret};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed}) as StatePort;
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const proof={initData:signed(123456789)},other={initData:signed(987654321)};
  const input={...proof,email:'new.'+uid()+'@example.test',displayName:'Cliente Nuevo DEMO',password};
  await assert.rejects(registerTelegramPendingCustomerLab(config,input),/CURRENT_CONSENT_REQUIRED/);
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  await state.commit(123456789,1,{onboarding:consent});await state.commit(987654321,2,{onboarding:consent});
  await assert.rejects(registerTelegramPendingCustomerLab(config,{...input,email:'no-real-delivery@example.com'}),/SYNTHETIC_EMAIL_REQUIRED/);
  assert.equal((await registerTelegramPendingCustomerLab(config,input)).status,'pending_verification');
  assert.equal((await registerTelegramPendingCustomerLab(config,input)).replayed,true);
  await assert.rejects(registerTelegramPendingCustomerLab(config,{...input,password:password+'x'}));
  await assert.rejects(registerTelegramPendingCustomerLab(config,{...input,...other}));
  await assert.rejects(loginTelegramEnrolledCustomerLab(config,input),/ENROLLMENT_LOGIN_DENIED/);
  const messages:{to:string;token:string}[]=[];
  await issueTelegramEnrollmentChallengeLab(config,proof,async m=>{messages.push(m);});
  const mail=messages[0];assert.ok(mail);assert.equal(mail.to,input.email);assert.ok(mail.token);
  await assert.rejects(verifyTelegramEnrollmentLab(config,{...other,token:mail!.token,idempotencyKey:uid()}),/ENROLLMENT_REQUIRED/);
  await assert.rejects(verifyTelegramEnrollmentLab(config,{...proof,token:'A'.repeat(43),idempotencyKey:uid()}));
  assert.equal((await verifyTelegramEnrollmentLab(config,{...proof,token:mail!.token,idempotencyKey:uid()})).emailVerified,true);
  await assert.rejects(loginTelegramEnrolledCustomerLab(config,{...input,password:'incorrect'}));
  const login=await loginTelegramEnrolledCustomerLab(config,input);
  const auth={...proof,sessionToken:login.sessionToken};
  await assert.rejects(readTelegramCustomerSpaceLab(config,auth));
  await assert.rejects(provisionTelegramEnrolledCustomerLab(config,{...other,sessionToken:login.sessionToken}),/PROJECTION_DENIED/);
  assert.equal((await provisionTelegramEnrolledCustomerLab(config,auth)).accountLinked,true);
  assert.equal((await provisionTelegramEnrolledCustomerLab(config,auth)).accountLinked,true);
  const projection=await lab.config.ordersPool.query<{id:string;session_count:number}>("SELECT a.id,(SELECT count(*)::int FROM tala_core_v2.sessions s WHERE s.account_id=a.id) AS session_count FROM tala_core_v2.accounts a JOIN tala_core_v2.telegram_demo_customer_projections p ON p.account_id=a.id WHERE a.email=$1",[input.email]);
  assert.equal(projection.rowCount,1);assert.equal(projection.rows[0]?.session_count,0);
  assert.equal((await readTelegramCustomerSpaceLab(config,auth)).profile.displayName,input.displayName);
  const profile=await updateTelegramCustomerProfileLab(config,{...auth,displayName:'Cliente DEMO actualizado',expectedVersion:2,idempotencyKey:uid()});
  assert.equal(profile.version,3);
  const address={label:'DEMO Casa',street:'Calle de prueba 1',exterior:'10',neighborhood:'Colonia DEMO',city:'Tala',state:'Jalisco',postalCode:'00000'};
  const saved=await saveTelegramAddressLab(config,{...auth,address,idempotencyKey:uid()});
  const second=await saveTelegramAddressLab(config,{...auth,address:{...address,label:'DEMO Trabajo'},idempotencyKey:uid()});
  assert.equal(saved.address.isDefault,true);
  assert.equal((await readTelegramCustomerSpaceLab(config,auth)).addresses.length,2);
  await assert.rejects(readTelegramCustomerSpaceLab(config,{...other,sessionToken:login.sessionToken}));
  await defaultTelegramAddressLab(config,{...auth,addressId:second.address.id});
  const space=await readTelegramCustomerSpaceLab(config,auth);
  assert.equal(space.addresses[0]?.id,second.address.id);
  await updateTelegramAddressLab(config,{...auth,addressId:second.address.id,address:{...address,label:'DEMO Oficina'},expectedVersion:space.addresses[0]!.version});
  await deleteTelegramAddressLab(config,{...auth,addressId:second.address.id});
  assert.equal((await readTelegramCustomerSpaceLab(config,auth)).addresses[0]?.id,saved.address.id);
  const prefs=await updateTelegramPreferencesLab(config,{...auth,locale:'es-MX',marketingOptIn:false});
  assert.equal(prefs.marketingOptIn,false);
  const access=createTelegramCustomerAccessLab(config,async()=>{throw Error('UNEXPECTED_MAIL');});
  const {createMiniAppServer}=await import(new URL('../../../src/modules/telegram/miniapp-server.mjs',import.meta.url).href);
  const server=createMiniAppServer({token:botToken,allowed,state:{get:()=>({onboarding:consent})},access:{has:()=>true,grant:()=>{}},customerAccess:access}) as import('node:http').Server;
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
   const origin='http://127.0.0.1:'+(server.address() as import('node:net').AddressInfo).port;
   const send=(action:string,body:Record<string,unknown>,initData=proof.initData,cookie='',requestOrigin=origin)=>fetch(origin+'/telegram/api/customer',{method:'POST',headers:{'Content-Type':'application/json',Origin:requestOrigin,'X-Tala-Demo-Client':'miniapp-lab',Cookie:cookie},body:JSON.stringify({action,initData,body})});
   assert.equal((await send('login',{email:input.email,password},proof.initData,'','https://example.test')).status,403);
   assert.equal((await send('profile',{})).status,401);
   const browser=await send('login',{email:input.email,password});
   assert.equal(browser.status,200);
   const rawCookie=browser.headers.get('set-cookie')??'';
   assert.match(rawCookie,/HttpOnly; SameSite=Strict/);
   const cookie=rawCookie.split(';')[0]!;
   const response=await browser.text();assert.doesNotMatch(response,/sessionToken|password|handle/);
   assert.equal((await send('profile',{},other.initData,cookie)).status,401);
   const view=await send('profile',{},proof.initData,cookie);assert.equal(view.status,200);
   assert.match(await view.text(),/Cliente DEMO actualizado/);
   const logout=await send('logout',{},proof.initData,cookie);assert.equal(logout.status,200);
   assert.match(logout.headers.get('set-cookie')??'',/Max-Age=0/);
   assert.equal((await send('profile',{},proof.initData,cookie)).status,401);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));await access.close();}
  const conflicting={...other,email:'collision.'+uid()+'@example.test',displayName:'Otro cliente DEMO',password};
  const legacy=await makeM1Customer(lab.config.ordersPool,conflicting.email);
  await registerTelegramPendingCustomerLab(config,conflicting);
  const secondMail:{to:string;token:string}[]=[];
  await issueTelegramEnrollmentChallengeLab(config,other,async m=>{secondMail.push(m)});
  await verifyTelegramEnrollmentLab(config,{...other,token:secondMail[0]!.token,idempotencyKey:uid()});
  const otherLogin=await loginTelegramEnrolledCustomerLab(config,conflicting);
  await assert.rejects(provisionTelegramEnrolledCustomerLab(config,{...other,sessionToken:otherLogin.sessionToken}),/EXISTING_ACCOUNT_REQUIRES_DUAL_LOGIN/);
  assert.equal((await resolveSession(lab.config.ordersPool,legacy.session))?.id,legacy.id);
  await state.commit(123456789,3,{}, {withdrawal:true});
  await assert.rejects(readTelegramCustomerSpaceLab(config,auth),/CURRENT_CONSENT_REQUIRED/);
 }finally{
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await state?.close();await lab.close();
 }
});


import {createTelegramDemoAccountPort} from '../adapters/telegram-demo-account-runtime.js';
test('RC9 signed Mini App opens synthetic customer through existing M4 and M1; rejects wrong origin, role and tamper',{skip:!enabled,timeout:120000},async()=>{
 const lab=pools();
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY',TALA_TELEGRAM_IDENTITY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB',TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL:'I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY',TALA_TELEGRAM_REGISTRATION_APPROVAL:'I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY',TALA_TELEGRAM_PROVISION_APPROVAL:'I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:integrationUrl};
 const prior=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 type StatePort={get:(id:number)=>unknown;commit:(id:number,updateId:number,session:unknown,opts?:{withdrawal:boolean})=>Promise<boolean>;close:()=>Promise<void>};
 let state:StatePort|undefined;
 try{
  const botId=Number(BigInt('0x'+randomBytes(5).toString('hex')))+100000,botToken=botId+':'+randomBytes(32).toString('base64url'),allowed=new Set(['123456789','987654321']);
  const config={...lab.config,botToken,allowed,subjectKey:randomBytes(32),emailSecret:lab.emailSecret};
  const {openTelegramPostgresState}=await import(new URL('../adapters/telegram-pg-state.mjs',import.meta.url).href);
  const {POLICY_VERSION}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  state=await openTelegramPostgresState(process.env,{botId,token:botToken,allowed}) as StatePort;
  const consent={version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'};
  await state.commit(123456789,1,{onboarding:consent});
  await state.commit(987654321,2,{onboarding:{...consent,role:'merchant'}});
  const signed=(id:number)=>{
   const data={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})};
   const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(botToken).digest()).update('auth_date='+data.auth_date+'\nuser='+data.user).digest('hex');
   return new URLSearchParams({...data,hash}).toString();
  };
  const port=createTelegramDemoAccountPort(config,randomBytes(32));
  const {createMiniAppServer}=await import(new URL('../../../src/modules/telegram/miniapp-server.mjs',import.meta.url).href);
  const origin='https://telegram.example.test';
  const server=createMiniAppServer({token:botToken,allowed,state,demoAccount:{port,origin}}) as import('node:http').Server;
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
   const url='http://127.0.0.1:'+(server.address() as import('node:net').AddressInfo).port;
   const {request}=await import('node:http');
   // Node fetch rewrites Host to the request URL. Model the reverse proxy with raw HTTP.
   const send=(action:string,initData=signed(123456789),o=origin,extra={})=>new Promise<{status:number;text:()=>Promise<string>}>((resolve,reject)=>{
    const body=JSON.stringify({action,initData,...extra});
    const req=request(url+'/telegram/api/demo-account',{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),Origin:o,Host:'telegram.example.test'}},res=>{
     const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(Buffer.from(chunk)));res.on('end',()=>resolve({status:res.statusCode??0,text:async()=>Buffer.concat(chunks).toString('utf8')}));res.on('error',reject);
    });req.on('error',reject);req.end(body);
   });
   assert.equal((await send('open',signed(123456789),'https://other.test')).status,403);
   assert.equal((await send('open',signed(987654321))).status,403);
   assert.equal((await send('open','tampered')).status,401);
   assert.equal((await send('open',signed(123456789),origin,{email:'real@example.com'})).status,400);
   const first=await send('open');assert.equal(first.status,200);
   const body=await first.text();assert.match(body,/Cliente DEMO/);assert.match(body,/"accountLinked":true/);assert.doesNotMatch(body,/password|sessionToken|example\.test/);
   await new Promise(resolve=>setTimeout(resolve,1600));
   const second=await send('open');assert.equal(second.status,200);
   const count=await lab.config.integrationPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.telegram_demo_enrollments WHERE bot_id=$1::bigint',[botId]);
   assert.equal(count.rows[0]?.n,1);
   await new Promise(resolve=>setTimeout(resolve,1600));
   const profile=await send('profile');assert.equal(profile.status,200);assert.match(await profile.text(),/"identityVerified":true/);
   await state.commit(123456789,3,{}, {withdrawal:true});
   assert.equal((await send('profile')).status,403);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
 }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await state?.close();await lab.close();}
});
