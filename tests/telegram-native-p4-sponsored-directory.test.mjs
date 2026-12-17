import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeSponsoredDirectoryReply} from '../src/modules/telegram/native-sponsored-directory.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const row=(i,delivery=true)=>({key:i.toString(16).padStart(24,'0'),name:'Restaurante '+i,branch:'Centro',pickup:true,delivery});
const photo='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
const offer=r=>({storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:r.name,branchName:r.branch,priceMinor:'10000',version:1,tracked:true,stock:10});
const sponsors=Array.from({length:8},(_,i)=>row(i+1));
const fixture=()=>({directoryPage:async()=>({restaurants:[...sponsors,row(9)],sponsored:sponsors,nextOffset:null}),menu:async key=>{const r=sponsors.find(x=>x.key===key);return {restaurant:r,offers:[offer(r)]};},present:async()=>({photo}),discover:async()=>[]});
test('P4.1 caps approved sponsored cards at six, labels product photos and keeps organic separate',async()=>{
 const r=await nativeSponsoredDirectoryReply(fixture());
 assert.equal(r.menuCards.length,6);assert.equal(r.menuCards[0].photo,photo);
 assert.match(r.menuCards[0].caption,/Patrocinado · Restaurante 1/);assert.match(r.menuCards[0].caption,/Foto de producto: Tacos/);
 assert.match(r.text,/Otros restaurantes disponibles:\nRestaurante 9/);
 assert.doesNotMatch(r.text,/Restaurante 7|Restaurante 8/);
 assert.equal(r.reply_markup,undefined);
});
test('P4.1 rechecks sponsorship after media lookup and never labels revoked placement as sponsored',async()=>{
 const p=fixture();let reads=0;
 p.directoryPage=async()=>({restaurants:[...sponsors,row(9)],sponsored:++reads===1?sponsors:sponsors.slice(1),nextOffset:null});
 const r=await nativeSponsoredDirectoryReply(p);
 assert.equal(reads,2);assert.equal(r.menuCards.length,5);
 assert.ok(r.menuCards.every(c=>!c.caption.includes('Restaurante 1\n')));
 assert.match(r.text,/Restaurante 1 · Centro/);
});
test('P4.1 delivery excludes unavailable branches, unverified image becomes text only',async()=>{
 const p=fixture(),a=row(1,false),b=row(2);
 p.directoryPage=async()=>({restaurants:[a,b],sponsored:[a,b],nextOffset:null});
 p.present=async()=>({photo:'https://example.org/unverified.png'});
 const r=await nativeSponsoredDirectoryReply(p,'delivery');
 assert.equal(r.menuCards.length,1);assert.match(r.menuCards[0].caption,/Restaurante 2/);assert.equal(r.menuCards[0].photo,null);assert.match(r.text,/cobertura/);
});
test('P4.1 missing or failed sponsor contract does not fabricate cards',async()=>{
 assert.equal(await nativeSponsoredDirectoryReply({}),null);
 const r=await nativeSponsoredDirectoryReply({directoryPage:async()=>({restaurants:[row(9)],nextOffset:null})});
 assert.equal(r.menuCards,undefined);assert.match(r.text,/Restaurante 9/);
 const fail=await nativeSponsoredDirectoryReply({directoryPage:async()=>{throw Error('unavailable');}});
 assert.equal(fail.menuCards,undefined);assert.match(fail.text,/No pude verificar/);
});
test('P4.1 authenticated native entry returns cards, denies failed proof and keeps cart',async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const u={update_id:1,message:{text:'Ver restaurantes para recoger',chat:{type:'private',id:17},from:{id:17,is_bot:false}}};
 const cart=[{...offer(sponsors[0]),quantity:1}],s={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:1,role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}};
 const make=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
 const p=fixture(),r=await make(async(u,work)=>work('internal')).handle(u,p,s);
 assert.equal(r.menuCards.length,6);assert.deepEqual(s.nativeFoodBasket.catalogCart,cart);
 const denied=await make(async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');}).handle(u,p,s);
 assert.equal(denied.menuCards,undefined);assert.deepEqual(s.nativeFoodBasket.catalogCart,cart);
});
