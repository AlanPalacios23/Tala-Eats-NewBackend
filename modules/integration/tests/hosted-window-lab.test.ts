import test from 'node:test';
import assert from 'node:assert/strict';
import {hostedExpiryFromHold} from '../adapters/hosted-window-lab.js';
test('hosted expiry preserves minimum provider window and five minute inventory buffer',()=>{
 const now=Date.UTC(2026,0,1),hold=(seconds:number)=>new Date(now+seconds*1000).toISOString();
 assert.equal(hostedExpiryFromHold(hold(2400),now),now/1000+2100);
 assert.throws(()=>hostedExpiryFromHold(hold(300),now),/WINDOW_INSUFFICIENT/);
 assert.throws(()=>hostedExpiryFromHold(hold(2159),now),/WINDOW_INSUFFICIENT/);
 assert.throws(()=>hostedExpiryFromHold('invalid',now),/WINDOW_INSUFFICIENT/);
 assert.equal(hostedExpiryFromHold(hold(2400),now+10000),now/1000+2100);
});


test('Stripe TEST diagnostic returns only scoped event references; absence is never proof',async()=>{
 const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'};
 const previous=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const now=Math.floor(Date.now()/1000),orderId='00000000-0000-4000-8000-000000000001',paymentId='00000000-0000-4000-8000-000000000002';
  const expected={orderId,paymentId,totalMinor:'3745',created:now-4000,expires:now-1900,sessionId:null};
  const metadata={order_id:orderId,m8_payment_id:paymentId};
  const session={object:'checkout.session',id:'cs_test_Diagnostic123',livemode:false,mode:'payment',currency:'mxn',status:'expired',payment_status:'unpaid',payment_intent:null,metadata,client_reference_id:orderId,amount_total:3745,expires_at:expected.expires};
  const e={object:'event',id:'evt_recovery123',created:now-1800,type:'checkout.session.expired',livemode:false,data:{object:session}};
  const unrelated={...e,id:'evt_unrelated123',data:{object:{...session,metadata:{order_id:'other',m8_payment_id:'other'}}}};
  let calls=0,mode:'normal'|'empty'|'conflict'='normal';
  const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,init)=>{
   assert.equal(init?.method,'GET');const u=new URL(String(url));assert.equal(u.pathname,'/v1/events');assert.equal(u.searchParams.get('created[gte]'),String(expected.created-300));
   calls++;
   if(mode==='empty')return Response.json({object:'list',has_more:false,data:[]});
   if(mode==='conflict')return Response.json({object:'list',has_more:false,data:[{...e,data:{object:{...session,amount_total:1}}}]});
   if(!u.searchParams.has('starting_after'))return Response.json({object:'list',has_more:true,data:[unrelated]});
   assert.equal(u.searchParams.get('starting_after'),unrelated.id);
   return Response.json({object:'list',has_more:false,data:[e]});
  }});
  const found=await client.findRecoveryEvents(expected);
  assert.deepEqual(found.events,[{eventId:e.id,type:e.type}]);assert.equal(found.requiresSignedRedelivery,true);assert.equal(found.paymentConfirmed,false);assert.equal(found.scanComplete,true);assert.equal(calls,2);
  mode='empty';const empty=await client.findRecoveryEvents(expected);assert.deepEqual(empty.events,[]);assert.equal(empty.paymentConfirmed,false);assert.equal(empty.requiresSignedRedelivery,true);
  mode='conflict';await assert.rejects(client.findRecoveryEvents(expected),/EVENT_MISMATCH/);
 }finally{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('lost Checkout response recovery uses bounded GET and denies absent, terminal, mismatched or ambiguous sessions',async()=>{
 const {createHostedTestClient}=await import('../adapters/hosted-test-client-lab.js');
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY',TALA_HOSTED_WINDOW_APPROVAL:'I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY',TALA_HOSTED_EXECUTOR_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_CHECKOUT_TEST_ONLY',TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'};
 const previous=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const now=Math.floor(Date.now()/1000),expires=now+1000,claimed=now-1000;
  const snapshot={orderId:'00000000-0000-4000-8000-000000000001',paymentId:'00000000-0000-4000-8000-000000000002',totalMinor:'3745'} as Parameters<ReturnType<typeof createHostedTestClient>['findClaimedOpenSession']>[0];
  const match={object:'checkout.session',id:'cs_test_Recovery123',created:claimed,livemode:false,client_reference_id:snapshot.orderId,metadata:{order_id:snapshot.orderId,m8_payment_id:snapshot.paymentId},mode:'payment',currency:'mxn',amount_total:3745,expires_at:expires,status:'open',payment_status:'unpaid',payment_intent:null};
  const other={...match,id:'cs_test_Unrelated123',metadata:{order_id:'other',m8_payment_id:'other'}};
  let pages:unknown[][]=[[other],[match]],calls=0;
  const client=createHostedTestClient({apiKey:'sk_test_fixture0000000000',transport:async(url,init)=>{
   assert.equal(init?.method,'GET');const u=new URL(String(url));assert.equal(u.pathname,'/v1/checkout/sessions');assert.equal(u.searchParams.get('created[gte]'),String(claimed-300));const data=pages[calls++]??[];return Response.json({object:'list',data,has_more:calls<pages.length});
  }});
  assert.equal(await client.findClaimedOpenSession(snapshot,expires,claimed),match.id);assert.equal(calls,2);
  for(const rows of [[],[{...match,status:'complete'}],[{...match,amount_total:1}],[match,{...match,id:'cs_test_Duplicate123'}]]){
   pages=[rows];calls=0;await assert.rejects(client.findClaimedOpenSession(snapshot,expires,claimed));
  }
  pages=[[other],[other],[other],[other],[match]];calls=0;await assert.rejects(client.findClaimedOpenSession(snapshot,expires,claimed));
 }finally{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
