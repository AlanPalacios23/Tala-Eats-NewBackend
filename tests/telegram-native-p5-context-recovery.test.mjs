import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeRecoveryIntent,nativeRecoveryReply} from '../src/modules/telegram/native-context-recovery.mjs';
import {makeNativeDiscoveryContext,tableContextScope} from '../src/modules/telegram/native-discovery-context.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
const onboarding={version:POLICY_VERSION,acceptedAt:1,role:'customer'};
const forbidden=async()=>{throw Error('UNEXPECTED_ACTION');};
const ctx=(scope,now=Date.now(),query='tacos')=>makeNativeDiscoveryContext({query,quantity:2,budgetMinor:30000},scope,now);
test('P5.3 exact recovery phrases do not consume mixed purchase or confirmation clauses',()=>{
 for(const raw of ['¿En qué nos quedamos?','Retomemos la búsqueda','Recuérdame mi búsqueda'])assert.equal(nativeRecoveryIntent(raw),'resume');
 for(const raw of ['No entendí','¿Cómo sigo?','Me perdí'])assert.equal(nativeRecoveryIntent(raw),'clarify');
 for(const raw of ['No entendí y paga','Retomemos la búsqueda @usuario','Confirma mi pedido','No entendí https://example.test'])assert.equal(nativeRecoveryIntent(raw),null);
});
test('P5.3 recovery preserves valid constraints but never exposes expired or foreign context',()=>{
 const now=100000,prior=ctx('pickup',now),before=structuredClone(prior);
 const r=nativeRecoveryReply('resume',prior,'pickup',{now});
 assert.match(r.text,/tacos para 2 unidad\(es\)/);assert.match(r.text,/\$300\.00 MXN/);assert.match(r.text,/Vuelve a buscar/);
 assert.deepEqual(prior,before);
 for(const [scope,options] of [['delivery',{now}],['pickup',{now:prior.expires}],['pickup',{now,enabled:false}]]){
  const x=nativeRecoveryReply('clarify',prior,scope,options);assert.match(x.text,/No tengo una búsqueda vigente/);assert.doesNotMatch(x.text,/tacos|300\.00/);
 }
 const unfinished=nativeRecoveryReply('resume',ctx('pickup',now,''),'pickup',{now});
 assert.match(unfinished.text,/Dime qué platillo/);assert.doesNotMatch(unfinished.text,/Vuelve a buscar/);
 assert.match(nativeRecoveryReply('resume',prior,'delivery',{now,deliveryAvailable:false}).text,/todavía no está habilitado/);
});
test('P5.3 authenticated Food recovery does not renew context, search, change cart or call model',async()=>{
 const s={role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[],discoveryContext:ctx('pickup')}},before=structuredClone(s);
 const make=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
 const update=text=>({update_id:1,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false}}});
 const port={discover:forbidden,search:forbidden,read:forbidden,preview:forbidden};
 const entry=make(async(u,work)=>work('internal'));
 const r=await entry.handle(update('¿En qué nos quedamos?'),port,s,forbidden);
 assert.match(r.text,/\$300\.00/);assert.deepEqual(s,before);
 s.nativeMemoryDisabled=true;
 assert.doesNotMatch((await entry.handle(update('No entendí'),port,s,forbidden)).text,/tacos|300\.00/);
 const denied=await make(async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');}).handle(update('No entendí'),port,s,forbidden);
 assert.match(denied.text,/vincula tu cuenta/);assert.doesNotMatch(denied.text,/300\.00/);
});
test('P5.3 table recovery checks active visit, preserves scope and denies cross-table context',async()=>{
 const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',now=Date.now();
 const s={nativeTableContext:ctx(tableContextScope(id),now)},before=structuredClone(s);
 let checks=0;
 const port={visit:{sessionId:id},assertVisit:async()=>{checks++;},page:forbidden,read:forbidden};
 assert.deepEqual(nativeMenuIntent('No entendí'),{recovery:true});
 const r=await nativeMenuReply('No entendí',s,port,forbidden,now);
 assert.match(r.text,/\$300\.00/);assert.deepEqual(s,before);
 const x=await nativeMenuReply('No entendí',s,{...port,visit:{sessionId:other}},forbidden,now);
 assert.match(x.text,/No tengo una búsqueda vigente/);assert.doesNotMatch(x.text,/300\.00/);
 assert.equal(checks,2);assert.deepEqual(s,before);
 await assert.rejects(nativeMenuReply('No entendí',s,{...port,assertVisit:async()=>{throw Error('VISIT_DENIED');}},forbidden,now),/VISIT_DENIED/);
});
