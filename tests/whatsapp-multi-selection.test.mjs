import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBatchRequest,resolveBatch,parseKitchenPreference} from '../src/modules/whatsapp/multi-selection.ts';
import {foodCommand,handleFoodCommand} from '../src/modules/whatsapp/food-catalog.ts';
import {foodButtonId} from '../src/modules/whatsapp/replies.ts';
const m=(text,kind)=>({text,sender:'5212345678901',providerId:'wamid.fixture',timestamp:'1796660000',...(kind?{kind}:{})});
const offer=(name,id,stock=10)=>({name,priceMinor:'6500',variantId:id,storeId:'store',branchId:'branch',storeName:'DEMO',branchName:'DEMO',label:'Orden',stock,tracked:true,version:1});
const tacos=offer('Tacos DEMO','a'),burger=offer('Hamburguesa DEMO','b');
test('explicit multi-item request and conservative kitchen instructions',()=>{
 assert.deepEqual(parseBatchRequest('Quiero dos tacos y una hamburguesa porfa'),[{query:'tacos',quantity:2},{query:'hamburguesa',quantity:1}]);
 assert.equal(parseBatchRequest('quiero tacos y una hamburguesa'),null);
 assert.equal(parseBatchRequest('dos tacos y una hamburguesa sin cebolla'),null);
 assert.equal(parseKitchenPreference('Sin cebolla porfa'),'sin cebolla');
 assert.equal(parseKitchenPreference('soy alérgico a la cebolla'),null);
 assert.equal(foodCommand(m('dos tacos y una hamburguesa'),'catalog').kind,'batch_propose');
 assert.ok(foodButtonId.test('food.batch_'+'a'.repeat(24)));
});
test('resolver rejects ambiguity, insufficient stock and mixed stores',async()=>{
 const items=parseBatchRequest('dos tacos y una hamburguesa');
 const port=(second)=>({search:async q=>q==='tacos'?[tacos]:second});
 assert.equal((await resolveBatch(port([burger]),items)).length,2);
 assert.equal(await resolveBatch(port([burger,{...burger,variantId:'other'}]),items),null);
 assert.equal(await resolveBatch(port([{...burger,stock:0}]),items),null);
 assert.equal(await resolveBatch(port([{...burger,storeId:'other'}]),items),null);
});
test('batch proposal writes no cart until single-use button; failed revalidation leaves all lines unchanged',async()=>{
 let saved={choices:[],lines:[],choices_active:true,cart_active:true},proposal=null,consumed=false,stock=10;
 const db={query:async(sql,args)=>{
  if(sql.startsWith('SELECT choices,lines'))return {rows:[saved]};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.food_drafts')){saved={...saved,choices:JSON.parse(args[1]),lines:JSON.parse(args[2])};return {rowCount:1};}
  if(sql.startsWith('UPDATE tala_whatsapp_v2.ai_cart_proposals'))return {rowCount:0};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.batch_proposals')){proposal=JSON.parse(args[3]);consumed=false;return {rowCount:1};}
  if(sql.startsWith('SELECT items FROM'))return {rows:consumed?[]:[{items:proposal}]};
  if(sql.startsWith('UPDATE tala_whatsapp_v2.batch_proposals')){consumed=true;return {rowCount:1};}
  if(sql.startsWith('DELETE FROM tala_whatsapp_v2.delivery_drafts'))return {rowCount:1};
  throw Error('unexpected SQL '+sql);
 }};
 const port={search:async q=>q==='tacos'?[tacos]:[burger],read:async ref=>ref.variantId==='a'?tacos:{...burger,stock}};
 const run=msg=>handleFoodCommand(db,'sender',msg,'catalog',port,undefined,undefined,undefined,undefined,true);
 const p=await run(m('dos tacos y una hamburguesa'));assert.equal(p.type,'buttons');assert.deepEqual(saved.lines,[]);
 stock=0;const failed=await run(m(p.buttons[0].id,'button'));assert.match(failed.body,/No agregué ningún producto/);assert.deepEqual(saved.lines,[]);assert.equal(consumed,false);
 stock=10;const ok=await run(m(p.buttons[0].id,'button'));assert.match(ok.body,/Agregué toda/);assert.deepEqual(saved.lines.map(x=>x.quantity),[2,1]);assert.equal(consumed,true);
 const duplicate=await run(m(p.buttons[0].id,'button'));assert.match(duplicate.body,/No agregué nada/);assert.deepEqual(saved.lines.map(x=>x.quantity),[2,1]);
 const note=await run(m('sin cebolla'));assert.match(note.body,/A cuál|cuál/);assert.ok(saved.lines.every(x=>!x.note));
});
