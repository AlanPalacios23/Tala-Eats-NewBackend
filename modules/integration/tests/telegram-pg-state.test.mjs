import test from 'node:test';
import assert from 'node:assert/strict';
import {randomInt} from 'node:crypto';
import {openTelegramPostgresState} from '../adapters/telegram-pg-state.mjs';
const url=process.env.INTEGRATION_CI_URL;
test('Telegram PostgreSQL private state: restart, duplicate prevention, isolation and single writer',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-test-token',allowed:new Set(['123456789','987654321'])};
 await assert.rejects(openTelegramPostgresState({...env,TALA_TELEGRAM_STATE_APPROVAL:''},cfg),/LAB_ONLY/);
 let state=await openTelegramPostgresState(env,cfg);
 try{
  await assert.rejects(openTelegramPostgresState(env,cfg),/STATE_BUSY/);
  const s={role:'customer',food:{food:'tacos',without:'cebolla'},rawText:'not persisted'};
  assert.equal(await state.commit(123456789,1,s),true);
  assert.equal(await state.commit(123456789,1,{}),false);
  assert.equal(state.get(123456789).food.without,'cebolla');
  assert.deepEqual(state.get(987654321),{});
  assert.throws(()=>state.get(99),/UNAUTHORIZED/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.seen(123456789,1),true);
  assert.equal(state.get(123456789).food.food,'tacos');
  assert.equal(state.get(123456789).rawText,undefined);
 }finally{await state.close();}
});

import pg from 'pg';
import {POLICY_MANIFEST} from '../../../src/modules/telegram/onboarding.mjs';
test('Telegram PostgreSQL: explicit consent audit is atomic, versioned, append-only and restart safe',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 let now=Date.now();const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-audit-token',allowed:new Set(['123456789','987654321']),clock:()=>now};
 const pool=new pg.Pool({connectionString:url,max:1});
 let state=await openTelegramPostgresState(env,cfg);
 const records=async()=> (await pool.query('SELECT kind,policy_version,terms_hash,privacy_hash,subject_hash,state_revision FROM tala_integration_v2.telegram_demo_consent_events WHERE bot_id=$1::bigint ORDER BY state_revision',[cfg.botId])).rows;
 try{
  const consent={version:POLICY_MANIFEST.version,acceptedAt:now};
  assert.equal(await state.commit(123456789,1,{onboarding:consent}),true);
  assert.equal(await state.commit(123456789,1,{onboarding:consent}),false);
  await state.commit(123456789,2,{onboarding:{...consent,role:'customer'}});
  const first=await records();assert.equal(first.length,1);
  assert.equal(first[0].kind,'accepted');assert.equal(first[0].terms_hash,POLICY_MANIFEST.termsHash);assert.equal(first[0].privacy_hash,POLICY_MANIFEST.privacyHash);
  assert.match(first[0].subject_hash,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(first),/synthetic-audit-token|123456789/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(123456789).onboarding.role,'customer');
  assert.equal((await records()).length,1);
  await state.commit(123456789,3,{}, {withdrawal:true});
  assert.deepEqual((await records()).map(x=>x.kind),['accepted','withdrawn']);
  assert.equal(state.get(123456789).onboarding,undefined);
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.telegram_demo_consent_events WHERE bot_id=$1::bigint',[cfg.botId]),/IMMUTABLE/);
  now+=1000;
  await state.commit(987654321,4,{onboarding:{version:POLICY_MANIFEST.version,acceptedAt:now}});
  now+=8*86400000;
  await state.commit(123456789,5,{});
  assert.deepEqual((await records()).map(x=>x.kind),['accepted','withdrawn','accepted']);
  assert.deepEqual(state.get(987654321),{});
 }finally{await Promise.all([state.close(),pool.end()]);}
});

