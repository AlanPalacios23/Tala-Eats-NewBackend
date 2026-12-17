import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeDiscoveryIntent,nativeDiscoveryHint} from '../src/modules/telegram/native-discovery-intent.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Hamburguesa clásica',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,variantId:'00000000-0000-4000-8000-000000000005',name:'Hamburguesa doble',priceMinor:'13000'};
const choice=()=>({offers:[a,b],expires:Date.now()+60000});
test('P1.2 full sentence clauses, interchangeable order, and natural read-only questions',()=>{
 for(const raw of ['Somos dos y tenemos 300 pesos, se nos antojan hamburguesas','Tenemos $300 pesos y somos dos, muéstrame hamburguesas']){
  assert.deepEqual(nativeDiscoveryIntent(raw),{query:'hamburguesa',quantity:2,budgetMinor:30000,p1:true},raw);
 }
 assert.deepEqual(nativeDiscoveryIntent('Somos seis y traemos 700 pesos, qué nos recomiendas'),{query:'',quantity:6,budgetMinor:70000,p1:true});
 assert.equal(nativeMenuIntent('Qué nos recomiendas para cuatro personas con 500 pesos').quantity,4);
 assert.equal(nativeDiscoveryIntent('¿Me puedes mostrar unas hamburgesas?').query,'hamburguesa');
 assert.deepEqual(nativeDiscoveryIntent('¿Y en cuánto me salen dos de la primera?'),{followup:'price',index:1,quantity:2});
 assert.deepEqual(nativeDiscoveryIntent('¿Cuánto me costaría la opción 2?'),{followup:'price',index:2,quantity:1});
 assert.deepEqual(nativeDiscoveryIntent('¿Y cuál me conviene más?'),{followup:'cheapest'});
});
test('P1.2 strict full-match rejection, no hidden instructions or transactional inference',()=>{
 for(const raw of ['Somos dos y tenemos 300 pesos, se nos antojan hamburguesas y paga','Qué nos recomiendas para cuatro personas con 500 pesos confirma el pedido','Muéstrame hamburguesas y agrega dos','Cuánto me salen dos de la primera y confirma','Me puedes mostrar hamburguesas @usuario','Somos dos y tenemos 3312345678 pesos','Cuánto me sale la primera https://example.test','Cuánto me sale la primera sin cebolla']){
  assert.equal(nativeDiscoveryIntent(raw),null,raw);
 }
 assert.match(nativeDiscoveryIntent('Cuánto me salen 101 de la primera').clarify,/100 unidades/);
});
test('P1.2 Food read-only price and cheapest follow-up use current references and never edit basket',async()=>{
 const working={catalogCart:[],catalogChoices:choice()};
 const before=structuredClone(working);let reads=0;
 const port={read:async ref=>{reads++;return ref.variantId===a.variantId?a:b;}};
 const r=await nativeFoodDiscoveryReply('Y en cuánto me salen dos de la primera',working,port,'delivery');
 assert.match(r.text,/\$214\.00/);assert.match(r.text,/sin envío ni propina/);assert.match(r.text,/No agregué nada/);assert.equal(reads,1);
 const cheap=await nativeFoodDiscoveryReply('Cuál me conviene más',working,port,'pickup');
 assert.match(cheap.text,/Hamburguesa clásica/);assert.equal(reads,3);
 assert.deepEqual(working,before);
});
test('P1.2 changed, expired, foreign or incomplete comparisons fail closed',async()=>{
 const working={catalogCart:[],catalogChoices:choice()};
 for(const fresh of [{...a,version:2},{...a,priceMinor:'9999'},{...a,branchId:b.variantId},{...a,stock:1}]){
  const r=await nativeFoodDiscoveryReply('Cuánto me salen dos de la primera',working,{read:async()=>fresh},'pickup');
  assert.match(r.text,/Cambió el precio/);assert.doesNotMatch(r.text,/\$214/);
 }
 const denied=await nativeFoodDiscoveryReply('Cuál me conviene más',working,{read:async ref=>ref.variantId===a.variantId?a:null},'pickup');
 assert.match(denied.text,/No pude verificar todas/);
 working.catalogChoices.expires=0;
 const expired=await nativeFoodDiscoveryReply('Cuánto me sale la primera',working,{read:async()=>{throw Error('unexpected');}},'pickup');
 assert.match(expired.text,/ya no están vigentes/);
 assert.equal(working.catalogCart.length,0);
});
test('P1.2 optional Groq receives only predefined synthetic profiles',async()=>{
 const i=nativeDiscoveryIntent('Ando buscando algo ligero');
 assert.equal(i.profile,'light');let request;
 const assistant=async(text,session,options)=>{request={text,session,options};return {intent:'search',query:'ensalada'};};
 assert.equal(await nativeDiscoveryHint(assistant,i.profile),'ensalada');
 assert.deepEqual(request,{text:'Recomiendame una opcion de comida ligera',session:{role:'customer'},options:{catalogConnected:true}});
 assert.equal(await nativeDiscoveryHint(async()=>({intent:'search',query:'ensalada',healthClaim:true}),'light'),null);
 assert.equal(await nativeDiscoveryHint(async()=>{throw Error('offline');},'hearty'),null);
});
test('P1.2 table follow-up uses current visit only and price from M6',async()=>{
 const visit={storeId:a.storeId,branchId:a.branchId,sessionId:'00000000-0000-4000-8000-000000000004'};
 const session={nativeMenuSelection:{visitId:visit.sessionId,code:'ab12cd34',expires:Date.now()+60000,ownVersion:0,offers:[a,b]}};
 let checks=0;const port={visit,read:async ref=>ref.variantId===a.variantId?a:b,assertVisit:async()=>{checks++;}};
 const reply=await nativeMenuReply('Y en cuánto me salen dos de la primera',session,port,null);
 assert.match(reply.text,/\$214\.00/);assert.equal(checks,1);
 const foreign=await nativeMenuReply('Cuál me conviene más',session,{...port,visit:{...visit,sessionId:a.variantId}},null);
 assert.match(foreign.text,/ya no están vigentes/);assert.equal(checks,1);
});
