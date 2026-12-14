import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeFoodEntry,nativeFoodEntryIntent,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {cleanSession} from '../src/modules/telegram/pilot-state.mjs';
import {POLICY_VERSION,onboardingReply,createDemoAccessRegistry} from '../src/modules/telegram/onboarding.mjs';
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
const allowed=new Set(['17']);
const update=(text,overrides={})=>({update_id:1,message:{text,chat:{type:'private',id:17},from:{id:17,is_bot:false},...overrides}});
test('Food entry accepts only explicit disjoint intents',()=>{
 assert.equal(nativeFoodEntryIntent('¿Ver restaurantes para recoger?'),'pickup-discovery');
 assert.equal(nativeFoodEntryIntent('Quiero pedir comida a domicilio'),'delivery-entry');
 for(const raw of ['Ver menú','Mi carrito','Confirmar mesa abcdef12','quiero recoger mi pedido','pagar','no quiero pedir comida a domicilio','food\n','/start t1_x',null])assert.equal(nativeFoodEntryIntent(raw),null, String(raw));
});
test('Food entry requires exact private test approval and native proof before catalog lookup',async()=>{
 let proof=0,reads=0;
 const registration={withCustomer:async(u,work)=>{assert.equal(u.message.from.id,17);proof++;return work('internal-token-never-shared');}};
 const port={discover:async()=>{reads++;return [{name:'Restaurante DEMO',branchName:'Centro'}];}};
 for(const patch of [{NODE_ENV:'production'},{TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:''},{CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'true'},{CORE_V2_INTEGRATION_RUNTIME:'production'}])assert.throws(()=>createNativeFoodEntry({env:{...env,...patch},registration,allowed}),/TELEGRAM_NATIVE_FOOD_DISABLED/);
 const food=createNativeFoodEntry({env,registration,allowed});
 for(const u of [update('food',{chat:{type:'group',id:17}}),update('food',{from:{id:18,is_bot:false}}),update('food',{from:{id:17,is_bot:true}}),update('food',{contact:{}}),update('Ver menú')]){
  assert.equal(food.matches(u),false);assert.equal(await food.handle(u,port),null);
 }
 assert.equal(proof,0);assert.equal(reads,0);
 const reply=await food.handle(update('food'),port);
 assert.equal(proof,1);assert.equal(reads,1);assert.match(reply.text,/Restaurante DEMO/);assert.match(reply.text,/no está habilitada/);assert.equal(reply.reply_markup.inline_keyboard,undefined);assert.ok(reply.reply_markup.keyboard);assert.doesNotMatch(reply.text,/internal-token/);
 const delivery=await food.handle(update('pedir a domicilio'),port);
 assert.match(delivery.text,/todavía no está habilitada/);assert.equal(reads,1);assert.equal(proof,2);
});
test('Food entry fails closed on missing account, denied identity or unavailable directory',async()=>{
 let reads=0;const port={discover:async()=>{reads++;return [];}};
 for(const code of ['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_DENIED']){
  const food=createNativeFoodEntry({env,allowed,registration:{withCustomer:async()=>{throw Error(code);}}});
  const reply=await food.handle(update('food'),port);assert.match(reply.text,/Primero acepta|No pude verificar/);
 }
 assert.equal(reads,0);
 const food=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 await assert.rejects(food.handle(update('food'),{}),/TELEGRAM_NATIVE_FOOD_CATALOG_REQUIRED/);
 const reply=await food.handle(update('food'),{discover:async()=>{throw Error('private-secret');}});
 assert.match(reply.text,/no está disponible/);assert.doesNotMatch(reply.text,/private-secret/);
});

test('Food mode is persisted only for consented customers and carries no authorization',async()=>{
 const session={onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},role:'customer'};
 const port={discover:async()=>[]};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 await entry.handle(update('food'),port,session);
 assert.equal(session.nativeFoodMode,'pickup');
 assert.equal(cleanSession(session,true).nativeFoodMode,'pickup');
 assert.equal(cleanSession({...session,onboarding:undefined},true).nativeFoodMode,undefined);
 assert.equal(cleanSession({...session,role:'merchant'},true).nativeFoodMode,undefined);
 assert.equal(cleanSession({...session,nativeFoodMode:{token:'secret'}},true).nativeFoodMode,undefined);
 await entry.handle(update('pedir a domicilio'),port,session);
 assert.equal(session.nativeFoodMode,'delivery');
 assert.equal(cleanSession(session,true).nativeFoodMode,'delivery');
 for(const raw of ['Mi carrito','Confirmar mesa abcdef12','pagar','Ver menú']){
  assert.equal(entry.matches(update(raw),session),true);
  assert.match((await entry.handle(update(raw),port,session)).text,/Estás en Food/);
 }
 for(const raw of ['retirar aceptación','privacidad','onboard:decline:v2'])assert.equal(entry.matches(update(raw),session),false);
 const deny=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>{await work('token');throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');}}});
 await deny.handle(update('volver al menú de mesa'),port,session);
 assert.equal(session.nativeFoodMode,'delivery');
 await entry.handle(update('volver al menú de mesa'),port,session);
 assert.equal(session.nativeFoodMode,undefined);
 assert.equal(entry.matches(update('Ver menú'),session),false);
 await entry.handle(update('food'),port,session);
 onboardingReply('retirar aceptación',session,{access:createDemoAccessRegistry(),subject:17,chatVerified:true});
 assert.deepEqual(session,{});
});

