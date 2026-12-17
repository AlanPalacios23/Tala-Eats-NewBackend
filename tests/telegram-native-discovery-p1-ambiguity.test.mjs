import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeDiscoveryIntent} from '../src/modules/telegram/native-discovery-intent.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const choices=()=>({offers:[a],expires:Date.now()+60000});
const visit={storeId:a.storeId,branchId:a.branchId,sessionId:'00000000-0000-4000-8000-000000000004'};
const selection=()=>({visitId:visit.sessionId,code:'ab12cd34',expires:Date.now()+60000,ownVersion:0,offers:[a]});
test('P1.3 distinction between changing search and changing a purchase',()=>{
 assert.equal(nativeDiscoveryIntent('Mejor muéstrame tacos').query,'tacos');
 assert.equal(nativeDiscoveryIntent('Mejor muéstrame tacos').replaceSearch,true);
 assert.deepEqual(nativeDiscoveryIntent('Cambié de opinión'),{resetSearch:true});
 for(const raw of ['Mejor cancela mi pedido','Cambié de opinión y paga','Mejor muéstrame tacos y confirma','Qué trae la primera y paga','Olvida la búsqueda y vacía el carrito'])assert.equal(nativeDiscoveryIntent(raw),null,raw);
});
test('P1.3 compound food and ingredient requests ask before changing cart',async()=>{
 const working={catalogCart:[],catalogChoices:choices()};
 const before=structuredClone(working);
 const port={search:async()=>{throw Error('unexpected lookup');}};
 for(const raw of ['Quiero hamburguesas y pizza','Dame dos tacos sin cebolla y sin cilantro']){
  const r=await nativeFoodDiscoveryReply(raw,working,port,'pickup');
  assert.ok(r.text);assert.deepEqual(working,before);
 }
});
test('P1.3 change search clears suggestions only',async()=>{
 const working={catalogCart:[{...a,quantity:1}],catalogChoices:choices(),deliveryReview:{proof:'unchanged'}};
 const r=await nativeFoodDiscoveryReply('Cambié de opinión',working,{},'delivery');
 assert.match(r.text,/carrito y pedidos no cambiaron/);assert.equal(working.catalogChoices,undefined);
 assert.deepEqual(working.catalogCart,[{...a,quantity:1}]);assert.deepEqual(working.deliveryReview,{proof:'unchanged'});
});
test('P1.3 details use verified description and never guarantee allergens or edit cart',async()=>{
 const working={catalogCart:[],catalogChoices:choices()};const before=structuredClone(working);
 let reads=0;const port={read:async()=>{reads++;return a;},present:async()=>({description:'Descripción de prueba'})};
 const r=await nativeFoodDiscoveryReply('Qué trae la primera',working,port,'pickup');
 assert.match(r.text,/Descripción de prueba/);assert.match(r.text,/No puedo garantizar ingredientes ni ausencia de alérgenos/);assert.equal(reads,1);assert.deepEqual(working,before);
 const stale=await nativeFoodDiscoveryReply('Qué trae la primera',working,{...port,read:async()=>({...a,version:2})},'pickup');
 assert.match(stale.text,/Cambió el precio/);assert.doesNotMatch(stale.text,/Descripción de prueba/);
 const unavailable=await nativeFoodDiscoveryReply('Qué trae la primera',working,{...port,present:async()=>null},'pickup');
 assert.match(unavailable.text,/No pude verificar la ficha/);
});
test('P1.3 table details and reset require matching active visit',async()=>{
 const session={nativeMenuSelection:selection(),nativeMenuPage:{query:'tacos'},nativeCartEdit:{index:1},otherState:'untouched'};let checks=0;
 const port={visit,read:async()=>a,present:async()=>({description:'Descripción de prueba'}),assertVisit:async()=>{checks++;}};
 const r=await nativeMenuReply('Qué trae la primera',session,port,null);
 assert.match(r.text,/Descripción de prueba/);assert.match(r.text,/No puedo garantizar/);assert.equal(checks,2);
 const foreign=await nativeMenuReply('Qué trae la primera',session,{...port,visit:{...visit,sessionId:a.variantId}},null);
 assert.match(foreign.text,/ya no están vigentes/);assert.equal(checks,2);
 await assert.rejects(nativeMenuReply('Cambié de opinión',session,{...port,assertVisit:async()=>{throw Error('VISIT_DENIED');}},null),/VISIT_DENIED/);assert.ok(session.nativeMenuSelection);
 await nativeMenuReply('Cambié de opinión',session,port,null);
 assert.equal(session.nativeMenuSelection,undefined);assert.equal(session.nativeMenuPage,undefined);assert.equal(session.nativeCartEdit,undefined);assert.equal(session.otherState,'untouched');
});