test('Telegram PostgreSQL lease loss fences the old worker and a new worker recovers durable state',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-lease-recovery-token',allowed:new Set(['123456789'])};
 const pool=new pg.Pool({connectionString:url,max:1});
 let lostCount=0,notifyLost;
 const lost=new Promise(resolve=>{notifyLost=resolve;});
 let state,replacement,timer;
 try{
  state=await openTelegramPostgresState(env,{...cfg,onLost:()=>{lostCount++;notifyLost();}});
  await state.commit(123456789,1,{food:{food:'tacos',without:'cebolla'}});
  const key='telegram-state:'+cfg.botId;
  const lock=(await pool.query("SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted AND objsubid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND ((classid::bigint << 32) | objid::bigint)=hashtextextended($1,9201)",[key])).rows;
  assert.equal(lock.length,1);
  assert.equal((await pool.query('SELECT pg_terminate_backend($1) AS ok',[lock[0].pid])).rows[0].ok,true);
  await Promise.race([lost,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('LEASE_LOSS_CALLBACK_TIMEOUT')),5000);})]);
  assert.equal(lostCount,1);
  assert.throws(()=>state.get(123456789),/STATE_LOST/);
  await assert.rejects(state.commit(123456789,2,{}),/STATE_LOST/);
  await state.close();
  replacement=await openTelegramPostgresState(env,{...cfg,onLost:()=>{lostCount++;}});
  assert.equal(replacement.seen(123456789,1),true);
  assert.equal(replacement.get(123456789).food.without,'cebolla');
  assert.equal(await replacement.commit(123456789,1,{}),false);
  assert.equal(await replacement.commit(123456789,2,{}),true);
  await replacement.close();replacement=undefined;
  assert.equal(lostCount,1,'intentional close must not raise a fatal lease-loss alert');
 }finally{clearTimeout(timer);await Promise.allSettled([state?.close(),replacement?.close(),pool.end()]);}
});


import {nativeMemoryReply} from '../../../src/modules/telegram/native-memory-privacy.mjs';
import {makeNativeDiscoveryContext,tableContextScope} from '../../../src/modules/telegram/native-discovery-context.mjs';
import {nativeTasteIntent,nativeTastePlan} from '../../../src/modules/telegram/native-taste-preference.mjs';
import {nativeFoodDiscoveryReply} from '../../../src/modules/telegram/native-food-discovery.mjs';
test('P2.5 PostgreSQL native memory lifecycle: restart, separate customers, opt-out, replay and withdrawal',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-memory-fixture',allowed:new Set(['123456789','987654321'])};
 const first=123456789,second=987654321;
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const cart=[{...a,quantity:2}],calls=[];
 const port={search:async q=>{calls.push(q);return [a];},present:async()=>({description:'Verificada'})};
 const pool=new pg.Pool({connectionString:url,max:1});
 let state=await openTelegramPostgresState(env,cfg);
 const snapshot=async()=> (await pool.query('SELECT records FROM tala_integration_v2.telegram_pilot_state WHERE bot_id=$1::bigint',[cfg.botId])).rows[0].records;
 try{
  const s={role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}};
  s.nativeTastePreference=nativeTastePlan(nativeTasteIntent('Recuerda que me gustan los tacos'),null).update;
  await nativeFoodDiscoveryReply('Ando con antojo de tacos para dos personas con 300 pesos',s.nativeFoodBasket,port,'pickup');
  s.nativeFoodBasket.discoveryContext.rawMessage='PRIVATE_P2_SENTINEL';
  assert.equal(await state.commit(first,1,s),true);
  const other={role:'customer',onboarding,nativeTastePreference:nativeTastePlan(nativeTasteIntent('Guarda mi preferencia por pizza'),null).update,nativeTableContext:makeNativeDiscoveryContext({query:'pizza',quantity:3,budgetMinor:50000},tableContextScope(a.variantId))};
  await state.commit(second,2,other);
  assert.throws(()=>state.get(99),/UNAUTHORIZED/);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  const restored=state.get(first);
  assert.equal(restored.nativeTastePreference.query,'tacos');
  assert.equal(restored.nativeFoodBasket.discoveryContext.budgetMinor,30000);
  assert.deepEqual(restored.nativeFoodBasket.catalogCart,cart);
  assert.equal(restored.nativeFoodBasket.catalogChoices,undefined);
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
  assert.equal(state.get(second).nativeTableContext.budgetMinor,50000);
  assert.doesNotMatch(JSON.stringify(await snapshot()),/PRIVATE_P2_SENTINEL/);
  const changed=await nativeFoodDiscoveryReply('Mejor para tres personas con 400 pesos',restored.nativeFoodBasket,port,'pickup');
  assert.match(changed.text,/Presupuesto: \$400\.00/);
  assert.deepEqual(calls,['tacos','tacos']);
  nativeMemoryReply('disable',restored,'pickup');
  await state.commit(first,3,restored);
  assert.equal(await state.commit(first,1,s),false);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  const disabled=state.get(first);
  assert.equal(disabled.nativeMemoryDisabled,true);
  assert.equal(disabled.nativeTastePreference,undefined);
  assert.equal(disabled.nativeFoodBasket.discoveryContext,undefined);
  assert.deepEqual(disabled.nativeFoodBasket.catalogCart,cart);
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
  const durable=Object.values(await snapshot()).find(x=>x.session.nativeMemoryDisabled===true).session;
  assert.equal(durable.nativeTastePreference,undefined);
  assert.equal(durable.nativeFoodBasket.discoveryContext,undefined);
  assert.deepEqual(durable.nativeFoodBasket.catalogCart,cart);
  const reply=await nativeFoodDiscoveryReply('Y de pizza',disabled.nativeFoodBasket,port,'pickup',undefined,false);
  assert.match(reply.text,/Ya no tengo vigente/);
  nativeMemoryReply('enable',disabled,'pickup');await state.commit(first,4,disabled);
  assert.equal(state.get(first).nativeTastePreference,undefined);
  await state.commit(first,5,{}, {withdrawal:true});
  assert.deepEqual(state.get(first),{});
  assert.equal(state.get(second).nativeTastePreference.query,'pizza');
 }finally{await Promise.allSettled([state.close(),pool.end()]);}
});
test('P2.5 PostgreSQL state drops expired or wrong-service optional context on commit and restore',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-expiry-fixture',allowed:new Set(['123456789'])};
 let state=await openTelegramPostgresState(env,cfg);
 try{
  const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
  const s={role:'customer',onboarding,nativeFoodMode:'delivery',nativeTastePreference:{query:'tacos',expires:1},nativeFoodBasket:{catalogCart:[],discoveryContext:makeNativeDiscoveryContext({query:'tacos',quantity:2,budgetMinor:30000},'pickup')}};
  await state.commit(123456789,1,s);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(123456789).nativeTastePreference,undefined);
  assert.equal(state.get(123456789).nativeFoodBasket.discoveryContext,undefined);
  assert.equal(state.get(123456789).nativeFoodMode,'delivery');
  assert.deepEqual(state.get(123456789).nativeFoodBasket.catalogCart,[]);
 }finally{await state.close();}
});


