import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryPreference,findPreferredOffers,pickupEstimate} from '../src/modules/whatsapp/discovery-preferences.ts';
import {navigateBot} from '../src/modules/whatsapp/bot-navigation.ts';
import {foodCommand} from '../src/modules/whatsapp/food-catalog.ts';
const m=text=>({text,sender:'5212345678901',providerId:'wamid.fixture',timestamp:'1796660000'});
const offer=(name,priceMinor,id)=>({name,priceMinor,variantId:id,storeId:'store',branchId:'branch',storeName:'DEMO',branchName:'DEMO',label:'Orden',stock:10,tracked:true,version:1});
test('budget and several food queries enter guest discovery without accepting payments',()=>{
 assert.deepEqual(discoveryPreference('Tengo $100 pesos para comer'),{kind:'budget',maxMinor:10000,query:'comida'});
 assert.deepEqual(discoveryPreference('Busco tacos por menos de 100 pesos'),{kind:'budget',maxMinor:10000,query:'tacos'});
 assert.deepEqual(discoveryPreference('Quiero tacos y hamburguesas'),{kind:'multiple',queries:['tacos','hamburguesas']});
 assert.equal(discoveryPreference('Quiero tacos y pagar'),null);
 assert.equal(discoveryPreference('Quiero tacos y 3 hamburguesas'),null);
 assert.equal(discoveryPreference('Tengo $10000000'),null);
 assert.equal(navigateBot(null,m('Tengo 100 pesos'),true).space,'customer');
 assert.equal(foodCommand(m('Quiero tacos y hamburguesas'),'catalog').kind,'preferred_search');
});
test('budget compares authoritative one-unit pickup estimate including service, not invented prices',async()=>{
 const tacos=offer('Tacos DEMO','6500','a'),burger=offer('Hamburguesa DEMO','9500','b'),quesadilla=offer('Quesadilla DEMO','4500','c'),out={...offer('Pizza DEMO','3000','d'),stock:0};
 const port={search:async()=>[burger,tacos,quesadilla,out,tacos]};
 assert.equal(pickupEstimate(tacos),6955n);
 assert.deepEqual((await findPreferredOffers(port,{kind:'budget',maxMinor:10000,query:'comida'})).map(x=>x.variantId),['c','a']);
 const requested=[];const p={search:async q=>{requested.push(q);return q==='tacos'?[tacos]:[burger,tacos];}};
 assert.deepEqual((await findPreferredOffers(p,{kind:'multiple',queries:['tacos','hamburguesas']})).map(x=>x.variantId),['a','b']);
 assert.deepEqual(requested,['tacos','hamburguesas']);
});