test('authenticated Food search and basket reuse M6 without mixing table or legacy state',async()=>{
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'Restaurante DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 let current={...offer},checks=0;
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>current,modifierPreview:{describe:async()=>({previewOnly:true,version:current.version,baseUnitMinor:current.priceMinor,groups:[]})}};
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},catalogCart:[{...offer,quantity:7}]};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>{checks++;return work('token');}}});
 await entry.handle(update('food'),port,session);
 const search=await entry.handle(update('busca tacos'),port,session);
 assert.match(search.text,/Tacos al pastor/);assert.equal(search.reply_markup.inline_keyboard,undefined);
 assert.equal(session.nativeFoodBasket.catalogChoices.offers.length,1);
 const added=await entry.handle(update('agrega 2 opcion 1'),port,session);
 assert.match(added.text,/Agregué 2/);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,2);assert.equal(session.catalogCart[0].quantity,7);
 const review=await entry.handle(update('Mi carrito'),port,session);
 assert.match(review.text,/Total para recoger: \$214\.00 MXN/);assert.match(review.text,/Importe estimado/);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 current={...offer,priceMinor:'11000',version:2};
 const changed=await entry.handle(update('Mi carrito'),port,session);
 assert.match(changed.text,/cambió de precio/);assert.doesNotMatch(changed.text,/Total para recoger/);
 const restored=cleanSession(session,true);
 assert.equal(restored.nativeFoodBasket.catalogCart[0].quantity,2);
 assert.equal(restored.nativeFoodBasket.catalogChoices,undefined);
 assert.equal(cleanSession({...session,onboarding:undefined},true).nativeFoodBasket,undefined);
 await entry.handle(update('pagar'),port,session);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,2);
 await entry.handle(update('pedir a domicilio'),port,session);
 assert.equal(session.nativeFoodMode,'delivery');
 await entry.handle(update('agrega 2 opcion 1'),port,session);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,2);
 assert.ok(checks>=8);
});
test('Food refuses unverified modifiers and does not persist staged cart on failed proof transaction',async()=>{
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>offer};
 const session={role:'customer',nativeFoodMode:'pickup'};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 await entry.handle(update('dame dos tacos'),port,session);
 assert.equal(session.nativeFoodBasket.catalogCart.length,0);
 port.modifierPreview={describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'10000',groups:[]})};
 const deny=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>{await work('token');throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');}}});
 const before=structuredClone(session);
 await deny.handle(update('dame dos tacos'),port,session);
 assert.deepEqual(session,before);
});

test('Food only confirms a current canonical pickup review and never initiates a payment',async()=>{
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'50000',version:1,tracked:true,stock:9};
 let mismatch=false,previews=0;
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>offer,modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'50000',groups:[]})},preview:async cart=>{
  previews++;
  assert.deepEqual(cart,{storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,quantity:1,expectedVariantVersion:1}]});
  return {source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:'50000',quantity:1,name:'Tacos al pastor — Orden'}],quote:{policyVersion:'pilot-2026-12-v4-17pct-7pct-cap2500',itemsMinor:'50000',serviceFeeMinor:'2500',deliveryFeeMinor:'0',tipMinor:'0',totalMinor:mismatch?'52501':'52500'}};
 }};
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup'};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 await entry.handle(update('dame un taco al pastor'),port,session);
 assert.equal(session.nativeFoodBasket.catalogCart.length,1);
 const early=await entry.handle(update('sí, confirmo'),port,session);
 assert.match(early.text,/Primero revisa/);assert.equal(previews,0);
 const review=await entry.handle(update('Mi carrito'),port,session);
 assert.match(review.text,/Total para recoger: \$525\.00 MXN/);assert.match(review.text,/aprobar únicamente esta cotización/);
 assert.equal(session.nativeFoodBasket.catalogReview.status,'reviewed');
 const confirmed=await entry.handle(update('sí, confirmo'),port,session);
 assert.match(confirmed.text,/selección de prueba está confirmada/);assert.match(confirmed.text,/no se crea un pedido/);
 assert.equal(session.nativeFoodBasket.catalogReview.status,'confirmed');assert.equal(previews,2);
 const blocked=await entry.handle(update('pagar'),port,session);
 assert.match(blocked.text,/pago y las entregas aún no están habilitados/);assert.equal(previews,2);
 mismatch=true;
 const bad=await entry.handle(update('confirmo'),port,session);
 assert.match(bad.text,/No pude conciliar/);assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 mismatch=false;
 await entry.handle(update('Mi carrito'),port,session);
 session.nativeFoodBasket.catalogReview.expires=Date.now()-1;
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/Primero revisa/);
 await entry.handle(update('Mi carrito'),port,session);
 assert.equal(cleanSession(session,true).nativeFoodBasket.catalogReview,undefined);
 await entry.handle(update('pedir a domicilio'),port,session);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 await entry.handle(update('ver restaurantes para recoger'),port,session);
 await entry.handle(update('Mi carrito'),port,session);
 const local={...port,preview:undefined};
 await entry.handle(update('Mi carrito'),local,session);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
});

test('native Food previews modifier choices using current M6 schema without changing basket or payment',async()=>{
 const {schemaDigest}=await import('../src/modules/whatsapp/modifiers.ts');
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 let groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'especial',title:'Especial',extraMinor:'1000'}]},{id:'extras',title:'Extras',min:0,max:1,options:[{id:'queso',title:'Queso',extraMinor:'500'}]}];
 const flags={previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false};
 let previews=0,mismatch=false;
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>offer,modifierPreview:{
  describe:async()=>({...flags,version:1,baseUnitMinor:'10000',groups,schemaDigest:schemaDigest(groups)}),
  preview:async input=>{previews++;assert.equal(input.quantity,2);assert.deepEqual(input.selections,[{groupId:'salsa',optionIds:['especial']},{groupId:'extras',optionIds:[]}]);return {...flags,schemaDigest:schemaDigest(groups),version:1,baseUnitMinor:'10000',extraUnitMinor:'1000',illustrativeUnitMinor:'11000',quantity:2,labels:['Salsa: Especial'],itemsMinor:'22000',serviceFeeMinor:'1540',illustrativeTotalMinor:mismatch?'23541':'23540',currency:'MXN'};}
 }};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 const session={nativeFoodMode:'pickup',role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'}};
 await entry.handle(update('busca tacos'),port,session);
 const before=structuredClone(session.nativeFoodBasket);
 const shown=await entry.handle(update('personalizar 1'),port,session);
 assert.match(shown.text,/Salsa/);assert.match(shown.text,/Especial/);
 const code=shown.text.match(/cotizar personalización 1 ([a-f0-9]{12}) cantidad/)[1];
 const command='cotizar personalización 1 '+code+' cantidad 2 opciones 2;0';
 const quote=await entry.handle(update(command),port,session);
 assert.match(quote.text,/\$235\.40 MXN/);assert.match(quote.text,/no se agregó al carrito/);
 assert.deepEqual(session.nativeFoodBasket,before);assert.equal(previews,1);
 const bad=await entry.handle(update('cotizar personalización 1 '+code+' cantidad 2 opciones 0;0'),port,session);
 assert.match(bad.text,/No pude validar/);assert.equal(previews,1);
 mismatch=true;
 const divergent=await entry.handle(update(command),port,session);
 assert.match(divergent.text,/No pude validar/);assert.doesNotMatch(divergent.text,/Total de prueba/);
 groups=[{...groups[0],options:[{...groups[0].options[0]}, {...groups[0].options[1],extraMinor:'1200'}]},groups[1]];
 const stale=await entry.handle(update(command),port,session);
 assert.match(stale.text,/No pude validar/);assert.equal(previews,2);
 assert.deepEqual(session.nativeFoodBasket,before);
});

