import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {createCreceOwnerBridgeLab} from '../adapters/crece-owner-bridge-lab.js';
import {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';
import {createMerchantIdentityBridgeLab} from '../adapters/merchant-identity-bridge-lab.js';
import {createDriverIdentityBridgeLab} from '../adapters/driver-identity-bridge-lab.js';
import {linkControlledCustomerAccounts} from '../adapters/order-ownership-lab.js';
import {connectCompletedCashDelivery,auditCompletedDeliveryFinance,postVerifiedMerchantCashRemittance,postVerifiedDriverCashRetention,postStaffPlatformCashReceipt} from '../adapters/completed-delivery-consumers-lab.js';
import {readInbox} from '../../notifications/src/store.js';
import {dispatchNext} from '../../../src/modules/logistics/tala-dispatch-engine.js';
import {linkM6VariantToM1Catalog} from '../adapters/catalog-checkout-lab.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {createPlace} from '../../locations/src/places.js';
import {createZone,updateZone} from '../../locations/src/zones.js';
import {findBuyerOrder} from '../../../src/modules/orders/checkout.js';
import {createLabM1StripeAwaitingPayment} from '../m1-extension/stripe-test-orders.js';
import {hashPassword,issueSession,tokenHash} from '../../../src/modules/orders/lab-auth.js';
import {createCashOrder} from '../../../src/modules/orders/checkout.js';
import {IntegrationError} from '../src/events.js';
import {createIntegrationLabHttpServer} from '../src/http-lab.js';
import {createCreceLabClient} from '../src/crece-client-lab.js';
import {DATABASES,type DbKey} from '../src/admission.js';
import type {AddressInfo} from 'node:net';
import {createStore,createBranch,setBranchHours,changeStoreStatus,setStaffRole} from '../../restaurants/src/stores.js';
import {createProduct,createVariant} from '../../restaurants/src/catalog.js';
import {enableBranchInventory,adjustBranchStock} from '../../restaurants/src/branch-stock.js';
import {setBranchVariantEnabled} from '../../restaurants/src/branch-catalog.js';
import {readCreceBranchOverviewLab} from '../adapters/crece-branch-overview-lab.js';
import {createCreceCorporateLab} from '../adapters/crece-corporate-lab.js';
import {createCreceCouponReservationLab} from '../adapters/crece-coupon-reservation-lab.js';
import {createCreceMarketingLab} from '../adapters/crece-marketing-budget-lab.js';
import {createCreceLoyaltyLab} from '../adapters/crece-loyalty-lab.js';
import {previewCreceQualityLab} from '../adapters/crece-quality-preview-lab.js';
import {ingestAnalyticsEvent} from '../../analytics/src/analytics.js';
import {signAnalyticsEvent,type IssuerKeys,type Issuer,type EventKind} from '../../analytics/src/contract.js';
import {registerCredentialedPendingUser,loginLabUser,
 beginLabTotpEnrollment,confirmLabTotpEnrollment,
 logoutLabSession} from '../../users/src/auth.js';
import {issueLabEmailChallenge,verifyLabEmailChallenge}
 from '../../users/src/store.js';
import {totpCode} from '../../users/src/totp.js';
import type {SecurityConfig} from '../../security/src/gate.js';

const URLs={
 users:process.env.USERS_CI_URL??'',
 security:process.env.SECURITY_CI_URL??'',
 restaurants:process.env.RESTAURANTS_CI_URL??'',
 integration:process.env.INTEGRATION_CI_URL??''
};
const enabled=Object.entries(URLs).every(([key,url])=>
 url.includes('/tala_'+(key==='integration'?'integration':
  key==='restaurants'?'restaurants':key==='security'?'security':'users')+'_v2_test'));
const password='Tala-Crece-2026!Piloto-Largo';
const pepper=randomBytes(32),emailSecret=randomBytes(32),
 totpSecret=randomBytes(32);
const uid=()=>randomUUID();
const isErr=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
type Actor={id:string;session:string;email:string};

async function account(db:pg.Pool,role:'merchant'|'staff'|'customer'|'courier'){
 const email='crece-'+uid()+'@example.com';
 const created=await registerCredentialedPendingUser(db,{
  email,displayName:'Comercio Prueba',password,
  secret:pepper,idempotencyKey:uid()
 });
 const userId=created.user.id;
 const proof=await issueLabEmailChallenge(db,{userId,secret:emailSecret});
 await verifyLabEmailChallenge(db,{
  userId,actorId:userId,token:proof.token,secret:emailSecret,
  expectedVersion:1,idempotencyKey:uid()
 });
 if(role==='staff'){
  const first=await loginLabUser(db,{email,password,secret:pepper});
  const begin=await beginLabTotpEnrollment(db,{
   sessionToken:first.sessionToken,secret:pepper,totpSecret,
   currentPassword:password
  });
  await confirmLabTotpEnrollment(db,{
   sessionToken:first.sessionToken,secret:pepper,totpSecret,
   code:totpCode(begin.secretBase32,Math.floor(Date.now()/30000))
  });
  await db.query(
   "UPDATE tala_users_v2.account_roles SET role='staff' WHERE account_id=$1::uuid",
   [userId]);
  const login=await loginLabUser(db,{email,password,secret:pepper,
   totpSecret,totpCode:totpCode(begin.secretBase32,Math.floor(Date.now()/30000)+1)});
  return {id:userId,session:login.sessionToken,email};
 }
 if(role==='merchant')await db.query(
  "UPDATE tala_users_v2.account_roles SET role='merchant' WHERE account_id=$1::uuid",
  [userId]);
 if(role==='courier')await db.query("UPDATE tala_users_v2.account_roles SET role='courier' WHERE account_id=$1::uuid",[userId]);
 const login=await loginLabUser(db,{email,password,secret:pepper});
 return {id:userId,session:login.sessionToken,email};
}
async function newStore(db:pg.Pool,actor:Actor){
 const r=await createStore(db,{actorId:actor.id},{
  operationId:uid(),slug:'crece-gate-'+uid().slice(0,12),
  name:'Restaurante prueba',kind:'restaurant'
 });
 return r.id;
}
const agreement={
 termsAccepted:true as const,agreementVersion:'crece-founder-pilot-2026-11-v1'
};

test('Crece M4+M6+M9+M11: explicit consent, admin queue, quota=10 and isolation',
 {skip:!enabled,timeout:210000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users,max:12});
 const restaurantsPool=new pg.Pool({connectionString:URLs.restaurants,max:12});
 const securityPool=new pg.Pool({connectionString:URLs.security,max:12});
 const integrationPool=new pg.Pool({connectionString:URLs.integration,max:12});
 const config={usersPool,restaurantsPool,integrationPool,
  usersPasswordPepper:pepper,
  security:{pool:securityPool,keyring:{crece01:randomBytes(32)},
   pseudonymKey:randomBytes(32)} satisfies SecurityConfig,
  grantKeyId:'crece01'
 };
 const gate=createCreceEnrollmentLab(config);
 const storeIds:string[]=[],applications:string[]=[];
 try{
  const [one,two,three,admin,stranger]=await Promise.all([
   account(usersPool,'merchant'),account(usersPool,'merchant'),
   account(usersPool,'merchant'),account(usersPool,'staff'),
   account(usersPool,'customer')
  ]);
  assert.equal((await gate.listForAdmin({sessionToken:admin.session})).capacity,10);
  await assert.rejects(gate.listForAdmin({sessionToken:stranger.session}),
   isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
  const firstStore=await newStore(restaurantsPool,one);
  // Host resolver test seam: real M4 sessions and M6 ownership, synthetic
  // already-verified Telegram proof. Do not mistake this for signed device acceptance.
  const bridgeEnv={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
  const bridge=createCreceOwnerBridgeLab(gate,async proof=>{
   if(proof==='verified-owner')return {role:'merchant',sessionToken:one.session,storeId:firstStore};
   if(proof==='foreign-owner')return {role:'merchant',sessionToken:two.session,storeId:firstStore};
   throw new IntegrationError('M11_CRECE_OWNER_BRIDGE_DENIED');
  },bridgeEnv);
  assert.equal((await bridge.status('verified-owner',{})).status,'not_requested');
  await assert.rejects(bridge.status('foreign-owner',{}),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(bridge.status('forged',{}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(bridge.status('verified-owner',{storeId:firstStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(bridge.submit('verified-owner',{operationId:uid(),termsAccepted:true,agreementVersion:agreement.agreementVersion}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(bridge.requestAssistance('verified-owner',{operationId:uid(),benefitId:'fidelidad'}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  assert.throws(()=>createCreceOwnerBridgeLab(gate,async()=>({role:'merchant',sessionToken:one.session,storeId:firstStore}),{...bridgeEnv,CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));

  // Exercise the existing M11 HTTP shell using the actual M4/M6/M9/M11 gate.
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>
   [key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  const http=createIntegrationLabHttpServer({
   env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',
    CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate
  });
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  const httpBase='http://127.0.0.1:'+(http.address() as AddressInfo).port;
  const call=(path:string,session:string|undefined,data:unknown,extra:Record<string,string>={})=>
   fetch(httpBase+'/v1/integration/crece/'+path,{method:'POST',
    headers:{'content-type':'application/json',...(session?{authorization:'Bearer '+session}:{}),...extra},
    body:JSON.stringify(data)});
  const httpServiceOp=uid();
  let httpService:{requestId:string;status:string;replayed:boolean}|undefined;
  try{
   assert.equal((await call('assistance/list',undefined,{storeId:firstStore})).status,401);
   assert.equal((await call('assistance/list',two.session,{storeId:firstStore})).status,403);
   assert.equal((await call('assistance/list',one.session,{storeId:firstStore,actorId:one.id})).status,400);
   assert.equal((await call('assistance/list',one.session,{storeId:firstStore},{origin:'https://example.com'})).status,403);
   assert.equal((await call('assistance/list',one.session,{storeId:firstStore},{'x-forwarded-for':'127.0.0.1'})).status,403);
   assert.equal((await call('assistance/list?storeId=x',one.session,{storeId:firstStore})).status,404);
   assert.equal((await call('drafts/save',one.session,{payload:'x'.repeat(17000)})).status,413);
   const status=await call('founders/status',one.session,{storeId:firstStore});
   assert.equal(status.status,200);
   assert.equal(status.headers.get('cache-control'),'private, no-store');
   const payload=await status.json() as {commercialReady:boolean;result:{status:string}};
   assert.equal(payload.commercialReady,false);
   assert.equal(payload.result.status,'not_requested');
   assert.equal((await call('assistance/admin/list',one.session,{})).status,403);
   assert.equal((await call('assistance/admin/list',admin.session,{})).status,200);
   const serviceInput={storeId:firstStore,operationId:httpServiceOp,benefitId:'alta'};
   const requested=await call('assistance/request',one.session,serviceInput);
   assert.equal(requested.status,200);
   httpService=(await requested.json() as {result:{requestId:string;status:string;replayed:boolean}}).result;
   assert.equal(httpService.status,'requested');
   assert.equal(httpService.replayed,false);
   const timeline=await call('assistance/timeline',one.session,{
    storeId:firstStore,requestId:httpService.requestId});
   assert.equal(timeline.status,200);
   const serviceHistory=await timeline.json() as {result:{events:{status:string}[]}};
   assert.deepEqual(serviceHistory.result.events.map(event=>event.status),['requested']);
   assert.equal((await call('assistance/timeline',two.session,{
    storeId:firstStore,requestId:httpService.requestId})).status,403);
   // Write and retry using a separate shop so the existing quota fixture remains unchanged.
   const httpStore=await newStore(restaurantsPool,two);
   const draftInput={storeId:httpStore,operationId:uid(),featureId:'programados',
    expectedRevision:0,proposal:{prepMinutes:35,leadHours:4,maxConcurrent:5}};
   const saved=await call('drafts/save',two.session,draftInput);
   assert.equal(saved.status,200);
   const draft=await saved.json() as {result:{revision:number;published:boolean}};
   assert.equal(draft.result.revision,1);
   assert.equal(draft.result.published,false);
   const replay=await call('drafts/save',two.session,draftInput);
   assert.equal(replay.status,200);
   assert.equal((await replay.json() as {result:{replayed:boolean}}).result.replayed,true);
   const client=createCreceLabClient(httpBase);
   const listed=await client.call('listMyFutureDrafts',two.session,{storeId:httpStore});
   assert.equal(listed.length,1);
   assert.equal(listed[0]?.published,false);
   assert.equal(listed[0]?.featureId,'programados');
   await assert.rejects(client.call('listMyFutureDrafts',one.session,{storeId:httpStore}),
    isErr('M11_CRECE_OWNER_REQUIRED'));
   assert.equal((await call('drafts/list',one.session,{storeId:httpStore})).status,403);
  }finally{
   await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));
  }
  await assert.rejects(gate.submit({
   sessionToken:stranger.session,storeId:firstStore,operationId:uid(),
   ...agreement,marketingOptIn:false
  }),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
  await assert.rejects(gate.submit({
   sessionToken:two.session,storeId:firstStore,operationId:uid(),
   ...agreement,marketingOptIn:false
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(gate.submit({
   sessionToken:one.session,storeId:firstStore,operationId:uid(),
   termsAccepted:false as unknown as true,
   agreementVersion:agreement.agreementVersion,marketingOptIn:false
  }),isErr('M11_CRECE_EXPLICIT_TERMS_REQUIRED'));

  // Twelve store-interest applications, no privacy leakage or auto approval.
  // Each merchant sends no more than four requests/min (M9 per-subject limit=6).
  for(let i=0;i<12;i++){
   const merchant=[one,two,three][Math.floor(i/4)]!;
   const storeId=i===0?firstStore:await newStore(restaurantsPool,merchant);
   const res=i===0?await bridge.submit('verified-owner',{
    operationId:uid(),...agreement,marketingOptIn:false
   }):await gate.submit({
    sessionToken:merchant.session,storeId,operationId:uid(),
    ...agreement,marketingOptIn:i%2===1
   });
   assert.equal(res.consentRecorded,true);
   assert.equal(res.founderSeatGranted,false);
   storeIds.push(storeId);applications.push(res.applicationId);
  }
  const initial=await gate.readMyStatus({
   sessionToken:one.session,storeId:storeIds[0]!
  });
  assert.equal(initial.status,'interested');
  assert.equal(initial.marketingOptIn,false);
  // Optional marketing can be given and later withdrawn by the original
  // verified M6 owner. Signed founder terms are never rewritten.
  const marketingOperation=uid();
  const changes=await Promise.all(Array.from({length:4},()=>
   bridge.updateMarketingPreference('verified-owner',{
    operationId:marketingOperation,marketingOptIn:true
   })));
  assert.equal(changes.filter(x=>!x.replayed).length,1);
  assert.equal(changes.filter(x=>x.replayed).length,3);
  assert.equal((await gate.readMyStatus({
   sessionToken:one.session,storeId:storeIds[0]!
  })).marketingOptIn,true);
  await assert.rejects(bridge.updateMarketingPreference('foreign-owner',{
   operationId:uid(),marketingOptIn:false
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(bridge.updateMarketingPreference('verified-owner',{
   operationId:uid(),marketingOptIn:false,storeId:firstStore
  }),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(bridge.updateMarketingPreference('verified-owner',{
   operationId:uid(),marketingOptIn:'false'
  }),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(gate.updateMarketingPreference({
   sessionToken:one.session,storeId:storeIds[0]!,
   operationId:marketingOperation,marketingOptIn:false
  }),isErr('M11_CRECE_OPERATION_CONFLICT'));
  const optOut=await bridge.updateMarketingPreference('verified-owner',{
   operationId:uid(),marketingOptIn:false
  });
  assert.equal(optOut.replayed,false);
  assert.equal((await gate.readMyStatus({
   sessionToken:one.session,storeId:storeIds[0]!
  })).marketingOptIn,false);
  const auditMarketing=await integrationPool.query<{
   total:number;optIns:number;optOuts:number
  }>(
   'SELECT count(*)::int AS total,'+
   'count(*) FILTER (WHERE opted_in)::int AS "optIns",'+
   'count(*) FILTER (WHERE NOT opted_in)::int AS "optOuts" '+
   'FROM tala_integration_v2.crece_founder_marketing_events '+
   'WHERE application_id=$1::uuid',[applications[0]]);
  assert.deepEqual(auditMarketing.rows[0],{
   total:2,optIns:1,optOuts:1
  });
  await assert.rejects(integrationPool.query(
   'DELETE FROM tala_integration_v2.crece_founder_marketing_events '+
   'WHERE application_id=$1::uuid',[applications[0]]
  ));
  const signedConsent=await integrationPool.query<{
   marketing_opt_in:boolean
  }>(
   'SELECT marketing_opt_in FROM tala_integration_v2.crece_founder_consents '+
   'WHERE application_id=$1::uuid',[applications[0]]);
  assert.equal(signedConsent.rows[0]?.marketing_opt_in,false);
  await assert.rejects(gate.readMyStatus({
   sessionToken:two.session,storeId:storeIds[0]!
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  // All seven human-assisted benefits now have durable owner requests.
  // None of these requests changes payment pricing or client-facing offers.
  const assisted=['alta','fotos','kit','destacado','redes','comisiones','soporte'] as const;
  const serviceRequests:string[]=[];
  const serviceOperations:string[]=[];
  for(const benefitId of assisted){
   const operationId=benefitId==='alta'?httpServiceOp:uid();
   serviceOperations.push(operationId);
   const requested:{requestId:string;status:string;replayed:boolean}=
    benefitId==='alta'?httpService!:await bridge.requestAssistance('verified-owner',{
    operationId,benefitId
   });
   assert.equal(requested.status,'requested');
   assert.equal(requested.replayed,false);
   const replay=await gate.requestAssistance({
    sessionToken:one.session,storeId:storeIds[0]!,operationId,benefitId
   });
   assert.equal(replay.replayed,true);
   assert.equal(replay.requestId,requested.requestId);
   serviceRequests.push(requested.requestId);
  }
  const myAssistance=await bridge.listAssistance('verified-owner',{});
  assert.equal(myAssistance.length,7);
  assert.deepEqual(new Set(myAssistance.map(x=>x.benefitId)),new Set(assisted));
  assert.ok(myAssistance.every(x=>x.status==='requested'));
  await assert.rejects(gate.listMyAssistance({
   sessionToken:two.session,storeId:storeIds[0]!
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(gate.requestAssistance({
   sessionToken:one.session,storeId:storeIds[0]!,operationId:uid(),
   benefitId:'fotos'
  }),isErr('M11_CRECE_BENEFIT_ALREADY_REQUESTED'));
  await assert.rejects(gate.requestAssistance({
   sessionToken:one.session,storeId:storeIds[0]!,operationId:uid(),
   benefitId:'inventario' as 'fotos'
  }),isErr('M11_CRECE_BENEFIT_INVALID'));
  await assert.rejects(gate.requestAssistance({
   sessionToken:two.session,storeId:storeIds[0]!,operationId:uid(),
   benefitId:'soporte'
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  const serviceAdmin=await gate.listAdminAssistance({
   sessionToken:admin.session
  });
  assert.equal(serviceAdmin.requests.length,7);
  assert.equal(serviceAdmin.nextCursor,null);
  assert.ok(!JSON.stringify(serviceAdmin).includes(one.email));
  const serviceFirst=await gate.listAdminAssistance({
   sessionToken:admin.session,limit:3
  });
  assert.equal(serviceFirst.requests.length,3);
  assert.ok(serviceFirst.nextCursor);
  const serviceSecond=await gate.listAdminAssistance({
   sessionToken:admin.session,limit:3,cursor:serviceFirst.nextCursor!
  });
  assert.equal(serviceSecond.requests.length,3);
  assert.ok(serviceSecond.nextCursor);
  const serviceThird=await gate.listAdminAssistance({
   sessionToken:admin.session,limit:3,cursor:serviceSecond.nextCursor!
  });
  assert.equal(serviceThird.requests.length,1);
  assert.equal(serviceThird.nextCursor,null);
  const allServicePages=[...serviceFirst.requests,
   ...serviceSecond.requests,...serviceThird.requests];
  assert.equal(new Set(allServicePages.map(x=>x.requestId)).size,7);
  await assert.rejects(gate.listAdminAssistance({
   sessionToken:admin.session,limit:101
  }),isErr('M11_CRECE_PAGE_LIMIT_INVALID'));
  await assert.rejects(gate.listAdminAssistance({
   sessionToken:admin.session,cursor:{
    createdAt:'not-a-date',requestId:uid()
   }
  }),isErr('M11_CRECE_CURSOR_INVALID'));
  await assert.rejects(gate.listAdminAssistance({
   sessionToken:admin.session,cursor:{
    createdAt:new Date().toISOString(),requestId:'invalid'
   }
  }),isErr('M11_CRECE_CURSOR_INVALID'));
  await assert.rejects(gate.listAdminAssistance({
   sessionToken:admin.session,status:'deleted' as 'requested'
  }),isErr('M11_CRECE_BENEFIT_STATUS_INVALID'));
  await assert.rejects(gate.listAdminAssistance({
   sessionToken:stranger.session
  }),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
  const photos=serviceRequests[1]!;
  await assert.rejects(gate.reviewAssistance({
   sessionToken:admin.session,requestId:photos,operationId:uid(),
   status:'reported_completed',note:'Fotos realizadas y entregadas',
   evidenceSha256:'a'.repeat(64)
  }),isErr('M11_CRECE_BENEFIT_TRANSITION_INVALID'));
  const startedOp=uid();
  const started=await gate.reviewAssistance({
   sessionToken:admin.session,requestId:photos,operationId:startedOp,
   status:'in_progress'
  });
  assert.equal(started.commerceActivated,false);
  assert.equal((await gate.reviewAssistance({
   sessionToken:admin.session,requestId:photos,operationId:startedOp,
   status:'in_progress'
  })).replayed,true);
  await assert.rejects(gate.reviewAssistance({
   sessionToken:admin.session,requestId:photos,operationId:uid(),
   status:'reported_completed',note:'Fotos realizadas y entregadas'
  }),isErr('M11_CRECE_EVIDENCE_REQUIRED'));
  await assert.rejects(gate.reviewAssistance({
   sessionToken:stranger.session,requestId:photos,operationId:uid(),
   status:'declined',note:'Motivo comercial verificable'
  }),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
  const completed=await gate.reviewAssistance({
   sessionToken:admin.session,requestId:photos,operationId:uid(),
   status:'reported_completed',note:'Fotografías originales entregadas a revisión',
   evidenceSha256:'a'.repeat(64)
  });
  assert.equal(completed.status,'reported_completed');
  assert.equal(completed.commerceActivated,false);
  // A delayed client retry must show the actual service state.
  const completedReplay=await gate.requestAssistance({
   sessionToken:one.session,storeId:storeIds[0]!,
   operationId:serviceOperations[1]!,benefitId:'fotos'
  });
  assert.equal(completedReplay.replayed,true);
  assert.equal(completedReplay.requestId,photos);
  assert.equal(completedReplay.status,'reported_completed');
  // Reusing an operation in a different shop or review is a typed conflict.
  await assert.rejects(gate.requestAssistance({
   sessionToken:one.session,storeId:storeIds[1]!,
   operationId:serviceOperations[1]!,benefitId:'fotos'
  }),isErr('M11_CRECE_BENEFIT_OPERATION_CONFLICT'));
  await assert.rejects(gate.requestAssistance({
   sessionToken:one.session,storeId:storeIds[1]!,
   operationId:startedOp,benefitId:'kit'
  }),isErr('M11_CRECE_BENEFIT_OPERATION_CONFLICT'));
  const afterPhoto=await gate.listMyAssistance({
   sessionToken:one.session,storeId:storeIds[0]!
  });
  assert.equal(afterPhoto.find(x=>x.benefitId==='fotos')?.status,'reported_completed');
  const timeline=await bridge.assistanceTimeline('verified-owner',{requestId:photos});
  await assert.rejects(bridge.assistanceTimeline('foreign-owner',{requestId:photos}),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(bridge.assistanceTimeline('verified-owner',{requestId:photos,storeId:firstStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  await assert.rejects(bridge.assistanceTimeline('forged',{requestId:photos}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  assert.equal(timeline.benefitId,'fotos');
  assert.deepEqual(timeline.events.map(x=>x.status),
   ['requested','in_progress','reported_completed']);
  assert.equal(timeline.events[2]?.evidenceRecorded,true);
  assert.equal(timeline.events[0]?.evidenceRecorded,false);
  assert.equal(timeline.events[2]?.note,
   'Fotografías originales entregadas a revisión');
  assert.ok(!JSON.stringify(timeline).includes(one.email));
  assert.ok(!JSON.stringify(timeline).includes(admin.id));
  assert.ok(!JSON.stringify(timeline).includes('a'.repeat(64)));
  await assert.rejects(gate.readMyAssistanceTimeline({
   sessionToken:two.session,storeId:storeIds[0]!,
   requestId:photos
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(gate.readMyAssistanceTimeline({
   sessionToken:one.session,storeId:storeIds[1]!,
   requestId:photos
  }),isErr('M11_CRECE_BENEFIT_NOT_FOUND'));
  const serviceCompleted=await gate.listAdminAssistance({
   sessionToken:admin.session,status:'reported_completed'
  });
  assert.equal(serviceCompleted.requests.length,1);
  assert.equal(serviceCompleted.requests[0]?.requestId,photos);
  const serviceRequested=await gate.listAdminAssistance({
   sessionToken:admin.session,status:'requested'
  });
  assert.equal(serviceRequested.requests.length,6);
  const serviceProof=await integrationPool.query<{status:string,n:number}>(
   'SELECT max(status) FILTER (WHERE status=$2) AS status,count(*)::int AS n '+
   'FROM tala_integration_v2.crece_assisted_events '+
   'WHERE request_id=$1::uuid',[photos,'reported_completed']);
  assert.equal(serviceProof.rows[0]?.status,'reported_completed');
  assert.equal(serviceProof.rows[0]?.n,3);
  await assert.rejects(integrationPool.query(
   'DELETE FROM tala_integration_v2.crece_assisted_events WHERE request_id=$1::uuid',
   [photos]
  ));
  // Eight FUTURE capabilities persist genuinely validated LAB proposals.
  // They never publish a coupon, assign points, issue badges or reserve food.
  const drafts=[
   {featureId:'cupones',proposal:{
    code:'TALA10',percentBps:1000,maxUses:50,expiresOn:'2027-06-01'}},
   {featureId:'temporadas',proposal:{
    title:'Festival local',startsOn:'2027-01-01',endsOn:'2027-02-01',
    budgetMinor:50000}},
   {featureId:'programados',proposal:{
    prepMinutes:35,leadHours:4,maxConcurrent:5}},
   {featureId:'combos',proposal:{
    title:'Combo de prueba',
    variants:[{variantId:uid(),quantity:1},
     {variantId:uid(),quantity:2}],priceMinor:19900}},
   {featureId:'sucursales',proposal:{
    name:'Sucursal de prueba',city:'Tala',district:'Centro'}},
   {featureId:'fidelidad',proposal:{
    pointsPer100Pesos:10,maxPoints:500,expiresDays:90}},
   {featureId:'empresas',proposal:{
    minPeople:20,minimumNoticeHours:48,
    note:'Pedido anticipado para oficinas locales'}},
   {featureId:'calidad',proposal:{
    minDelivered:50,maxCancellationBps:500,maxLateBps:800}}
  ] as const;
  for(const draft of drafts){
   const op=uid();
   const inserted=await gate.saveFutureDraft({
    sessionToken:one.session,storeId:storeIds[0]!,
    operationId:op,featureId:draft.featureId,
    expectedRevision:0,proposal:draft.proposal
   });
   assert.equal(inserted.revision,1);
   assert.equal(inserted.published,false);
   const replay=await gate.saveFutureDraft({
    sessionToken:one.session,storeId:storeIds[0]!,
    operationId:op,featureId:draft.featureId,
    expectedRevision:0,proposal:draft.proposal
   });
   assert.equal(replay.replayed,true);
   assert.equal(replay.draftId,inserted.draftId);
   if(draft.featureId==='cupones'){
    await assert.rejects(gate.saveFutureDraft({
     sessionToken:one.session,storeId:storeIds[0]!,
     operationId:op,featureId:draft.featureId,
     expectedRevision:1,proposal:draft.proposal
    }),isErr('M11_CRECE_DRAFT_OPERATION_CONFLICT'));
   }
  }
  const myDrafts=await gate.listMyFutureDrafts({
   sessionToken:one.session,storeId:storeIds[0]!
  });
  assert.equal(myDrafts.length,8);
  assert.equal(new Set(myDrafts.map(x=>x.featureId)).size,8);
  assert.ok(myDrafts.every(x=>x.revision===1&&!x.published));
  await assert.rejects(gate.listMyFutureDrafts({
   sessionToken:two.session,storeId:storeIds[0]!
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(gate.saveFutureDraft({
   sessionToken:two.session,storeId:storeIds[0]!,operationId:uid(),
   featureId:'cupones',expectedRevision:1,proposal:drafts[0]!.proposal
  }),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(gate.saveFutureDraft({
   sessionToken:one.session,storeId:storeIds[0]!,operationId:uid(),
   featureId:'cupones',expectedRevision:0,proposal:drafts[0]!.proposal
  }),isErr('M11_CRECE_DRAFT_VERSION_CONFLICT'));
  await assert.rejects(gate.saveFutureDraft({
   sessionToken:one.session,storeId:storeIds[0]!,operationId:uid(),
   featureId:'cupones',expectedRevision:1,
   proposal:{code:'FAKE',percentBps:9000,
    maxUses:999,expiresOn:'2027-06-01'}
  }),isErr('M11_CRECE_PROPOSAL_INVALID'));
  const nextProposal={
   code:'TALA15',percentBps:1500,maxUses:100,expiresOn:'2027-06-01'
  };
  const revisions=await Promise.allSettled([uid(),uid()].map(operationId=>
   gate.saveFutureDraft({
    sessionToken:one.session,storeId:storeIds[0]!,operationId,
    featureId:'cupones',expectedRevision:1,proposal:nextProposal
   })));
  assert.equal(revisions.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(revisions.filter(x=>x.status==='rejected').length,1);
  assert.ok(revisions.filter(x=>x.status==='rejected').every(x=>
   x.status==='rejected'&&isErr('M11_CRECE_DRAFT_VERSION_CONFLICT')(x.reason)));
  const finalDraft=await gate.listMyFutureDrafts({
   sessionToken:one.session,storeId:storeIds[0]!
  });
  assert.equal(finalDraft.find(x=>x.featureId==='cupones')?.revision,2);
  assert.ok(finalDraft.every(x=>x.published===false));
  // Same idempotency key across two features: one draft revision wins.
  const sharedDraftOp=uid();
  const crossFeature=await Promise.allSettled([drafts[6]!,drafts[7]!].map(draft=>
   gate.saveFutureDraft({
    sessionToken:one.session,storeId:storeIds[0]!,operationId:sharedDraftOp,
    featureId:draft.featureId,expectedRevision:1,proposal:draft.proposal
   })));
  assert.equal(crossFeature.filter(x=>x.status==='fulfilled').length,1);
  const crossFailure=crossFeature.find(x=>x.status==='rejected');
  assert.ok(crossFailure?.status==='rejected'&&
   isErr('M11_CRECE_DRAFT_OPERATION_CONFLICT')(crossFailure.reason));
  await assert.rejects(gate.saveFutureDraft({
   sessionToken:one.session,storeId:storeIds[0]!,operationId:uid(),
   featureId:'sucursales',expectedRevision:1,
   proposal:{name:'Sucursal de prueba',city:['Tala'],district:'Centro'}
  }),isErr('M11_CRECE_PROPOSAL_INVALID'));
  await assert.rejects(integrationPool.query(
   'DELETE FROM tala_integration_v2.crece_feature_draft_versions '+
   'WHERE draft_id=$1::uuid',
   [finalDraft.find(x=>x.featureId==='cupones')!.draftId]
  ));
  const before=await gate.listForAdmin({sessionToken:admin.session});
  assert.equal(before.seatsApproved,0);
  assert.ok(before.applicants.length>=12);
  // Exact keyset pagination keeps all applicants, no duplicate from
  // PostgreSQL microsecond timestamps truncated to JS milliseconds.
  const firstPage=await gate.listForAdmin({sessionToken:admin.session,limit:5});
  assert.equal(firstPage.applicants.length,5);
  assert.ok(firstPage.nextCursor);
  const secondPage=await gate.listForAdmin({
   sessionToken:admin.session,limit:5,cursor:firstPage.nextCursor!
  });
  assert.equal(secondPage.applicants.length,5);
  assert.ok(secondPage.nextCursor);
  const thirdPage=await gate.listForAdmin({
   sessionToken:admin.session,limit:5,cursor:secondPage.nextCursor!
  });
  assert.equal(thirdPage.applicants.length,2);
  assert.equal(thirdPage.nextCursor,null);
  const paged=[...firstPage.applicants,...secondPage.applicants,...thirdPage.applicants];
  assert.equal(new Set(paged.map(x=>x.applicationId)).size,12);
  assert.equal(new Set(paged.map(x=>x.storeId)).size,12);
  assert.equal(paged.every(x=>x.status==='interested'),true);
  await assert.rejects(gate.listForAdmin({
   sessionToken:admin.session,limit:101
  }),isErr('M11_CRECE_PAGE_LIMIT_INVALID'));
  await assert.rejects(gate.listForAdmin({
   sessionToken:admin.session,cursor:{createdAt:'bad',applicationId:uid()}
  }),isErr('M11_CRECE_CURSOR_INVALID'));
  await assert.rejects(gate.listForAdmin({
   sessionToken:admin.session,
   cursor:{createdAt:new Date().toISOString(),applicationId:'invalid'}
  }),isErr('M11_CRECE_CURSOR_INVALID'));
  await assert.rejects(gate.listForAdmin({
   sessionToken:admin.session,status:'unknown' as 'approved'
  }),isErr('M11_CRECE_STATUS_FILTER_INVALID'));
  assert.ok(!JSON.stringify(before).includes(one.email));
  assert.ok(!JSON.stringify(before).includes(one.session));

  // Reject one with a coded, immutable reason; rejection never uses a seat.
  const declined=await gate.review({
   sessionToken:admin.session,applicationId:applications[0]!,
   operationId:uid(),decision:'declined',reasonCode:'not_eligible'
  });
  assert.equal(declined.decision,'declined');
  assert.equal(declined.founderSeatGranted,false);
  assert.equal((await gate.readMyStatus({
   sessionToken:one.session,storeId:storeIds[0]!
  })).status,'declined');

  // Eleven simultaneously arrive for only TEN available seats.
  // The PostgreSQL quota row is the arbiter, never the frontend count.
  const candidates=applications.slice(1).map((app,index)=>({
   applicationId:app,operationId:uid(),storeIndex:index+1
  }));
  const attempted=await Promise.allSettled(candidates.map(c=>
   gate.review({sessionToken:admin.session,
    applicationId:c.applicationId,operationId:c.operationId,
    decision:'approved'})));
  const winners=attempted.flatMap((result,index)=>
   result.status==='fulfilled'?[{...candidates[index]!,
    response:result.value}]:[]);
  const losers=attempted.filter(r=>r.status==='rejected');
  assert.equal(winners.length,10);
  assert.equal(losers.length,1);
  assert.ok(losers.every(r=>r.status==='rejected'&&
   isErr('M11_CRECE_CAPACITY_FULL')(r.reason)));
  assert.ok(winners.every(w=>w.response.founderSeatGranted&&
   !w.response.replayed));
  const quota=await gate.listForAdmin({sessionToken:admin.session});
  assert.equal(quota.capacity,10);
  assert.equal(quota.seatsApproved,10);
  assert.equal(quota.seatsRemaining,0);
  const approved=await gate.listForAdmin({
   sessionToken:admin.session,status:'approved',limit:10
  });
  assert.equal(approved.applicants.length,10);
  assert.ok(approved.applicants.every(x=>x.status==='approved'));
  const declinedList=await gate.listForAdmin({
   sessionToken:admin.session,status:'declined'
  });
  assert.equal(declinedList.applicants.length,1);
  const firstWin=winners[0]!;
  const ownerOfWin=[one,two,three][Math.floor(firstWin.storeIndex/4)]!;
  const verified=await gate.readMyStatus({
   sessionToken:ownerOfWin.session,storeId:storeIds[firstWin.storeIndex]!
  });
  assert.equal(verified.status,'approved');
  assert.equal(verified.founderSeatGranted,true);

  // Certification: exercise the actual approved owner's bridge with real
  // M4/M6/M9/M11, not a mocked browser result or an eleventh founder seat.
  const approvedStore=storeIds[firstWin.storeIndex]!,approvedActor={actorId:ownerOfWin.id};
  const certEnv={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_CRECE_CATALOG_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY',TALA_CRECE_SCHEDULE_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY',TALA_CRECE_PROFILE_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_PROFILE_ONLY',TALA_CRECE_PUBLICATION_APPROVAL:'disabled'};
  const previousCertEnv=Object.fromEntries(Object.keys(certEnv).map(k=>[k,process.env[k]]));
  try{
   Object.assign(process.env,certEnv);
   const approvedBridge=createCreceOwnerBridgeLab(gate,async proof=>{
    if(proof==='approved-owner')return {role:'merchant',sessionToken:ownerOfWin.session,storeId:approvedStore};
    if(proof==='foreign-owner')return {role:'merchant',sessionToken:([one,two,three].find(m=>m.id!==ownerOfWin.id))!.session,storeId:approvedStore};
    throw new IntegrationError('M11_CRECE_OWNER_BRIDGE_DENIED');
   },certEnv);
   const product=await createProduct(restaurantsPool,approvedActor,{storeId:approvedStore,operationId:uid(),name:'Certificación de catálogo',category:'Comida'});
   const shared=await createVariant(restaurantsPool,approvedActor,{storeId:approvedStore,productId:product.id,operationId:uid(),label:'Compartida',priceCents:4500,stockQuantity:4,trackStock:true});
   const physical=await createVariant(restaurantsPool,approvedActor,{storeId:approvedStore,productId:product.id,operationId:uid(),label:'Física',priceCents:6000,stockQuantity:0,trackStock:true});
   await enableBranchInventory(restaurantsPool,approvedActor,{storeId:approvedStore,variantId:physical.id,expectedVersion:1});
   const makeBranch=(name:string)=>createBranch(restaurantsPool,approvedActor,{storeId:approvedStore,operationId:uid(),name,address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
   const [center,north]=await Promise.all([makeBranch('Centro certificación'),makeBranch('Norte certificación')]);
   const catalog=await approvedBridge.catalogDetails('approved-owner',{afterProductId:null});
   assert.equal(catalog.editable,true);assert.match(catalog.recoveryScope??'',/^[a-f0-9]{64}$/);
   const projected=catalog.products.find(p=>p.productId===product.id);
   assert.ok(projected);
   const sharedRow=projected.variants.find(v=>v.variantId===shared.id);
   assert.equal(sharedRow?.version,1);assert.equal(sharedRow?.sharedStock,4);
   const price=await approvedBridge.catalogPrice('approved-owner',{variantId:shared.id,expectedVersion:1,priceCents:4900});
   assert.equal(price.priceCents,4900);assert.equal(price.version,2);assert.equal(price.commercialReady,false);
   await assert.rejects(approvedBridge.catalogPrice('approved-owner',{variantId:shared.id,expectedVersion:1,priceCents:5000}));
   const stock={variantId:shared.id,operationId:uid(),delta:2,reason:'restock'};
   const oneAdjustment=await approvedBridge.catalogStock('approved-owner',stock);
   const replayAdjustment=await approvedBridge.catalogStock('approved-owner',stock);
   assert.equal(oneAdjustment.replayed,false);assert.equal(replayAdjustment.replayed,true);assert.equal(replayAdjustment.after,6);
   const local=await approvedBridge.branchStock('approved-owner',{branchId:center.id,afterVariantId:null});
   assert.equal(local.editable,true);assert.equal(local.recoveryScope,catalog.recoveryScope);
   const localCommand={branchId:center.id,variantId:physical.id,operationId:uid(),delta:5,reason:'restock'};
   assert.equal((await approvedBridge.adjustBranchStock('approved-owner',localCommand)).after,5);
   assert.equal((await approvedBridge.adjustBranchStock('approved-owner',localCommand)).replayed,true);
   await assert.rejects(approvedBridge.adjustBranchStock('approved-owner',{...localCommand,branchId:north.id}));
   const centerRead=await approvedBridge.branchStock('approved-owner',{branchId:center.id,afterVariantId:null});
   const northRead=await approvedBridge.branchStock('approved-owner',{branchId:north.id,afterVariantId:null});
   assert.equal(centerRead.balances.find(v=>v.variantId===physical.id)?.quantity,5);
   assert.equal(northRead.balances.find(v=>v.variantId===physical.id)?.quantity,0);
   const initialSchedule=await approvedBridge.branchSchedule('approved-owner',{branchId:center.id});
   assert.equal(initialSchedule.editable,true);
   const week=Array.from({length:7},(_,weekday)=>weekday===1?{weekday,closed:false,intervals:[{openMinute:600,closeMinute:900},{openMinute:1080,closeMinute:120}]}:{weekday,closed:true});
   const scheduleCommand={branchId:center.id,expectedVersion:initialSchedule.version,days:week};
   const savedSchedule=await approvedBridge.saveBranchSchedule('approved-owner',scheduleCommand);
   assert.equal(savedSchedule.updatedDays,7);assert.equal(savedSchedule.version,initialSchedule.version+1);
   await assert.rejects(approvedBridge.saveBranchSchedule('approved-owner',scheduleCommand));
   const verifiedSchedule=await approvedBridge.branchSchedule('approved-owner',{branchId:center.id});
   assert.deepEqual(verifiedSchedule.slots,[{weekday:1,slot:0,openMinute:600,closeMinute:900,closesNextDay:false},{weekday:1,slot:1,openMinute:1080,closeMinute:120,closesNextDay:true}]);
   const pause=await approvedBridge.changeBranchActive('approved-owner',{branchId:center.id,expectedVersion:verifiedSchedule.version,active:false});
   assert.equal(pause.active,false);assert.equal(pause.existingOrdersCancelled,false);
   assert.equal((await approvedBridge.branchSchedule('approved-owner',{branchId:north.id})).slots.length,0);
   const startsAt=new Date(Date.now()+86400000).toISOString(),endsAt=new Date(Date.parse(startsAt)+7200000).toISOString();
   const closureCommand={branchId:center.id,operationId:uid(),startsAt,endsAt,reason:'maintenance'};
   const closure=await approvedBridge.createBranchClosure('approved-owner',closureCommand);
   assert.equal(closure.replayed,false);assert.equal(closure.existingOrdersCancelled,false);
   const closureReplay=await approvedBridge.createBranchClosure('approved-owner',closureCommand);
   assert.equal(closureReplay.id,closure.id);assert.equal(closureReplay.replayed,true);
   await assert.rejects(approvedBridge.createBranchClosure('approved-owner',{...closureCommand,operationId:uid()}));
   const centerClosures=await approvedBridge.branchClosures('approved-owner',{branchId:center.id});
   assert.equal(centerClosures.editable,true);
   assert.match(centerClosures.recoveryScope??'',/^[a-f0-9]{64}$/);
   assert.equal((await approvedBridge.branchClosures('approved-owner',{branchId:center.id})).recoveryScope,centerClosures.recoveryScope);
   assert.notEqual((await approvedBridge.branchClosures('approved-owner',{branchId:north.id})).recoveryScope,centerClosures.recoveryScope);
   assert.deepEqual(centerClosures.closures,[{closureId:closure.id,startsAt,endsAt,reason:'maintenance',cancelledAt:null}]);
   assert.equal((await approvedBridge.branchClosures('approved-owner',{branchId:north.id})).closures.length,0);
   assert.equal((await approvedBridge.cancelBranchClosure('approved-owner',{branchId:north.id,closureId:closure.id})).cancelled,false);
   assert.equal((await approvedBridge.cancelBranchClosure('approved-owner',{branchId:center.id,closureId:closure.id})).cancelled,true);
   assert.equal((await approvedBridge.cancelBranchClosure('approved-owner',{branchId:center.id,closureId:closure.id})).cancelled,false);
   const cancelled=(await approvedBridge.branchClosures('approved-owner',{branchId:center.id})).closures[0];
   assert.ok(cancelled?.cancelledAt);
   await assert.rejects(approvedBridge.branchClosures('foreign-owner',{branchId:center.id}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(approvedBridge.createBranchClosure('approved-owner',{...closureCommand,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));

   await assert.rejects(approvedBridge.saveBranchSchedule('foreign-owner',scheduleCommand),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(approvedBridge.changeBranchActive('approved-owner',{branchId:center.id,expectedVersion:pause.version,active:true,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));

   const originalProfile=await approvedBridge.profile('approved-owner',{});
   assert.equal(originalProfile.editable,true);assert.equal(originalProfile.publicPublished,false);assert.equal(originalProfile.shareUrl,null);
   const profileCommand={expectedVersion:originalProfile.version,name:'Restaurante certificado',description:'Descripción privada de prueba'};
   const savedProfile=await approvedBridge.saveProfile('approved-owner',profileCommand);
   assert.equal(savedProfile.version,originalProfile.version+1);assert.equal(savedProfile.publicPublished,false);
   const updatedProfile=await approvedBridge.profile('approved-owner',{});
   assert.equal(updatedProfile.name,profileCommand.name);assert.equal(updatedProfile.description,profileCommand.description);
   assert.equal(updatedProfile.slug,originalProfile.slug);assert.equal(updatedProfile.status,originalProfile.status);
   assert.equal(updatedProfile.shareUrl,null);
   await assert.rejects(approvedBridge.saveProfile('approved-owner',profileCommand));
   await assert.rejects(approvedBridge.profile('foreign-owner',{}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(approvedBridge.saveProfile('approved-owner',{...profileCommand,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
   await assert.rejects(approvedBridge.saveProfile('approved-owner',{...profileCommand,expectedVersion:updatedProfile.version,publicPublished:true}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
   process.env.TALA_CRECE_PROFILE_WRITE_APPROVAL='disabled';
   await assert.rejects(gate.updateOwnerProfile({...profileCommand,expectedVersion:updatedProfile.version,storeId:approvedStore,sessionToken:ownerOfWin.session}),isErr('M11_CRECE_PROFILE_WRITE_DISABLED'));
   process.env.TALA_CRECE_PROFILE_WRITE_APPROVAL=certEnv.TALA_CRECE_PROFILE_WRITE_APPROVAL;
   const finalCatalog=await approvedBridge.catalogDetails('approved-owner',{afterProductId:null});
   const finalShared=finalCatalog.products.find(p=>p.productId===product.id)?.variants.find(v=>v.variantId===shared.id);
   assert.equal(finalShared?.priceMinor,'4900');assert.equal(finalShared?.sharedStock,6);
   const preview=await approvedBridge.publicCatalogPreview('approved-owner',{afterProductId:null});
   assert.equal(preview.name,profileCommand.name);assert.equal(preview.currency,'MXN');
   assert.equal(preview.publicPublished,false);assert.equal(preview.shareUrl,null);assert.equal(preview.availabilityConfirmed,false);
   const visible=preview.products.find(p=>p.name==='Certificación de catálogo');
   assert.ok(visible);assert.ok(visible.variants.some(v=>v.name==='Compartida'&&v.priceMinor==='4900'));
   assert.ok(visible.variants.every(v=>Object.keys(v).sort().join(',')==='name,priceMinor'));
   assert.ok(!Object.hasOwn(visible,'productId'));
   await assert.rejects(approvedBridge.publicCatalogPreview('foreign-owner',{afterProductId:null}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(approvedBridge.publicCatalogPreview('approved-owner',{afterProductId:uid()}),isErr('M11_CRECE_CATALOG_CURSOR_INVALID'));
   await assert.rejects(approvedBridge.publicCatalogPreview('approved-owner',{afterProductId:null,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));

   // A private TEST catalog destination must require explicit publication,
   // not merely a preview or possession of an identifier.
   const publicationHttp=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
   await new Promise<void>(resolve=>publicationHttp.listen(0,'127.0.0.1',resolve));
   const publicationBase='http://127.0.0.1:'+(publicationHttp.address() as AddressInfo).port;
   const publicationClient=createCreceLabClient(publicationBase);
   const publicationPrevious=process.env.TALA_CRECE_PUBLICATION_APPROVAL;
   try{
   const publicationId=uid();
   const publication={sessionToken:ownerOfWin.session,storeId:approvedStore,publicationId,expectedVersion:updatedProfile.version};
   const viewer={sessionToken:stranger.session,publicationId};
   delete process.env.TALA_CRECE_PUBLICATION_APPROVAL;
   await assert.rejects(publicationClient.call('publishOwnerCatalog',ownerOfWin.session,{storeId:approvedStore,publicationId,expectedVersion:updatedProfile.version}),isErr('M11_CRECE_PUBLICATION_DISABLED'));
   process.env.TALA_CRECE_PUBLICATION_APPROVAL='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY';
   certEnv.TALA_CRECE_PUBLICATION_APPROVAL='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY';
   try{
    await assert.rejects(gate.resolvePublishedCatalog(viewer),isErr('M11_CRECE_PUBLICATION_NOT_FOUND'));
    await assert.rejects(gate.publishOwnerCatalog(publication),isErr('M11_CRECE_PUBLICATION_NOT_READY'));
    const northSchedule=await approvedBridge.branchSchedule('approved-owner',{branchId:north.id});
    await approvedBridge.saveBranchSchedule('approved-owner',{branchId:north.id,expectedVersion:northSchedule.version,days:week});
    const ready=await changeStoreStatus(restaurantsPool,approvedActor,{storeId:approvedStore,expectedVersion:updatedProfile.version,status:'ready'});
    const command={...publication,expectedVersion:ready.version};
    await assert.rejects(gate.publishOwnerCatalog({...command,sessionToken:([one,two,three].find(m=>m.id!==ownerOfWin.id))!.session}),isErr('M11_CRECE_OWNER_REQUIRED'));
    await assert.rejects(gate.publishOwnerCatalog(publication),isErr('M11_CRECE_PUBLICATION_NOT_READY'));
    const {sessionToken:merchantSession,...publishBody}=command;
    const opened=await publicationClient.call('publishOwnerCatalog',merchantSession,publishBody);
    assert.equal(opened.isolatedPublished,true);assert.equal(opened.publicPublished,false);
    assert.deepEqual((await approvedBridge.profile('approved-owner',{})).isolatedPublication,{activePublicationId:publicationId,profileVersion:ready.version,current:true});
    await assert.rejects(approvedBridge.publishCatalog('foreign-owner',publishBody),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    await assert.rejects(approvedBridge.publishCatalog('foreign-owner',{publicationId,expectedVersion:ready.version}),isErr('M11_CRECE_OWNER_REQUIRED'));
    await assert.rejects(approvedBridge.revokeCatalog('approved-owner',{publicationId,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    assert.equal((await gate.publishOwnerCatalog(command)).replayed,true);
    await assert.rejects(gate.publishOwnerCatalog({...command,publicationId:uid()}),isErr('M11_CRECE_PUBLICATION_ALREADY_ACTIVE'));
    const resolved=await publicationClient.call('resolvePublishedCatalog',stranger.session,{publicationId});
    const injected=await fetch(publicationBase+'/v1/integration/crece/profile/catalog/resolve',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+stranger.session},body:JSON.stringify({publicationId,storeId:approvedStore})});
    assert.equal(injected.status,400);
    const wrongRole=await fetch(publicationBase+'/v1/integration/crece/profile/catalog/resolve',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+merchantSession},body:JSON.stringify({publicationId})});
    assert.equal(wrongRole.status,403);
    assert.equal(resolved.name,profileCommand.name);assert.equal(resolved.commercialReady,false);
    assert.ok(resolved.products.some(p=>p.name==='Certificación de catálogo'&&p.variants.some(v=>v.priceMinor==='4900')));
    assert.ok(!JSON.stringify(resolved).includes(approvedStore));
    await assert.rejects(gate.resolvePublishedCatalog({...viewer,sessionToken:ownerOfWin.session}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
    assert.equal((await publicationClient.call('revokeOwnerCatalog',merchantSession,{storeId:approvedStore,publicationId})).replayed,false);
    await assert.rejects(publicationClient.call('resolvePublishedCatalog',stranger.session,{publicationId}),isErr('M11_CRECE_PUBLICATION_NOT_FOUND'));
    assert.equal((await gate.revokeOwnerCatalog(command)).replayed,true);
    await assert.rejects(gate.resolvePublishedCatalog(viewer),isErr('M11_CRECE_PUBLICATION_NOT_FOUND'));
    await assert.rejects(gate.publishOwnerCatalog(command),isErr('M11_CRECE_PUBLICATION_CONFLICT'));
    // Real capacity holds on the existing M4/M6/M11 scope: one seat at a
    // time, no stock or payment changes. A cancelled/expired seat is reusable.
    const allDay=Array.from({length:7},(_,weekday)=>({weekday,closed:false,intervals:[{openMinute:0,closeMinute:1440}]}));
    const scheduleBefore=await approvedBridge.branchSchedule('approved-owner',{branchId:north.id});
    await approvedBridge.saveBranchSchedule('approved-owner',{branchId:north.id,expectedVersion:scheduleBefore.version,days:allDay});
    const schedDrafts=await gate.listMyFutureDrafts({sessionToken:ownerOfWin.session,storeId:approvedStore});
    const draftOld=schedDrafts.find(x=>x.featureId==='programados');
    const draft=await gate.saveFutureDraft({sessionToken:ownerOfWin.session,storeId:approvedStore,operationId:uid(),featureId:'programados',expectedRevision:draftOld?.revision??0,proposal:{prepMinutes:10,leadHours:1,maxConcurrent:1}});
    const pickupAt=new Date(Math.ceil((Date.now()+2*3600000)/60000)*60000).toISOString();
    const common={storeId:approvedStore,branchId:north.id,draftId:draft.draftId,revision:draft.revision,pickupAt};
    const customerTwo=await account(usersPool,'customer');
    const requestA={...common,holdId:uid()},requestB={...common,holdId:uid()},expiredId=uid();
    const priorCapacity=process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL;
    try{
     delete process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL;
     await assert.rejects(publicationClient.call('holdScheduledPickup',stranger.session,requestA),isErr('M11_CRECE_SCHEDULED_CAPACITY_DISABLED'));
     process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL='I_APPROVE_ISOLATED_CRECE_SCHEDULED_CAPACITY_ONLY';
     await integrationPool.query("INSERT INTO tala_integration_v2.crece_scheduled_capacity_holds(hold_id,store_id,branch_id,customer_ref,draft_id,revision,prep_starts_at,pickup_at,configured_capacity,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7::timestamptz-interval '10 minutes',$7,1,clock_timestamp()-interval '11 minutes',clock_timestamp()-interval '2 minutes')",[expiredId,approvedStore,north.id,stranger.id,draft.draftId,draft.revision,pickupAt]);
     assert.equal((await publicationClient.call('readScheduledPickupHold',stranger.session,{holdId:expiredId})).status,'expired');
     await assert.rejects(publicationClient.call('holdScheduledPickup',ownerOfWin.session,requestA),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
     const outcomes=await Promise.allSettled([publicationClient.call('holdScheduledPickup',stranger.session,requestA),publicationClient.call('holdScheduledPickup',customerTwo.session,requestB)]);
     assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
     const rejected=outcomes.find(x=>x.status==='rejected');
     assert.ok(rejected&&isErr('M11_CRECE_SCHEDULED_CAPACITY_FULL')(rejected.reason));
     const firstWon=outcomes[0]?.status==='fulfilled',win=firstWon?requestA:requestB,lose=firstWon?requestB:requestA,winSession=firstWon?stranger.session:customerTwo.session,loseSession=firstWon?customerTwo.session:stranger.session;
     const held=await publicationClient.call('readScheduledPickupHold',winSession,{holdId:win.holdId});
     assert.equal(held.status,'held');assert.equal(held.capacityHeld,true);assert.equal(held.stockReserved,false);assert.equal(held.paymentCreated,false);assert.equal(held.bookingCreated,false);
     assert.equal((await publicationClient.call('holdScheduledPickup',winSession,win)).replayed,true);
     await assert.rejects(publicationClient.call('readScheduledPickupHold',loseSession,{holdId:win.holdId}),isErr('M11_CRECE_SCHEDULED_HOLD_NOT_FOUND'));
     await assert.rejects(publicationClient.call('cancelScheduledPickupHold',loseSession,{holdId:win.holdId}),isErr('M11_CRECE_SCHEDULED_HOLD_NOT_FOUND'));
     assert.equal((await publicationClient.call('cancelScheduledPickupHold',winSession,{holdId:win.holdId})).status,'cancelled');
     assert.equal((await publicationClient.call('holdScheduledPickup',winSession,win)).status,'cancelled');
     assert.equal((await publicationClient.call('holdScheduledPickup',loseSession,lose)).status,'held');
     assert.equal((await publicationClient.call('cancelScheduledPickupHold',loseSession,{holdId:lose.holdId})).status,'cancelled');
     const history=await integrationPool.query("SELECT count(*)::int AS n FROM tala_integration_v2.crece_scheduled_capacity_holds WHERE hold_id=ANY($1::uuid[])",[[expiredId,requestA.holdId,requestB.holdId]]);
     assert.equal(history.rows[0]?.n,3);
    }finally{if(priorCapacity===undefined)delete process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL;else process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL=priorCapacity;}
    const next={...command,publicationId:uid()};
    await approvedBridge.publishCatalog('approved-owner',{publicationId:next.publicationId,expectedVersion:next.expectedVersion});
    assert.equal((await approvedBridge.profile('approved-owner',{})).isolatedPublication?.activePublicationId,next.publicationId);
    await assert.rejects(gate.resolvePublishedCatalog(viewer),isErr('M11_CRECE_PUBLICATION_NOT_FOUND'));
    await changeStoreStatus(restaurantsPool,approvedActor,{storeId:approvedStore,expectedVersion:ready.version,status:'paused'});
    await assert.rejects(gate.resolvePublishedCatalog({...viewer,publicationId:next.publicationId}),isErr('M11_CRECE_PUBLICATION_NOT_FOUND'));
    assert.equal((await approvedBridge.profile('approved-owner',{})).isolatedPublication?.current,false);
    await approvedBridge.revokeCatalog('approved-owner',{publicationId:next.publicationId});
    assert.deepEqual((await approvedBridge.profile('approved-owner',{})).isolatedPublication,{activePublicationId:null,profileVersion:null,current:false});
   }finally{certEnv.TALA_CRECE_PUBLICATION_APPROVAL='disabled';delete process.env.TALA_CRECE_PUBLICATION_APPROVAL;}
   }finally{
    if(publicationPrevious===undefined)delete process.env.TALA_CRECE_PUBLICATION_APPROVAL;else process.env.TALA_CRECE_PUBLICATION_APPROVAL=publicationPrevious;
    await new Promise<void>((resolve,reject)=>publicationHttp.close(error=>error?reject(error):resolve()));
   }

   await assert.rejects(approvedBridge.catalogPrice('foreign-owner',{variantId:shared.id,expectedVersion:3,priceCents:5100}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(approvedBridge.adjustBranchStock('approved-owner',{...localCommand,storeId:approvedStore}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
  }finally{for(const [k,v] of Object.entries(previousCertEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}


  // Exact same review operation replays without consuming an eleventh seat.
  const replay=await gate.review({
   sessionToken:admin.session,applicationId:firstWin.applicationId,
   operationId:firstWin.operationId,decision:'approved'
  });
  assert.equal(replay.replayed,true);
  assert.equal(replay.founderSeatGranted,true);
  const count=await integrationPool.query<{approved_count:number}>(
   'SELECT approved_count FROM tala_integration_v2.crece_founder_quota');
  assert.equal(count.rows[0]!.approved_count,10);
  await assert.rejects(gate.review({
   sessionToken:stranger.session,applicationId:applications[11]!,
   operationId:uid(),decision:'approved'
  }),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));

  const audit=await integrationPool.query<{n:number}>(
   "SELECT count(*)::int AS n FROM tala_integration_v2.crece_founder_review_events "+
   'WHERE application_id=ANY($1::uuid[])',[applications]);
  assert.equal(audit.rows[0]?.n,11); // 10 approved, 1 declined
  // SQL ledger integrity: an internal operator must not silently forge
  // eligibility, erase signed consent or edit the ten-seat counter.
  await assert.rejects(integrationPool.query(
   'UPDATE tala_integration_v2.crece_founder_interest '+
   'SET marketing_opt_in=true WHERE application_id=$1::uuid',
   [applications[0]]
  ));
  await assert.rejects(integrationPool.query(
   'DELETE FROM tala_integration_v2.crece_founder_interest '+
   'WHERE application_id=$1::uuid',[applications[0]]
  ));
  await assert.rejects(integrationPool.query(
   'UPDATE tala_integration_v2.crece_founder_quota '+
   'SET approved_count=9 WHERE program_id=$1',
   ['crece-founder-pilot-2026-11-v1']
  ),(error:unknown)=>error instanceof Error&&
   error.message.includes('CRECE_FOUNDER_QUOTA_LEDGER_MISMATCH'));
  const reconciled=await integrationPool.query<{
   counter:number;approved:number
  }>(
   'SELECT (SELECT approved_count FROM tala_integration_v2.crece_founder_quota '+
   'WHERE program_id=$1) AS counter,'+
   '(SELECT count(*)::int FROM tala_integration_v2.crece_founder_reviews '+
   "WHERE decision='approved') AS approved",['crece-founder-pilot-2026-11-v1']);
  assert.equal(reconciled.rows[0]?.counter,10);
  assert.equal(reconciled.rows[0]?.approved,10);
  await assert.rejects(integrationPool.query(
   'DELETE FROM tala_integration_v2.crece_founder_reviews WHERE application_id=$1::uuid',
   [applications[1]]));
  // A previously valid merchant that loses its M4 merchant role must not
  // receive a founder seat on review, even with consent on disk.
  const staleStore=await newStore(restaurantsPool,one);
  const stale=await gate.submit({
   sessionToken:one.session,storeId:staleStore,operationId:uid(),
   ...agreement,marketingOptIn:false
  });
  await usersPool.query(
   "UPDATE tala_users_v2.account_roles SET role='customer' WHERE account_id=$1::uuid",
   [one.id]);
  await assert.rejects(gate.review({
   sessionToken:admin.session,applicationId:stale.applicationId,
   operationId:uid(),decision:'approved'
  }),isErr('M11_CRECE_APPLICANT_NO_LONGER_ELIGIBLE'));
  await logoutLabSession(usersPool,{sessionToken:admin.session,secret:pepper});
  await assert.rejects(gate.listForAdmin({sessionToken:admin.session}),
   isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));

  process.env.NODE_ENV='production';
  await assert.rejects(gate.review({
   sessionToken:admin.session,applicationId:applications[11]!,
   operationId:uid(),decision:'approved'
  }),isErr('M11_CRECE_COMMERCIAL_DISABLED'));
 }finally{
  if(process.env.NODE_ENV==='production')delete process.env.NODE_ENV;
  await Promise.all([usersPool.end(),restaurantsPool.end(),
   securityPool.end(),integrationPool.end()]);
 }
});

test('Crece RC20 authenticated branch dashboard isolates store staff and physical vs shared stock',
 {skip:!enabled,timeout:90000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants});
 const config={usersPool,restaurantsPool,usersPasswordPepper:pepper};
 try{
  const [owner,manager,customer]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'merchant'),account(usersPool,'customer')]);
  const storeId=await newStore(restaurantsPool,owner),actor={actorId:owner.id};
  const branch=async(name:string)=>{
   const b=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name,
    address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
   await setBranchHours(restaurantsPool,actor,{storeId,branchId:b.id,expectedVersion:1,
    days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
   return b.id;
  };
  const a=await branch('Centro'),b=await branch('Norte');
  const p=await createProduct(restaurantsPool,actor,{storeId,operationId:uid(),name:'Menú de prueba',category:'Comida'});
  const physical=await createVariant(restaurantsPool,actor,{storeId,productId:p.id,operationId:uid(),label:'Físico',priceCents:5000,stockQuantity:0,trackStock:true});
  const shared=await createVariant(restaurantsPool,actor,{storeId,productId:p.id,operationId:uid(),label:'Compartido',priceCents:3000,stockQuantity:9,trackStock:true});
  await enableBranchInventory(restaurantsPool,actor,{storeId,variantId:physical.id,expectedVersion:1});
  await adjustBranchStock(restaurantsPool,actor,{storeId,branchId:a,variantId:physical.id,operationId:uid(),delta:3,reason:'restock'});
  await setBranchVariantEnabled(restaurantsPool,actor,{storeId,branchId:b,variantId:shared.id,expectedVersion:0,enabled:false});
  await changeStoreStatus(restaurantsPool,actor,{storeId,expectedVersion:1,status:'ready'});
  const input={storeId,sessionToken:owner.session};
  const result=await readCreceBranchOverviewLab(config,input);
  assert.equal(result.branches.length,2);
  const first=result.branches.find(x=>x.branchId===a)!,second=result.branches.find(x=>x.branchId===b)!;
  assert.equal(first.catalog.physicalLowStock,1);
  assert.equal(first.catalog.physicalInStock,1);
  assert.equal(first.catalog.sharedTracked,1);
  assert.equal(second.catalog.physicalSoldOut,1);
  assert.equal(second.catalog.disabledVariants,1);
  assert.equal(second.catalog.sharedTracked,0);
  assert.equal(result.sharedStockIsNotAdditive,true);
  const page=await readCreceBranchOverviewLab(config,{...input,limit:1});
  assert.ok(page.nextCursor);
  const last=await readCreceBranchOverviewLab(config,{...input,limit:1,afterBranchId:page.nextCursor!});
  assert.equal(last.branches.length,1);
  assert.notEqual(last.branches[0]!.branchId,page.branches[0]!.branchId);
  assert.equal(last.nextCursor,null);
  await assert.rejects(readCreceBranchOverviewLab(config,{...input,sessionToken:manager.session}),isErr('M11_CRECE_BRANCH_ACCESS_DENIED'));
  await setStaffRole(restaurantsPool,actor,{storeId,memberId:manager.id,role:'manager'});
  assert.equal((await readCreceBranchOverviewLab(config,{...input,sessionToken:manager.session})).role,'manager');
  await setStaffRole(restaurantsPool,actor,{storeId,memberId:manager.id,role:'editor'});
  await assert.rejects(readCreceBranchOverviewLab(config,{...input,sessionToken:manager.session}),isErr('M11_CRECE_BRANCH_ACCESS_DENIED'));
  await assert.rejects(readCreceBranchOverviewLab(config,{...input,sessionToken:customer.session}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
  await assert.rejects(readCreceBranchOverviewLab(config,{...input,afterBranchId:uid()}),isErr('M11_CRECE_BRANCH_CURSOR_INVALID'));
  assert.equal(result.commercialReady,false);
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end()]);}
});

test('RC21 corporate pickup inquiry and quote: real M4 buyer, M6 owner, immutable decision and no order',
 {skip:!enabled,timeout:90000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration});
 try{
  const [owner,buyer,stranger]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'customer'),account(usersPool,'customer')]);
  const storeId=await newStore(restaurantsPool,owner),actor={actorId:owner.id},draftId=uid();
  const branch=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name:'Eventos',
   address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
  await setBranchHours(restaurantsPool,actor,{storeId,branchId:branch.id,expectedVersion:1,
   days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
  const product=await createProduct(restaurantsPool,actor,{storeId,operationId:uid(),name:'Menú eventos',category:'Comida'});
  await createVariant(restaurantsPool,actor,{storeId,productId:product.id,operationId:uid(),label:'Menú',priceCents:15000,stockQuantity:100,trackStock:true});
  await changeStoreStatus(restaurantsPool,actor,{storeId,expectedVersion:1,status:'ready'});
  await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_drafts (id,store_id,owner_id,feature_id) VALUES($1,$2,$3,$4)',[draftId,storeId,owner.id,'empresas']);
  await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions (draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',
   [draftId,uid(),owner.id,JSON.stringify({minPeople:10,minimumNoticeHours:24,note:'Menú de eventos'})]);
  const lab=createCreceCorporateLab({usersPool,restaurantsPool,integrationPool,usersPasswordPepper:pepper});
  const input={sessionToken:buyer.session,operationId:uid(),storeId,branchId:branch.id,draftId,revision:1,people:20,pickupAt:new Date(Date.now()+72*3600000).toISOString()};
  await assert.rejects(lab.submit({...input,people:5}),isErr('M11_CRECE_CORPORATE_MIN_PEOPLE'));
  const r=await lab.submit(input);
  assert.equal(r.status,'requested');
  assert.equal((await lab.submit(input)).replayed,true);
  await assert.rejects(lab.read({sessionToken:stranger.session,requestId:r.requestId,as:'customer'}),isErr('M11_CRECE_CORPORATE_ACCESS_DENIED'));
  const offer={sessionToken:owner.session,requestId:r.requestId,operationId:uid(),unitMinor:15000};
  const quoted=await lab.offer(offer);
  assert.equal(quoted.quote?.itemsMinor,'300000');
  assert.equal(quoted.quote?.merchantPayableMinor,'249000');
  assert.equal(quoted.quote?.totalMinor,'302500');
  assert.equal((await lab.offer(offer)).replayed,true);
  const answer={sessionToken:buyer.session,requestId:r.requestId,operationId:uid(),decision:'accepted' as const};
  const accepted=await lab.respond(answer);
  assert.equal(accepted.status,'accepted');
  assert.equal(accepted.orderCreated,false);
  assert.equal(accepted.paymentConfirmed,false);
  assert.equal((await lab.respond(answer)).replayed,true);
  await assert.rejects(lab.respond({...answer,operationId:uid(),decision:'cancelled'}),isErr('M11_CRECE_CORPORATE_TERMINAL'));
  await assert.rejects(integrationPool.query('DELETE FROM tala_integration_v2.crece_corporate_lab_quotes WHERE request_id=$1',[r.requestId]));
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end()]);}
});

test('RC22 quality reads signed immutable M10 evidence; no badge without timing or sufficient sample',
 {skip:!enabled||!(process.env.ANALYTICS_CI_URL??'').includes('/tala_analytics_v2_test'),timeout:90000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL});
 try{
  const [owner,stranger]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'merchant')]);
  const storeId=await newStore(restaurantsPool,owner),draftId=uid(),merchantId=uid();
  const b=await createBranch(restaurantsPool,{actorId:owner.id},{storeId,operationId:uid(),name:'Calidad',
   address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:true});
  await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_drafts (id,store_id,owner_id,feature_id) VALUES($1,$2,$3,$4)',[draftId,storeId,owner.id,'calidad']);
  await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions (draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',
   [draftId,uid(),owner.id,JSON.stringify({minDelivered:10,maxCancellationBps:1000,maxLateBps:500})]);
  const config={usersPool,restaurantsPool,integrationPool,analyticsPool,usersPasswordPepper:pepper};
  const input={sessionToken:owner.session,storeId,branchId:b.id,draftId,revision:1};
  await assert.rejects(previewCreceQualityLab(config,input),isErr('M11_CRECE_QUALITY_EVIDENCE_NOT_LINKED'));
  await integrationPool.query("INSERT INTO tala_integration_v2.branch_catalog_links (m6_store_id,m6_branch_id,m1_restaurant_id,created_at) VALUES($1,$2,$3,clock_timestamp()-interval '2 days')",
   [storeId,b.id,merchantId]);
  const keys:IssuerKeys={orders:{quality01:randomBytes(32)},payments:{quality01:randomBytes(32)},logistics:{quality01:randomBytes(32)}};
  const at=new Date(Date.now()-3600000).toISOString().replace('.000Z','Z').replace(/\.\d{3}Z$/,'Z');
  async function emit(orderId:string,kind:EventKind,issuer:Issuer,m=merchantId){
   const raw=Buffer.from(JSON.stringify({eventId:uid(),kind,merchantId:m,orderId,refundId:null,
    amountCents:kind==='order.completed'?10000:0,occurredAt:at}));
   const signed={issuer,kid:'quality01',raw,signature:signAnalyticsEvent(raw,issuer,'quality01',keys)};
   await ingestAnalyticsEvent({pool:analyticsPool,keys},signed);
   assert.equal((await ingestAnalyticsEvent({pool:analyticsPool,keys},signed)).duplicate,true);
  }
  assert.equal((await previewCreceQualityLab(config,input)).status,'insufficient_sample');
  for(let i=0;i<10;i++){
   const order=uid();await emit(order,'order.completed','orders');await emit(order,'delivery.completed','logistics');
  }
  await emit(uid(),'order.completed','orders'); // pickup or no delivery evidence: not delivered
  await emit(uid(),'order.canceled','orders');
  await emit(uid(),'order.canceled','orders',uid()); // unrelated merchant
  const reportSecurityPool=new pg.Pool({connectionString:URLs.security});
  const reportFlags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
  const reportPrior=Object.fromEntries(Object.keys(reportFlags).map(k=>[k,process.env[k]]));
  try{
   Object.assign(process.env,reportFlags);
   const reportGate=createCreceEnrollmentLab({...config,security:{pool:reportSecurityPool,keyring:{report01:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'report01'});
   const range={branchId:b.id,from:at.slice(0,10),to:at.slice(0,10)};
   const reportBridge=createCreceOwnerBridgeLab(reportGate,async proof=>({role:'merchant',sessionToken:proof==='owner'?owner.session:stranger.session,storeId}),reportFlags);
   assert.equal((await reportBridge.branchOverview('owner',{afterBranchId:null})).reportAvailable,true);
   const {analyticsPool:unusedAnalytics,...withoutAnalytics}=config;
   const noReportGate=createCreceEnrollmentLab({...withoutAnalytics,security:{pool:reportSecurityPool,keyring:{report02:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'report02'});
   assert.equal((await noReportGate.readBranchOverview({sessionToken:owner.session,storeId})).reportAvailable,false);
   await assert.rejects(noReportGate.readOwnerBranchReport({sessionToken:owner.session,storeId,...range}),isErr('M11_CRECE_REPORT_SOURCE_UNAVAILABLE'));
   const report=await reportBridge.branchReport('owner',range);
   assert.equal(report.source,'M10');assert.equal(report.derivedNotLedger,true);assert.equal(report.sourceCompletenessVerified,false);assert.equal(report.ingestedEventsMatch,true);
   assert.equal(report.totals.ordersCompleted,'11');assert.equal(report.totals.ordersCanceled,'1');assert.equal(report.totals.deliveriesCompleted,'10');assert.equal(report.totals.orderGmvCents,'110000');
   assert.equal(report.days.length,1);assert.equal(report.csv.split('\r\n').length,3);
   assert.ok(report.csv.includes(range.from+',11,1,10,0,0,110000,0,0,0'));
   assert.ok(!JSON.stringify(report).includes(merchantId));assert.ok(!report.csv.includes(owner.email));
   // Synthetic corruption of a derived rollup only; never touch the signed event journal.
   await analyticsPool.query('UPDATE tala_analytics_v2.daily_merchant_metrics SET orders_completed=orders_completed+1 WHERE merchant_id=$1 AND event_day=$2::date',[merchantId,range.from]);
   try{await assert.rejects(reportBridge.branchReport('owner',range),isErr('M11_CRECE_REPORT_SOURCE_DRIFT'));}
   finally{await analyticsPool.query('UPDATE tala_analytics_v2.daily_merchant_metrics SET orders_completed=orders_completed-1 WHERE merchant_id=$1 AND event_day=$2::date',[merchantId,range.from]);}
   assert.equal((await reportBridge.branchReport('owner',range)).ingestedEventsMatch,true);
   await assert.rejects(reportBridge.branchReport('stranger',range),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(reportBridge.branchReport('owner',{...range,branchId:uid()}),isErr('M11_CRECE_REPORT_BRANCH_NOT_LINKED'));
   await assert.rejects(reportBridge.branchReport('owner',{...range,from:'2026-02-30'}),isErr('M11_CRECE_REPORT_RANGE_INVALID'));
   await assert.rejects(reportBridge.branchReport('owner',{...range,storeId}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
   await assert.rejects(reportBridge.branchReport('owner',{...range,from:new Date(Date.now()-3*86400000).toISOString().slice(0,10)}),isErr('M11_CRECE_REPORT_BEFORE_LINK'));
  }finally{for(const [k,v] of Object.entries(reportPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await reportSecurityPool.end();}
  const preview=await previewCreceQualityLab(config,input);
  assert.equal(preview.completed,'11');assert.equal(preview.delivered,'10');assert.equal(preview.cancelled,'1');
  assert.equal(preview.minimumSampleMet,true);assert.equal(preview.cancellationThresholdMet,true);
  assert.equal(preview.cancellationBps,833);assert.equal(preview.status,'awaiting_verified_timing');
  assert.equal(preview.lateBps,null);assert.equal(preview.badgeAwarded,false);
  await emit(uid(),'order.canceled','orders');
  const failed=await previewCreceQualityLab(config,input);
  assert.equal(failed.status,'cancellation_threshold_failed');assert.equal(failed.badgeAwarded,false);
  await assert.rejects(previewCreceQualityLab(config,{...input,sessionToken:stranger.session}),isErr('M11_CRECE_OWNER_REQUIRED'));
  await assert.rejects(previewCreceQualityLab(config,{...input,revision:2}),isErr('M11_CRECE_DRAFT_VERSION_CONFLICT'));
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end(),analyticsPool.end()]);}
});

test('RC23 all seven assisted benefits require owner acceptance or dispute through private HTTP',
 {skip:!enabled,timeout:120000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration}),securityPool=new pg.Pool({connectionString:URLs.security});
 try{
  const [owner,admin,stranger]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'staff'),account(usersPool,'merchant')]);
  const storeId=await newStore(restaurantsPool,owner);
  const config={usersPool,restaurantsPool,integrationPool,usersPasswordPepper:pepper,
   security:{pool:securityPool,keyring:{crece01:randomBytes(32)},pseudonymKey:randomBytes(32)} satisfies SecurityConfig,grantKeyId:'crece01'};
  const gate=createCreceEnrollmentLab(config);
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>[key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  const http=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  try{
   const client=createCreceLabClient('http://127.0.0.1:'+(http.address() as AddressInfo).port);
   const ownerBridge=createCreceOwnerBridgeLab(gate,async proof=>{
    if(proof==='owner')return {role:'merchant',sessionToken:owner.session,storeId};
    if(proof==='stranger')return {role:'merchant',sessionToken:stranger.session,storeId};
    throw new IntegrationError('M11_CRECE_OWNER_BRIDGE_DENIED');
   },{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'});
   const benefits=['alta','fotos','kit','destacado','redes','comisiones','soporte'] as const;
   for(const benefitId of benefits){
    const req=await client.call('requestAssistance',owner.session,{storeId,operationId:uid(),benefitId});
    await client.call('reviewAssistance',admin.session,{requestId:req.requestId,operationId:uid(),status:'in_progress'});
    await client.call('reviewAssistance',admin.session,{requestId:req.requestId,operationId:uid(),status:'reported_completed',note:'Entrega reportada en LAB',evidenceSha256:'b'.repeat(64)});
    const response={storeId,requestId:req.requestId,operationId:uid(),decision:benefitId==='soporte'?'disputed' as const:'accepted' as const,
     ...(benefitId==='soporte'?{note:'Falta resolver incidencia'}:{})};
    const {storeId:discard,...body}=response;
    const payload={...body,note:response.note??''};
    const result=await ownerBridge.respondAssistance('owner',payload);
    await assert.rejects(ownerBridge.respondAssistance('owner',{...payload,storeId:discard}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    assert.equal(result.decision,response.decision);assert.equal(result.commerceActivated,false);
    if(benefitId==='alta'){
     assert.equal((await client.call('respondToAssistance',owner.session,response)).replayed,true);
     await assert.rejects(ownerBridge.respondAssistance('stranger',payload),isErr('M11_CRECE_OWNER_REQUIRED'));
     await assert.rejects(ownerBridge.respondAssistance('owner',{...payload,decision:'disputed',note:'x'}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    }
   }
   const list=await client.call('listMyAssistance',owner.session,{storeId});
   assert.equal(list.filter(x=>x.ownerDecision==='accepted').length,6);
   assert.equal(list.filter(x=>x.ownerDecision==='disputed').length,1);
   const support=list.find(x=>x.benefitId==='soporte')!;
   assert.equal((await client.call('readMyAssistanceTimeline',owner.session,{storeId,requestId:support.requestId})).ownerResponse?.decision,'disputed');
   const correction={requestId:support.requestId,operationId:uid(),note:'Incidencia corregida y revisada',evidenceSha256:'c'.repeat(64)};
   await assert.rejects(client.call('remediateAssistance',owner.session,correction),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
   await assert.rejects(client.call('remediateAssistance',admin.session,{...correction,evidenceSha256:'b'.repeat(64)}),isErr('M11_CRECE_EVIDENCE_INVALID'));
   await client.call('remediateAssistance',admin.session,correction);
   assert.equal((await client.call('remediateAssistance',admin.session,correction)).replayed,true);
   assert.equal((await client.call('listMyAssistance',owner.session,{storeId})).find(x=>x.benefitId==='soporte')?.remediationState,'awaiting_owner');
   const acceptance={storeId,requestId:support.requestId,operationId:uid(),decision:'accepted' as const};
   await assert.rejects(client.call('respondToRemediation',stranger.session,acceptance),isErr('M11_CRECE_OWNER_REQUIRED'));
   const {storeId:ignored,...acceptanceBody}=acceptance;
   assert.equal(ignored,storeId);
   assert.equal((await ownerBridge.respondRemediation('owner',{...acceptanceBody,note:''})).decision,'accepted');
   await assert.rejects(ownerBridge.respondRemediation('stranger',{...acceptanceBody,note:''}),isErr('M11_CRECE_OWNER_REQUIRED'));
   assert.equal((await client.call('respondToRemediation',owner.session,acceptance)).replayed,true);
   // Browser administrative adapter uses actual M4 cookie and existing M9 gateway.
   const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB',TALA_ADMIN_M4_APPROVAL:'I_APPROVE_M4_PRIVILEGED_SESSION_ONLY',TALA_CRECE_ADMIN_APPROVAL:'I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'};
   const previous=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
   Object.assign(process.env,flags);
   const {createM4AdminBrowserLogin}=await import('../src/admin-view-lab.js');
   const adminView={...createM4AdminBrowserLogin(usersPool,pepper,totpSecret),read:async()=>({orders:{},checkout:{},asOf:new Date().toISOString(),testOnly:true as const,commercialReady:false as const})};
   const adminHttp=createIntegrationLabHttpServer({env:flags,dbUrls,admin:adminView,crece:gate});
   await new Promise<void>(resolve=>adminHttp.listen(0,'127.0.0.1',resolve));
   try{
    const origin='http://127.0.0.1:'+(adminHttp.address() as AddressInfo).port;
    const send=(path:string,body:unknown,session:string,site=origin)=>fetch(origin+'/admin-lab/crece/'+path,{method:'POST',headers:{'content-type':'application/json',origin:site,cookie:'tala_admin_lab='+session},body:JSON.stringify(body)});
    assert.equal((await send('assistance',{},owner.session)).status,401);
    assert.equal((await send('assistance',{},admin.session,'http://foreign.invalid')).status,403);
    assert.equal((await send('assistance',{sessionToken:admin.session},admin.session)).status,400);
    const page=await fetch(origin+'/admin-lab/',{headers:{cookie:'tala_admin_lab='+admin.session}});
    assert.equal(page.status,200);assert.match(await page.text(),/crece-admin-title/);
    const script=await fetch(origin+'/admin-lab/crece.js',{headers:{cookie:'tala_admin_lab='+admin.session}});
    assert.equal(script.status,200);const browserSource=await script.text();assert.match(browserSource,/Registrar corrección/);
    const {Script}=await import('node:vm');assert.doesNotThrow(()=>new Script(browserSource));
    const unauthorized=await fetch(origin+'/admin-lab/crece.js',{headers:{cookie:'tala_admin_lab='+owner.session}});
    assert.equal(unauthorized.status,401);
    const inbox=await send('assistance',{limit:1},admin.session);assert.equal(inbox.status,200);
    const envelope=await inbox.json();assert.equal(envelope.commercialReady,false);assert.equal(envelope.result.requests.length,1);
    const replay=await send('assistance-remediation',correction,admin.session);assert.equal(replay.status,200);assert.equal((await replay.json()).result.replayed,true);
    process.env.TALA_CRECE_ADMIN_APPROVAL='disabled';
    assert.equal((await send('assistance',{},admin.session)).status,404);
    const disabledPage=await fetch(origin+'/admin-lab/',{headers:{cookie:'tala_admin_lab='+admin.session}});assert.doesNotMatch(await disabledPage.text(),/crece-admin-title/);
   }finally{
    await new Promise<void>((resolve,reject)=>adminHttp.close(error=>error?reject(error):resolve()));
    for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
   }
   const final=await client.call('readMyAssistanceTimeline',owner.session,{storeId,requestId:support.requestId});
   assert.equal(final.ownerResponse?.decision,'disputed');assert.equal(final.remediation?.decision,'accepted');
   assert.equal((await client.call('listMyAssistance',owner.session,{storeId})).find(x=>x.benefitId==='soporte')?.remediationState,'accepted');
   await assert.rejects(integrationPool.query('DELETE FROM tala_integration_v2.crece_assisted_remediations WHERE request_id=$1',[support.requestId]));
   const overview=await client.call('readBranchOverview',owner.session,{storeId});
   assert.equal(overview.commercialReady,false);
   const product=await createProduct(restaurantsPool,{actorId:owner.id},{storeId,operationId:uid(),name:'Menú verificado',category:'Comida'});
   const variant=await createVariant(restaurantsPool,{actorId:owner.id},{storeId,productId:product.id,operationId:uid(),label:'Individual',priceCents:5000,stockQuantity:4,trackStock:true});
   const details=await ownerBridge.catalogDetails('owner',{afterProductId:null});
   assert.equal(details.commercialReady,false);
   const item=details.products.find(p=>p.productId===product.id);
   assert.ok(item);assert.equal(item.name,'Menú verificado');
   assert.deepEqual(item.variants,[{name:'Individual',priceMinor:'5000',active:true,stockMode:'shared',sharedStock:4}]);
   assert.deepEqual((await client.call('readOwnerCatalog',owner.session,{storeId})).products,details.products);
   await assert.rejects(ownerBridge.catalogDetails('stranger',{afterProductId:null}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(ownerBridge.catalogDetails('owner',{afterProductId:null,storeId}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
   await assert.rejects(ownerBridge.catalogDetails('owner',{afterProductId:uid()}),isErr('M11_CRECE_CATALOG_CURSOR_INVALID'));
   const catalogFlags={NODE_ENV:'test',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_CRECE_CATALOG_WRITE_APPROVAL:'I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'};
   const priorFlags=Object.fromEntries(Object.keys(catalogFlags).map(k=>[k,process.env[k]]));
   const price={storeId,variantId:variant.id,expectedVersion:1,priceCents:6200};
   const stock={storeId,variantId:variant.id,operationId:uid(),delta:3,reason:'restock' as const};
   try{
    Object.assign(process.env,catalogFlags,{TALA_CRECE_CATALOG_WRITE_APPROVAL:'disabled'});
    await assert.rejects(gate.setOwnerCatalogPrice({...price,sessionToken:owner.session}),isErr('M11_CRECE_CATALOG_WRITE_DISABLED'));
    process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL=catalogFlags.TALA_CRECE_CATALOG_WRITE_APPROVAL;
    await assert.rejects(gate.setOwnerCatalogPrice({...price,sessionToken:stranger.session}),isErr('M11_CRECE_OWNER_REQUIRED'));
    const attempts=await Promise.allSettled([client.call('setOwnerCatalogPrice',owner.session,price),client.call('setOwnerCatalogPrice',owner.session,price)]);
    assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
    const additions=await Promise.all([client.call('adjustOwnerCatalogStock',owner.session,stock),client.call('adjustOwnerCatalogStock',owner.session,stock)]);
    assert.equal(additions.filter(x=>!x.replayed).length,1);
    assert.ok(additions.every(x=>x.before===4&&x.after===7&&x.commercialReady===false));
    const enabledBridge=createCreceOwnerBridgeLab(gate,async()=>({role:'merchant',sessionToken:owner.session,storeId}),{...catalogFlags,CORE_V2_INTEGRATION_RUNTIME:'isolated-lab'});
    const readOnlyDetails=await enabledBridge.catalogDetails('owner',{afterProductId:null});
    assert.equal(readOnlyDetails.editable,false);assert.equal(readOnlyDetails.recoveryScope,null);
    const recovery=await gate.readOwnerCatalog({sessionToken:owner.session,storeId});
    assert.match(recovery.recoveryScope??'',/^[a-f0-9]{64}$/);
    assert.equal((await gate.readOwnerCatalog({sessionToken:owner.session,storeId})).recoveryScope,recovery.recoveryScope);
    await assert.rejects(enabledBridge.catalogPrice('owner',{variantId:variant.id,expectedVersion:3,priceCents:6300}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    await assert.rejects(enabledBridge.catalogStock('owner',{variantId:variant.id,operationId:uid(),delta:1,reason:'restock'}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    await assert.rejects(ownerBridge.catalogPrice('owner',{variantId:variant.id,expectedVersion:3,priceCents:6300}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    const actual=(await gate.readOwnerCatalog({sessionToken:owner.session,storeId})).products.find(p=>p.productId===product.id);
    assert.equal(actual?.variants[0]?.priceMinor,'6200');assert.equal(actual?.variants[0]?.sharedStock,7);
    const actor={actorId:owner.id};
    const physical=await createVariant(restaurantsPool,actor,{storeId,productId:product.id,operationId:uid(),label:'Sucursal',priceCents:5000,stockQuantity:0,trackStock:true});
    await enableBranchInventory(restaurantsPool,actor,{storeId,variantId:physical.id,expectedVersion:1});
    const makeBranch=(name:string)=>createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name,address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
    const [a,b]=await Promise.all([makeBranch('Centro'),makeBranch('Norte')]);
    const initial=await client.call('readOwnerBranchStock',owner.session,{storeId,branchId:a.id});
    assert.deepEqual(initial.balances,[{variantId:physical.id,quantity:0,version:0,productName:'Menú verificado',variantName:'Sucursal',active:true}]);
    assert.equal(initial.sharedStockIncluded,false);
    const branchView=await enabledBridge.branchStock('owner',{branchId:a.id,afterVariantId:null});
    assert.deepEqual(branchView.balances,initial.balances);assert.equal(branchView.editable,false);assert.equal(branchView.recoveryScope,null);
    await assert.rejects(enabledBridge.branchStock('owner',{branchId:a.id,afterVariantId:null,storeId}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    await assert.rejects(ownerBridge.branchStock('stranger',{branchId:a.id,afterVariantId:null}),isErr('M11_CRECE_OWNER_REQUIRED'));
    await assert.rejects(enabledBridge.adjustBranchStock('owner',{branchId:a.id,variantId:physical.id,operationId:uid(),delta:1,reason:'restock'}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));

    const command={storeId,branchId:a.id,variantId:physical.id,operationId:uid(),delta:5,reason:'restock' as const};
    const results=await Promise.all([client.call('adjustOwnerBranchStock',owner.session,command),client.call('adjustOwnerBranchStock',owner.session,command)]);
    assert.equal(results.filter(x=>!x.replayed).length,1);
    assert.ok(results.every(x=>x.before===0&&x.after===5&&x.commercialReady===false));
    assert.equal((await client.call('readOwnerBranchStock',owner.session,{storeId,branchId:a.id})).balances[0]?.quantity,5);
    assert.equal((await client.call('readOwnerBranchStock',owner.session,{storeId,branchId:b.id})).balances[0]?.quantity,0);
    await assert.rejects(gate.adjustOwnerBranchStock({...command,branchId:b.id,sessionToken:owner.session}));
    await assert.rejects(gate.adjustOwnerBranchStock({...command,variantId:variant.id,operationId:uid(),sessionToken:owner.session}));
    await assert.rejects(gate.adjustOwnerBranchStock({...command,branchId:uid(),operationId:uid(),sessionToken:owner.session}));
    await assert.rejects(gate.readOwnerBranchStock({storeId,branchId:a.id,sessionToken:stranger.session}),isErr('M11_CRECE_OWNER_REQUIRED'));
    await assert.rejects(gate.readOwnerBranchStock({storeId,branchId:a.id,afterVariantId:uid(),sessionToken:owner.session}),isErr('M11_CRECE_BRANCH_STOCK_CURSOR_INVALID'));
    const scheduleFlag=process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL;
    try{
     const before=await client.call('readOwnerBranchSchedule',owner.session,{storeId,branchId:a.id});
     const days=Array.from({length:7},(_,weekday)=>weekday===1?{weekday,closed:false,intervals:[{openMinute:600,closeMinute:900},{openMinute:1080,closeMinute:120}]}:{weekday,closed:true});
     const update={storeId,branchId:a.id,expectedVersion:before.version,days};
     process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL='disabled';
     await assert.rejects(gate.setOwnerBranchSchedule({...update,sessionToken:owner.session}),isErr('M11_CRECE_SCHEDULE_WRITE_DISABLED'));
     process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY';
     await assert.rejects(gate.setOwnerBranchSchedule({...update,sessionToken:stranger.session}),isErr('M11_CRECE_OWNER_REQUIRED'));
     await assert.rejects(gate.setOwnerBranchSchedule({...update,days:days.slice(0,1),sessionToken:owner.session}),isErr('M11_CRECE_SCHEDULE_WEEK_REQUIRED'));
     const updated=await client.call('setOwnerBranchSchedule',owner.session,update);
     assert.equal(updated.updatedDays,7);assert.equal(updated.version,before.version+1);
     const after=await client.call('readOwnerBranchSchedule',owner.session,{storeId,branchId:a.id});
     assert.deepEqual(after.slots,[{weekday:1,slot:0,openMinute:600,closeMinute:900,closesNextDay:false},{weekday:1,slot:1,openMinute:1080,closeMinute:120,closesNextDay:true}]);
     assert.equal(after.capacityConfirmed,false);
     await assert.rejects(gate.setOwnerBranchSchedule({...update,sessionToken:owner.session}));
     const paused=await client.call('setOwnerBranchActive',owner.session,{storeId,branchId:a.id,expectedVersion:after.version,active:false});
     assert.equal(paused.existingOrdersCancelled,false);
     assert.equal((await client.call('readOwnerBranchSchedule',owner.session,{storeId,branchId:a.id})).availability.isOpen,false);
     assert.equal((await client.call('readOwnerBranchSchedule',owner.session,{storeId,branchId:b.id})).slots.length,0);
     await assert.rejects(gate.setOwnerBranchActive({storeId,branchId:uid(),expectedVersion:1,active:false,sessionToken:owner.session}));
    }finally{if(scheduleFlag===undefined)delete process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL;else process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL=scheduleFlag;}
    process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL='disabled';
    await assert.rejects(gate.adjustOwnerBranchStock({...command,sessionToken:owner.session}),isErr('M11_CRECE_CATALOG_WRITE_DISABLED'));

   }finally{for(const [k,v] of Object.entries(priorFlags)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
   const ownerOverview=await ownerBridge.branchOverview('owner',{afterBranchId:null});
   assert.equal(ownerOverview.storeId,storeId);
   assert.equal(ownerOverview.commercialReady,false);
   assert.equal(ownerOverview.sharedStockIsNotAdditive,true);
   assert.equal(ownerOverview.financialWrites,false);
   await assert.rejects(ownerBridge.branchOverview('stranger',{afterBranchId:null}),isErr('M11_CRECE_OWNER_REQUIRED'));
   await assert.rejects(ownerBridge.branchOverview('owner',{afterBranchId:null,storeId}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
   await assert.rejects(ownerBridge.branchOverview('owner',{afterBranchId:uid()}),isErr('M11_CRECE_BRANCH_CURSOR_INVALID'));

   await assert.rejects(client.call('readBranchOverview',stranger.session,{storeId}),isErr('M11_CRECE_BRANCH_ACCESS_DENIED'));
   await assert.rejects(client.call('previewCombo',stranger.session,{storeId,branchId:uid(),draftId:uid(),revision:1,quantity:1}),isErr('M11_CRECE_OWNER_REQUIRED'));
  }finally{await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));}
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end(),securityPool.end()]);}
});

test('RC23B private transport: merchant-scoped summaries, session-bound loyalty and corporate authorization',
 {skip:!enabled,timeout:120000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration}),securityPool=new pg.Pool({connectionString:URLs.security});
 try{
  const [owner,buyer,stranger,foreignMerchant]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'customer'),account(usersPool,'customer'),account(usersPool,'merchant')]);
  const storeId=await newStore(restaurantsPool,owner),actor={actorId:owner.id};
  const branch=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name:'Empresas y Crece',
   address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
  await setBranchHours(restaurantsPool,actor,{storeId,branchId:branch.id,expectedVersion:1,
   days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
  const product=await createProduct(restaurantsPool,actor,{storeId,operationId:uid(),name:'Menú de prueba',category:'Comida'});
  await createVariant(restaurantsPool,actor,{storeId,productId:product.id,operationId:uid(),label:'Menú',priceCents:15000,stockQuantity:100,trackStock:true});
  await changeStoreStatus(restaurantsPool,actor,{storeId,expectedVersion:1,status:'ready'});
  async function draft(feature:string,proposal:unknown){
   const id=uid();
   await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_drafts (id,store_id,owner_id,feature_id) VALUES($1,$2,$3,$4)',[id,storeId,owner.id,feature]);
   await integrationPool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions (draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',[id,uid(),owner.id,JSON.stringify(proposal)]);
   return id;
  }
  const coupon=await draft('cupones',{code:'CRECE23',percentBps:1000,maxUses:20,expiresOn:'2099-01-01'});
  await createCreceCouponReservationLab(integrationPool).registerRule({storeId,draftId:coupon,revision:1});
  const day=(await integrationPool.query<{day:string}>("SELECT ((clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date)::text AS day")).rows[0]!.day;
  const campaign=await draft('temporadas',{title:'Campaña LAB',startsOn:day,endsOn:day,budgetMinor:10000});
  const fundId=uid(),campaignId=uid(),marketing=createCreceMarketingLab(integrationPool);
  await marketing.configureFund({fundId,budgetMinor:50000,storeCapMinor:30000,customerCapMinor:10000});
  await marketing.configureCampaign({fundId,campaignId,storeId,draftId:campaign,revision:1});
  const loyalty=await draft('fidelidad',{pointsPer100Pesos:10,maxPoints:100,expiresDays:30});
  const points=createCreceLoyaltyLab(integrationPool),identity={storeId,customerRef:buyer.id};
  await points.enroll({...identity,draftId:loyalty,revision:1});
  await points.setConsent({...identity,operationId:uid(),optedIn:true});
  await points.accrue({...identity,operationId:uid(),orderRef:uid(),paidProductsMinor:50000});
  const corporate=await draft('empresas',{minPeople:10,minimumNoticeHours:24,note:'Menú para reuniones'});
  const gate=createCreceEnrollmentLab({usersPool,restaurantsPool,integrationPool,usersPasswordPepper:pepper,
   security:{pool:securityPool,keyring:{crece01:randomBytes(32)},pseudonymKey:randomBytes(32)} satisfies SecurityConfig,grantKeyId:'crece01'});
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>[key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  const http=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  try{
   const client=createCreceLabClient('http://127.0.0.1:'+(http.address() as AddressInfo).port);
   const coupons=await client.call('readCouponRules',owner.session,{storeId});
   assert.equal(coupons.rules[0]?.code,'CRECE23');assert.equal(coupons.rules[0]?.published,false);
   await assert.rejects(client.call('readCouponRules',foreignMerchant.session,{storeId}),isErr('M11_CRECE_OWNER_REQUIRED'));
   const campaigns=await client.call('readCampaigns',owner.session,{storeId});
   assert.equal(campaigns.campaigns[0]?.budgetMinor,'10000');assert.ok(!JSON.stringify(campaigns).includes(fundId));
   assert.ok(!JSON.stringify(campaigns).includes('50000'));
   assert.equal((await client.call('readMyLoyalty',buyer.session,{storeId})).points,50);
   await assert.rejects(client.call('readMyLoyalty',stranger.session,{storeId}),isErr('M11_CRECE_LOYALTY_ACCOUNT_NOT_FOUND'));
   await assert.rejects(client.call('readMyLoyalty',owner.session,{storeId}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
   const request=await client.call('submitCorporate',buyer.session,{storeId,branchId:branch.id,draftId:corporate,revision:1,operationId:uid(),people:20,pickupAt:new Date(Date.now()+72*3600000).toISOString()});
   const offer={requestId:request.requestId,operationId:uid(),unitMinor:15000};
   await assert.rejects(client.call('offerCorporate',foreignMerchant.session,offer),isErr('M11_CRECE_OWNER_REQUIRED'));
   const q=await client.call('offerCorporate',owner.session,offer);
   assert.equal(q.quote?.merchantPayableMinor,'249000');
   const reply={requestId:request.requestId,operationId:uid(),decision:'accepted' as const};
   await assert.rejects(client.call('respondCorporate',stranger.session,reply),isErr('M11_CRECE_CORPORATE_ACCESS_DENIED'));
   const accepted=await client.call('respondCorporate',buyer.session,reply);
   assert.equal(accepted.status,'accepted');assert.equal(accepted.paymentConfirmed,false);
   assert.equal((await client.call('readCorporate',owner.session,{requestId:request.requestId,as:'merchant'})).status,'accepted');
  }finally{await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));}
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end(),securityPool.end()]);}
});

test('RC25A merchant bridge: dual session proof, M4-only read scope, active memberships and irreversible revocation',
 {skip:!enabled||!(process.env.CORE_CI_URL??'').includes('/tala_core_v2_test'),timeout:120000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration}),ordersPool=new pg.Pool({connectionString:process.env.CORE_CI_URL}),securityPool=new pg.Pool({connectionString:URLs.security});
 try{
  const [owner,other]=await Promise.all([account(usersPool,'merchant'),account(usersPool,'merchant')]);
  const storeId=await newStore(restaurantsPool,owner),actor={actorId:owner.id};
  const b=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name:'Sucursal puente',address:'Calle Prueba 123, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
  const branchId=b.id;
  const m1=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Merchant LAB',$2,'merchant') RETURNING id",[owner.email,await hashPassword(password)])).rows[0]!.id;
  const restaurantId=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES('Puente LAB',true) RETURNING id")).rows[0]!.id;
  await integrationPool.query('INSERT INTO tala_integration_v2.branch_catalog_links (m6_store_id,m6_branch_id,m1_restaurant_id) VALUES($1,$2,$3)',[storeId,branchId,restaurantId]);
  const m1SessionToken=await issueSession(ordersPool,m1);
  const bridge=createMerchantIdentityBridgeLab({usersPool,restaurantsPool,integrationPool,ordersPool,usersPasswordPepper:pepper});
  const input={storeId,branchId,m4SessionToken:owner.session,m1SessionToken};
  const read={storeId,branchId,sessionToken:owner.session};
  await assert.rejects(bridge.link(input),isErr('M11_MERCHANT_MEMBERSHIP_REQUIRED'));
  await ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships (restaurant_id,member_id,is_active) VALUES($1,$2,true)',[restaurantId,m1]);
  await assert.rejects(bridge.link({...input,m1SessionToken:'f'.repeat(64)}),isErr('M11_MERCHANT_DUAL_SESSION_REQUIRED'));
  await assert.rejects(bridge.link({...input,m4SessionToken:other.session}),isErr('M11_IDENTITY_EMAIL_MISMATCH'));
  await assert.rejects(bridge.link({...input,branchId:uid()}),isErr('M11_MERCHANT_BRANCH_NOT_LINKED'));
  const results=await Promise.all(Array.from({length:4},()=>bridge.link(input)));
  assert.equal(results.filter(x=>!x.replayed).length,1);
  assert.equal((await bridge.resolveReadScope(read)).m1RestaurantId,restaurantId);
  assert.equal((await bridge.resolveReadScope(read)).mutationAuthorized,false);
  // Two branches belong to the same merchant; never mix their orders.
  const b2=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name:'Segunda sucursal',address:'Calle Prueba 456, Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
  const r2=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES('Segunda LAB',true) RETURNING id")).rows[0]!.id;
  await integrationPool.query('INSERT INTO tala_integration_v2.branch_catalog_links (m6_store_id,m6_branch_id,m1_restaurant_id) VALUES($1,$2,$3)',[storeId,b2.id,r2]);
  await ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships (restaurant_id,member_id,is_active) VALUES($1,$2,true)',[r2,m1]);
  const buyer=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Buyer LAB',$2,'customer') RETURNING id",['orders-'+uid()+'@example.com',await hashPassword(password)])).rows[0]!.id;
  async function makeOrder(r:string){
   const product=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.catalog_products (restaurant_id,name,price_minor,stock,is_available) VALUES($1,'Menú LAB',7500,20,true) RETURNING id",[r])).rows[0]!.id;
   return (await createCashOrder(ordersPool,buyer,{restaurantId:r,fulfillment:'pickup',paymentMethod:'cash',lines:[{productId:product,quantity:1}],idempotencyKey:'rc25b-'+uid()})).order.id;
  }
  const orderA=await makeOrder(restaurantId),orderB=await makeOrder(restaurantId),foreign=await makeOrder(r2);
  const gate=createCreceEnrollmentLab({usersPool,restaurantsPool,integrationPool,ordersPool,usersPasswordPepper:pepper,
   security:{pool:securityPool,keyring:{crece01:randomBytes(32)},pseudonymKey:randomBytes(32)} satisfies SecurityConfig,grantKeyId:'crece01'});
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>[key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  const http=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  try{
   const client=createCreceLabClient('http://127.0.0.1:'+(http.address() as AddressInfo).port);
   const scope={storeId,branchId};
   const first=await client.call('listLinkedMerchantOrders',owner.session,{...scope,limit:1});
   assert.ok(first.nextCursor);assert.equal(first.orders.length,1);
   const second=await client.call('listLinkedMerchantOrders',owner.session,{...scope,limit:1,cursor:first.nextCursor!});
   assert.deepEqual(new Set([...first.orders,...second.orders].map(x=>x.orderId)),new Set([orderA,orderB]));
   assert.equal(second.nextCursor,null);
   const detail=await client.call('readLinkedMerchantOrder',owner.session,{...scope,orderId:orderA});
   assert.equal(detail.order.orderId,orderA);assert.equal(detail.lines[0]?.name,'Menú LAB');
   assert.equal(detail.mutationAuthorized,false);assert.ok(!JSON.stringify(detail).includes(buyer));
   await assert.rejects(client.call('readLinkedMerchantOrder',owner.session,{...scope,orderId:foreign}),isErr('M11_MERCHANT_ORDER_NOT_FOUND'));
   await assert.rejects(client.call('listLinkedMerchantOrders',owner.session,{storeId,branchId:b2.id,cursor:first.nextCursor!}),isErr('M11_MERCHANT_CURSOR_INVALID'));
   await assert.rejects(client.call('listLinkedMerchantOrders',other.session,scope),isErr('M11_IDENTITY_LINK_NOT_FOUND'));
   const otherBranch=await client.call('listLinkedMerchantOrders',owner.session,{storeId,branchId:b2.id});
   assert.deepEqual(otherBranch.orders.map(x=>x.orderId),[foreign]);
   const cmd={...scope,orderId:orderA,operationId:uid(),expectedVersion:detail.order.version,target:'confirmed' as const};
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',other.session,cmd),isErr('M11_IDENTITY_LINK_NOT_FOUND'));
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,orderId:foreign}),isErr('M11_MERCHANT_ORDER_NOT_FOUND'));
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,target:'ready'}),isErr('M11_MERCHANT_TRANSITION_FORBIDDEN'));
   const twins=await Promise.all([client.call('advanceLinkedMerchantKitchenOrder',owner.session,cmd),client.call('advanceLinkedMerchantKitchenOrder',owner.session,cmd)]);
   assert.equal(twins.filter(x=>!x.replayed).length,1);
   const confirmed=twins[0]!;assert.equal(confirmed.status,'confirmed');
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,target:'preparing'}),isErr('M11_MERCHANT_IDEMPOTENCY_CONFLICT'));
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,operationId:uid(),target:'preparing'}),isErr('M11_MERCHANT_ORDER_VERSION_CONFLICT'));
   const preparing=await client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,operationId:uid(),expectedVersion:confirmed.version,target:'preparing'});
   const ready=await client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,operationId:uid(),expectedVersion:preparing.version,target:'ready'});
   assert.equal(ready.status,'ready');assert.equal(ready.financialWrites,false);assert.equal(ready.dispatchConfirmed,false);
   assert.equal((await client.call('readLinkedMerchantOrder',owner.session,{...scope,orderId:orderA})).order.status,'ready');
   const proof=await ordersPool.query<{events:number;outbox:number}>("SELECT (SELECT count(*)::int FROM tala_core_v2.order_events WHERE order_id=$1 AND new_status IN ('confirmed','preparing','ready')) AS events,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.status.changed' AND payload->>'to' IN ('confirmed','preparing','ready')) AS outbox",[orderA]);
   assert.deepEqual(proof.rows[0],{events:3,outbox:3});
   // Create a genuine pending TEST order from inception; never rewrite immutable payment method.
   const stripeProduct=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.catalog_products (restaurant_id,name,price_minor,stock,is_available) VALUES($1,'Stripe LAB',7500,20,true) RETURNING id",[restaurantId])).rows[0]!.id;
   const stripe=await createLabM1StripeAwaitingPayment(ordersPool,buyer,{restaurantId,lines:[{productId:stripeProduct,name:'Stripe LAB',unitMinor:'7500',quantity:1}],idempotencyKey:'rc25c-stripe-'+uid()});
   const unpaid=await client.call('readLinkedMerchantOrder',owner.session,{...scope,orderId:stripe.orderId});
   assert.equal(unpaid.order.paymentStatus,'pending');
   await assert.rejects(client.call('advanceLinkedMerchantKitchenOrder',owner.session,{...cmd,orderId:stripe.orderId,operationId:uid(),expectedVersion:unpaid.order.version}),isErr('M11_MERCHANT_PAYMENT_NOT_VERIFIED'));
  }finally{await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));}
  await ordersPool.query("UPDATE tala_core_v2.sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[tokenHash(m1SessionToken)]);
  assert.equal((await bridge.resolveReadScope(read)).authorizedReadScope,true);
  await assert.rejects(bridge.link(input),isErr('M11_MERCHANT_DUAL_SESSION_REQUIRED'));
  await ordersPool.query('UPDATE tala_core_v2.restaurant_memberships SET is_active=false WHERE restaurant_id=$1 AND member_id=$2',[restaurantId,m1]);
  await assert.rejects(bridge.resolveReadScope(read),isErr('M11_MERCHANT_MEMBERSHIP_REQUIRED'));
  await assert.rejects(bridge.listOrders(read),isErr('M11_MERCHANT_MEMBERSHIP_REQUIRED'));
  await assert.rejects(bridge.advanceKitchenOrder({...read,orderId:orderA,operationId:uid(),expectedVersion:'1',target:'confirmed'}),isErr('M11_MERCHANT_MEMBERSHIP_REQUIRED'));
  await ordersPool.query('UPDATE tala_core_v2.restaurant_memberships SET is_active=true WHERE restaurant_id=$1 AND member_id=$2',[restaurantId,m1]);
  await assert.rejects(bridge.resolveReadScope({...read,sessionToken:other.session}),isErr('M11_IDENTITY_LINK_NOT_FOUND'));
  const revoked={sessionToken:owner.session,operationId:uid()};
  assert.equal((await bridge.revoke(revoked)).revoked,true);
  assert.equal((await bridge.revoke(revoked)).replayed,true);
  await assert.rejects(bridge.resolveReadScope(read),isErr('M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(bridge.readOrder({...read,orderId:orderA}),isErr('M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(bridge.advanceKitchenOrder({...read,orderId:orderA,operationId:uid(),expectedVersion:'1',target:'confirmed'}),isErr('M11_IDENTITY_LINK_REVOKED'));
  await assert.rejects(bridge.link({...input,m1SessionToken:await issueSession(ordersPool,m1)}),isErr('M11_IDENTITY_LINK_REVOKED'));
  const stored=await integrationPool.query('SELECT * FROM tala_integration_v2.merchant_identity_links WHERE m4_user_id=$1',[owner.id]);
  assert.ok(!JSON.stringify(stored.rows).includes(owner.email));assert.ok(!JSON.stringify(stored.rows).includes(m1SessionToken));
  await assert.rejects(integrationPool.query('DELETE FROM tala_integration_v2.merchant_identity_links WHERE m4_user_id=$1',[owner.id]));
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end(),ordersPool.end(),securityPool.end()]);}
});

test('RC25D courier bridge: approved driver only, private presence, heartbeat, assignment isolation and revocation',
 {skip:!enabled||!(process.env.CORE_CI_URL??'').includes('/tala_core_v2_test'),timeout:120000},async()=>{
 const usersPool=new pg.Pool({connectionString:URLs.users}),restaurantsPool=new pg.Pool({connectionString:URLs.restaurants}),
 integrationPool=new pg.Pool({connectionString:URLs.integration}),ordersPool=new pg.Pool({connectionString:process.env.CORE_CI_URL}),securityPool=new pg.Pool({connectionString:URLs.security});
 const locationsPool=new pg.Pool({connectionString:process.env.LOCATIONS_CI_URL}),locationCipher=new PrivateLocationCipher(randomBytes(32));
 const financePool=new pg.Pool({connectionString:process.env.FINANCE_CI_URL}),notificationPool=new pg.Pool({connectionString:process.env.NOTIFICATIONS_CI_URL}),analyticsPool=new pg.Pool({connectionString:process.env.ANALYTICS_CI_URL});
 try{
  const [courier,other,customer]=await Promise.all([account(usersPool,'courier'),account(usersPool,'courier'),account(usersPool,'customer')]);
  const id=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Driver LAB',$2,'driver') RETURNING id",[courier.email,await hashPassword(password)])).rows[0]!.id;
  await ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1,false)',[id]);
  const token=await issueSession(ordersPool,id),config={usersPool,restaurantsPool,integrationPool,ordersPool,usersPasswordPepper:pepper};
  const bridge=createDriverIdentityBridgeLab(config),input={m4SessionToken:courier.session,m1SessionToken:token};
  await assert.rejects(bridge.link(input),isErr('M11_DRIVER_NOT_APPROVED'));
  await ordersPool.query('UPDATE tala_core_v2.driver_profiles SET approved=true WHERE account_id=$1',[id]);
  await assert.rejects(bridge.link({...input,m4SessionToken:other.session}),isErr('M11_IDENTITY_EMAIL_MISMATCH'));
  await assert.rejects(bridge.link({...input,m1SessionToken:'f'.repeat(64)}),isErr('M11_DRIVER_DUAL_SESSION_REQUIRED'));
  const linked=await Promise.all(Array.from({length:3},()=>bridge.link(input)));
  assert.equal(linked.filter(x=>!x.replayed).length,1);
  const opsPseudonymKey=randomBytes(32);
  const gate=createCreceEnrollmentLab({...config,locationsPool,locationCipher,security:{pool:securityPool,keyring:{crece01:randomBytes(32)},pseudonymKey:opsPseudonymKey} satisfies SecurityConfig,grantKeyId:'crece01'});
  const dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>[key,'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])) as Record<DbKey,string>;
  const http=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:gate});
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
  try{
   const client=createCreceLabClient('http://127.0.0.1:'+(http.address() as AddressInfo).port);
   const start=await client.call('readLinkedDriverLogistics',courier.session,{});
   assert.equal(start.online,false);
   await assert.rejects(client.call('readLinkedDriverLogistics',customer.session,{}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
   await assert.rejects(client.call('listLinkedDriverAssignments',other.session,{}),isErr('M11_DRIVER_LINK_NOT_FOUND'));
   const op={online:true,operationId:uid(),expectedVersion:start.presenceVersion};
   const online=await client.call('changeLinkedDriverPresence',courier.session,op);
   assert.equal(online.online,true);assert.equal((await client.call('changeLinkedDriverPresence',courier.session,op)).replayed,true);
   assert.equal((await client.call('heartbeatLinkedDriver',courier.session,{})).online,true);
   assert.deepEqual((await client.call('listLinkedDriverAssignments',courier.session,{})).orders,[]);
   // Real M1 CASH delivery goes through the canonical kitchen and dispatch engine.
   const otherId=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Driver B LAB',$2,'driver') RETURNING id",[other.email,await hashPassword(password)])).rows[0]!.id;
   await ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1,true)',[otherId]);
   await bridge.link({m4SessionToken:other.session,m1SessionToken:await issueSession(ordersPool,otherId)});
   await client.call('changeLinkedDriverPresence',other.session,{online:true,operationId:uid(),expectedVersion:'1'});
   await client.call('heartbeatLinkedDriver',other.session,{});
   const buyer=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Dispatch Buyer LAB',$2,'customer') RETURNING id",[customer.email,await hashPassword(password)])).rows[0]!.id;
   await linkControlledCustomerAccounts(config,{m4SessionToken:customer.session,m1SessionToken:await issueSession(ordersPool,buyer)});
   const owner=await account(usersPool,'merchant'),actor={actorId:owner.id},storeId=await newStore(restaurantsPool,owner);
   const branch=await createBranch(restaurantsPool,actor,{storeId,operationId:uid(),name:'Dispatch Tala',
    address:'Sucursal LAB Tala',city:'tala',pickupEnabled:true,deliveryEnabled:true});
   await setBranchHours(restaurantsPool,actor,{storeId,branchId:branch.id,expectedVersion:1,
    days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
   const dish=await createProduct(restaurantsPool,actor,{storeId,operationId:uid(),name:'Dispatch Menu',category:'Menú'});
   const variant=await createVariant(restaurantsPool,actor,{storeId,productId:dish.id,operationId:uid(),label:'Porción',priceCents:8000,stockQuantity:0,trackStock:true});
   await enableBranchInventory(restaurantsPool,actor,{storeId,variantId:variant.id,expectedVersion:1});
   await adjustBranchStock(restaurantsPool,actor,{storeId,branchId:branch.id,variantId:variant.id,operationId:uid(),delta:10,reason:'restock'});
   await changeStoreStatus(restaurantsPool,actor,{storeId,expectedVersion:1,status:'ready'});
   const merchant=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES($1,'Dispatch Merchant LAB',$2,'merchant') RETURNING id",[owner.email,await hashPassword(password)])).rows[0]!.id;
   const restaurant=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES('Dispatch LAB',true) RETURNING id")).rows[0]!.id;
   await ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1,$2,true)',[restaurant,merchant]);
   const product=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.catalog_products(restaurant_id,name,price_minor,stock,is_available) VALUES($1,'Dispatch Menu — Porción',8000,10,true) RETURNING id",[restaurant])).rows[0]!.id;
   await linkM6VariantToM1Catalog(config,{authenticated:true,canLinkCatalog:true},{storeId,branchId:branch.id,variantId:variant.id,m1RestaurantId:restaurant,m1ProductId:product});
   await createMerchantIdentityBridgeLab(config).link({storeId,branchId:branch.id,m4SessionToken:owner.session,m1SessionToken:await issueSession(ordersPool,merchant)});
   const zoneAdmin={actorId:uid(),canManageZones:true},center={latitude:20.65,longitude:-103.7};
   const zone=await createZone(locationsPool,zoneAdmin,{operationId:uid(),slug:'dispatch-'+uid().slice(0,12),name:'Zona Dispatch LAB',city:'tala',center,radiusMeters:2000});
   await updateZone(locationsPool,zoneAdmin,{zoneId:zone.id,expectedVersion:1,status:'active'});
   const placeData={label:'Casa LAB',addressLine:'Calle Prueba 100 Tala',city:'tala',point:center,postalCode:null,reference:''};
   const place=await createPlace(locationsPool,locationCipher,{actorId:customer.id},{operationId:uid(),data:placeData});
   const foreignPlace=await createPlace(locationsPool,locationCipher,{actorId:other.id},{operationId:uid(),data:placeData});
   const outside=await createPlace(locationsPool,locationCipher,{actorId:customer.id},{operationId:uid(),data:{...placeData,point:{latitude:0,longitude:0}}});
   const checkout={cart:{storeId,branchId:branch.id,lines:[{variantId:variant.id,quantity:1,expectedVariantVersion:2}]},idempotencyKey:'dispatch-'+uid(),placeId:place.id,expectedPlaceVersion:1};
   await assert.rejects(client.call('createLinkedCoveredDelivery',customer.session,{...checkout,placeId:foreignPlace.id}),isErr('M11_PLACE_NOT_FOUND'));
   await assert.rejects(client.call('createLinkedCoveredDelivery',customer.session,{...checkout,expectedPlaceVersion:2}),isErr('M11_PLACE_VERSION_CONFLICT'));
   await assert.rejects(client.call('createLinkedCoveredDelivery',customer.session,{...checkout,placeId:outside.id}),isErr('M11_DELIVERY_OUTSIDE_COVERAGE'));
   const reserved=await client.call('createLinkedCoveredDelivery',customer.session,checkout);
   assert.equal(reserved.coverageChecked,true);assert.equal(reserved.holdConfirmed,true);
   assert.equal((await client.call('createLinkedCoveredDelivery',customer.session,checkout)).replayed,true);
   const hold=await inspectM6StockHold(restaurantsPool,reserved.holdId);
   assert.equal(hold?.orderId,reserved.orderId);assert.equal(hold?.state,'confirmed');
   const order=await findBuyerOrder(ordersPool,buyer,reserved.orderId);
   assert.ok(order);
   let v=order.version;
   for(const target of ['confirmed','preparing','ready'] as const){
    v=(await client.call('advanceLinkedMerchantKitchenOrder',owner.session,{storeId,branchId:branch.id,orderId:order.id,target,expectedVersion:v,operationId:uid()})).version;
   }
   // Only the trusted host chooses a test cohort. No worker or driver scope is exposed in HTTP.
   const first=await dispatchNext(ordersPool,{orderIds:[order.id],driverIds:[id]});
   if(first.state!=='offered')throw Error('expected first offer');
   const offers=await client.call('listLinkedDriverOffers',courier.session,{});
   assert.equal(offers.offers[0]?.offerId,first.offerId);
   assert.equal(offers.offers[0]?.orderId,order.id);
   assert.ok(!JSON.stringify(offers).includes('Calle Prueba'));
   assert.deepEqual((await client.call('listLinkedDriverOffers',other.session,{})).offers,[]);
   await assert.rejects(client.call('acceptLinkedDriverOffer',other.session,{offerId:first.offerId}),isErr('M11_DISPATCH_OFFER_NOT_FOUND'));
   const decline=await client.call('declineLinkedDriverOffer',courier.session,{offerId:first.offerId});
   assert.equal(decline.declined,true);
   assert.equal((await client.call('declineLinkedDriverOffer',courier.session,{offerId:first.offerId})).replayed,true);
   await assert.rejects(client.call('acceptLinkedDriverOffer',courier.session,{offerId:first.offerId}),isErr('M11_DISPATCH_OFFER_ALREADY_CLOSED'));
   const next=await dispatchNext(ordersPool,{orderIds:[order.id],driverIds:[id,otherId]});
   if(next.state!=='offered')throw Error('expected second offer');
   assert.equal(next.driverId,otherId);
   const accepted=await Promise.all([client.call('acceptLinkedDriverOffer',other.session,{offerId:next.offerId}),client.call('acceptLinkedDriverOffer',other.session,{offerId:next.offerId})]);
   assert.equal(accepted.filter(x=>!x.replayed).length,1);assert.equal(accepted[0]?.status,'assigned');
   assert.deepEqual((await client.call('listLinkedDriverAssignments',other.session,{})).orders.map(x=>x.orderId),[order.id]);
   assert.deepEqual((await client.call('listLinkedDriverAssignments',courier.session,{})).orders,[]);
   await assert.rejects(client.call('changeLinkedDriverPresence',other.session,{online:false,operationId:uid(),expectedVersion:'2'}),isErr('M11_DRIVER_ACTIVE_DELIVERY_MUST_FINISH'));
   const proof=await ordersPool.query<{assignments:number;events:number}>("SELECT (SELECT count(*)::int FROM tala_core_v2.order_driver_assignments WHERE order_id=$1) AS assignments,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='dispatch.offer.accepted') AS events",[order.id]);
   assert.deepEqual(proof.rows[0],{assignments:1,events:1});
   const detail=await client.call('readLinkedDriverDelivery',other.session,{orderId:order.id});
   assert.equal(detail.deliveryAddress,'Calle Prueba 100 Tala');assert.equal(detail.collectMinor,order.totalMinor);
   assert.equal(detail.etaSeconds,null);assert.ok(!JSON.stringify(detail).includes(buyer));
   await assert.rejects(client.call('readLinkedDriverDelivery',courier.session,{orderId:order.id}),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   const gps={latitude:20.65,longitude:-103.7,accuracyMeters:12,sequence:'1',observedAt:new Date().toISOString()};
   await assert.rejects(client.call('recordLinkedDriverLocation',courier.session,gps),isErr('M11_DRIVER_LOCATION_REQUIRES_ACTIVE_DELIVERY'));
   assert.equal((await client.call('recordLinkedDriverLocation',other.session,gps)).replayed,false);
   assert.equal((await client.call('recordLinkedDriverLocation',other.session,gps)).replayed,true);
   await assert.rejects(client.call('recordLinkedDriverLocation',other.session,{...gps,latitude:20.66}),isErr('M11_DRIVER_LOCATION_SEQUENCE_CONFLICT'));
   const cmd={orderId:order.id,operationId:uid(),expectedVersion:detail.version,target:'picked_up' as const};
   await assert.rejects(client.call('advanceLinkedDriverDelivery',courier.session,cmd),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   await assert.rejects(client.call('advanceLinkedDriverDelivery',other.session,{...cmd,target:'on_the_way'}),isErr('M11_DRIVER_TRANSITION_FORBIDDEN'));
   const picked=await client.call('advanceLinkedDriverDelivery',other.session,cmd);
   assert.equal(picked.status,'picked_up');
   assert.equal((await client.call('advanceLinkedDriverDelivery',other.session,cmd)).replayed,true);
   await assert.rejects(client.call('advanceLinkedDriverDelivery',other.session,{...cmd,target:'on_the_way'}),isErr('M11_DRIVER_IDEMPOTENCY_CONFLICT'));
   const moving=await client.call('advanceLinkedDriverDelivery',other.session,{...cmd,operationId:uid(),expectedVersion:picked.version,target:'on_the_way'});
   assert.equal(moving.status,'on_the_way');assert.equal(moving.deliveryConfirmed,false);
   const live=await client.call('readLinkedDriverLogistics',other.session,{});
   assert.equal(live.locationFresh,true);
   assert.equal((await client.call('readLinkedDriverDelivery',other.session,{orderId:order.id})).status,'on_the_way');
   const gpsRows=await ordersPool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_core_v2.driver_latest_locations WHERE driver_id=$1',[otherId]);
   assert.equal(gpsRows.rows[0]?.n,1);
   // The buyer uses the existing M4/M1 link; PIN never appears in driver detail.
   const unrelated=await account(usersPool,'customer');
   await assert.rejects(client.call('issueLinkedCustomerDeliveryPin',other.session,{orderId:order.id}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
   await assert.rejects(client.call('issueLinkedCustomerDeliveryPin',unrelated.session,{orderId:order.id}),isErr('M11_IDENTITY_LINK_REQUIRED'));
   const downstream={ordersPool,restaurantsPool,integrationPool,financePool,notificationPool,analyticsPool,kid:'dispatch01',
    keys:{orders:{dispatch01:randomBytes(32)},logistics:{dispatch01:randomBytes(32)},payments:{dispatch01:randomBytes(32)}} satisfies IssuerKeys};
   const authority={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true};
   await assert.rejects(connectCompletedCashDelivery(downstream,authority,order.id),isErr('M11_CASH_HANDOFF_NOT_PROVEN'));
   const proofPin=await client.call('issueLinkedCustomerDeliveryPin',customer.session,{orderId:order.id});
   assert.match(proofPin.pin,/^\d{8}$/);
   const finish={orderId:order.id,operationId:uid(),expectedVersion:moving.version,pin:proofPin.pin};
   await assert.rejects(client.call('completeLinkedDriverDelivery',courier.session,finish),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   await assert.rejects(client.call('completeLinkedDriverDelivery',other.session,finish),isErr('M11_DRIVER_CASH_DUAL_ACK_REQUIRED'));
   await client.call('attestLinkedCustomerDeliveryCash',customer.session,{orderId:order.id});
   await assert.rejects(client.call('completeLinkedDriverDelivery',other.session,finish),isErr('M11_DRIVER_CASH_DUAL_ACK_REQUIRED'));
   const cash=await client.call('attestLinkedDriverDeliveryCash',other.session,{orderId:order.id});
   assert.equal(cash.cashAmountMinor,order.totalMinor);
   assert.equal((await client.call('attestLinkedDriverDeliveryCash',other.session,{orderId:order.id})).replayed,true);
   const wrong=proofPin.pin==='10000000'?'10000001':'10000000';
   await assert.rejects(client.call('completeLinkedDriverDelivery',other.session,{...finish,pin:wrong}),isErr('M11_DRIVER_PIN_INVALID'));
   const results=await Promise.all([client.call('completeLinkedDriverDelivery',other.session,finish),client.call('completeLinkedDriverDelivery',other.session,finish)]);
   assert.equal(results.filter(x=>!x.replayed).length,1);
   assert.equal(results[0]?.status,'delivered');assert.equal(results[0]?.custodySettled,false);
   assert.equal(results[0]?.ledgerWritten,false);
   await assert.rejects(client.call('completeLinkedDriverDelivery',other.session,{...finish,pin:wrong}),isErr('M11_DRIVER_IDEMPOTENCY_CONFLICT'));
   const done=await ordersPool.query<{status:string;payment_status:string;consumed:boolean;settled:boolean;gps:number;events:number}>(
    "SELECT o.status,o.payment_status,h.pin_consumed_at IS NOT NULL AS consumed,h.custody_settled_at IS NOT NULL AS settled,(SELECT count(*)::int FROM tala_core_v2.driver_latest_locations WHERE driver_id=$2) AS gps,(SELECT count(*)::int FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type='order.delivered') AS events FROM tala_core_v2.orders o JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id WHERE o.id=$1",[order.id,otherId]);
   assert.deepEqual(done.rows[0],{status:'delivered',payment_status:'paid',consumed:true,settled:false,gps:0,events:1});
   await assert.rejects(connectCompletedCashDelivery(downstream,{...authority,canRecordHeldFinance:false},order.id),isErr('M11_DELIVERY_HOST_FORBIDDEN'));
   const auditAuth={authenticated:true,canAuditHeldFinance:true};
   await assert.rejects(auditCompletedDeliveryFinance(downstream,{authenticated:true},[order.id]),isErr('M11_FINANCE_AUDIT_FORBIDDEN'));
   const missing=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id]);
   assert.equal(missing.needsReview,1);assert.equal(missing.entries[0]?.reason,'M3_ALLOCATION_MISSING');
   assert.equal(missing.cashCustodyUnsettledMinor,'0');
   const posted=await connectCompletedCashDelivery(downstream,authority,order.id);
   assert.equal(posted.journalReplayed,false);assert.equal(posted.driverClaimReplayed,false);
   assert.equal(posted.merchantPendingMinor,'6640');assert.equal(posted.driverPendingMinor,'3200');
   assert.equal(posted.withdrawable,false);assert.equal(posted.custodySettled,false);
   const walletFlags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
   const walletPrior=Object.fromEntries(Object.keys(walletFlags).map(k=>[k,process.env[k]]));
   const walletGate=createCreceEnrollmentLab({...config,financePool,security:{pool:securityPool,keyring:{wallet01:randomBytes(32)},pseudonymKey:randomBytes(32)},grantKeyId:'wallet01'});
   const walletInput={sessionToken:owner.session,storeId,branchId:branch.id};
   try{
    Object.assign(process.env,walletFlags);
    const wallet=await walletGate.readOwnerBranchWallet(walletInput);
    const walletBridge=createCreceOwnerBridgeLab(walletGate,async proof=>({
     role:'merchant',sessionToken:proof==='owner'?owner.session:customer.session,storeId
    }),walletFlags);
    assert.deepEqual(await walletBridge.branchWallet('owner',{branchId:branch.id}),wallet);
    await assert.rejects(walletBridge.branchWallet('customer',{branchId:branch.id}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
    await assert.rejects(walletBridge.branchWallet('owner',{branchId:uid()}),isErr('M11_CRECE_WALLET_BRANCH_NOT_LINKED'));
    await assert.rejects(walletBridge.branchWallet('owner',{branchId:branch.id,storeId}),isErr('M11_CRECE_OWNER_BRIDGE_DENIED'));
    const walletHttp=createIntegrationLabHttpServer({env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},dbUrls,crece:walletGate});
    await new Promise<void>(resolve=>walletHttp.listen(0,'127.0.0.1',resolve));
    try{
     const walletClient=createCreceLabClient('http://127.0.0.1:'+(walletHttp.address() as AddressInfo).port);
     assert.deepEqual(await walletClient.call('readOwnerBranchWallet',owner.session,{storeId,branchId:branch.id}),wallet);
     await assert.rejects(walletClient.call('readOwnerBranchWallet',customer.session,{storeId,branchId:branch.id}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
    }finally{await new Promise<void>(resolve=>walletHttp.close(()=>resolve()));}
    assert.equal(wallet.pendingMinor,'6640');assert.equal(wallet.availableMinor,'0');assert.equal(wallet.withdrawalsAuthorized,false);
    assert.equal(wallet.source,'M3');assert.equal(wallet.stripeReconciled,false);assert.equal(wallet.singleSnapshotVerified,true);
    assert.deepEqual(wallet.entries.map(e=>[e.kind,e.pendingDeltaMinor]),[['allocation_held','6640']]);
    assert.ok(!JSON.stringify(wallet).includes(restaurant));assert.ok(!JSON.stringify(wallet).includes(order.id));
    await assert.rejects(walletGate.readOwnerBranchWallet({...walletInput,sessionToken:customer.session}),isErr('M11_CRECE_SESSION_OR_ROLE_DENIED'));
    await assert.rejects(walletGate.readOwnerBranchWallet({...walletInput,branchId:uid()}),isErr('M11_CRECE_WALLET_BRANCH_NOT_LINKED'));
    process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED='true';
    await assert.rejects(walletGate.readOwnerBranchWallet(walletInput),isErr('M11_CRECE_COMMERCIAL_DISABLED'));
   }finally{for(const [k,v] of Object.entries(walletPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

   assert.equal('delivered' in posted.notification&&posted.notification.delivered,true);
   assert.equal('delivered' in posted.analytics&&posted.analytics.delivered,true);
   const again=await connectCompletedCashDelivery(downstream,authority,order.id);
   assert.equal(again.duplicateEvent,true);assert.equal(again.journalReplayed,true);assert.equal(again.driverClaimReplayed,true);
   assert.equal(again.journalId,posted.journalId);assert.equal(again.driverClaimId,posted.driverClaimId);
   const audit=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id,uid()]);
   assert.equal(audit.matched,1);assert.equal(audit.needsReview,1);
   assert.equal(audit.entries[0]?.custodyState,'driver_cash_unsettled');
   assert.equal(audit.entries[1]?.reason,'DELIVERY_NOT_FOUND');
   assert.equal(audit.cashCustodyUnsettledMinor,order.totalMinor);assert.equal(audit.stripeTestBankUnsettledMinor,'0');
   assert.equal(audit.merchantHeldMinor,'6640');assert.equal(audit.driverHeldMinor,'3200');
   assert.equal(audit.availableMinor,'0');assert.equal(audit.externallyReconciled,false);
   await assert.rejects(auditCompletedDeliveryFinance(downstream,auditAuth,[order.id,order.id]),isErr('M11_FINANCE_AUDIT_SCOPE_INVALID'));
   const postAuth={authenticated:true,canPostCashRemittance:true};
   await assert.rejects(postVerifiedMerchantCashRemittance(downstream,postAuth,order.id),isErr('M11_CASH_REMITTANCE_NOT_PROVEN'));
   const retentionAuth={authenticated:true,canPostDriverCashRetention:true};
   const retention={sessionToken:other.session,orderId:order.id,operationId:uid(),amountMinor:'3200'};
   await assert.rejects(bridge.attestOwnCashRetention(retention),isErr('M11_DRIVER_CASH_RETENTION_REMITTANCE_REQUIRED'));
   const merchantBridge=createMerchantIdentityBridgeLab(config);
   const receipt={sessionToken:owner.session,storeId,branchId:branch.id,orderId:order.id,operationId:uid(),amountMinor:'6640'};
   const remit={sessionToken:other.session,orderId:order.id,operationId:uid(),amountMinor:'6640'};
   await assert.rejects(merchantBridge.attestMerchantCashReceipt(receipt),isErr('M11_MERCHANT_CASH_REMITTANCE_DRIVER_REQUIRED'));
   await assert.rejects(bridge.attestMerchantCashRemittance({...remit,sessionToken:courier.session}),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   await assert.rejects(bridge.attestMerchantCashRemittance({...remit,amountMinor:'6641'}),isErr('M11_DRIVER_CASH_REMITTANCE_AMOUNT_MISMATCH'));
   const declarations=await Promise.all([bridge.attestMerchantCashRemittance(remit),bridge.attestMerchantCashRemittance(remit)]);
   assert.equal(declarations.filter(x=>!x.replayed).length,1);assert.equal(declarations[0]?.state,'awaiting_merchant');
   assert.equal(declarations[0]?.merchantRemittedMinor,'0');
   const received=await Promise.all([merchantBridge.attestMerchantCashReceipt(receipt),merchantBridge.attestMerchantCashReceipt(receipt)]);
   assert.equal(received.filter(x=>!x.replayed).length,1);assert.equal(received[0]?.state,'dual_attested');
   assert.equal(received[0]?.merchantRemittedMinor,'6640');assert.equal(received[0]?.cashRemainingMinor,String(BigInt(order.totalMinor)-6640n));
   assert.equal(received[0]?.custodySettled,false);assert.equal(received[0]?.ledgerAdjusted,false);
   await assert.rejects(merchantBridge.attestMerchantCashReceipt({...receipt,operationId:uid()}),isErr('M11_MERCHANT_CASH_REMITTANCE_ALREADY_ATTESTED'));
   const afterRemittance=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id]);
   assert.equal(afterRemittance.entries[0]?.custodyState,'merchant_cash_dual_attested');
   assert.equal(afterRemittance.cashMerchantRemittedMinor,'6640');
   assert.equal(afterRemittance.cashCustodyRemainingMinor,String(BigInt(order.totalMinor)-6640n));
   assert.equal(afterRemittance.merchantHeldMinor,'6640');assert.equal(afterRemittance.availableMinor,'0');
   await assert.rejects(postVerifiedMerchantCashRemittance(downstream,{authenticated:true},order.id),isErr('M11_CASH_REMITTANCE_POST_FORBIDDEN'));
   const postings=await Promise.all([postVerifiedMerchantCashRemittance(downstream,postAuth,order.id),postVerifiedMerchantCashRemittance(downstream,postAuth,order.id)]);
   assert.equal(postings.filter(x=>!x.replayed).length,1);
   assert.equal(postings[0]?.remittanceId,postings[1]?.remittanceId);
   assert.equal(postings[0]?.merchantPendingMinor,'0');assert.equal(postings[0]?.custodySettled,false);
   const reconciled=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id]);
   assert.equal(reconciled.matched,1);assert.equal(reconciled.merchantHeldMinor,'0');
   assert.equal(reconciled.cashMerchantRemittancePostedMinor,'6640');
   try{
    Object.assign(process.env,walletFlags);
    const wallet=await walletGate.readOwnerBranchWallet(walletInput);
    assert.equal(wallet.pendingMinor,'0');
    assert.deepEqual(wallet.entries.map(e=>[e.kind,e.pendingDeltaMinor]),[['merchant_cash_remittance','-6640'],['allocation_held','6640']]);
    assert.equal(wallet.withdrawalsAuthorized,false);
   }finally{for(const [k,v] of Object.entries(walletPrior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

   assert.equal(reconciled.driverHeldMinor,'3200');assert.equal(reconciled.withdrawalsAuthorized,false);
   assert.equal((await financePool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_finance_v2.merchant_cash_remittances WHERE order_id=$1',[order.id])).rows[0]?.n,1);
   await assert.rejects(postVerifiedDriverCashRetention(downstream,retentionAuth,order.id),isErr('M11_DRIVER_RETENTION_NOT_PROVEN'));
   await assert.rejects(bridge.attestOwnCashRetention({...retention,sessionToken:courier.session}),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   await assert.rejects(bridge.attestOwnCashRetention({...retention,amountMinor:'3201'}),isErr('M11_DRIVER_CASH_RETENTION_AMOUNT_MISMATCH'));
   const attestations=await Promise.all([bridge.attestOwnCashRetention(retention),bridge.attestOwnCashRetention(retention)]);
   assert.equal(attestations.filter(x=>!x.replayed).length,1);
   await assert.rejects(postVerifiedDriverCashRetention(downstream,{authenticated:true},order.id),isErr('M11_DRIVER_RETENTION_POST_FORBIDDEN'));
   const retained=await Promise.all([postVerifiedDriverCashRetention(downstream,retentionAuth,order.id),postVerifiedDriverCashRetention(downstream,retentionAuth,order.id)]);
   assert.equal(retained.filter(x=>!x.replayed).length,1);assert.equal(retained[0]?.retentionId,retained[1]?.retentionId);
   assert.equal(retained[0]?.driverPendingMinor,'0');
   const platformDue=String(BigInt(order.totalMinor)-6640n-3200n);
   assert.equal(retained[0]?.platformDueMinor,platformDue);
   assert.equal(retained[0]?.driverTotalPlatformDueMinor,platformDue);
   const finalAudit=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id]);
   assert.equal(finalAudit.matched,1);assert.equal(finalAudit.driverHeldMinor,'0');
   assert.equal(finalAudit.cashDriverRetentionPostedMinor,'3200');assert.equal(finalAudit.cashPlatformDueMinor,platformDue);
   assert.equal(finalAudit.cashCustodyRemainingMinor,platformDue);assert.equal(finalAudit.withdrawalsAuthorized,false);
   const cashier=await account(usersPool,'staff');
   const cashConfig={...downstream,usersPool,usersPasswordPepper:pepper},cashAuthority={authenticated:true,canPostPlatformCashReceipt:true};
   const cashReceipt={sessionToken:cashier.session,orderId:order.id,operationId:uid(),amountMinor:platformDue,evidenceSha256:randomBytes(32).toString('hex')};
   await assert.rejects(postStaffPlatformCashReceipt(cashConfig,{authenticated:true},cashReceipt),isErr('M11_PLATFORM_RECEIPT_FORBIDDEN'));
   await assert.rejects(postStaffPlatformCashReceipt(cashConfig,cashAuthority,{...cashReceipt,sessionToken:other.session}),/USERS_ROLE_DENIED/);
   await assert.rejects(postStaffPlatformCashReceipt(cashConfig,cashAuthority,{...cashReceipt,amountMinor:'1'}),isErr('M11_PLATFORM_RECEIPT_AMOUNT_MISMATCH'));
   const paidReceipts=await Promise.all([postStaffPlatformCashReceipt(cashConfig,cashAuthority,cashReceipt),postStaffPlatformCashReceipt(cashConfig,cashAuthority,cashReceipt)]);
   assert.equal(paidReceipts.filter(x=>!x.replayed).length,1);
   assert.equal(paidReceipts[0]?.receiptId,paidReceipts[1]?.receiptId);
   assert.equal(paidReceipts[0]?.driverTotalPlatformDueMinor,'0');assert.equal(paidReceipts[0]?.bankReconciled,false);
   await assert.rejects(postStaffPlatformCashReceipt(cashConfig,cashAuthority,{...cashReceipt,operationId:uid()}),/FINANCE_PLATFORM_CASH_RECEIPT_CONFLICT/);
   const cashAudit=await auditCompletedDeliveryFinance(downstream,auditAuth,[order.id]);
   assert.equal(cashAudit.matched,1);assert.equal(cashAudit.entries[0]?.custodyState,'platform_cash_receipt_posted_lab');
   assert.equal(cashAudit.cashPlatformReceiptPostedMinor,platformDue);
   assert.equal(cashAudit.cashPlatformDueMinor,'0');assert.equal(cashAudit.cashCustodyRemainingMinor,'0');
   assert.equal(cashAudit.availableMinor,'0');assert.equal(cashAudit.externallyReconciled,false);
   const counts=await analyticsPool.query<{completed:number;deliveries:number}>("SELECT (SELECT count(*)::int FROM tala_analytics_v2.order_outcomes WHERE order_id=$1 AND kind='order.completed') AS completed,(SELECT count(*)::int FROM tala_analytics_v2.delivery_facts WHERE order_id=$1) AS deliveries",[order.id]);
   assert.deepEqual(counts.rows[0],{completed:1,deliveries:1});
   const inbox=await readInbox(notificationPool,{recipientId:customer.id,app:'customer'});
   assert.equal(inbox.items.filter(x=>x.data.resourceId===order.id&&x.eventType==='order.delivered').length,1);
   assert.equal((await inspectM6StockHold(restaurantsPool,reserved.holdId))?.state,'confirmed');
   assert.equal((await restaurantsPool.query<{quantity:number}>('SELECT quantity FROM tala_restaurants_v2.branch_stock WHERE branch_id=$1 AND variant_id=$2',[branch.id,variant.id])).rows[0]?.quantity,9);
   assert.equal((await ordersPool.query<{stock:number}>('SELECT stock FROM tala_core_v2.catalog_products WHERE id=$1',[product])).rows[0]?.stock,9);
   await updateZone(locationsPool,zoneAdmin,{zoneId:zone.id,expectedVersion:2,status:'disabled'});

   assert.deepEqual((await client.call('listLinkedDriverAssignments',other.session,{})).orders,[]);
   await assert.rejects(client.call('readLinkedDriverDelivery',other.session,{orderId:order.id}),isErr('M11_DRIVER_ORDER_NOT_FOUND'));
   await client.call('changeLinkedDriverPresence',other.session,{online:false,operationId:uid(),expectedVersion:'2'});



   await ordersPool.query('UPDATE tala_core_v2.driver_profiles SET approved=false WHERE account_id=$1',[id]);
   await assert.rejects(client.call('readLinkedDriverLogistics',courier.session,{}),isErr('M11_DRIVER_NOT_APPROVED'));
   await ordersPool.query('UPDATE tala_core_v2.driver_profiles SET approved=true WHERE account_id=$1',[id]);
   await client.call('changeLinkedDriverPresence',courier.session,{online:false,operationId:uid(),expectedVersion:online.presenceVersion});
   const rev={sessionToken:courier.session,operationId:uid()};
   assert.equal((await bridge.revoke(rev)).revoked,true);assert.equal((await bridge.revoke(rev)).replayed,true);
   await assert.rejects(client.call('heartbeatLinkedDriver',courier.session,{}),isErr('M11_DRIVER_LINK_REVOKED'));
   await assert.rejects(bridge.link(input),isErr('M11_DRIVER_LINK_REVOKED'));
   // Real gateway requests now consume dedicated M9 action buckets, not Crece benefit grants.
   const hash=(subject:string)=>createHmac('sha256',opsPseudonymKey).update('subject|'+subject).digest('hex');
   const audits=await securityPool.query<{action:string}>(
    "SELECT DISTINCT action FROM tala_security_v2.audit_events WHERE subject_hash=ANY($1::text[]) AND decision='allow'",
    [[courier.id,other.id,customer.id,owner.id].map(hash)]);
   const actionSet=new Set(audits.rows.map(x=>x.action));
   for(const action of ["merchant.orders.kitchen.advance","driver.logistics.read","driver.assignments.list","driver.presence.change","driver.presence.heartbeat","driver.offers.list","driver.offers.accept","driver.offers.decline","driver.delivery.read","driver.delivery.advance","driver.location.record","driver.delivery.cash.attest","customer.delivery.checkout","customer.delivery.pin.issue","customer.delivery.cash.attest","driver.delivery.complete"])assert.ok(actionSet.has(action),action);
   assert.ok(!actionSet.has('crece.benefit.request'));assert.ok(!actionSet.has('crece.benefit.list'));
   await assert.rejects(integrationPool.query('DELETE FROM tala_integration_v2.driver_identity_links WHERE m4_user_id=$1',[courier.id]));
  }finally{await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));}
 }finally{await Promise.all([usersPool.end(),restaurantsPool.end(),integrationPool.end(),ordersPool.end(),securityPool.end(),financePool.end(),notificationPool.end(),analyticsPool.end(),locationsPool.end()]);}
});
