import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {naturalFoodIntent,validateReadIntent,readIntentCommand,classifySyntheticLab} from '../src/modules/whatsapp/intelligence.ts';
import {hostedCheckoutLabRequest,verifyCheckoutLabResponse,connectAllocationLab} from '../src/modules/whatsapp/stripe-checkout-contract.ts';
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