test('Food saves and restores customized lines, totals a mixed basket once, and blocks checkout',async()=>{
 const {schemaDigest}=await import('../src/modules/whatsapp/modifiers.ts');
 const common={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',label:'Orden',storeName:'DEMO',branchName:'Centro',version:1,tracked:true,stock:9};
 const taco={...common,variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',priceMinor:'10000'};
 const pizza={...common,variantId:'44444444-4444-4444-8444-444444444444',name:'Pizza',priceMinor:'50000'};
 const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}];
 const flags={previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false};
 let stale=false,divergent=false;
 const port={discover:async()=>[],search:async()=>[taco],read:async ref=>ref.variantId===taco.variantId?{...taco,version:stale?2:1}:pizza,modifierPreview:{
  describe:async ref=>{const g=ref.variantId===taco.variantId?groups:[];return {...flags,version:1,baseUnitMinor:ref.variantId===taco.variantId?'10000':'50000',groups:g,schemaDigest:schemaDigest(g)};},
  preview:async input=>({...flags,schemaDigest:schemaDigest(groups),version:1,baseUnitMinor:'10000',extraUnitMinor:'1000',illustrativeUnitMinor:'11000',quantity:input.quantity,labels:['Salsa: Especial'],itemsMinor:'22000',serviceFeeMinor:'1540',illustrativeTotalMinor:divergent?'23541':'23540',currency:'MXN'})
 },preview:async cart=>{const lines=cart.lines.map(l=>{const o=l.variantId===pizza.variantId?pizza:taco;return {variantId:l.variantId,expectedVersion:l.expectedVariantVersion,unitMinor:o.priceMinor,quantity:l.quantity,name:o.name+' — '+o.label};});const items=lines.reduce((v,l)=>v+BigInt(l.unitMinor)*BigInt(l.quantity),0n);const service=(items*700n+5000n)/10000n;const fee=service>2500n?2500n:service;return {source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:cart.storeId,branchId:cart.branchId,lines,quote:{policyVersion:'pilot-2026-12-v4-17pct-7pct-cap2500',itemsMinor:String(items),serviceFeeMinor:String(fee),deliveryFeeMinor:'0',tipMinor:'0',totalMinor:String(items+fee)}};}};
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...pizza,quantity:1}]}};
 const entry=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>work('token')}});
 await entry.handle(update('busca tacos'),port,session);
 const shown=await entry.handle(update('personalizar 1'),port,session);
 const code=shown.text.match(/cotizar personalización 1 ([a-f0-9]{12}) cantidad/)[1];
 const save='guardar personalización 1 '+code+' cantidad 2 opciones 1';
 assert.match((await entry.handle(update(save),port,session)).text,/Guardé 2/);
 assert.equal(session.nativeFoodBasket.catalogCustomBasket.length,1);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,1);
 assert.match((await entry.handle(update('Mi carrito'),port,session)).text,/Importe estimado de toda la selección: \$745\.00 MXN/);
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/confirmación integral.*todavía no está habilitada/);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 assert.equal(cleanSession(session,true).nativeFoodBasket.catalogCustomBasket[0].quantity,2);
 divergent=true;
 const bad=await entry.handle(update('Mi carrito'),port,session);
 assert.match(bad.text,/No pude verificar el importe completo/);assert.doesNotMatch(bad.text,/\$745/);
 divergent=false;stale=true;
 assert.match((await entry.handle(update('Mi carrito'),port,session)).text,/No pude verificar el importe completo/);
 stale=false;
 const deny=createNativeFoodEntry({env,allowed,registration:{withCustomer:async(u,work)=>{await work('token');throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');}}});
 const before=structuredClone(session);await deny.handle(update('quitar personalización 1'),port,session);assert.deepEqual(session,before);
 assert.match((await entry.handle(update('quitar personalización 1'),port,session)).text,/Quité/);
 assert.equal(session.nativeFoodBasket.catalogCustomBasket,undefined);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,1);
 await entry.handle(update(save),port,session);
 assert.equal(session.nativeFoodBasket.catalogCustomBasket?.length,1);
 await entry.handle(update('vaciar carrito'),port,session);
 assert.deepEqual(session.nativeFoodBasket.catalogCart,[]);assert.equal(session.nativeFoodBasket.catalogCustomBasket,undefined);
});

test('Food confirms only a signed current mixed pickup review via the native actor',async()=>{
 const {schemaDigest}=await import('../src/modules/whatsapp/modifiers.ts');
 const {quoteOrder}=await import('../src/modules/orders/pricing.ts');
 const common={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',label:'Orden',storeName:'DEMO',branchName:'Centro',version:1,tracked:true,stock:9};
 const taco={...common,variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',priceMinor:'10000'};
 const pizza={...common,variantId:'44444444-4444-4444-8444-444444444444',name:'Pizza',priceMinor:'50000'};
 const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}];
 const selections=[{groupId:'salsa',optionIds:['especial']}],labels=['Salsa: Especial'],digest=schemaDigest(groups);
 const flags={previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false};
 const byId=id=>id===taco.variantId?taco:pizza;
 const asStrings=q=>Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)]));
 const pricing=lines=>quoteOrder({lines,fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 const port={discover:async()=>[],search:async()=>[taco],read:async ref=>byId(ref.variantId),modifierPreview:{
  describe:async ref=>{const o=byId(ref.variantId),g=o===taco?groups:[];return {...flags,version:1,baseUnitMinor:o.priceMinor,groups:g,schemaDigest:schemaDigest(g)};},
  preview:async input=>({...flags,schemaDigest:digest,version:1,baseUnitMinor:'10000',extraUnitMinor:'1000',illustrativeUnitMinor:'11000',quantity:input.quantity,labels,itemsMinor:'22000',serviceFeeMinor:'1540',illustrativeTotalMinor:'23540',currency:'MXN'})
 },preview:async cart=>{const lines=cart.lines.map(l=>{const o=byId(l.variantId);return {variantId:l.variantId,expectedVersion:1,unitMinor:o.priceMinor,quantity:l.quantity,name:o.name+' — '+o.label};});return {source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:cart.storeId,branchId:cart.branchId,lines,quote:asStrings(pricing(lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity}))))};}};
 let previews=0,confirms=0,mismatch=false;
 const proof={fingerprint:'a'.repeat(64),signature:'b'.repeat(64),expires:Date.now()+240000};
 const response=(token,input)=>{
  assert.equal(token,'native-token');assert.equal(input.cart.lines.length,2);
  const lines=input.cart.lines.map(l=>{const o=byId(l.variantId),c=input.choices.find(x=>x.variantId===l.variantId),isCustom=o===taco;assert.deepEqual(c.selections,isCustom?selections:[]);return {variantId:o.variantId,name:o.name+' — '+o.label,version:1,quantity:l.quantity,baseUnitMinor:o.priceMinor,unitMinor:isCustom?'11000':'50000',schemaDigest:c.schemaDigest,selections:c.selections,labels:isCustom?labels:[]};});
  const totals=asStrings(pricing(lines.map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity}))));
  return {testOnly:true,commercialReady:false,orderCreated:false,stockReserved:false,usageReserved:false,paymentAuthorized:false,paymentConfirmed:false,fulfillment:'pickup',coupon:null,storeId:common.storeId,branchId:common.branchId,lines,totals:{...totals,currency:'MXN',fulfillment:'pickup'},finalTotalMinor:mismatch?'74501':totals.totalMinor,review:proof};
 };
 const customReview={preview:async(token,input)=>{previews++;return response(token,input);},confirm:async(token,input,r)=>{confirms++;assert.deepEqual(r,proof);return {...response(token,input),reviewConfirmed:true};}};
 const entry=createNativeFoodEntry({env,allowed,customReview,registration:{withCustomer:async(u,work)=>work('native-token')}});
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...pizza,quantity:1}],catalogCustomBasket:[{...taco,quantity:2,schemaDigest:digest,selections,labels}]}};
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/Primero revisa la cotización firmada/);assert.equal(confirms,0);
 const shown=await entry.handle(update('Mi carrito'),port,session);
 assert.match(shown.text,/Total validado: \$745\.00 MXN/);assert.doesNotMatch(shown.text,/native-token|b{64}/);
 assert.equal(session.nativeFoodBasket.customReview.status,'reviewed');
 assert.equal(cleanSession(session,true).nativeFoodBasket.customReview,undefined);
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/Cotización firmada confirmada/);assert.equal(confirms,1);
 assert.equal(session.nativeFoodBasket.customReview.status,'confirmed');
 mismatch=true;
 assert.match((await entry.handle(update('Mi carrito'),port,session)).text,/No pude verificar el importe completo/);assert.equal(session.nativeFoodBasket.customReview,undefined);
 mismatch=false;
 await entry.handle(update('Mi carrito'),port,session);
 session.nativeFoodBasket.customReview.proof.expires=Date.now()-1;
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/Primero revisa/);assert.equal(confirms,1);
 await entry.handle(update('Mi carrito'),port,session);
 await entry.handle(update('quitar personalización 1'),port,session);
 assert.equal(session.nativeFoodBasket.customReview,undefined);assert.equal(session.nativeFoodBasket.catalogCustomBasket,undefined);
 assert.ok(previews>=3);
 const cfg={...env,TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY',TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_ONLY',TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_EVIDENCE_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const evidenceId='55555555-5555-4555-8555-555555555555',orderId='66666666-6666-4666-8666-666666666666',sessionId='cs_test_custom12345',expiresAt=new Date(Date.now()+2000000).toISOString();
 let pending=null,prepares=0,issues=0,fail=true;
 const checkout={recover:async()=>pending,prepare:async()=>{throw Error('PLAIN_NOT_ALLOWED');},issue:async()=>{throw Error('PLAIN_NOT_ALLOWED');},prepareCustom:async(token,input)=>{
  assert.equal(token,'native-token');assert.deepEqual(input,{evidenceId,totalMinor:'74500',confirmed:true});prepares++;
  return pending={orderId,totalMinor:'74500',status:'awaiting_payment',checkoutExpiresAt:expiresAt,customPickup:true,testOnly:true,commercialReady:false,paymentConfirmed:false};
 },issueCustom:async(token,id)=>{assert.equal(token,'native-token');assert.equal(id,orderId);issues++;if(fail)throw Error('lost response');return {orderId,totalMinor:'74500',sessionId,url:'https://checkout.stripe.com/c/pay/'+sessionId,expiresAt,testOnly:true,commercialReady:false,paymentConfirmed:false,providerSessionCreated:true};}};
 const registration={withCustomer:async(u,work)=>work('native-token')};
 const durable={...customReview,confirm:async(token,input,r)=>({...await customReview.confirm(token,input,r),evidenceId})};
 assert.throws(()=>createNativeFoodEntry({env:{...cfg,TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL:undefined},allowed,registration,customReview:durable,pickupCheckout:checkout}),/CUSTOM_CHAT_CHECKOUT_DISABLED/);
 const live=createNativeFoodEntry({env:cfg,allowed,registration,customReview:durable,pickupCheckout:checkout});
 const next={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...pizza,quantity:1}],catalogCustomBasket:[{...taco,quantity:2,schemaDigest:digest,selections,labels}]}};
 assert.match((await live.handle(update('Pagar'),port,next)).text,/Primero revisa/);
 await live.handle(update('Mi carrito'),port,next);
 assert.match((await live.handle(update('Pagar'),port,next)).text,/Primero revisa/);
 assert.match((await live.handle(update('confirmo'),port,next)).text,/Pagar/);assert.equal(prepares,0);
 assert.equal(next.nativeFoodBasket.customReview.evidenceId,evidenceId);
 assert.equal(cleanSession(next,true).nativeFoodBasket.customReview,undefined);
 assert.match((await live.handle(update('Pagar'),port,next)).text,/Puede existir/);assert.equal(prepares,1);
 const restored=cleanSession(next,true);fail=false;
 const reply=await live.handle(update('Recuperar pago'),port,restored);
 assert.match(reply.text,/Recuperé tu pedido/);assert.match(reply.text,/745\.00/);
 assert.equal(reply.reply_markup.inline_keyboard[0][0].url,'https://checkout.stripe.com/c/pay/'+sessionId);
 assert.equal(prepares,1);assert.equal(issues,2);
});

