import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeCombinationIntent,foodCombinationReply} from '../src/modules/telegram/native-food-combinations.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
import {nativeMenuIntent} from '../src/modules/telegram/native-menu.mjs';
import {quoteOrder} from '../src/modules/orders/pricing.ts';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:4};
const b={...a,variantId:'00000000-0000-4000-8000-000000000004',name:'Pizza',priceMinor:'8000'};
const c={...a,branchId:'00000000-0000-4000-8000-000000000005',variantId:'00000000-0000-4000-8000-000000000006',name:'Hamburguesa',priceMinor:'1000'};
function fixture(){
 const offers=[a,b,c],calls=[];
 const port={search:async q=>q==='tacos'?[a]:q==='pizza'?[b]:q==='hamburguesa'?[c]:[],read:async ref=>offers.find(o=>o.variantId===ref.variantId&&o.branchId===ref.branchId&&o.storeId===ref.storeId),modifierPreview:{describe:async ref=>{const o=offers.find(x=>x.variantId===ref.variantId);return {previewOnly:true,commercialReady:false,stockReserved:false,cartChanged:false,paymentConfirmed:false,version:o.version,baseUnitMinor:o.priceMinor,groups:[]};}},preview:async cart=>{
  calls.push(cart);
  const lines=cart.lines.map(l=>{const o=offers.find(x=>x.variantId===l.variantId);return {variantId:l.variantId,expectedVersion:o.version,unitMinor:o.priceMinor,quantity:l.quantity,name:o.name+' — '+o.label};});
  const q=quoteOrder({fulfillment:'pickup',lines:lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity})),deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  return {source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:cart.storeId,branchId:cart.branchId,lines,quote:Object.fromEntries(['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'].map(k=>[k,String(q[k])]))};
 }};
 return {port,calls};
}
test('P3.2 bounded combination intent is read-only and reaches active table menu',()=>{
 const intent=nativeCombinationIntent('Recomiéndame combinaciones para dos personas con 300 pesos');
 assert.deepEqual(intent,{query:'',quantity:2,budgetMinor:30000,p3Combination:true});
 assert.ok(nativeMenuIntent('Combinaciones para 12 personas').p3Combination);
 assert.equal(nativeCombinationIntent('Combinaciones para dos personas y paga'),null);
 assert.equal(nativeCombinationIntent('Combinaciones para dos personas @usuario'),null);
 assert.ok(nativeCombinationIntent('Combinaciones para 201 personas').clarify);
});
test('P3.2 same-branch combination uses canonical mapped preview, service and explicit budget',async()=>{
 const {port,calls}=fixture(),basket={catalogCart:[],catalogChoices:{stale:true}};
 const r=await nativeFoodDiscoveryReply('Combinaciones para dos personas con 200 pesos',basket,port,'pickup');
 assert.match(r.text,/Combinación 1:/);assert.match(r.text,/\$192\.60/);
 assert.doesNotMatch(r.text,/Hamburguesa/);
 assert.ok(calls.length>0&&calls.every(x=>x.branchId===a.branchId&&x.lines.length===2&&x.lines.reduce((n,l)=>n+l.quantity,0)===2));
 assert.deepEqual(basket.catalogCart,[]);assert.equal(basket.catalogChoices,undefined);assert.equal(r.reply_markup,undefined);
});
test('P3.2 does not mix branches or exceed current cart stock and budget',async()=>{
 const {port,calls}=fixture(),basket={catalogCart:[{...a,quantity:4}]};
 const r=await foodCombinationReply(nativeCombinationIntent('Combinaciones para dos personas con 300 pesos'),basket,port,'pickup');
 assert.match(r.text,/No encontré/);assert.equal(calls.length,0);assert.equal(basket.catalogCart[0].quantity,4);
 const f=fixture(),low=await foodCombinationReply(nativeCombinationIntent('Combinaciones para dos personas con 100 pesos'),{catalogCart:[]},f.port,'pickup');
 assert.match(low.text,/No encontré/);assert.equal(f.calls.length,0);
});
test('P3.2 rejects modifiers, quote divergence and stale stock after canonical preview',async()=>{
 const intent=nativeCombinationIntent('Combinaciones para dos personas con 300 pesos');
 const one=fixture(),describe=one.port.modifierPreview.describe;
 one.port.modifierPreview.describe=async ref=>({...await describe(ref),groups:[{id:'required'}]});
 assert.match((await foodCombinationReply(intent,{catalogCart:[]},one.port,'pickup')).text,/No encontré/);
 assert.equal(one.calls.length,0);
 const two=fixture(),preview=two.port.preview;
 two.port.preview=async cart=>{const x=await preview(cart);x.quote.totalMinor='1';return x;};
 assert.match((await foodCombinationReply(intent,{catalogCart:[]},two.port,'pickup')).text,/No encontré/);
 const three=fixture(),read=three.port.read,preview3=three.port.preview;let changed=false;
 three.port.preview=async cart=>{const q=await preview3(cart);changed=true;return q;};
 three.port.read=async ref=>{const o=await read(ref);return changed&&o?{...o,stock:0}:o;};
 assert.match((await foodCombinationReply(intent,{catalogCart:[]},three.port,'pickup')).text,/No encontré/);
});
test('P3.2 delivery discloses pickup basis and excludes shipping, missing proof fails closed',async()=>{
 const {port}=fixture(),intent=nativeCombinationIntent('Combinaciones para dos personas');
 const r=await foodCombinationReply(intent,{catalogCart:[]},port,'delivery');
 assert.match(r.text,/disponibles para recogida/);assert.match(r.text,/sin envío ni propina/);assert.match(r.text,/falta verificar cobertura/);
 assert.match((await foodCombinationReply(intent,{catalogCart:[]},{search:port.search},'pickup')).text,/Todavía no puedo verificar/);
 assert.match((await foodCombinationReply(nativeCombinationIntent('Combinaciones para 11 personas'),{catalogCart:[]},port,'pickup')).text,/2 a 10 unidades/);
});
