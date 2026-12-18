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
 assert.match((await turn(s,'Mi carrito')).text,/4 × Tacos de birria/);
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
