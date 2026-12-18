import test from 'node:test';
import assert from 'node:assert/strict';
import {foodOrderIntent} from '../src/modules/telegram/customer-intents.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';

test('RC2 natural Food quantity and visible references are explicit',()=>{
 for(const [raw,expected] of [
  ['Quiero 4 órdenes de la 5',{kind:'option',qty:4,index:5,food:null}],
  ['Quiero 5 de tacos de asada',{kind:'named',qty:5,food:'tacos de asada'}],
  ['Me das 6 órdenes de tacos de birria',{kind:'named',qty:6,food:'tacos de birria'}],
  ['Quiero 6 órdenes de tacos de birria del 6',{kind:'option',qty:6,index:6,food:'tacos de birria'}],
  ['Me puedes dar seis órdenes de la 6 por favor',{kind:'option',qty:6,index:6,food:null}],
  ['Agrega 2 opción 1',{kind:'option',qty:2,index:1,food:null}]
 ])assert.deepEqual(foodOrderIntent(raw),expected,raw);
 for(const raw of ['Quiero comer tacos','Quiero tacos de birria','Quiero 4','No quiero 4 órdenes de la 5','Me das 6 órdenes de tacos sin cebolla','Quiero 6 órdenes de tacos y pizza','Qu quiero 6 órdenes de ya os de birria del 6'])assert.equal(foodOrderIntent(raw),null,raw);
});

test('RC2 server-reported Food delivery dialogue selects only current verified offers',async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const offers=Array.from({length:6},(_,i)=>({storeId:uid(i*3+1),branchId:uid(i*3+2),variantId:uid(i*3+3),name:i<2?'Tacos de asada':'Tacos de birria',label:'Orden',storeName:'Restaurante DEMO '+(i+1),branchName:'Centro',priceMinor:'6700',version:1,tracked:true,stock:10}));
 let fresh=offers,mutations=0,n=0;
 const forbidden=async()=>{mutations++;throw Error('UNEXPECTED_ORDER_OR_PAYMENT');};
 const entry=createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer:async(u,work)=>work('native-token')},deliveryPreview:{places:forbidden,quote:forbidden,confirm:forbidden}});
 const port={discover:async()=>[],search:async q=>fresh.filter(o=>o.name.toLowerCase().includes(q)),read:async ref=>fresh.find(o=>o.variantId===ref.variantId),present:async()=>({category:'Tacos'}),modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'6700',groups:[]})},preview:forbidden};
 const session=()=>({role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'delivery',nativeFoodBasket:{catalogCart:[]}});
 const turn=(s,text)=>entry.handle({update_id:++n,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false}}},port,s);
 const s=session();
 assert.equal((await turn(s,'Quiero comer tacos')).menuCards.length,6);
 assert.match((await turn(s,'Quiero 4 órdenes de la 5')).text,/Agregué 4/);
 assert.deepEqual(s.nativeFoodBasket.catalogCart,[{...offers[4],quantity:4}]);
 assert.match((await turn(s,'Si agrega 1 orden')).text,/actualicé.*5 unidades/);
 assert.match((await turn(s,'Mi carrito')).text,/5 × Tacos de birria/);
 await turn(s,'Quiero comer tacos');
 assert.match((await turn(s,'Agrega 1 orden')).text,/Te refieres/);
 assert.equal(s.nativeFoodBasket.catalogCart[0].quantity,5);
 const a=session();
 await turn(a,'Quiero comer tacos');
 const asada=await turn(a,'Quiero 5 de tacos de asada');
 assert.equal(asada.menuCards.length,2);
 assert.match(asada.menuCards[0].caption,/5 unidades/);
 assert.deepEqual(a.nativeFoodBasket.catalogCart,[]);
 assert.match((await turn(a,'Quiero 5 órdenes de la 2')).text,/Agregué 5/);
 assert.equal(a.nativeFoodBasket.catalogCart[0].variantId,offers[1].variantId);
 const b=session();
 await turn(b,'Quiero comer tacos');
 const birria=await turn(b,'Me das 6 órdenes de tacos de birria');
 assert.equal(birria.menuCards.length,4);
 assert.match(birria.menuCards[0].caption,/6 unidades/);
 assert.deepEqual(b.nativeFoodBasket.catalogCart,[]);
 assert.match((await turn(b,'Qu quiero 6 órdenes de ya os de birria del 6')).text,/No entendí bien/);
 assert.deepEqual(b.nativeFoodBasket.catalogCart,[]);
 assert.match((await turn(b,'Quiero 6 órdenes de tacos de asada del 2')).text,/Esa opción es Tacos de birria/);
 assert.deepEqual(b.nativeFoodBasket.catalogCart,[]);
 fresh=offers.map(o=>o.variantId===offers[3].variantId?{...o,stock:2}:o);
 assert.match((await turn(b,'Quiero 6 órdenes de tacos de birria del 2')).text,/disponibilidad o el precio cambió/);
 assert.deepEqual(b.nativeFoodBasket.catalogCart,[]);
 assert.equal(mutations,0);
});