test('Food delivery previews only owned versioned synthetic destinations and never authorizes payment',async()=>{
 const {quoteOrder}=await import('../src/modules/orders/pricing.ts');
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 const place={id:'44444444-4444-4444-8444-444444444444',version:1,label:'DEMO Centro'};
 let quotes=0,reads=0,version=1,failure='',wrong=false;
 const port={discover:async()=>[]};
 const deliveryPreview={places:async token=>{assert.equal(token,'native-token');reads++;return [{...place,version}];},quote:async(token,input)=>{
  quotes++;assert.equal(token,'native-token');assert.equal(input.placeId,place.id);assert.equal(input.placeVersion,version);
  assert.deepEqual(input.cart,{storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,quantity:2,expectedVariantVersion:1}]});
  if(failure)throw Error(failure);
  const q=quoteOrder({lines:[{unitMinor:10000n,quantity:2}],fulfillment:'delivery',deliveryFeeMinor:3900n,driverBaseMinor:3200n,tipMinor:0n});
  return {source:'native_fixed_lab_tariff',testOnly:true,commercialReady:false,coverageChecked:true,orderCreated:false,stockReserved:false,paymentAuthorized:false,placeId:place.id,placeVersion:version,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:offer.priceMinor,quantity:2,name:offer.name+' — '+offer.label}],quote:{...Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),...(wrong?{totalMinor:'25301'}:{})}};
 }};
 const entry=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async(u,work)=>work('native-token')}});
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...offer,quantity:2}]}};
 await entry.handle(update('pedir a domicilio'),port,session);assert.equal(session.nativeFoodMode,'delivery');
 const shown=await entry.handle(update('Mis domicilios'),port,session);
 assert.match(shown.text,/DEMO Centro/);assert.doesNotMatch(shown.text,/44444444|native-token/);
 const code=shown.text.match(/cotizar domicilio 1 ([a-f0-9]{12})/)[1];
 const cmd='cotizar domicilio 1 '+code;
 const before=structuredClone(session);
 const quoted=await entry.handle(update(cmd),port,session);
 assert.match(quoted.text,/Cobertura verificada/);assert.match(quoted.text,/\$253\.00 MXN/);
 assert.match(quoted.text,/no es una tarifa comercial/);assert.deepEqual(session,before);assert.equal(quotes,1);
 wrong=true;assert.match((await entry.handle(update(cmd),port,session)).text,/No pude verificar/);wrong=false;
 failure='M11_DELIVERY_OUTSIDE_COVERAGE';assert.match((await entry.handle(update(cmd),port,session)).text,/no está dentro de la cobertura/);failure='';
 version=2;assert.match((await entry.handle(update(cmd),port,session)).text,/lista de domicilios cambió/);assert.equal(quotes,3);
 const denied=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');}}});
 const count=reads;await denied.handle(update('Mis domicilios'),port,session);assert.equal(reads,count);
 await entry.handle(update('pagar'),port,session);assert.equal(quotes,3);
});

