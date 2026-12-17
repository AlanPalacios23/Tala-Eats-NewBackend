import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {nativeRestaurantIntent,nativeRestaurantMenuReply} from '../src/modules/telegram/native-restaurant-navigation.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const key=(s,b)=>createHash('sha256').update(JSON.stringify([s,b])).digest('hex').slice(0,24);
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,branchId:'00000000-0000-4000-8000-000000000004',variantId:'00000000-0000-4000-8000-000000000005',branchName:'Norte'};
const row=o=>({key:key(o.storeId,o.branchId),name:o.storeName,branch:o.branchName,pickup:true,delivery:true});
const fixture=()=>({discover:async()=>[],directoryPage:async()=>({restaurants:[row(a),row(b)],sponsored:[row(a)],nextOffset:null}),menu:async k=>({restaurant:k===row(a).key?row(a):row(b),offers:[k===row(a).key?a:b]}),read:async r=>r.variantId===a.variantId?a:b,present:async()=>({description:'Ficha LAB'})});
test('P4.2 strict name and branch request never accepts mixed purchase or contact input',()=>{
 assert.deepEqual(nativeRestaurantIntent('Ver menú de Restaurante LAB sucursal Centro'),{name:'restaurante lab',branch:'centro'});
 assert.deepEqual(nativeRestaurantIntent("Ver menú de Jimmy Yum's"),{name:"jimmy yum's",branch:null});
 assert.equal(nativeRestaurantIntent('Ver menú de Restaurante LAB y paga'),null);
 assert.equal(nativeRestaurantIntent('Ver menú de @usuario'),null);
});
test('P4.2 ambiguous restaurant requires explicit branch and deduplicates sponsored row',async()=>{
 const p=fixture(),basket={catalogCart:[]};let menus=0;p.menu=async()=>{menus++;throw Error('unexpected');};
 const r=await nativeRestaurantMenuReply(nativeRestaurantIntent('Ver menú de Restaurante LAB'),basket,p,'pickup');
 assert.match(r.text,/varias sucursales/);assert.match(r.text,/sucursal Centro/);assert.match(r.text,/sucursal Norte/);assert.equal(menus,0);assert.equal(basket.catalogChoices,undefined);
});
test('P4.2 canonical menu read creates only fresh product choices and preserves cart',async()=>{
 const p=fixture(),cart=[{...a,quantity:1}],basket={catalogCart:cart};
 const r=await nativeRestaurantMenuReply(nativeRestaurantIntent('Ver menú de Restaurante LAB sucursal Centro'),basket,p,'pickup');
 assert.equal(r.menuCards.length,1);assert.match(r.text,/Restaurante LAB · Centro/);
 assert.equal(basket.catalogChoices.offers[0].variantId,a.variantId);assert.deepEqual(basket.catalogCart,cart);
 const other=await nativeRestaurantMenuReply(nativeRestaurantIntent('Ver menú de Restaurante LAB sucursal Norte'),basket,p,'pickup');
 assert.match(other.text,/otra sucursal/);assert.deepEqual(basket.catalogCart,cart);assert.equal(basket.catalogChoices,undefined);
});
test('P4.2 rejects stale offer, foreign branch, revoked availability and delivery-disabled directory',async()=>{
 const i=nativeRestaurantIntent('Ver menú de Restaurante LAB sucursal Centro'),basket={catalogCart:[]};
 const p=fixture();p.menu=async()=>({restaurant:row(a),offers:[b,a]});p.read=async()=>({...a,version:2});
 assert.match((await nativeRestaurantMenuReply(i,basket,p,'pickup')).text,/No encontré productos verificables/);
 const q=fixture();let reads=0;q.directoryPage=async()=>({restaurants:++reads===1?[row(a)]:[],nextOffset:null});
 assert.match((await nativeRestaurantMenuReply(i,basket,q,'pickup')).text,/sucursal ya no está disponible/);
 const d=fixture();d.directoryPage=async()=>({restaurants:[{...row(a),delivery:false}],nextOffset:null});
 assert.match((await nativeRestaurantMenuReply(i,basket,d,'delivery')).text,/No encontré ese restaurante/);
});
test('P4.2 native identity gate and read-only restaurant selection',async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const u={update_id:1,message:{text:'Ver menú de Restaurante LAB sucursal Centro',chat:{type:'private',id:17},from:{id:17,is_bot:false}}};
 const s={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:1,role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}};
 const make=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
 const r=await make(async(u,work)=>work('internal')).handle(u,fixture(),s);
 assert.equal(r.menuCards.length,1);assert.equal(s.nativeFoodBasket.catalogChoices.offers[0].variantId,a.variantId);assert.deepEqual(s.nativeFoodBasket.catalogCart,[]);
 const before=structuredClone(s),denied=await make(async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');}).handle(u,fixture(),s);
 assert.equal(denied.menuCards,undefined);assert.deepEqual(s,before);
});
