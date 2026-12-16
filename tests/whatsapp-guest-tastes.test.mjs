import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTasteAction,validTastes} from '../src/modules/whatsapp/guest-tastes.ts';
import {handleFoodCommand} from '../src/modules/whatsapp/food-catalog.ts';
test('only explicit limited food preferences are saved',()=>{
 assert.equal(parseTasteAction('Me gustan los tacos'),null);
 assert.equal(parseTasteAction('Recuerda que soy alérgico a los tacos'),null);
 assert.deepEqual(parseTasteAction('Recuerda que me gustan los tacos'),{kind:'remember',taste:'tacos'});
 assert.deepEqual(parseTasteAction('Olvida mis gustos'),{kind:'forget'});
 assert.deepEqual(validTastes(['tacos','tacos','private name','pizza','sushi','tortas']),['tacos','pizza','sushi']);
});
test('remember, show, recommend and forget remain scoped to sender, with no cart writes on preferences',async()=>{
 let preferences=[],writes=0;
 const db={query:async(sql,args)=>{
  assert.equal(args[0],'sender');
  if(sql.startsWith('SELECT choices,lines'))return {rows:[]};
  if(sql.startsWith('SELECT tastes'))return {rows:[{tastes:preferences}]};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.guest_tastes')){preferences=JSON.parse(args[1]);return {rowCount:1};}
  if(sql.startsWith('DELETE FROM tala_whatsapp_v2.guest_tastes')){preferences=[];return {rowCount:1};}
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.food_drafts')){writes++;assert.deepEqual(JSON.parse(args[2]),[]);return {rowCount:1};}
  throw Error('unexpected query '+sql);
 }};
 const port={search:async q=>q==='tacos'?[{name:'Tacos DEMO',priceMinor:'6500',variantId:'a',storeId:'s',branchId:'b',storeName:'DEMO',branchName:'DEMO',label:'Orden',stock:10,tracked:true,version:1}]:[]};
 const run=text=>handleFoodCommand(db,'sender',{text,sender:'5212345678901',providerId:'wamid.test',timestamp:'1796660000'},'catalog',port,undefined,undefined,undefined,undefined,true);
 assert.match((await run('Recuerda que me gustan los tacos')).body,/Recordaré/);
 assert.match((await run('Qué gustos recuerdas')).body,/tacos/);assert.equal(writes,0);
 assert.match((await run('Recomiéndame algo de mis gustos')).body,/Tacos DEMO/);assert.equal(writes,1);
 assert.match((await run('Olvida mis gustos')).body,/olvidé/);assert.deepEqual(preferences,[]);
 assert.match((await run('Qué gustos recuerdas')).body,/no tengo gustos/);
});