import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../../../src/modules/telegram/native-food-entry.mjs';
import {quoteOrder} from '../../../src/modules/orders/pricing.ts';
test('P3.5 PostgreSQL native Food recommendation journey: current offers, combinations, coupon consultation, preference and restart',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-recommendation-fixture',allowed:new Set(['17','18'])};
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const b={...a,variantId:'00000000-0000-4000-8000-000000000004',name:'Pizza',priceMinor:'8000'};
 const cart=[{...a,quantity:2}],offers=[a,b],calls={search:[],preview:0,coupon:0,model:0};
 const find=ref=>offers.find(o=>o.storeId===ref.storeId&&o.branchId===ref.branchId&&o.variantId===ref.variantId);
 const price=lines=>quoteOrder({fulfillment:'pickup',lines,deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 const port={discover:async()=>[],search:async q=>{calls.search.push(q);return q==='tacos'?[a]:q==='pizza'?[b]:[];},read:async ref=>find(ref),present:async()=>({description:'Ficha LAB'}),
  modifierPreview:{describe:async ref=>{const o=find(ref);return {previewOnly:true,commercialReady:false,stockReserved:false,cartChanged:false,paymentConfirmed:false,version:o.version,baseUnitMinor:o.priceMinor,groups:[]};}},
  preview:async input=>{
   calls.preview++;
   const lines=input.lines.map(l=>{const o=find({...input,variantId:l.variantId});return {variantId:l.variantId,expectedVersion:o.version,unitMinor:o.priceMinor,quantity:l.quantity,name:o.name+' — '+o.label};});
   const q=price(lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity})));
   return {source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:input.storeId,branchId:input.branchId,lines,quote:Object.fromEntries(['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'].map(k=>[k,String(q[k])]))};
  },
  couponPreview:async(input,code)=>{
   calls.coupon++;assert.equal(code,'AHORRO10');
   const q=price(input.lines.map(l=>({unitMinor:BigInt(find({...input,variantId:l.variantId}).priceMinor),quantity:l.quantity}))),discount=(q.itemsMinor*1000n+5000n)/10000n;
   return {code,percentBps:1000,expiresOn:'2099-12-31',remainingUsesIllustrative:2,currency:'MXN',basePolicy:q.policyVersion,financing:'platform_funded_original_fee_base',previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false,redeemed:false,published:false,usageReserved:false,additionalPlatformFundingMinor:'0',itemsMinor:String(q.itemsMinor),serviceFeeMinor:String(q.serviceFeeMinor),deliveryFeeMinor:'0',tipMinor:'0',originalTotalMinor:String(q.totalMinor),discountMinor:String(discount),discountedItemsMinor:String(q.itemsMinor-discount),illustrativeTotalMinor:String(q.totalMinor-discount),illustrativeMerchantPayableMinor:String(q.merchantPayableMinor),illustrativePlatformNetMinor:String(q.platformGrossMinor-discount)};
  }};
 const entry=createNativeFoodEntry({env,allowed:cfg.allowed,registration:{withCustomer:async(u,work)=>work('internal')}});
 const assistant=async()=>{calls.model++;throw Error('P3_UNEXPECTED_PROVIDER');};
 let state=await openTelegramPostgresState(env,cfg);
 const turn=async(id,n,text)=>{
  const s=state.get(id),u={update_id:n,message:{text,chat:{type:'private',id},from:{id,is_bot:false}}};
  const reply=await entry.handle(u,port,s,assistant);
  assert.ok(reply?.text);assert.equal(await state.commit(id,n,s),true);
  assert.deepEqual(state.get(id).nativeFoodBasket.catalogCart,id===17?cart:[]);
  return reply;
 };
 try{
  await state.commit(17,1,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}});
  await state.commit(18,2,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}});
  await turn(17,3,'Recuerda que me gustan los tacos');
  await turn(18,4,'Recuerda que me gusta la pizza');
  const economic=await turn(17,5,'Compara opciones económicas para dos personas con 250 pesos');
  assert.equal(economic.menuCards.length,2);assert.match(economic.menuCards[0].caption,/Pizza/);
  const combination=await turn(17,6,'Combinaciones para dos personas con 200 pesos');
  assert.match(combination.text,/Combinación 1:/);assert.match(combination.text,/\$192\.60/);
  assert.equal(state.get(17).nativeFoodBasket.catalogChoices,undefined);assert.ok(calls.preview>0);
  const coupon=await turn(17,7,'Consulta cupón AHORRO10');
  assert.match(coupon.text,/Total estimado con cupón: \$194\.00/);
  assert.equal(state.get(17).nativeFoodBasket.couponCode,undefined);assert.equal(calls.coupon,1);
  const personal=await turn(17,8,'Recomiéndame según mis gustos para dos personas con 300 pesos');
  assert.match(personal.text,/preferencia guardada por tacos/);assert.equal(personal.menuCards.length,1);
  const before=state.get(17).nativeTastePreference;
  const override=await turn(17,9,'Recomiéndame según mis gustos pero prefiero pizza con ese presupuesto');
  assert.match(override.text,/solicitud actual de pizza/);assert.match(override.text,/Presupuesto: \$300\.00/);
  assert.deepEqual(state.get(17).nativeTastePreference,before);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.deepEqual(state.get(17).nativeTastePreference,before);
  assert.equal(state.get(17).nativeFoodBasket.discoveryContext.query,'pizza');
  assert.equal(state.get(17).nativeFoodBasket.catalogChoices,undefined);
  assert.equal(state.get(18).nativeTastePreference.query,'pizza');assert.equal(state.get(18).nativeFoodBasket.discoveryContext,undefined);
  const other=await turn(18,10,'Recomiéndame según mis gustos con ese presupuesto');
  assert.match(other.text,/No tengo un presupuesto vigente/);
  const stale=state.get(17);
  await turn(17,11,'Desactiva mi memoria');
  assert.equal(await state.commit(17,9,stale),false);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(17).nativeMemoryDisabled,true);assert.equal(state.get(17).nativeTastePreference,undefined);
  assert.equal(state.get(17).nativeFoodBasket.discoveryContext,undefined);
  const noTaste=await turn(17,12,'Recomiéndame según mis gustos para dos personas con 300 pesos');
  assert.match(noTaste.text,/no tienes una preferencia guardada/i);
  assert.equal(state.get(18).nativeTastePreference.query,'pizza');
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);assert.equal(state.get(17).nativeFoodBasket.couponCode,undefined);assert.equal(calls.model,0);
 }finally{await state.close();}
});


