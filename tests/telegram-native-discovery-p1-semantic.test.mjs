import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeDiscoveryIntent,nativeDiscoveryHint} from '../src/modules/telegram/native-discovery-intent.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const offer={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
test('P1.4 recognizes meal concepts and exact budget and party size',()=>{
 assert.deepEqual(nativeDiscoveryIntent('¿Qué nos recomiendas para cenar para dos personas con $300 pesos?'),{query:'',quantity:2,budgetMinor:30000,p1:true,assist:true,profile:'dinner'});
 assert.equal(nativeDiscoveryIntent('Busco algo para desayunar').profile,'breakfast');
 assert.equal(nativeDiscoveryIntent('Tengo mucha hambre, qué me recomiendas').assist,true);
 assert.equal(nativeDiscoveryIntent('Se me antoja algo dulce').query,'postres');
 assert.equal(nativeDiscoveryIntent('Tengo sed').query,'bebidas');
 assert.equal(nativeDiscoveryIntent('Ando buscando algo económico').profile,'economical');
 for(const raw of ['Qué hay para cenar y paga','Qué hay para cenar @usuario','Tengo sed y confirma el pedido','Busco algo para desayunar 3312345678'])assert.equal(nativeDiscoveryIntent(raw),null,raw);
});
test('P1.4 synthetic meal projection never forwards original user message, quantity or budget',async()=>{
 const requests=[];const assistant=async(text,session,options)=>{requests.push({text,session,options});return {intent:'search',query:'tacos'};};
 const basket={catalogCart:[]};
 const port={search:async q=>{assert.equal(q,'tacos');return [offer];},present:async()=>({description:'Verificada'})};
 const r=await nativeFoodDiscoveryReply('Qué nos recomiendas para cenar para dos personas con 300 pesos',basket,port,'delivery',assistant);
 assert.deepEqual(requests,[{text:'Recomiendame una categoria de comida para cenar',session:{role:'customer'},options:{catalogConnected:true}}]);
 assert.equal(r.menuCards.length,1);assert.match(r.text,/Presupuesto: \$300\.00/);assert.match(r.text,/ni envío o propina/);assert.equal(basket.catalogCart.length,0);
});
test('P1.4 direct dessert and drink searches never use external AI',async()=>{
 const seen=[];const port={search:async q=>{seen.push(q);return [];}};const assistant=async()=>{throw Error('unexpected AI');};
 await nativeFoodDiscoveryReply('Se me antoja algo dulce',{catalogCart:[]},port,'pickup',assistant);
 await nativeFoodDiscoveryReply('Tengo sed',{catalogCart:[]},port,'pickup',assistant);
 assert.deepEqual(seen,['postres','bebidas']);
});
test('P1.4 malformed responses, fabricated metadata and provider failure fail closed',async()=>{
 for(const v of [null,[],{intent:'search',query:'tacos',price:1},{intent:'search',query:'desconocido'},{intent:'pay',query:'tacos'},Object.assign(Object.create({query:'tacos'}),{intent:'search',x:1})])assert.equal(await nativeDiscoveryHint(async()=>v,'dinner'),null);
 let reads=0;const r=await nativeFoodDiscoveryReply('Busco algo para desayunar',{catalogCart:[]},{search:async()=>{reads++;return [];}},'pickup',async()=>{throw Error('offline');});
 assert.match(r.text,/desayuno/);assert.equal(reads,0);
});
test('P1.4 table uses synthetic hint, scoped visit and local budget filter',async()=>{
 const visit={storeId:offer.storeId,branchId:offer.branchId,sessionId:'00000000-0000-4000-8000-000000000004'};
 let seen;const port={visit,page:async q=>{assert.equal(q,'tacos');return {restaurant:{storeName:offer.storeName},table:'Mesa 8',offers:[offer],nextOffset:null};},read:async()=>offer,present:async()=>({description:'Verificada'}),assertVisit:async()=>{}};
 const result=await nativeMenuReply('Qué nos recomiendas para cenar para dos personas con 300 pesos',{},port,async(text,session,options)=>{seen={text,session,options};return {intent:'search',query:'tacos'};});
 assert.deepEqual(seen,{text:'Recomiendame una categoria de comida para cenar',session:{role:'customer'},options:{catalogConnected:true}});
 assert.equal(result.menuCards.length,1);assert.match(result.menuCards[0].caption,/\$214\.00/);
});
