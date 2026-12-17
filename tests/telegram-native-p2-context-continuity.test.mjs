import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNativeDiscoveryContext,resolveNativeContext,NATIVE_CONTEXT_TTL,tableContextScope} from '../src/modules/telegram/native-discovery-context.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,variantId:'00000000-0000-4000-8000-000000000005',name:'Pizza'};
const visit={storeId:a.storeId,branchId:a.branchId,sessionId:'00000000-0000-4000-8000-000000000004'};
test('P2.3 explicit refinements preserve only untouched constraints and reject malformed continuation',()=>{
 const now=100000,c=makeNativeDiscoveryContext({query:'tacos',quantity:2,budgetMinor:30000},'pickup',now);
 const cases=[
 ['Y de pizza','pizza',2,30000],
 ['Y si buscamos hamburguesas para tres personas con 400 pesos','hamburguesa',3,40000],
 ['Mejor para tres personas con 400 pesos','tacos',3,40000],
 ['Solo para mí','tacos',1,30000],
 ['Sin límite de presupuesto','tacos',2,null],
 ['Vuelve a buscar','tacos',2,30000],
 ['Con el mismo presupuesto busca pizza','pizza',2,30000]];
 for(const [raw,query,quantity,budgetMinor] of cases)assert.deepEqual(resolveNativeContext(raw,c,'pickup',now),{query,quantity,budgetMinor,p2:true},raw);
 for(const raw of ['Y de pizza y paga','Y de pizza para tres personas con 400 pesos confirma','Y de pizza @usuario'])assert.equal(resolveNativeContext(raw,c,'pickup',now),null,raw);
 assert.match(resolveNativeContext('Y de pizza',c,'delivery',now).clarify,/Ya no tengo vigente/);
 assert.match(resolveNativeContext('Vuelve a buscar',c,'pickup',now+NATIVE_CONTEXT_TTL).clarify,/Ya no tengo vigente/);
 assert.match(resolveNativeContext('Mejor para 11 personas con 400 pesos',c,'pickup',now).clarify,/supera el límite/);
});
test('P2.3 Food multi-turn refinements requery catalog, update estimate and preserve cart',async()=>{
 const basket={catalogCart:[]},calls=[];let price='10000';
 const port={search:async q=>{calls.push(q);return [{...(q==='pizza'?b:a),priceMinor:price}];},present:async()=>({description:'Verificada'})};
 await nativeFoodDiscoveryReply('Ando con antojo de tacos para dos personas con 300 pesos',basket,port,'pickup');
 const r=await nativeFoodDiscoveryReply('Y de pizza',basket,port,'pickup');
 assert.equal(r.menuCards.length,1);assert.match(r.text,/Presupuesto: \$300\.00/);assert.equal(basket.discoveryContext.quantity,2);
 const group=await nativeFoodDiscoveryReply('Mejor para tres personas con 400 pesos',basket,port,'pickup');
 assert.equal(group.menuCards.length,1);assert.equal(basket.discoveryContext.quantity,3);
 price='15000';
 const refreshed=await nativeFoodDiscoveryReply('Vuelve a buscar',basket,port,'pickup');
 assert.match(refreshed.text,/No encontré/);
 const cleared=await nativeFoodDiscoveryReply('Sin límite de presupuesto',basket,port,'pickup');
 assert.equal(cleared.menuCards.length,1);assert.equal(basket.discoveryContext.budgetMinor,null);
 assert.deepEqual(calls,['tacos','pizza','pizza','pizza','pizza']);assert.deepEqual(basket.catalogCart,[]);
});
test('P2.3 model-selected category is remembered locally; explicit continuation does not call provider again',async()=>{
 const basket={catalogCart:[]},calls=[];let ai=0;
 const port={search:async q=>{calls.push(q);return [a];},present:async()=>({description:'Verificada'})};
 const assistant=async()=>{ai++;return {intent:'search',query:'tacos'};};
 await nativeFoodDiscoveryReply('Qué nos recomiendas para cenar para dos personas con 300 pesos',basket,port,'delivery',assistant);
 assert.equal(basket.discoveryContext.query,'tacos');
 await nativeFoodDiscoveryReply('Mejor para tres personas con 400 pesos',basket,port,'delivery',assistant);
 assert.equal(ai,1);assert.deepEqual(calls,['tacos','tacos']);assert.equal(basket.discoveryContext.quantity,3);
});
test('P2.3 table continuation remains visit-scoped, rereads current catalog and never transfers context',async()=>{
 const session={},calls=[];const port={visit,page:async q=>{calls.push(q);return {restaurant:{storeName:a.storeName},table:'Mesa 8',offers:[q==='pizza'?b:a],nextOffset:null};},read:async ref=>ref.variantId===b.variantId?b:a,present:async()=>({description:'Verificada'}),assertVisit:async()=>{}};
 await nativeMenuReply('Qué nos recomiendas para cenar para dos personas con 300 pesos',session,port,async()=>({intent:'search',query:'tacos'}));
 assert.equal(session.nativeTableContext.query,'tacos');assert.equal(session.nativeTableContext.scope,tableContextScope(visit.sessionId));
 assert.ok(nativeMenuIntent('Y de pizza').contextual);
 const r=await nativeMenuReply('Y de pizza',session,port,null);
 assert.match(r.menuCards[0].caption,/\$214\.00/);
 const foreign=await nativeMenuReply('Vuelve a buscar',session,{...port,visit:{...visit,sessionId:b.variantId}},null);
 assert.match(foreign.text,/Ya no tengo vigente/);assert.deepEqual(calls,['tacos','pizza']);
 const one=await nativeMenuReply('Solo para mí',session,port,null);
 assert.equal(one.menuCards.length,1);assert.equal(session.nativeTableContext.quantity,1);assert.equal(session.nativeTableContext.budgetMinor,30000);
});