import {createHash} from 'node:crypto';
test('P4.5 PostgreSQL native directory to visual menu to chat selection, restart and isolation',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-visual-acceptance-fixture',allowed:new Set(['17','18'])};
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const b={...a,storeId:'00000000-0000-4000-8000-000000000004',branchId:'00000000-0000-4000-8000-000000000005',variantId:'00000000-0000-4000-8000-000000000006',name:'Pizza',storeName:'Otro LAB'};
 const row=o=>({key:createHash('sha256').update(JSON.stringify([o.storeId,o.branchId])).digest('hex').slice(0,24),name:o.storeName,branch:o.branchName,pickup:true,delivery:true});
 const rows=[row(a),row(b)],photo='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
 let approved=true,active=true,proofs=0;
 const find=r=>[a,b].find(o=>o.storeId===r.storeId&&o.branchId===r.branchId&&o.variantId===r.variantId);
 const port={discover:async()=>[],search:async()=>[a,b],directoryPage:async()=>({restaurants:rows,sponsored:approved?[rows[0]]:[],nextOffset:null}),menu:async k=>{const i=rows.findIndex(x=>x.key===k);return i<0?null:{restaurant:rows[i],offers:[i===0?a:b],nextOffset:null};},read:async r=>find(r),present:async()=>({photo,description:'Ficha LAB'}),modifierPreview:{describe:async r=>({previewOnly:true,version:find(r).version,baseUnitMinor:find(r).priceMinor,groups:[]})}};
 const entry=createNativeFoodEntry({env,allowed:cfg.allowed,registration:{withCustomer:async(u,work)=>{proofs++;if(!active)throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');return work('internal');}}});
 let state=await openTelegramPostgresState(env,cfg);
 const turn=async(id,n,text)=>{
  const s=state.get(id),reply=await entry.handle({update_id:n,message:{text,chat:{type:'private',id},from:{id,is_bot:false}}},port,s);
  assert.ok(reply?.text);assert.equal(await state.commit(id,n,s),true);return reply;
 };
 try{
  await state.commit(17,1,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}});
  await state.commit(18,2,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...b,quantity:1}]}});
  const directory=await turn(17,3,'Ver restaurantes para recoger');
  assert.match(directory.menuCards[0].caption,/Patrocinado · Restaurante LAB/);
  const before=structuredClone(state.get(17)),other=structuredClone(state.get(18));
  const grid=await entry.browseVerified(17,state.get(17),port,{action:'directory'});
  assert.equal(grid.sponsored[0].key,rows[0].key);assert.equal(grid.sponsored[0].photo,photo);
  const visual=await entry.browseVerified(17,state.get(17),port,{action:'menu',restaurantKey:rows[0].key});
  assert.equal(visual.offers[0].priceMinor,'10000');assert.equal(visual.readOnly,true);
  assert.deepEqual(state.get(17),before);assert.deepEqual(state.get(18),other);
  await assert.rejects(entry.browseVerified(17,state.get(17),port,{action:'add'}),/INVALID_REQUEST/);
  const chat=await turn(17,4,'Ver menú de Restaurante LAB sucursal Centro');
  assert.equal(chat.menuCards.length,1);assert.equal(chat.menuCards[0].photo,photo);
  assert.equal(state.get(17).nativeFoodBasket.catalogChoices.offers[0].variantId,a.variantId);
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,[]);
  const added=await turn(17,5,'Agrega 2 opción 1');
  assert.match(added.text,/Agregué 2/);
  const cart=[{...a,quantity:2}];assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  approved=false;
  const revoked=await entry.browseVerified(17,state.get(17),port,{action:'directory'});
  assert.deepEqual(revoked.sponsored,[]);assert.equal(revoked.restaurants.length,2);
  const foreign=await turn(17,6,'Ver menú de Otro LAB sucursal Centro');
  assert.match(foreign.text,/otra sucursal/);assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  active=false;await assert.rejects(entry.browseVerified(17,state.get(17),port,{action:'directory'}),/TELEGRAM_NATIVE_ACCOUNT_REQUIRED/);active=true;
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);assert.deepEqual(state.get(18),other);
  assert.equal(state.get(17).nativeFoodBasket.catalogChoices,undefined);
  assert.doesNotMatch(JSON.stringify(state.get(17)),/base64|Patrocinado/);
  assert.equal(await state.commit(17,5,before),false);
  assert.ok(proofs>=8);
 }finally{await state.close();}
});