test('native Food confirms only a current signed delivery quote and discards it on restart or mode change',async()=>{
 const {quoteOrder}=await import('../src/modules/orders/pricing.ts');
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 const place={id:'44444444-4444-4444-8444-444444444444',version:1,label:'DEMO Centro'};
 let version=1,quotes=0,confirms=0,mismatch=false;
 const proof={fingerprint:'a'.repeat(64),signature:'b'.repeat(64),expires:Date.now()+240000};
 const port={discover:async()=>[]};
 const response=(token,input)=>{
  assert.equal(token,'native-token');assert.equal(input.placeId,place.id);assert.equal(input.placeVersion,version);
  assert.deepEqual(input.cart,{storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,quantity:2,expectedVariantVersion:1}]});
  const q=quoteOrder({lines:[{unitMinor:10000n,quantity:2}],fulfillment:'delivery',deliveryFeeMinor:3900n,driverBaseMinor:3200n,tipMinor:0n});
  return {source:'native_fixed_lab_tariff',tariffVersion:'fixed-lab-v1-3900-3200',testOnly:true,commercialReady:false,coverageChecked:true,orderCreated:false,stockReserved:false,paymentAuthorized:false,placeId:place.id,placeVersion:version,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:offer.priceMinor,quantity:2,name:offer.name+' — '+offer.label}],quote:Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),review:{...proof}};
 };
 const deliveryPreview={places:async token=>{assert.equal(token,'native-token');return [{...place,version}];},quote:async(token,input)=>{quotes++;return response(token,input);},confirm:async(token,input,r)=>{confirms++;assert.deepEqual(r,proof);return {...response(token,input),estimateConfirmed:true,...(mismatch?{review:{...proof,signature:'c'.repeat(64)}}:{})};}};
 const entry=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async(u,work)=>work('native-token')}});
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'delivery',nativeFoodBasket:{catalogCart:[{...offer,quantity:2}]}};
 const select=async()=>{const shown=await entry.handle(update('Mis domicilios'),port,session);const code=shown.text.match(/cotizar domicilio 1 ([a-f0-9]{12})/)[1];return entry.handle(update('cotizar domicilio 1 '+code),port,session);};
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/Primero cotiza/);assert.equal(confirms,0);
 const quote=await select();assert.match(quote.text,/Cotización firmada vigente/);assert.doesNotMatch(quote.text,/b{64}|native-token/);
 assert.equal(session.nativeFoodBasket.deliveryReview.status,'reviewed');
 assert.equal(cleanSession(session).nativeFoodBasket.deliveryReview.status,'reviewed');
 assert.equal(cleanSession(session,true).nativeFoodBasket.deliveryReview,undefined);
 assert.equal(cleanSession({...session,onboarding:undefined}).nativeFoodBasket,undefined);
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/Cotización firmada confirmada/);assert.equal(confirms,1);
 assert.equal(session.nativeFoodBasket.deliveryReview.status,'confirmed');
 await entry.handle(update('pagar'),port,session);assert.equal(confirms,1);
 mismatch=true;assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/No pude verificar/);assert.equal(session.nativeFoodBasket.deliveryReview,undefined);
 mismatch=false;await select();session.nativeFoodBasket.deliveryReview.proof.expires=Date.now()-1;
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/Primero cotiza/);assert.equal(confirms,2);
 await select();version=2;
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/lista de domicilios cambió/);assert.equal(confirms,2);
 assert.equal(session.nativeFoodBasket.deliveryReview,undefined);
 await select();await entry.handle(update('ver restaurantes para recoger'),port,session);
 assert.equal(session.nativeFoodBasket.deliveryReview,undefined);assert.equal(session.nativeFoodMode,'pickup');
 assert.ok(quotes>=4);
});