test('RC2 pilot follow-up keeps the basket, advances naturally and binds the visible destination',async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const offer={storeId:uid(1),branchId:uid(2),variantId:uid(3),name:'Tacos de birria',label:'Orden',storeName:'Restaurante DEMO 05',branchName:'Centro',priceMinor:'6900',version:1,tracked:true,stock:10};
 const other={...offer,variantId:uid(4),name:'Tacos de asada'};
 const place={id:uid(5),version:1,label:'DEMO Centro'};
 let places=[place],failure='',reads=0,quotes=0,n=0,stock=10;
 const entry=createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer:async(u,work)=>work('native-token')},deliveryPreview:{places:async()=>{reads++;if(failure)throw Error(failure);return places;},quote:async()=>{quotes++;throw Error('SYNTHETIC_QUOTE_REJECTED');}}});
 const port={discover:async()=>[],search:async()=>[offer],read:async ref=>({...ref.variantId===other.variantId?other:offer,stock}),modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'6900',groups:[]})}};
 const s={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'delivery',nativeFoodBasket:{catalogCart:[{...offer,quantity:1}]}};
 const turn=text=>entry.handle({update_id:++n,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false}}},port,s);
 assert.match((await turn('Si agrega 4 órdenes')).text,/actualicé.*5 unidades/);
 assert.equal(s.nativeFoodBasket.catalogCart[0].quantity,5);
 assert.match((await turn('Quiero 4 órdenes')).text,/en total o 4 más/);
 assert.equal(s.nativeFoodBasket.catalogCart[0].quantity,5);
 assert.match((await turn('Revisa pedido anterior')).text,/Mi carrito.*Mi pedido/);
 assert.match((await turn('Mi carrito')).text,/\$345\.00/);
 assert.equal(reads,0);assert.equal(quotes,0);
 stock=5;assert.match((await turn('Agrega 1 orden más')).text,/Tu carrito no cambió/);stock=10;
 assert.equal(s.nativeFoodBasket.catalogCart[0].quantity,5);
 s.nativeFoodBasket.catalogCart.push({...other,quantity:1});
 assert.match((await turn('Agrega 2 órdenes')).text,/De cuál producto/);
 assert.deepEqual(s.nativeFoodBasket.catalogCart.map(x=>x.quantity),[5,1]);
 s.nativeFoodBasket.catalogCart.pop();
 const listed=await turn('Si puedes continuar con mi pedido');
 assert.match(listed.text,/A dónde enviamos/);assert.ok(listed.reply_markup.keyboard.flat().some(x=>x.text==='Domicilio 1'));
 assert.doesNotMatch(listed.text,/[a-f0-9]{12}/);assert.ok(s.nativeFoodBasket.deliveryPlaces);
 places=[{...place,version:2}];assert.match((await turn('Domicilio 1')).text,/lista de domicilios cambió/);assert.equal(quotes,0);
 const next=await turn('Confirmo carrito');assert.match(next.text,/Domicilio 1/);assert.equal(quotes,0);
 assert.match((await turn('Domicilio 1')).text,/No pude verificar/);assert.equal(quotes,1);assert.equal(s.nativeFoodBasket.deliveryReview,undefined);
 failure='M7_DECRYPT_FAILED';assert.match((await turn('Mis domicilios')).text,/LOCATION_DECRYPT/);
 assert.equal(s.nativeFoodBasket.deliveryPlaces,undefined);assert.equal(s.nativeFoodBasket.catalogCart[0].quantity,5);
 failure='private-database-credential';const blocked=await turn('Mis domicilios');assert.match(blocked.text,/LOCATION_UNAVAILABLE/);assert.doesNotMatch(blocked.text,/private-database-credential/);
 assert.equal(quotes,1);
});
