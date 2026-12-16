import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {naturalFoodIntent,validateReadIntent,readIntentCommand,classifySyntheticLab} from '../src/modules/whatsapp/intelligence.ts';
import {hostedCheckoutLabRequest,verifyCheckoutLabResponse,connectAllocationLab,COUPON_CHECKOUT_POLICY} from '../src/modules/whatsapp/stripe-checkout-contract.ts';
import {quoteOrder,PRICING_POLICY_VERSION} from '../src/modules/orders/pricing.ts';
const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
async function lab(fn){
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 try{return await fn();}finally{keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});}
}
test('M13 natural read intents never convert ambiguous writes to execution',()=>{
 assert.deepEqual(naturalFoodIntent('Se me antojan tacos al pastor'),{kind:'search',query:'tacos al pastor'});
 assert.deepEqual(naturalFoodIntent('¿Qué restaurantes están abiertos?'),{kind:'discover'});
 assert.deepEqual(naturalFoodIntent('Quiero dos órdenes de tacos'),{kind:'search',query:'tacos'});
 assert.deepEqual(naturalFoodIntent('Quiero tacos sin cebolla'),{kind:'clarify'});
 assert.equal(naturalFoodIntent('quiero pagar con tarjeta'),null);
 assert.equal(naturalFoodIntent('confirmar carrito 1234'),null);
 assert.throws(()=>validateReadIntent({kind:'charge',amount:1}));
 assert.throws(()=>validateReadIntent({kind:'search',query:'tacos',price:1}));
 assert.equal(readIntentCommand(validateReadIntent({kind:'search',query:'tacos'})),'buscar tacos');
});
test('M13 provider lab accepts only read intent, blocks sensitive inputs and handles failure',()=>lab(async()=>{
 assert.deepEqual(await classifySyntheticLab(async()=>({kind:'cart'}),'que llevo','catalog'),{kind:'cart'});
 assert.deepEqual(await classifySyntheticLab(async()=>({kind:'transfer',amount:1}),'hola','home'),{kind:'clarify'});
 assert.deepEqual(await classifySyntheticLab(async()=>{throw Error('timeout')},'hola','home'),{kind:'clarify'});
 let called=false;
 assert.deepEqual(await classifySyntheticLab(async()=>{called=true;return {kind:'cart'}},'mi tarjeta 123456','home'),{kind:'clarify'});
 assert.equal(called,false);
}));
const snap=(delivery=false)=>{
 const quote={lines:[{unitMinor:25000n,quantity:2}],fulfillment:delivery?'delivery':'pickup',deliveryFeeMinor:delivery?4000n:0n,driverBaseMinor:delivery?4000n:0n,tipMinor:delivery?1000n:0n};
 return {orderId:randomUUID(),paymentId:randomUUID(),quote,policyVersion:PRICING_POLICY_VERSION,totalMinor:quoteOrder(quote).totalMinor.toString()};
};
test('M13 Stripe Checkout contract cards only, exact V4 cents and no live URL',()=>lab(async()=>{
 const s=snap(),request=hostedCheckoutLabRequest(s,'https://checkout.example.test'),params=new URLSearchParams(request.body);
 assert.equal(request.url,'https://api.stripe.com/v1/checkout/sessions');
 assert.equal(params.get('line_items[0][price_data][unit_amount]'),'52500');
 assert.equal(params.get('payment_method_types[0]'),'card');
 assert.equal(params.get('payment_intent_data[metadata][m8_payment_id]'),s.paymentId);
 assert.equal(request.idempotencyKey,'te-checkout-'+s.paymentId);
 assert.throws(()=>hostedCheckoutLabRequest({...s,totalMinor:'50000'},'https://checkout.example.test'));
 const id='cs_test_abcdef123456';
 const response={object:'checkout.session',livemode:false,id,mode:'payment',currency:'mxn',amount_total:52500,client_reference_id:s.orderId,metadata:{order_id:s.orderId,m8_payment_id:s.paymentId},status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/'+id+'#demo'};
 assert.equal(verifyCheckoutLabResponse(response,s).paid,false);
 assert.throws(()=>verifyCheckoutLabResponse({...response,livemode:true},s));
 assert.throws(()=>verifyCheckoutLabResponse({...response,payment_status:'paid'},s));
 assert.throws(()=>verifyCheckoutLabResponse({...response,url:'https://evil.example/'+id},s));
}));

test('M13 discounted Checkout binds exact cents, preserves merchant allocation and forbids unsupported subsidies',()=>lab(async()=>{
 const flags={TALA_HOSTED_COUPON_CONTRACT_APPROVAL:'I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const before=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 try{
  const origin='https://checkout.example.test',base=snap(),coupon={percentBps:1000,originalTotalMinor:'52500',discountMinor:'5000',platformNetMinor:'6000'};
  const s={...base,policyVersion:COUPON_CHECKOUT_POLICY,totalMinor:'47500',coupon};
  const request=hostedCheckoutLabRequest(s,origin),params=new URLSearchParams(request.body);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'),'47500');
  assert.equal(params.get('payment_method_types[0]'),'card');
  assert.equal(request.idempotencyKey,'te-checkout-'+s.paymentId);
  const id='cs_test_coupon123456',response={object:'checkout.session',livemode:false,id,mode:'payment',currency:'mxn',amount_total:47500,client_reference_id:s.orderId,metadata:{order_id:s.orderId,m8_payment_id:s.paymentId},status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/'+id};
  assert.equal(verifyCheckoutLabResponse(response,s).paid,false);
  assert.throws(()=>verifyCheckoutLabResponse({...response,amount_total:52500},s));
  for(const changed of [{...s,totalMinor:'47501'},{...s,coupon:{...coupon,discountMinor:'4999'}},{...s,coupon:{...coupon,platformNetMinor:'5999'}},{...s,coupon:{...coupon,originalTotalMinor:'52501'}},{...s,coupon:{...coupon,percentBps:5000,discountMinor:'25000',platformNetMinor:'-14000'},totalMinor:'27500'},{...s,coupon:undefined},{...base,coupon},{...s,quote:snap(true).quote}]){
   assert.throws(()=>hostedCheckoutLabRequest(changed,origin));
  }
  assert.throws(()=>connectAllocationLab(s,{id:'acct_merchant123',country:'MX',transfersActive:true,payoutsEnabled:true}),/COUPON_ALLOCATION_DISABLED/);
  delete process.env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL;
  assert.throws(()=>hostedCheckoutLabRequest(s,origin),/COUPON_DISABLED/);
 }finally{for(const [k,v] of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}));
test('M13 Connect allocations preserve 17%, capped 7%, full delivery and tip; never authorize a transfer',()=>lab(async()=>{
 const merchant={id:'acct_merchant123',country:'MX',transfersActive:true,payoutsEnabled:true},driver={...merchant,id:'acct_driver123'};
 const result=connectAllocationLab(snap(true),merchant,driver);
 assert.equal(result.merchant.amountMinor,'41500');
 assert.equal(result.driver.amountMinor,'5000');
 assert.equal(result.platformGrossMinor,'11000');
 assert.equal(result.transferAuthorized,false);
 assert.throws(()=>connectAllocationLab(snap(true),merchant,merchant));
 assert.throws(()=>connectAllocationLab(snap(true),merchant,{...driver,transfersActive:false}));
 assert.throws(()=>connectAllocationLab(snap(),merchant,driver));
 const s=snap(true);s.quote.driverBaseMinor=3000n;
 assert.throws(()=>connectAllocationLab(s,merchant,driver),/M13_DELIVERY_SPLIT_MISMATCH/);
}));

test('M13 onboarding contract is non-executable and checks account capabilities',()=>lab(async()=>{
 const {connectAccountLinkLab,readConnectAccountLab}=await import('../src/modules/whatsapp/connect-onboarding.ts');
 const link=connectAccountLinkLab('acct_demo123','https://connect.example.test');
 assert.equal(link.executable,false);
 assert.equal(new URLSearchParams(link.body).get('type'),'account_onboarding');
 assert.throws(()=>connectAccountLinkLab('acct_demo123','http://connect.example.test'));
 assert.deepEqual(readConnectAccountLab({id:'acct_demo123',object:'account',country:'MX',capabilities:{transfers:'active'},payouts_enabled:true},'acct_demo123'),{id:'acct_demo123',country:'MX',transfersActive:true,payoutsEnabled:true});
 assert.throws(()=>readConnectAccountLab({id:'acct_other',object:'account',country:'MX',payouts_enabled:true},'acct_demo123'));
}));
const dbUrl=process.env.PG_CI_URL??'';
test('M13 synthetic checkout lifecycle, duplicate method prevention and release exactly once',{skip:!/\/tala_core_v2_test$/.test(dbUrl),timeout:90000},()=>lab(async()=>{
 const {default:pg}=await import('pg');
 const {openSyntheticCheckout,ingestSyntheticCheckoutEvent,simulateConnectRelease}=await import('../src/modules/whatsapp/stripe-simulation.ts');
 const pool=new pg.Pool({connectionString:dbUrl,max:8});
 const config={pool,inboxKey:randomBytes(32),phoneNumberId:'12345678901',graphVersion:'v25.0',allowedSenders:['5212345678901']};
 const secret=randomBytes(32),fixtureId=randomUUID(),snapshot=snap(true);
 const merchant={id:'acct_demo123',country:'MX',transfersActive:true,payoutsEnabled:true},driver={...merchant,id:'acct_driver123'};
 const proof={synthetic:true,fulfilled:true,ledgerChecked:true,approved:true};
 const input={fixtureId,snapshot,method:'checkout'};
 const release={fixtureId,snapshot,merchant,driver,proof};
 const send=async e=>{
  const raw=Buffer.from(JSON.stringify(e));
  return ingestSyntheticCheckoutEvent(config,{raw,signature:'lab-v1='+createHmac('sha256',secret).update(raw).digest('hex'),secret});
 };
 try{
  const results=await Promise.all(Array.from({length:6},()=>openSyntheticCheckout(config,input)));
  assert.equal(new Set(results.map(x=>x.sessionId)).size,1);
  assert.equal(results[0].executable,false);
  await assert.rejects(openSyntheticCheckout(config,{...input,method:'standalone'}),/M13_FIXTURE_CONFLICT/);
  await assert.rejects(openSyntheticCheckout(config,{...input,fixtureId:randomUUID()}),/M13_FIXTURE_CONFLICT/);
  await assert.rejects(simulateConnectRelease(config,release),/M13_SIM_RELEASE_DENIED/);
  const event={id:'evt_'+randomUUID().replaceAll('-',''),fixtureId,sessionId:results[0].sessionId,kind:'completed',amountMinor:snapshot.totalMinor,currency:'MXN',paid:true,synthetic:true};
  await assert.rejects(send({...event,amountMinor:'1'}),/M13_SIM_EVENT_MISMATCH/);
  await assert.rejects(ingestSyntheticCheckoutEvent(config,{raw:Buffer.from(JSON.stringify(event)),signature:'lab-v1='+'0'.repeat(64),secret}),/M13_SIM_SIGNATURE_INVALID/);
  const evidence=await Promise.all(Array.from({length:4},()=>send(event)));
  assert.equal(evidence.filter(x=>!x.replayed).length,1);
  assert.equal(evidence[0].outcome,'paid_simulated');
  await assert.rejects(simulateConnectRelease(config,{...release,proof:{...proof,approved:false}}),/M13_SIM_RELEASE_DENIED/);
  const releases=await Promise.all(Array.from({length:4},()=>simulateConnectRelease(config,release)));
  assert.equal(releases.filter(x=>!x.replayed).length,1);
  assert.ok(releases.every(x=>x.transferAuthorized===false));
  await assert.rejects(simulateConnectRelease(config,{...release,merchant:{...merchant,id:'acct_other123'}}),/M13_SIM_RELEASE_CONFLICT/);
  const rows=await pool.query('SELECT role,amount_minor::text FROM tala_whatsapp_v2.sim_connect_release WHERE fixture_id=$1 ORDER BY role',[fixtureId]);
  assert.deepEqual(rows.rows,[{role:'driver',amount_minor:'5000'},{role:'merchant',amount_minor:'41500'}]);
  const expiredId=randomUUID(),expiredSnapshot=snap();
  const expired=await openSyntheticCheckout(config,{fixtureId:expiredId,snapshot:expiredSnapshot,method:'checkout'});
  await pool.query("UPDATE tala_whatsapp_v2.sim_checkout SET expires_at=clock_timestamp()-interval '1 second' WHERE fixture_id=$1",[expiredId]);
  const late=await send({...event,id:'evt_'+randomUUID().replaceAll('-',''),fixtureId:expiredId,sessionId:expired.sessionId,amountMinor:expiredSnapshot.totalMinor});
  assert.equal(late.outcome,'review');
 }finally{await pool.end();}
}));
test('M13 ordinal proposals are scoped to search and require explicit confirmation',()=>lab(async()=>{
 const {parseCartProposal}=await import('../src/modules/whatsapp/ai-proposals.ts');
 assert.deepEqual(parseCartProposal('Quiero dos del primero'),{quantity:2,index:0});
 assert.deepEqual(parseCartProposal('Ponme 3 de la segunda'),{quantity:3,index:1});
 assert.equal(parseCartProposal('cobrar 2 del primero'),null);
 assert.equal(parseCartProposal('Quiero 99 del primero'),null);
}));

test('M14 synthetic digital delivery from verified payment to PIN and guarded release',{skip:!/\/tala_core_v2_test$/.test(dbUrl),timeout:90000},()=>lab(async()=>{
 const {default:pg}=await import('pg');
 const {openSyntheticCheckout,ingestSyntheticCheckoutEvent}=await import('../src/modules/whatsapp/stripe-simulation.ts');
 const {startDigitalDeliveryLab,offerDigitalDeliveryLab,advanceDigitalDeliveryLab,issueDigitalPinLab,finishDigitalDeliveryLab,readDigitalDeliveryLab,releaseDeliveredFixtureLab}=await import('../src/modules/whatsapp/digital-delivery-simulation.ts');
 const {whatsappDeliveryNoticeLab,telegramDeliveryNoticeLab}=await import('../src/modules/whatsapp/delivery-notification-contract.ts');
 const pool=new pg.Pool({connectionString:dbUrl,max:8});
 const config={pool,inboxKey:randomBytes(32),phoneNumberId:'12345678901',graphVersion:'v25.0',allowedSenders:['5212345678901']};
 const fixtureId=randomUUID(),snapshot=snap(true),buyerId=randomUUID(),merchantId=randomUUID(),driverId=randomUUID(),other=randomUUID(),secret=randomBytes(32);
 const start={fixtureId,snapshot,buyerId,merchantId};
 const merchant={id:'acct_demo123',country:'MX',transfersActive:true,payoutsEnabled:true},driver={...merchant,id:'acct_driver123'};
 const release={fixtureId,snapshot,merchant,driver,proof:{synthetic:true,fulfilled:true,ledgerChecked:true,approved:true}};
 const advance=(actorId,expectedVersion,target)=>advanceDigitalDeliveryLab(config,{fixtureId,actorId,expectedVersion,target});
 try{
  const checkout=await openSyntheticCheckout(config,{fixtureId,snapshot,method:'checkout'});
  await assert.rejects(startDigitalDeliveryLab(config,start),/M14_PAYMENT_UNVERIFIED/);
  const raw=Buffer.from(JSON.stringify({id:'evt_'+randomUUID().replaceAll('-',''),fixtureId,sessionId:checkout.sessionId,kind:'completed',amountMinor:snapshot.totalMinor,currency:'MXN',paid:true,synthetic:true}));
  await ingestSyntheticCheckoutEvent(config,{raw,signature:'lab-v1='+createHmac('sha256',secret).update(raw).digest('hex'),secret});
  assert.equal((await startDigitalDeliveryLab(config,start)).status,'received');
  assert.equal((await startDigitalDeliveryLab(config,start)).replayed,true);
  await assert.rejects(advance(other,1,'confirmed'),/M14_ACTOR_DENIED/);
  await advance(merchantId,1,'confirmed');await advance(merchantId,2,'preparing');await advance(merchantId,3,'ready');
  await assert.rejects(advance(driverId,4,'assigned'),/M14_ACTOR_DENIED/);
  await offerDigitalDeliveryLab(config,{fixtureId,driverId,online:true,approved:true});
  await assert.rejects(advance(other,4,'assigned'),/M14_ACTOR_DENIED/);
  const accepted=await Promise.allSettled(Array.from({length:3},()=>advance(driverId,4,'assigned')));
  assert.equal(accepted.filter(x=>x.status==='fulfilled').length,1);
  await advance(driverId,5,'picked_up');await advance(driverId,6,'on_the_way');
  await assert.rejects(issueDigitalPinLab(config,{fixtureId,buyerId:other}),/M14_PIN_DENIED/);
  await assert.rejects(releaseDeliveredFixtureLab(config,release),/M14_DELIVERY_NOT_COMPLETED/);
  const {pin}=await issueDigitalPinLab(config,{fixtureId,buyerId});
  await assert.rejects(issueDigitalPinLab(config,{fixtureId,buyerId}),/M14_PIN_DENIED/);
  const wrong=pin==='11111111'?'22222222':'11111111';
  assert.equal((await finishDigitalDeliveryLab(config,{fixtureId,driverId,pin:wrong})).status,'invalid_pin');
  await assert.rejects(finishDigitalDeliveryLab(config,{fixtureId,driverId:other,pin}),/M14_PIN_DENIED/);
  assert.equal((await finishDigitalDeliveryLab(config,{fixtureId,driverId,pin})).status,'delivered');
  await assert.rejects(finishDigitalDeliveryLab(config,{fixtureId,driverId,pin}),/M14_PIN_DENIED/);
  await assert.rejects(readDigitalDeliveryLab(config,{fixtureId,buyerId:other}),/M14_ACTOR_DENIED/);
  const track=await readDigitalDeliveryLab(config,{fixtureId,buyerId});
  assert.equal(track.history.length,8);assert.equal(track.status,'delivered');
  const notice={fixtureId,version:8,status:track.status,synthetic:true};
  const host={phoneNumberId:config.phoneNumberId,graphVersion:config.graphVersion,to:config.allowedSenders[0],lastInboundTimestamp:String(Math.floor(Date.now()/1000))};
  assert.equal(whatsappDeliveryNoticeLab(notice,host).state,'prepared');
  assert.equal(whatsappDeliveryNoticeLab(notice,{...host,lastInboundTimestamp:String(Math.floor(Date.now()/1000)-90000)}).state,'template_required');
  assert.equal(telegramDeliveryNoticeLab(notice,{chatId:'123456789',approved:true}).executable,false);
  assert.equal((await releaseDeliveredFixtureLab(config,release)).transferAuthorized,false);
  assert.equal((await releaseDeliveredFixtureLab(config,release)).replayed,true);
 }finally{await pool.end();}
}));