test('native Food distance configuration is opt-in, bounded, synthetic and never silently defaults',async()=>{
 const {nativeFoodDistanceConfig}=await import('../modules/integration/adapters/telegram-native-food-distance-config.mjs');
 const e={...env,TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY',TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL:'I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY',TALA_DISTANCE_TARIFF_APPROVAL:'I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY',TELEGRAM_NATIVE_FOOD_TARIFF_VERSION:'distance-lab-test1',TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR:'2000',TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR:'500',TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'5000'};
 assert.equal(nativeFoodDistanceConfig(env),undefined);
 assert.throws(()=>nativeFoodDistanceConfig({...e,NODE_ENV:'production'}),/DISABLED/);
 assert.throws(()=>nativeFoodDistanceConfig({...e,TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'50001'}),/CONFIG/);
 assert.throws(()=>nativeFoodDistanceConfig({...e,TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR:''}),/CONFIG/);
 const c=nativeFoodDistanceConfig(e,async(origin,destination)=>destination.latitude===20.66?1111.95:16679.2);
 assert.equal(c.tariff.version,'distance-lab-test1');
 const origin={latitude:20.65,longitude:-103.7};
 const route=await c.syntheticRoute({origin,destination:{latitude:20.66,longitude:-103.7}});
 assert.equal(route.source,'synthetic_lab');assert.ok(route.distanceMeters>=1111&&route.distanceMeters<=1113);
 assert.equal(await c.syntheticRoute({origin,destination:{latitude:20.8,longitude:-103.7}}),null);
 const invalid=nativeFoodDistanceConfig(e,async()=>NaN);
 await assert.rejects(invalid.syntheticRoute({origin,destination:origin}),/DISTANCE_INVALID/);
});
test('Food distance quote checks tariff arithmetic and version before signing confirmation',async()=>{
 const {nativeFoodDeliveryReply}=await import('../src/modules/telegram/native-food-delivery.mjs');
 const {quoteOrder}=await import('../src/modules/orders/pricing.ts');
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9,quantity:2};
 const place={id:'44444444-4444-4444-8444-444444444444',version:1,label:'DEMO Centro'};
 const basket={catalogCart:[offer]},proof={fingerprint:'a'.repeat(64),signature:'b'.repeat(64),expires:Date.now()+240000};
 let version='distance-lab-test1',bad=false;
 const response=()=>{
  const fee=2625n,q=quoteOrder({lines:[{unitMinor:10000n,quantity:2}],fulfillment:'delivery',deliveryFeeMinor:fee,driverBaseMinor:fee,tipMinor:0n});
  return {source:'native_distance_lab_tariff',tariffVersion:version,tariff:{version,baseMinor:2000,perKmMinor:500,maxMeters:5000},pricing:{source:'synthetic_lab',tariffVersion:version,distanceMeters:1250,deliveryFeeMinor:bad?'2626':'2625',driverBaseMinor:'2625'},testOnly:true,commercialReady:false,coverageChecked:true,orderCreated:false,stockReserved:false,paymentAuthorized:false,placeId:place.id,placeVersion:1,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:offer.priceMinor,quantity:2,name:offer.name+' — '+offer.label}],quote:Object.fromEntries(Object.entries(q).map(([k,v])=>[k,String(v)])),review:proof};
 };
 const delivery={places:async()=>[place],quote:async()=>response(),confirm:async()=>({...response(),estimateConfirmed:true})};
 const shown=await nativeFoodDeliveryReply('Mis domicilios',basket,delivery);
 const code=shown.text.match(/cotizar domicilio 1 ([a-f0-9]{12})/)[1],cmd='cotizar domicilio 1 '+code;
 const reviewed=await nativeFoodDeliveryReply(cmd,basket,delivery);
 assert.match(reviewed.text,/\$240\.25 MXN/);assert.match(reviewed.text,/1\.25 km/);assert.match(reviewed.text,/No es una ruta vial/);
 assert.equal(basket.deliveryReview.tariffVersion,version);
 assert.match((await nativeFoodDeliveryReply('confirmar envío',basket,delivery)).text,/firmada confirmada/);
 version='distance-lab-test2';
 assert.match((await nativeFoodDeliveryReply('confirmar envío',basket,delivery)).text,/No pude verificar/);
 assert.equal(basket.deliveryReview,undefined);
 bad=true;assert.match((await nativeFoodDeliveryReply(cmd,basket,delivery)).text,/No pude verificar/);
 assert.equal(basket.deliveryReview,undefined);
});