test('P5.5 PostgreSQL dialogue recovery, restart, privacy and cart isolation',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-dialogue-acceptance-fixture',allowed:new Set(['17','18'])};
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const cart=[{...a,quantity:1}];
 let reads=0,active=true;
 const entry=createNativeFoodEntry({env,allowed:cfg.allowed,registration:{withCustomer:async(u,work)=>{if(!active)throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');return work('internal');}}});
 const port={discover:async()=>[],search:async()=>{reads++;return [a];},read:async()=>a,present:async()=>({description:'Ficha LAB'})};
 let state=await openTelegramPostgresState(env,cfg);
 const turn=async(id,n,text)=>{
  const s=state.get(id),r=await entry.handle({update_id:n,message:{text,chat:{type:'private',id},from:{id,is_bot:false}}},port,s);
  assert.ok(r?.text);assert.equal(await state.commit(id,n,s),true);return r;
 };
 try{
  await state.commit(17,1,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}});
  await state.commit(18,2,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}});
  assert.match((await turn(17,3,'Hola')).text,/¡Hola!/);
  const found=await turn(17,4,'Ando con antojo de tacos para dos personas con 300 pesos');
  assert.equal(found.menuCards.length,1);assert.equal(reads,1);
  const ctx=structuredClone(state.get(17).nativeFoodBasket.discoveryContext);
  assert.match((await turn(17,5,'No entendí')).text,/\$300\.00/);
  assert.match((await turn(17,6,'Gracias')).text,/Con gusto/);
  assert.deepEqual(state.get(17).nativeFoodBasket.discoveryContext,ctx);assert.equal(reads,1);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.deepEqual(state.get(17).nativeFoodBasket.discoveryContext,ctx);
  const resumed=await turn(17,7,'¿En qué nos quedamos?');assert.match(resumed.text,/tacos para 2 unidad\(es\)/);assert.equal(reads,1);
  const other=await turn(18,8,'¿En qué nos quedamos?');assert.match(other.text,/No tengo una búsqueda vigente/);assert.doesNotMatch(other.text,/300\.00/);
  const refreshed=await turn(17,9,'Vuelve a buscar');assert.equal(refreshed.menuCards.length,1);assert.equal(reads,2);
  const stale=state.get(17);
  await turn(17,10,'Desactiva mi memoria');
  assert.equal(await state.commit(17,9,stale),false);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.equal(state.get(17).nativeMemoryDisabled,true);
  assert.equal(state.get(17).nativeFoodBasket.discoveryContext,undefined);
  const disabled=await turn(17,11,'No entendí');assert.doesNotMatch(disabled.text,/tacos|300\.00/);
  active=false;
  const denied=await turn(17,12,'¿En qué nos quedamos?');assert.match(denied.text,/vincula tu cuenta/);assert.doesNotMatch(denied.text,/300\.00/);
  assert.equal(reads,2);
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  assert.deepEqual(state.get(18).nativeFoodBasket.catalogCart,[]);
 }finally{await state.close();}
});


