import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeEconomicIntent,readEconomicFoodOffers} from '../src/modules/telegram/native-economic-recommendations.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,variantId:'00000000-0000-4000-8000-000000000004',name:'Pizza',priceMinor:'8000'};
const c={...a,variantId:'00000000-0000-4000-8000-000000000005',name:'Hamburguesa',priceMinor:'15000'};
const foreign={...b,branchId:'00000000-0000-4000-8000-000000000006',priceMinor:'1000'};
const rows={tacos:[a],hamburguesa:[c],pizza:[b,foreign],quesadilla:[a]};
const port=()=>({search:async q=>rows[q],read:async ref=>Object.values(rows).flat().find(o=>o.branchId===ref.branchId&&o.variantId===ref.variantId),present:async()=>({description:'Verificada'})});
test('P3.1 bounded explicit economic grammar and rejection of transactional suffixes',()=>{
 assert.deepEqual(nativeEconomicIntent('Compara opciones económicas para dos personas con 300 pesos'),{query:'',quantity:2,budgetMinor:30000,p3Economic:true});
 assert.equal(nativeEconomicIntent('Compara opciones económicas y paga'),null);
 assert.equal(nativeEconomicIntent('Compara opciones económicas @usuario'),null);
 assert.ok(nativeMenuIntent('Compara opciones económicas').p3Economic);
});
test('P3.1 Food comparison filters by budget including service, de-duplicates and respects cart branch',async()=>{
 const intent=nativeEconomicIntent('Compara opciones económicas para dos personas con 250 pesos');
 const working={catalogCart:[{...a,quantity:1}]};
 const found=await readEconomicFoodOffers(port(),working,intent);
 assert.deepEqual(found.map(o=>o.variantId),[b.variantId,a.variantId]);
 assert.equal(working.catalogCart[0].quantity,1);
});
test('P3.1 rejects stale price or stock and missing catalog category',async()=>{
 const intent=nativeEconomicIntent('Compara opciones económicas para dos personas');
 const p=port(),read=p.read;
 p.read=async ref=>{const o=await read(ref);return ref.variantId===a.variantId?{...o,version:2}:ref.variantId===b.variantId?{...o,stock:1}:o;};
 const found=await readEconomicFoodOffers(p,{catalogCart:[]},intent);
 assert.deepEqual(found.map(o=>o.variantId),[c.variantId]);
 await assert.rejects(readEconomicFoodOffers({...port(),search:async q=>q==='pizza'?null:[]},{catalogCart:[]},intent),/ECONOMIC_CATALOG_INVALID/);
});
test('P3.1 Food reply is bounded and read-only, discloses delivery exclusions',async()=>{
 const basket={catalogCart:[]};
 const r=await nativeFoodDiscoveryReply('Compara opciones económicas para dos personas con 250 pesos',basket,port(),'delivery');
 assert.match(r.text,/no es una búsqueda de todo el mercado/);
 assert.match(r.text,/ni envío o propina/);
 assert.equal(r.menuCards.length,3);
 assert.deepEqual(basket.catalogCart,[]);
});
test('P3.1 table uses price ordering in active visit and does not claim a global minimum',async()=>{
 const visit={storeId:a.storeId,branchId:a.branchId,sessionId:'00000000-0000-4000-8000-000000000007'},calls=[];
 const p={visit,page:async(q,offset,sort)=>{calls.push([q,offset,sort]);return {restaurant:{storeName:a.storeName},table:'Mesa 8',offers:[b,a],nextOffset:null};},read:async ref=>ref.variantId===b.variantId?b:a,present:async()=>({description:'Verificada'}),assertVisit:async()=>{}};
 const r=await nativeMenuReply('Compara opciones económicas',{},p,null);
 assert.deepEqual(calls,[['',0,'price']]);assert.equal(r.menuCards.length,2);
 assert.match(r.text,/página consultada/);
});