test('native delivery can search, add, edit and review directly without pickup approval',async()=>{
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 let pickupPreviews=0,deliveryReads=0;
 const port={discover:async()=>[{name:'DEMO',branchName:'Centro'}],search:async()=>[offer],read:async()=>offer,modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'10000',groups:[]})},preview:async()=>{pickupPreviews++;throw Error('PICKUP_PREVIEW_MUST_NOT_RUN');}};
 const deliveryPreview={places:async()=>{deliveryReads++;return [];},quote:async()=>{throw Error('NOT_REQUESTED');}};
 const entry=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async(u,work)=>work('token')}});
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'}};
 await entry.handle(update('pedir a domicilio'),port,session);
 assert.equal(session.nativeFoodMode,'delivery');
 assert.match((await entry.handle(update('busca tacos'),port,session)).text,/Tacos al pastor/);
 assert.equal(cleanSession(session).nativeFoodBasket.catalogChoices.offers.length,1);
 assert.equal(cleanSession(session,true).nativeFoodBasket.catalogChoices,undefined);
 assert.match((await entry.handle(update('agrega 2 opcion 1'),port,session)).text,/Agregué 2/);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,2);
 const shown=await entry.handle(update('Mi carrito'),port,session);
 assert.match(shown.text,/2 × Tacos al pastor/);assert.match(shown.text,/Mis domicilios/);assert.doesNotMatch(shown.text,/Total para recoger/);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 assert.match((await entry.handle(update('cambia producto 1 a 3'),port,session)).text,/actualicé/);
 assert.equal(session.nativeFoodBasket.catalogCart[0].quantity,3);
 assert.equal(cleanSession(session,true).nativeFoodBasket.catalogCart[0].quantity,3);
 assert.match((await entry.handle(update('Mis domicilios'),port,session)).text,/No tienes domicilios ficticios/);
 assert.equal(deliveryReads,1);
 assert.match((await entry.handle(update('confirmo'),port,session)).text,/Primero cotiza/);
 await entry.handle(update('pagar'),port,session);assert.equal(pickupPreviews,0);
 assert.equal(session.nativeFoodBasket.catalogReview,undefined);
 const denied=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async(u,work)=>{await work('token');throw Error('TELEGRAM_NATIVE_ACCOUNT_DENIED');}}});
 const before=structuredClone(session);await denied.handle(update('quita producto 1'),port,session);assert.deepEqual(session,before);
 assert.match((await entry.handle(update('quita producto 1'),port,session)).text,/quité/);
 assert.deepEqual(session.nativeFoodBasket.catalogCart,[]);
});

test('native Food delivery stages M12 options and signs the complete customized shipment amount',async()=>{
 const {schemaDigest}=await import('../src/modules/whatsapp/modifiers.ts');
 const {quoteOrder}=await import('../src/modules/orders/pricing.ts');
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:9};
 const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'1000'}]}],digest=schemaDigest(groups),selections=[{groupId:'salsa',optionIds:['especial']}],labels=['Salsa: Especial'];
 const flags={previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false};
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>offer,modifierPreview:{describe:async()=>({...flags,version:1,baseUnitMinor:'10000',groups,schemaDigest:digest}),preview:async()=>({...flags,schemaDigest:digest,version:1,baseUnitMinor:'10000',extraUnitMinor:'1000',illustrativeUnitMinor:'11000',quantity:2,labels,itemsMinor:'22000',serviceFeeMinor:'1540',illustrativeTotalMinor:'23540',currency:'MXN'})}};
 const place={id:'44444444-4444-4444-8444-444444444444',version:1,label:'DEMO Centro'};
 const proof={fingerprint:'a'.repeat(64),signature:'b'.repeat(64),expires:Date.now()+240000};
 let wrong=false,confirms=0;
 const pricing=unit=>Object.fromEntries(Object.entries(quoteOrder({lines:[{unitMinor:unit,quantity:2}],fulfillment:'delivery',deliveryFeeMinor:3900n,driverBaseMinor:3200n,tipMinor:0n})).map(([k,v])=>[k,String(v)]));
 const response=(token,input)=>{
  assert.equal(token,'native-token');assert.equal(input.placeId,place.id);
  assert.deepEqual(input.choices,[{variantId:offer.variantId,schemaDigest:digest,selections}]);
  return {source:'native_fixed_lab_tariff',tariffVersion:'fixed-lab-v1-3900-3200',testOnly:true,commercialReady:false,coverageChecked:true,orderCreated:false,stockReserved:false,paymentAuthorized:false,placeId:place.id,placeVersion:1,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:'10000',quantity:2,name:offer.name+' — '+offer.label}],configured:[{variantId:offer.variantId,schemaDigest:digest,selections,labels,unitMinor:wrong?'11001':'11000'}],baseQuote:pricing(10000n),quote:pricing(11000n),review:proof};
 };
 const deliveryPreview={places:async()=>[place],quote:async(token,input)=>response(token,input),confirm:async(token,input,r)=>{confirms++;assert.deepEqual(r,proof);return {...response(token,input),estimateConfirmed:true};}};
 const entry=createNativeFoodEntry({env,allowed,deliveryPreview,registration:{withCustomer:async(u,work)=>work('native-token')}});
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'delivery'};
 await entry.handle(update('busca tacos'),port,session);
 const shown=await entry.handle(update('personalizar 1'),port,session);
 const code=shown.text.match(/cotizar personalización 1 ([a-f0-9]{12}) cantidad/)[1];
 const preview=await entry.handle(update('cotizar personalización 1 '+code+' cantidad 2 opciones 1'),port,session);
 assert.match(preview.text,/vista previa sin envío/);assert.doesNotMatch(preview.text,/Total de prueba|para recoger/);
 assert.match((await entry.handle(update('guardar personalización 1 '+code+' cantidad 2 opciones 1'),port,session)).text,/Guardé 2/);
 assert.equal(session.nativeFoodBasket.catalogCustomBasket[0].quantity,2);
 const list=await entry.handle(update('Mis domicilios'),port,session);
 const placeCode=list.text.match(/cotizar domicilio 1 ([a-f0-9]{12})/)[1];
 const cmd='cotizar domicilio 1 '+placeCode;
 const reviewed=await entry.handle(update(cmd),port,session);
 assert.match(reviewed.text,/\$274\.40 MXN/);assert.match(reviewed.text,/firmada vigente/);
 assert.equal(session.nativeFoodBasket.deliveryReview.status,'reviewed');
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/firmada confirmada/);assert.equal(confirms,1);
 wrong=true;assert.match((await entry.handle(update(cmd),port,session)).text,/No pude verificar/);assert.equal(session.nativeFoodBasket.deliveryReview,undefined);
 wrong=false;await entry.handle(update(cmd),port,session);
 await entry.handle(update('quitar personalización 1'),port,session);
 assert.equal(session.nativeFoodBasket.deliveryReview,undefined);
 assert.equal(session.nativeFoodBasket.catalogCustomBasket,undefined);
 assert.match((await entry.handle(update('confirmar envío'),port,session)).text,/Primero cotiza/);assert.equal(confirms,1);
});

