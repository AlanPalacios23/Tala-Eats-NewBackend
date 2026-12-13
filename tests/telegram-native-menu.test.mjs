import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeMenuIntent,nativeMenuReply,sendNativeMenuReply,createNativeMenuPhotoSender,cleanNativeMenuPage} from '../src/modules/telegram/native-menu.mjs';
import {cleanSession} from '../src/modules/telegram/pilot-state.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const storeId='00000000-0000-4000-8000-000000000001',branchId='00000000-0000-4000-8000-000000000002',sessionId='00000000-0000-4000-8000-000000000003',variantId='00000000-0000-4000-8000-000000000004';
const offer={storeId,branchId,variantId,storeName:'Restaurante LAB',branchName:'Centro',name:'Tacos al pastor',label:'Orden',priceMinor:'3500',version:1,tracked:true,stock:20};
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nXcAAAAASUVORK5CYII=';
const now=100000;
function port(overrides={}){
 return {visit:{storeId,branchId,sessionId},async page(query,offset){return {restaurant:{storeName:offer.storeName},table:'Mesa 10',offers:[offer],nextOffset:offset===0?6:null};},async read(){return offer;},async present(){return {category:'Tacos',description:'Orden de prueba',photo:image};},async assertVisit(){},...overrides};
}
test('native menu distinguishes read search from purchase and sensitive input',()=>{
 assert.deepEqual(nativeMenuIntent('Ver menú'),{query:'',quantity:1,budgetMinor:null});
 assert.equal(nativeMenuIntent('Tengo 500 pesos para 10 personas').quantity,10);
 assert.equal(nativeMenuIntent('Tengo 500 pesos para 10 personas').budgetMinor,50000);
 assert.equal(nativeMenuIntent('Quiero pagar'),null);
 assert.equal(nativeMenuIntent('Agrega tacos'),null);
 assert.equal(nativeMenuIntent('Busca 3312345678'),null);
 assert.equal(nativeMenuIntent('Ver más').more,true);
});
test('cards use current M6 data, actual photo and group total; cursor persists without media',async()=>{
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:1,role:'customer'}};
 const result=await nativeMenuReply('Tengo 500 pesos para 10 personas',session,port(),null,now);
 assert.equal(result.menuCards.length,1);
 assert.match(result.menuCards[0].caption,/\$35\.00 MXN por unidad/);
 assert.match(result.menuCards[0].caption,/\$374\.50 MXN/);
 assert.equal(result.menuCards[0].photo,image);
 assert.match(result.text,/Mesa 10/);
 assert.equal(session.nativeMenuPage.nextOffset,6);
 assert.deepEqual(cleanSession(session,true).nativeMenuPage,session.nativeMenuPage);
 assert.ok(!JSON.stringify(cleanSession(session,true)).includes('base64'));
 const next=await nativeMenuReply('Más opciones',session,port(),null,now+1);
 assert.equal(next.menuCards.length,1);assert.equal(session.nativeMenuPage,undefined);
});
test('budget, insufficient stock, changed version, foreign branch, missing image and visit changes',async()=>{
 const cheap=await nativeMenuReply('Tengo 20 pesos',{},port(),null,now);assert.equal(cheap.menuCards.length,0);
 const stock=await nativeMenuReply('Menú para 20 personas',{},port({read:async()=>({...offer,stock:19})}),null,now);assert.equal(stock.menuCards.length,0);
 const changed=await nativeMenuReply('Menú',{},port({read:async()=>({...offer,priceMinor:'4000',version:2})}),null,now);assert.equal(changed.menuCards.length,0);
 const foreign=await nativeMenuReply('Menú',{},port({page:async()=>({restaurant:{storeName:'Restaurante LAB'},table:'Mesa 10',offers:[{...offer,branchId:sessionId}],nextOffset:null})}),null,now);assert.equal(foreign.menuCards.length,0);
 const absent=await nativeMenuReply('Menú',{},port({present:async()=>({photo:'https://example.invalid/a.png'})}),null,now);assert.equal(absent.menuCards[0].photo,null);
 await assert.rejects(nativeMenuReply('Menú',{},port({assertVisit:async()=>{throw Error('DINE_IN_MENU_VISIT_CHANGED');}}),null,now),/DINE_IN_MENU_VISIT_CHANGED/);
 const stale={nativeMenuPage:{visitId:branchId,query:'',nextOffset:6,expires:now+30000,quantity:1,budgetMinor:null}};
 assert.match((await nativeMenuReply('Más opciones',stale,port(),null,now)).text,/caducó/);
 assert.equal(cleanNativeMenuPage({...stale.nativeMenuPage,query:'un nombre privado'}),null);
});
test('AI only suggests allowlisted food query; fabricated price and IDs ignored',async()=>{
 let query;
 const p=port({page:async q=>{query=q;return {restaurant:{storeName:offer.storeName},table:'Mesa 10',offers:[offer],nextOffset:null};}});
 const result=await nativeMenuReply('Recomiéndame algo',{},p,async()=>({intent:'search',query:'tacos',price:1}),now);
 assert.equal(query,'tacos');assert.match(result.menuCards[0].caption,/\$35\.00/);
 await nativeMenuReply('Recomiéndame algo',{},p,async()=>({intent:'search',query:'inventado'}),now);assert.equal(query,'');
});
test('transport uses multipart native photo and honest fallback, never sends base64 in JSON',async()=>{
 const result=await nativeMenuReply('Menú',{},port(),null,now);
 const messages=[],photos=[];
 const photoSender=createNativeMenuPhotoSender('123456789:'+('a'.repeat(40)),async(url,options)=>{
  assert.match(url,/\/sendPhoto$/);assert.equal(options.redirect,'error');
  assert.ok(options.body instanceof FormData);assert.equal(options.body.get('chat_id'),'123');
  assert.equal(options.body.get('photo').type,'image/png');photos.push(options.body.get('caption'));
  return {ok:true,json:async()=>({ok:true})};
 });
 await sendNativeMenuReply({api:async(method,body)=>{messages.push({method,body});},photoSender,chatId:123,reply:result});
 assert.equal(messages.length,1);assert.equal(photos.length,1);assert.equal(messages[0].body.menuCards,undefined);
 await sendNativeMenuReply({api:async(method,body)=>{messages.push({method,body});},photoSender:async()=>{throw Error('network');},chatId:123,reply:result});
 assert.match(messages.at(-1).body.text,/Foto no disponible/);
 assert.ok(!JSON.stringify(messages).includes('base64'));
});
