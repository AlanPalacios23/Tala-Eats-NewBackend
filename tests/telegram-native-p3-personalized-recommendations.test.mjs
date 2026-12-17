import test from 'node:test';
import assert from 'node:assert/strict';
import {personalizedTasteIntent,personalizedTasteSearch} from '../src/modules/telegram/native-personalized-recommendations.mjs';
import {nativeTasteIntent} from '../src/modules/telegram/native-taste-preference.mjs';
import {nativeDiscoveryIntent} from '../src/modules/telegram/native-discovery-intent.mjs';
import {makeNativeDiscoveryContext,tableContextScope,NATIVE_CONTEXT_TTL} from '../src/modules/telegram/native-discovery-context.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const b={...a,variantId:'00000000-0000-4000-8000-000000000004',name:'Pizza',priceMinor:'8000'};
const visit={storeId:a.storeId,branchId:a.branchId,sessionId:'00000000-0000-4000-8000-000000000005'};
const onboarding={version:POLICY_VERSION,acceptedAt:1,role:'customer'};
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
const update=text=>({update_id:1,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false}}});
const foodEntry=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
const user=()=>({role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]},nativeTastePreference:{query:'tacos',expires:Date.now()+60000}});
test('P3.4 strict personalized grammar, scoped budget reuse and explicit category precedence',()=>{
 const now=100000,c=makeNativeDiscoveryContext({query:'pizza',quantity:3,budgetMinor:40000},'pickup',now);
 const cases=[
 ['Recomiéndame según mis gustos para dos personas con 300 pesos','tacos',2,30000],
 ['Recomiéndame según mis gustos con ese presupuesto','tacos',3,40000],
 ['Recomiéndame según mis gustos pero prefiero pizza para dos personas hasta 250 pesos','pizza',2,25000]];
 for(const [raw,query,quantity,budgetMinor] of cases){
  const i=nativeTasteIntent(raw),p=personalizedTasteSearch(i,{query:'tacos'},c,'pickup',true,now);
  assert.deepEqual(nativeDiscoveryIntent(p.raw),{query,quantity,budgetMinor,p1:true});
 }
 const reuse=nativeTasteIntent('Recomiéndame según mis gustos con ese presupuesto');
 for(const [scope,enabled,at] of [['delivery',true,now],['pickup',false,now],['pickup',true,now+NATIVE_CONTEXT_TTL]])assert.match(personalizedTasteSearch(reuse,{query:'tacos'},c,scope,enabled,at).reply.text,/No tengo un presupuesto vigente/);
 assert.match(personalizedTasteSearch(reuse,{query:'tacos'},{...c,budgetMinor:30001},'pickup',true,now).reply.text,/pesos enteros/);
 for(const raw of ['Recomiéndame según mis gustos con 300 pesos y paga','Recomiéndame según mis gustos pero prefiero pizza @usuario','Recomiéndame según mis gustos pero prefiero pizza sin cebolla'])assert.equal(personalizedTasteIntent(raw),null);
});
test('P3.4 native Food personalized recommendations reuse only requested budget, do not renew or overwrite taste',async()=>{
 const s=user(),calls=[],entry=foodEntry(async(u,work)=>work('internal'));
 const port={discover:async()=>[],search:async q=>{calls.push(q);return [q==='pizza'?b:a];},present:async()=>({description:'Verificada'})};
 const expiry=s.nativeTastePreference.expires;
 const r=await entry.handle(update('Recomiéndame según mis gustos para dos personas con 300 pesos'),port,s,async()=>{throw Error('unexpected provider');});
 assert.match(r.text,/Según tu preferencia guardada por tacos/);assert.match(r.text,/Presupuesto: \$300\.00/);assert.equal(r.menuCards.length,1);
 const p=await entry.handle(update('Recomiéndame según mis gustos pero prefiero pizza con ese presupuesto'),port,s);
 assert.match(p.text,/solicitud actual de pizza/);assert.match(p.text,/Presupuesto: \$300\.00/);assert.equal(s.nativeFoodBasket.discoveryContext.quantity,2);
 assert.deepEqual(calls,['tacos','pizza']);assert.deepEqual(s.nativeTastePreference,{query:'tacos',expires:expiry});assert.deepEqual(s.nativeFoodBasket.catalogCart,[]);
});
test('P3.4 opt-out and expired taste never trigger a personalized lookup; explicit food remains available',async()=>{
 const s=user(),calls=[],entry=foodEntry(async(u,work)=>work('internal'));
 const port={discover:async()=>[],search:async q=>{calls.push(q);return [b];},present:async()=>({description:'Verificada'})};
 s.nativeMemoryDisabled=true;
 const denied=await entry.handle(update('Recomiéndame según mis gustos para dos personas con 300 pesos'),port,s);
 assert.match(denied.text,/no tienes una preferencia guardada/i);assert.deepEqual(calls,[]);
 const explicit=await entry.handle(update('Recomiéndame según mis gustos pero prefiero pizza para dos personas con 300 pesos'),port,s);
 assert.match(explicit.text,/solicitud actual de pizza/);assert.deepEqual(calls,['pizza']);assert.equal(s.nativeFoodBasket.discoveryContext,undefined);
 delete s.nativeMemoryDisabled;s.nativeTastePreference={query:'tacos',expires:1};
 await entry.handle(update('Recomiéndame según mis gustos para dos personas con 300 pesos'),port,s);
 assert.deepEqual(calls,['pizza']);
});
test('P3.4 table personalization uses only active visit context and current restaurant',async()=>{
 const s={role:'customer',onboarding,nativeTastePreference:{query:'tacos',expires:Date.now()+60000},nativeTableContext:makeNativeDiscoveryContext({query:'pizza',quantity:2,budgetMinor:30000},tableContextScope(visit.sessionId))},calls=[];
 const port={visit,page:async q=>{calls.push(q);return {restaurant:{storeName:a.storeName},table:'Mesa 8',offers:[q==='pizza'?b:a],nextOffset:null};},read:async ref=>ref.variantId===b.variantId?b:a,present:async()=>({description:'Verificada'}),assertVisit:async()=>{}};
 assert.ok(nativeMenuIntent('Recomiéndame según mis gustos con ese presupuesto').taste);
 const r=await nativeMenuReply('Recomiéndame según mis gustos con ese presupuesto',s,port,null);
 assert.match(r.text,/Según tu preferencia guardada por tacos/);assert.match(r.text,/Presupuesto: \$300\.00/);
 const other=await nativeMenuReply('Recomiéndame según mis gustos con ese presupuesto',s,{...port,visit:{...visit,sessionId:b.variantId}},null);
 assert.match(other.text,/No tengo un presupuesto vigente/);assert.deepEqual(calls,['tacos']);
 await assert.rejects(nativeMenuReply('Recomiéndame según mis gustos con ese presupuesto',s,{...port,assertVisit:async()=>{throw Error('VISIT_DENIED');}},null),/VISIT_DENIED/);
 assert.equal(s.nativeTastePreference.query,'tacos');
});