test('native Food chat checkout uses confirmed server cart and recovers pending order without a second preparation',async()=>{
 const offer={storeId:'11111111-1111-4111-8111-111111111111',branchId:'22222222-2222-4222-8222-222222222222',variantId:'33333333-3333-4333-8333-333333333333',name:'Tacos al pastor',label:'Orden',storeName:'DEMO',branchName:'Centro',priceMinor:'50000',version:1,tracked:true,stock:9};
 const cart={storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,quantity:1,expectedVariantVersion:1}]};
 const port={discover:async()=>[],search:async()=>[offer],read:async()=>offer,modifierPreview:{describe:async()=>({previewOnly:true,version:1,baseUnitMinor:'50000',groups:[]})},preview:async()=>({source:'real_m6_and_m1_read_contracts',commercialReady:false,m6StockReserved:false,paymentConfirmed:false,storeId:offer.storeId,branchId:offer.branchId,lines:[{variantId:offer.variantId,expectedVersion:1,unitMinor:'50000',quantity:1,name:'Tacos al pastor — Orden'}],quote:{policyVersion:'pilot-2026-12-v4-17pct-7pct-cap2500',itemsMinor:'50000',serviceFeeMinor:'2500',deliveryFeeMinor:'0',tipMinor:'0',totalMinor:'52500'}})};
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:Date.now(),role:'customer'},nativeFoodMode:'pickup'};
 const config={...env,TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
 const orderId='44444444-4444-4444-8444-444444444444',sessionId='cs_test_fixture12345',expires=new Date(Date.now()+2000000).toISOString();
 let pending=null,prepares=0,issues=0,fail=true,badUrl=false;
 const pickupCheckout={recover:async token=>{assert.equal(token,'internal-token');return pending;},prepare:async(token,input)=>{assert.equal(token,'internal-token');assert.deepEqual(input.cart,cart);assert.equal(input.review.status,'confirmed');assert.equal(input.confirmed,true);prepares++;return pending={orderId,totalMinor:'52500',status:'awaiting_payment',checkoutExpiresAt:expires,testOnly:true,commercialReady:false,paymentConfirmed:false};},issue:async(token,id)=>{assert.equal(token,'internal-token');assert.equal(id,orderId);issues++;if(fail)throw Error('lost provider response');return {orderId,totalMinor:'52500',sessionId,url:(badUrl?'https://example.test/':'https://checkout.stripe.com/c/pay/')+sessionId,expiresAt:expires,paymentConfirmed:false,testOnly:true,commercialReady:false,providerSessionCreated:true};}};
 const registration={withCustomer:async(u,work)=>work('internal-token')};
 assert.throws(()=>createNativeFoodEntry({env,allowed,registration,pickupCheckout}),/CHAT_CHECKOUT_DISABLED/);
 const entry=createNativeFoodEntry({env:config,allowed,registration,pickupCheckout});
 assert.match((await entry.handle(update('Pagar'),port,session)).text,/Primero revisa/);
 await entry.handle(update('dame un taco al pastor'),port,session);
 await entry.handle(update('Mi carrito'),port,session);
 assert.match((await entry.handle(update('Pagar'),port,session)).text,/Primero revisa/);
 assert.equal(prepares,0);
 assert.match((await entry.handle(update('sí, confirmo'),port,session)).text,/Pagar/);
 assert.equal(prepares,0);
 assert.match((await entry.handle(update('Pagar'),port,session)).text,/Puede existir/);
 assert.equal(prepares,1);assert.equal(issues,1);
 const restored=cleanSession(session,true);
 assert.equal(restored.nativeFoodBasket.catalogReview,undefined);
 fail=false;badUrl=true;
 assert.match((await entry.handle(update('Recuperar pago'),port,restored)).text,/No pude verificar/);
 badUrl=false;
 const link=await entry.handle(update('Recuperar pago'),port,restored);
 assert.match(link.text,/Recuperé tu pedido/);assert.match(link.text,/Pago pendiente/);assert.doesNotMatch(link.text,/internal-token/);
 assert.equal(link.reply_markup.inline_keyboard[0][0].url,'https://checkout.stripe.com/c/pay/'+sessionId);
 assert.equal(prepares,1);assert.equal(issues,3);
 assert.equal(await entry.handle(update('Pagar',{chat:{type:'group',id:17}}),port,restored),null);
 pending=null;
 assert.match((await entry.handle(update('Pagar'),port,restored)).text,/Primero revisa/);
 assert.equal(prepares,1);
});
