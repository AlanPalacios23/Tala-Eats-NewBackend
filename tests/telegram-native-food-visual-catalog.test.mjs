import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {nativeDeliveryCartReply} from '../src/modules/telegram/native-food-delivery-cart.mjs';
import {sendNativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
const allowed=new Set(['17']);
const update=text=>({update_id:1,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false}}});
const offer=i=>({storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-33333333333'+i,name:'Tacos al pastor '+i,label:'Orden',storeName:'Restaurante de prueba',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10});
const photo='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
function fixture(){
 const rows=Array.from({length:8},(_,i)=>offer(i+1));
 return {rows,port:{discover:async()=>[],search:async()=>rows,read:async ref=>rows.find(x=>x.variantId===ref.variantId),modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'10000',groups:[]})},present:async o=>({category:'Tacos',description:'Descripción verificada',photo:o.variantId.endsWith('2')?null:photo})}};
}
test('native pickup shows bounded visual results, selects displayed option and preserves session isolation',async()=>{
 const {port}=fixture(),session={role:'customer',nativeFoodMode:'pickup'};
 const food=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('internal')}});
 const answer=await food.handle(update('busca tacos'),port,session);
 assert.equal(answer.menuCards.length,6);
 assert.equal(answer.menuCards[0].photo,photo);
 assert.equal(answer.menuCards[1].photo,null);
 assert.match(answer.menuCards[0].caption,/Tacos al pastor 1/);
 assert.equal(answer.menuCards[0].reply_markup,undefined);
 assert.equal(session.nativeFoodBasket.catalogChoices.offers.length,6);
 assert.equal(session.nativeFoodBasket.catalogCart.length,0);
 assert.ok(!JSON.stringify(session).includes('base64'));
 const added=await food.handle(update('agrega 2 opción 1'),port,session);
 assert.match(added.text,/Agregué 2/);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,2);
});
test('delivery visual search and quantity selection preserve exact displayed reference, never create a payment',async()=>{
 const {port}=fixture(),basket={catalogCart:[]};
 port.present=async o=>o.variantId.endsWith('1')?null:{photo,description:'Verificado'};
 const answer=await nativeDeliveryCartReply('busca tacos',basket,port);
 assert.equal(answer.menuCards.length,5);
 assert.match(answer.menuCards[0].caption,/1\. Tacos al pastor 2/);
 assert.equal(basket.catalogChoices.offers[0].variantId,offer(2).variantId);
 assert.equal(basket.catalogCart.length,0);
 assert.match(answer.text,/No hay pedido ni pago/);
 await nativeDeliveryCartReply('agrega 2 opción 1',basket,port);
 assert.equal(basket.catalogCart[0].variantId,offer(2).variantId);
 assert.equal(basket.catalogCart[0].quantity,2);
 assert.ok(!JSON.stringify(basket).includes('base64'));
});
test('multi-result natural quantity keeps requested count, failed presentation never displays stale offers',async()=>{
 const {port}=fixture(),basket={catalogCart:[]};
 const answer=await nativeDeliveryCartReply('dame dos tacos',basket,port);
 assert.equal(answer.menuCards.length,6);
 assert.match(answer.text,/agrega 2 opción 1/);
 assert.match(answer.menuCards[0].caption,/2 unidades: \$200\.00/);
 port.present=async()=>null;
 const denied=await nativeDeliveryCartReply('busca tacos',basket,port);
 assert.equal(denied.menuCards,undefined);
 assert.equal(basket.catalogChoices,undefined);
 assert.match(denied.text,/No pude verificar/);
});
test('shared sender sends local valid image, no image when absent/invalid, text on upload failure',async()=>{
 const calls=[];
 const api=async(method,body)=>calls.push({method,body});
 const photoSender=async(id,p,caption)=>{calls.push({method:'photo',caption});if(caption==='fallo')throw Error('synthetic');};
 await sendNativeMenuReply({api,photoSender,chatId:17,reply:{text:'Catálogo',menuCards:[{caption:'válido',photo},{caption:'sin foto',photo:null},{caption:'externo',photo:'https://example.test/image.png'},{caption:'fallo',photo}]}});
 assert.deepEqual(calls.filter(c=>c.method==='photo').map(c=>c.caption),['válido','fallo']);
 assert.ok(calls.some(c=>c.body?.text==='sin foto\nSin foto verificada.'));
 assert.ok(calls.some(c=>c.body?.text==='externo\nSin foto verificada.'));
 assert.ok(calls.some(c=>c.body?.text==='fallo\nFoto no disponible en este envío.'));
 assert.ok(calls.every(c=>!c.body||!('menuCards' in c.body)));
});