import {nativeMenuReply} from '../../../src/modules/telegram/native-menu.mjs';
import {nativeSelectionReply} from '../../../src/modules/telegram/native-menu-selection.mjs';
test('P6.2 PostgreSQL service isolation: table, pickup, delivery, visit change and separate customer',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-service-isolation-fixture',allowed:new Set(['17','18'])};
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const a={storeId:id(1),branchId:id(2),variantId:id(3),name:'Tacos',label:'Orden',storeName:'Food LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
 const b={...a,storeId:id(4),branchId:id(5),variantId:id(6),name:'Pizza',storeName:'Mesa LAB',priceMinor:'8000'};
 const cart=[{...a,quantity:1}],visitId=id(7),newVisit=id(8);
 let writes=0,reads=0,active=true;
 const deny=async()=>{writes++;throw Error('UNEXPECTED_WRITE');};
 const port={discover:async()=>[],search:async()=>{reads++;return [a];},read:async()=>a,present:async()=>({description:'Ficha LAB'}),preview:deny};
 const table={visit:{storeId:b.storeId,branchId:b.branchId,sessionId:visitId},assertVisit:async()=>{},page:async()=>({restaurant:{storeName:b.storeName},table:'Mesa LAB',offers:[b],nextOffset:null}),read:async()=>b,present:async()=>({description:'Ficha mesa'}),cartPreview:async()=>({ownVersion:1,ownLines:[]}),cartReplace:deny};
 const entry=createNativeFoodEntry({env,allowed:cfg.allowed,registration:{withCustomer:async(u,work)=>{if(!active)throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');return work('internal');}}});
 let state=await openTelegramPostgresState(env,cfg);
 const turn=async(id,n,text,tablePort=table)=>{
  const s=state.get(id),u={update_id:n,message:{text,chat:{type:'private',id},from:{id,is_bot:false}}};
  const r=entry.matches(u,s)?await entry.handle(u,port,s):await nativeMenuReply(text,s,tablePort,null);
  assert.ok(r?.text,text);assert.equal(await state.commit(id,n,s),true);return r;
 };
 try{
  await state.commit(17,1,{role:'customer',onboarding,nativeFoodBasket:{catalogCart:cart}});
  await state.commit(18,2,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}});
  const menu=await turn(17,3,'Ando con antojo de pizza para dos personas con 200 pesos');
  assert.equal(menu.menuCards.length,1);assert.match(menu.menuCards[0].caption,/\$80\.00/);
  const selection=structuredClone(state.get(17).nativeMenuSelection);
  assert.equal(selection.visitId,visitId);assert.equal(state.get(17).nativeTableContext.scope,tableContextScope(visitId));
  await turn(17,4,'Ver restaurantes para recoger');
  assert.equal(state.get(17).nativeFoodMode,'pickup');assert.equal(state.get(17).nativeTableContext,undefined);
  assert.match((await turn(17,5,'¿En qué nos quedamos?')).text,/No tengo una búsqueda vigente/);
  const food=await turn(17,6,'Ando con antojo de tacos para dos personas con 300 pesos');
  assert.equal(food.menuCards.length,1);assert.match(food.menuCards[0].caption,/\$100\.00/);
  assert.equal(state.get(17).nativeFoodBasket.discoveryContext.scope,'pickup');
  assert.equal(reads,1);
  const other=await turn(18,7,'¿En qué nos quedamos?');assert.doesNotMatch(other.text,/tacos|300\.00/);
  await turn(17,8,'Pedir a domicilio');
  assert.equal(state.get(17).nativeFoodMode,'delivery');assert.equal(state.get(17).nativeFoodBasket.discoveryContext,undefined);
  assert.equal(state.get(17).nativeFoodBasket.catalogChoices,undefined);
  assert.match((await turn(17,9,'No entendí')).text,/domicilio todavía no está habilitado/);
  await turn(17,10,'Volver al menú de mesa');
  assert.equal(state.get(17).nativeFoodMode,undefined);
  const nextTable={...table,visit:{...table.visit,sessionId:newVisit}};
  const s=state.get(17);
  const stale=await nativeSelectionReply('Elegir 1 '+selection.code+' cantidad 2',{...s,nativeMenuSelection:selection},nextTable,11);
  assert.match(stale.text,/no está vigente/);assert.equal(writes,0);
  assert.match((await turn(17,12,'¿En qué nos quedamos?',nextTable)).text,/No tengo una búsqueda vigente/);
  active=false;
  assert.match((await turn(17,13,'Ver restaurantes para recoger')).text,/vincula tu cuenta/);
  assert.equal(state.get(17).nativeFoodMode,undefined);
  await state.close();state=await openTelegramPostgresState(env,cfg);
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  assert.equal(state.get(17).nativeFoodMode,undefined);
  assert.equal(state.get(17).nativeTableContext,undefined);
  assert.deepEqual(state.get(18).nativeFoodBasket.catalogCart,[]);
  assert.equal(state.get(18).nativeFoodMode,'pickup');
  assert.equal(reads,1);assert.equal(writes,0);
 }finally{await state.close();}
});


test('P6.3 PostgreSQL restart after checkout response loss before chat commit recovers one pending order',{skip:!url,timeout:30000},async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_STATE_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY',TELEGRAM_STATE_DB_URL:url,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL,TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const cfg={botId:randomInt(1000000,2000000000),token:'synthetic-recovery-fixture',allowed:new Set(['17','18'])};
 const onboarding={version:POLICY_MANIFEST.version,acceptedAt:Date.now(),role:'customer'};
 const a={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'50000',version:1,tracked:true,stock:9};
 const cart=[{...a,quantity:1}],orderId='44444444-4444-4444-8444-444444444444',sessionId='cs_test_fixture12345',expires=new Date(Date.now()+1200000).toISOString();
 const port={discover:async()=>[],search:async()=>[a],read:async()=>a,modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:a.priceMinor,groups:[]})},preview:async()=>({source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:a.storeId,branchId:a.branchId,lines:[{variantId:a.variantId,expectedVersion:1,unitMinor:a.priceMinor,quantity:1,name:'Tacos al pastor — Orden'}],quote:{policyVersion:'pilot-2026-12-v4-17pct-7pct-cap2500',itemsMinor:'50000',serviceFeeMinor:'2500',deliveryFeeMinor:'0',tipMinor:'0',totalMinor:'52500'}})};
 // A synthetic independent backend survives the loss of chat state; no actual order or Stripe session is created.
 let pending=null,prepares=0,issues=0,fail=true;
 const checkout={recover:async token=>token==='fixture-17'?pending:null,prepare:async(token,input)=>{
  assert.equal(token,'fixture-17');assert.equal(input.review.status,'confirmed');assert.equal(input.confirmed,true);assert.equal(pending,null);
  prepares++;pending={orderId,totalMinor:'52500',status:'awaiting_payment',checkoutExpiresAt:expires,testOnly:true,commercialReady:false,paymentConfirmed:false};
  return pending;
 },issue:async(token,id)=>{
  assert.equal(token,'fixture-17');assert.equal(id,orderId);issues++;
  if(fail)throw Error('synthetic provider response lost');
  return {orderId,totalMinor:'52500',sessionId,url:'https://checkout.stripe.com/c/pay/'+sessionId,expiresAt:expires,paymentConfirmed:false,testOnly:true,commercialReady:false,providerSessionCreated:true};
 }};
 const entry=()=>createNativeFoodEntry({env,allowed:cfg.allowed,registration:{withCustomer:async(u,work)=>work('fixture-'+u.message.from.id)},pickupCheckout:checkout});
 let state=await openTelegramPostgresState(env,cfg),food=entry();
 const turn=async(id,n,text,commit=true)=>{
  const s=state.get(id),r=await food.handle({update_id:n,message:{text,chat:{type:'private',id},from:{id,is_bot:false}}},port,s);
  assert.ok(r?.text);if(commit)assert.equal(await state.commit(id,n,s),true);return r;
 };
 try{
  await state.commit(17,1,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:cart}});
  await state.commit(18,2,{role:'customer',onboarding,nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[]}});
  assert.match((await turn(17,3,'Mi carrito')).text,/Cotización M6\/M1 conciliada/);
  assert.match((await turn(17,4,'sí, confirmo')).text,/Pagar/);
  const lost=await turn(17,5,'Pagar',false);
  assert.match(lost.text,/Puede existir/);assert.equal(prepares,1);assert.equal(issues,1);
  assert.equal(state.seen(17,5),false);
  await state.close();state=await openTelegramPostgresState(env,cfg);food=entry();
  assert.equal(state.seen(17,5),false);assert.equal(state.get(17).nativeFoodBasket.catalogReview,undefined);
  assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  fail=false;
  const recovered=await turn(17,5,'Pagar');
  assert.match(recovered.text,/Recuperé tu pedido/);assert.match(recovered.text,/Pago pendiente/);
  assert.equal(recovered.reply_markup.inline_keyboard[0][0].url,'https://checkout.stripe.com/c/pay/'+sessionId);
  assert.equal(prepares,1);assert.equal(issues,2);assert.equal(state.seen(17,5),true);
  const other=await turn(18,6,'Recuperar pago');assert.match(other.text,/No encontré/);assert.equal(issues,2);
  await state.close();state=await openTelegramPostgresState(env,cfg);food=entry();
  assert.equal(state.seen(17,5),true);assert.equal(await state.commit(17,5,{}),false);
  assert.match((await turn(17,7,'Recuperar pago')).text,/Pago pendiente/);
  assert.equal(prepares,1);assert.equal(issues,3);assert.deepEqual(state.get(17).nativeFoodBasket.catalogCart,cart);
  assert.doesNotMatch(JSON.stringify(state.get(17)),/cs_test_|fixture-17|checkout\.stripe/);
 }finally{await state.close();}
});
