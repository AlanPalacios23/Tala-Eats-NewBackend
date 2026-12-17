import test from 'node:test';
import assert from 'node:assert/strict';
import {productCard,decodeCatalogPhoto,safeCatalogCaption} from '../src/modules/telegram/native-product-card.mjs';
import {visualFoodChoices} from '../src/modules/telegram/native-food-visual-catalog.mjs';
import {catalogChoiceKey,rememberCatalogOffers} from '../src/modules/telegram/catalog-cart.mjs';
import {sendNativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,variantId:'00000000-0000-4000-8000-000000000004',name:'Pizza'};
const photo='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
test('P4.3 shared cards prioritize verified title and price, preserve quantities and table service estimate',()=>{
 const card=productCard({offer:a,details:{photo,category:'Tacos',description:'Descripción verificada'},index:1,quantity:2});
 assert.deepEqual(card.caption.split('\n').slice(0,3),['1. Tacos — Orden','$100.00 MXN por unidad','Restaurante LAB · Centro']);
 assert.match(card.caption,/2 unidades: \$200\.00 MXN \(productos\)/);assert.equal(card.photo,photo);
 const table=productCard({offer:a,details:{},index:1,quantity:2,tableTotal:21400n,showTableTotal:true,includeStore:false});
 assert.match(table.caption,/Estimado 2 unidad\(es\), servicio incluido: \$214\.00/);assert.doesNotMatch(table.caption,/Restaurante LAB/);
});
test('P4.3 rejects invalid or external media and bounds untrusted presentation strings',()=>{
 for(const v of ['https://example.org/p.png','data:image/webp;base64,AAAA','data:image/png;base64,AAAA',photo+'A'])assert.equal(decodeCatalogPhoto(v),null);
 assert.ok(decodeCatalogPhoto(photo));
 const card=productCard({offer:a,details:{photo:'https://example.org/p.png',description:'\u0000\u202e'+ '😀'.repeat(2000)},index:1});
 assert.equal(card.photo,null);assert.ok(card.caption.length<=1000);assert.doesNotMatch(card.caption,/[\u0000\u202e]/);assert.doesNotMatch(card.caption,/[\uD800-\uDBFF]$/);
 assert.equal(safeCatalogCaption('Título\r\nPrecio\u0000'), 'Título\nPrecio');
});
test('P4.3 canonical stock and version recheck removes stale cards and renumbers choices',async()=>{
 const s={catalogCart:[]};rememberCatalogOffers(s,[a,b]);const k=catalogChoiceKey(s.catalogChoices);
 const answer={text:'Opciones',reply_markup:{inline_keyboard:[[ {callback_data:'catalog:pick:1:'+k+':2'}],[{callback_data:'catalog:pick:2:'+k+':2'}]]}};
 const r=await visualFoodChoices(answer,s,{present:async()=>({photo}),read:async ref=>ref.variantId===a.variantId?{...a,stock:1}:b});
 assert.equal(r.menuCards.length,1);assert.match(r.menuCards[0].caption,/^1\. Pizza/);assert.equal(s.catalogChoices.offers[0].variantId,b.variantId);assert.deepEqual(s.catalogCart,[]);
 assert.doesNotMatch(JSON.stringify(s),/base64/);
});
test('P4.3 actual sender uses sanitized caption for both media and text fallback',async()=>{
 const calls=[],caption='Producto\r\nPrecio\u0000\u202e'+'x'.repeat(1500);
 await sendNativeMenuReply({chatId:17,api:async(method,body)=>calls.push({method,body}),photoSender:async(id,p,text)=>{calls.push({method:'photo',text});throw Error('synthetic');},reply:{text:'Catálogo',menuCards:[{caption,photo},null,{caption:'Sin foto\u0000',photo:'https://example.org/photo'}]}});
 const sent=calls.find(x=>x.method==='photo').text;
 assert.equal(sent,safeCatalogCaption(caption));assert.ok(sent.length<=1000);assert.match(sent,/Producto\nPrecio/);
 assert.ok(calls.some(x=>x.body?.text===sent+'\nFoto no disponible en este envío.'));
 assert.ok(calls.some(x=>x.body?.text==='Sin foto\nSin foto verificada.'));
});
