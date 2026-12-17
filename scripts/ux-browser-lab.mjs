/** Real browser UI acceptance with synthetic intercepted API responses.
 * No Telegram network, customer data, Stripe, database writes or deployment.
 * API/auth and actual DB projections remain covered by the existing suites.
 */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
import {createMiniAppServer} from '../src/modules/telegram/miniapp-server.mjs';
import {createIntegrationLabHttpServer} from '../modules/integration/src/http-lab.ts';
import {DATABASES} from '../modules/integration/src/admission.ts';
// The real M4 authenticator is exercised by isolated DB tests; browser uses synthetic login transport.
const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB'};
Object.assign(process.env,flags);
const orders=Object.fromEntries(['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'].map(k=>[k,1]));
const checkout=Object.fromEntries(['started','reserved','order_created','payment_created','verified','review','expired'].map(k=>[k,2]));
const secret='a'.repeat(43),dbUrls=Object.fromEntries(Object.entries(DATABASES).map(([key,name])=>[key,'postgresql://ci:fixture@127.0.0.1:15451/'+name]));
const admin=createIntegrationLabHttpServer({env:flags,dbUrls,admin:{authenticateHost:async req=>req.headers.cookie==='tala_admin_lab='+secret?{canReadAdmin:true}:null,browserLogin:{login:async p=>{if(p.email!=='fixture@example.test'||p.password!=='synthetic-only'||p.totpCode!=='123456')throw Error('fixture denied');return secret},logout:async()=>{}},read:async()=>({orders,checkout,asOf:new Date().toISOString(),testOnly:true,commercialReady:false})}});
const mini=createMiniAppServer({token:'synthetic-ui-fixture',allowed:new Set(),state:{get:()=>({})}});
const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port))});
const close=server=>new Promise(resolve=>server.close(()=>resolve()));
const orderId='11111111-1111-4111-8111-111111111111';
const receipt={orderId,status:'on_the_way',fulfillment:'delivery',paymentStatus:'paid',itemsMinor:'10000',serviceFeeMinor:'700',deliveryFeeMinor:'3500',tipMinor:'0',totalMinor:'14200',lines:[{name:'Tacos al pastor',quantity:2,lineTotalMinor:'10000'}]};
const cart=['2 × Tacos al pastor'];
const merchantOrder={orderId,version:'1',status:'received',fulfillment:'delivery',restaurant:'Restaurante de prueba',lines:[{quantity:2,name:'Tacos al pastor'}]};
const offer={index:1,name:'Tacos al pastor',restaurant:'Restaurante de prueba',branch:'Centro',label:'Orden',priceMinor:'5000',maxQuantity:5,compatible:true,category:'Tacos',description:'Descripción sintética',photo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX3sAAAAASUVORK5CYII='};
const catalogCart=[{name:'Agua fresca',restaurant:'Restaurante de prueba',quantity:2,priceMinor:'2000'}];
const customOffer={...offer,modifier:{schemaDigest:'a'.repeat(64),groups:[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'500'}]}],previewOnly:true}};
const customReview={fingerprint:'b'.repeat(64),signature:'c'.repeat(64),expires:Date.now()+300000},customEvidence='22222222-2222-4222-8222-222222222222';
const photoProduct={storeId:'33333333-3333-4333-8333-333333333333',productId:'44444444-4444-4444-8444-444444444444',name:'Tacos al pastor',store:'Restaurante de prueba',hasPhoto:false};
let basket=[],reviewed=false,confirmed=false,uploaded=false;
const fixtureApi=(path,p)=>{
 if(path==='/telegram/api/native-grid'){
  const rows=Array.from({length:6},(_,i)=>({key:String(i+1).padStart(24,'0'),name:'Patrocinado LAB '+(i+1),branch:'Centro',pickup:true,delivery:true,photo:i===0?offer.photo:null,photoLabel:i===0?'Tacos al pastor':null}));
  if(p.action==='directory'){assert.deepEqual(Object.keys(p).sort(),['action','initData']);return {readOnly:true,mode:'pickup',sponsored:rows,restaurants:[{key:'a'.repeat(24),name:'Orgánico LAB',branch:'Centro',pickup:true,delivery:false}]};}
  if(p.action==='menu'){assert.deepEqual(Object.keys(p).sort(),['action','initData','restaurantKey']);assert.equal(p.restaurantKey,rows[0].key);return {readOnly:true,mode:'pickup',restaurant:rows[0],offers:[{name:offer.name,label:offer.label,priceMinor:offer.priceMinor,photo:offer.photo,description:offer.description}]};}
  throw Error('Unexpected native grid action');
 }
 if(path==='/telegram/api/catalog'&&p.key==='custom-fixture'){
  const result=()=>({key:'custom-fixture',revision:'custom-'+basket.length,offers:[customOffer],cart:[],customBasket:basket.slice(),customCheckoutEnabled:true,directoryEnabled:true});
  if(p.action==='view')return result();
  if(p.action==='customStage'){assert.equal(p.revision,'custom-0');assert.equal(p.index,1);assert.deepEqual(p.selections,[{groupId:'salsa',optionIds:['verde']}]);basket=[{index:1,name:offer.name,quantity:1,labels:['Salsa: Verde']}];return result();}
  if(p.action==='customQuote'){assert.equal(p.basket,true);assert.equal(p.couponCode,'LAB10');assert.equal('lines' in p,false);reviewed=true;return {...result(),customQuote:{review:customReview,lines:[{name:offer.name,quantity:1,labels:['Salsa: Verde']}],itemsMinor:'5500',serviceFeeMinor:'385',discountMinor:'550',totalMinor:'5335'}};}
  if(p.action==='customConfirm'){assert.ok(reviewed);assert.deepEqual(p.review,customReview);confirmed=true;return {...result(),customConfirmation:{evidenceId:customEvidence,totalMinor:'5335'}};}
  if(p.action==='customSimulate'){assert.ok(confirmed);assert.equal(p.evidenceId,customEvidence);assert.deepEqual(p.review,customReview);basket=[];return {...result(),customReceipt:{orderId,totalMinor:'5335'}};}
 }
 if(path==='/telegram/api/demo-operator'&&p.role==='merchant'&&p.action==='photo-products')return {products:[{...photoProduct,hasPhoto:uploaded}]};
 if(path==='/telegram/api/demo-operator'&&p.role==='merchant'&&p.action==='photo-upload'){assert.equal(p.storeId,photoProduct.storeId);assert.equal(p.productId,photoProduct.productId);const bytes=Buffer.from(p.pngBase64,'base64');assert.ok(bytes.length>50&&bytes.length<=100000);assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);uploaded=true;return {photoId:photoProduct.productId,status:'ready',primary:true,testOnly:true,commercialReady:false};}

 if(path==='/telegram/api/view')return p.space==='customer'?{demoAccount:true,demoPurchase:true,offlinePayment:true,digitalDelivery:true,deliveryPurchase:true,visualCatalog:true,cart,checkout:{id:'fixture-review',totalMinor:'10700'}}:{demoOperator:true};
 if(path==='/telegram/api/demo-account'){if(p.action==='dashboard')return {registered:true,identityVerified:true,displayName:'Cliente de prueba',orders:[receipt]};if(p.action==='orders')return {orders:[receipt]};if(p.action==='delivery-places')return {places:[{id:'fixture-destination',label:'Destino ficticio'}]};}
 if(path==='/telegram/api/demo-operator'){if(p.role==='merchant'&&p.action==='queue')return {orders:[merchantOrder],balanceEnabled:true,photoEnabled:true};if(p.role==='driver'&&p.action==='presence')return {online:true,activeDeliveries:1,capacity:3,presenceVersion:'1',digitalDeliveryEnabled:true,balanceEnabled:true};if(p.role==='driver'&&p.action==='deliveries')return {orders:[{orderId,version:'1',status:'on_the_way'}],digitalDeliveryEnabled:true,trackingShareEnabled:true};}
 if(path==='/telegram/api/catalog'&&p.action==='view')return {key:p.key,revision:'fixture',offers:p.key==='cart'?[]:[offer],cart:catalogCart,summary:null,directoryEnabled:true};
 if(path==='/telegram/api/catalog'&&p.action==='search'&&p.key==='cart'&&p.query==='pizza')return {key:'fixture-global',revision:'fixture-global',offers:[{...offer,name:'Pizza de prueba',restaurant:'Otro restaurante',compatible:false}],cart:catalogCart,summary:null,directoryEnabled:true};
 if(path==='/telegram/api/catalog'&&p.action==='directory')return {key:p.key,revision:'fixture',offers:[],cart:catalogCart,summary:null,directoryEnabled:true,restaurants:[{key:'a'.repeat(24),name:'Restaurante de prueba',branch:'Centro',pickup:true,delivery:false}],sponsored:[{key:'b'.repeat(24),name:'Restaurante patrocinado de prueba',branch:'Centro',pickup:true,delivery:false}]};
 if(path==='/telegram/api/catalog'&&p.action==='menu'&&p.restaurantKey==='a'.repeat(24))return {key:'fixture',revision:'fixture-menu',offers:p.offset===8?[{...offer,name:'Quesadilla de prueba'}]:p.query==='tacos'?[offer]:[offer],cart:catalogCart,summary:null,directoryEnabled:true,menuOffset:p.offset??0,menuQuery:p.query??'',menuNextOffset:p.offset===8||p.query?null:8,restaurant:{key:p.restaurantKey,name:'Restaurante de prueba',branch:'Centro',pickup:true,delivery:false}};
 throw Error('Unexpected UI request: '+path+'/'+p.action);
};
const browserType=process.env.TALA_UX_ENGINE==='webkit'?webkit:chromium;
const engine=browserType.name(),output=process.env.TALA_UX_OUTPUT??'ux-lab-artifacts';
let browser;
try{
 const [miniOrigin,adminOrigin]=await Promise.all([listen(mini),listen(admin)]);
 await mkdir(output,{recursive:true});browser=await browserType.launch({headless:true});
 for(const [width,height] of [[320,720],[390,844],[1024,900]]){
  const context=await browser.newContext({viewport:{width,height},colorScheme:width===390?'dark':'light'});
  const errors=[],unexpected=[];basket=[];reviewed=false;confirmed=false;uploaded=false;
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin==='https://telegram.org'&&url.pathname==='/js/telegram-web-app.js')return route.fulfill({contentType:'application/javascript',body:'window.Telegram={WebApp:{initData:"synthetic-only",ready(){},expand(){},close(){}}};'});
   if(url.origin===miniOrigin&&url.pathname.startsWith('/telegram/api/')){try{const data=fixtureApi(url.pathname,route.request().postDataJSON());return route.fulfill({json:data});}catch{unexpected.push(url.pathname);return route.fulfill({status:500,json:{error:'UNEXPECTED_FIXTURE_ACTION'}});}}
   if(url.origin===miniOrigin||url.origin===adminOrigin)return route.continue();
   unexpected.push(url.origin);return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  async function capture(name){
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name+' horizontal overflow at '+width);
   assert.deepEqual(errors,[],name+' page errors');assert.deepEqual(unexpected,[],name+' unexpected network');
   await page.screenshot({path:output+'/'+engine+'-'+width+'-'+name+'.png',fullPage:true,animations:'disabled'});
  }
  await page.goto(miniOrigin+'/telegram/?space=customer');
  await page.getByRole('button',{name:'A domicilio',exact:true}).waitFor();
  await page.getByRole('button',{name:'A domicilio',exact:true}).click();
  await page.getByRole('button',{name:'Elegir entrega a domicilio'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Simular pago y crear pedido'}).count(),0);
  await page.getByRole('button',{name:'Historial (0)',exact:true}).click();
  await page.getByText('Todavía no tienes pedidos finalizados.').waitFor();
  await page.getByRole('button',{name:'Activos (1)',exact:true}).click();
  await page.getByRole('button',{name:'Ver seguimiento'}).waitFor();const detail=page.getByText('Ver productos, cargos y progreso',{exact:true});await detail.click();await page.getByText('Restaurante aceptó',{exact:true}).waitFor();await detail.click();await capture('cliente');
  // Native browse is independent of the legacy catalog and never exposes purchase controls.
  await page.goto(miniOrigin+'/telegram/?space=customer&view=native-grid');
  const tile=page.getByRole('button',{name:'Ver menú de Patrocinado LAB 1 · Centro',exact:true});
  await tile.waitFor();
  assert.equal(await page.locator('.native-grid-card').count(),7);
  assert.equal(await page.locator('.native-grid-badge').count(),6);
  const grid=page.locator('.native-grid').first();
  assert.equal(await grid.evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),2);
  const positions=await grid.locator('.native-grid-card').evaluateAll(e=>e.map(x=>({x:x.getBoundingClientRect().x,y:x.getBoundingClientRect().y})));
  assert.ok(positions[0].x<positions[1].x&&Math.abs(positions[0].y-positions[1].y)<1);
  assert.ok(positions[2].y>positions[0].y);
  await tile.locator('img').waitFor();await capture('native-grid-directory');
  await tile.locator('img').click();
  await page.getByRole('heading',{name:'Patrocinado LAB 1',exact:true}).waitFor();
  await page.getByText('Tacos al pastor — Orden',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/Agregar|Pagar|Confirmar|Comprar/}).count(),0);
  await page.getByText(/Para elegir y comprar, vuelve al chat/).waitFor();
  await capture('native-grid-menu');
  await page.getByRole('button',{name:'Ver restaurantes',exact:true}).click();await tile.waitFor();
  await capture('native-grid-return');
  await page.goto(miniOrigin+'/telegram/?space=customer&view=catalog&key=fixture');
  await page.getByText('Tacos al pastor',{exact:true}).waitFor();await page.getByRole('img',{name:'Fotografía de Tacos al pastor'}).waitFor();await page.getByText('Descripción',{exact:true}).click();await page.getByText('Descripción sintética',{exact:true}).waitFor();await capture('catalogo');await page.getByRole('button',{name:'Ver restaurantes',exact:true}).click();await page.getByRole('heading',{name:'Restaurantes disponibles'}).waitFor();await page.getByRole('heading',{name:'Restaurantes patrocinados'}).waitFor();await page.getByText('Publicidad · Selección de prueba',{exact:true}).waitFor();await capture('restaurantes');await page.getByRole('button',{name:'Ver menú de Restaurante de prueba · Centro'}).click();await page.getByRole('heading',{name:'Restaurante de prueba',exact:true}).waitFor();await page.getByRole('heading',{name:'Tacos al pastor',exact:true}).waitFor();await capture('menu-restaurante');await page.getByRole('button',{name:'Más productos',exact:true}).click();await page.getByRole('heading',{name:'Quesadilla de prueba',exact:true}).waitFor();await page.getByRole('button',{name:'Productos anteriores',exact:true}).click();await page.getByRole('heading',{name:'Tacos al pastor',exact:true}).waitFor();await page.getByRole('searchbox',{name:'Buscar comida'}).fill('tacos');await page.getByRole('button',{name:'Buscar',exact:true}).click();await page.getByRole('heading',{name:'Tacos al pastor',exact:true}).waitFor();
  // Returning from a scoped menu must open unscoped discovery, without losing the cart.
  await page.getByRole('button',{name:'Buscar platillos',exact:true}).click();
  await page.getByText('¿Qué se te antoja hoy?',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Restaurante de prueba',exact:true}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'Tacos al pastor',exact:true}).count(),0);
  await page.getByText('2 × Agua fresca',{exact:true}).waitFor();
  await page.getByRole('searchbox',{name:'Buscar comida'}).fill('pizza');
  await page.getByRole('button',{name:'Buscar',exact:true}).click();
  await page.getByRole('heading',{name:'Pizza de prueba',exact:true}).waitFor();
  await page.getByText('2 × Agua fresca',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Agregar Pizza de prueba de Otro restaurante'}).isDisabled(),true);
  assert.deepEqual(unexpected,[],'catalog navigation must use the intended API scope');
  await page.goto(miniOrigin+'/telegram/?space=customer&view=catalog&key=custom-fixture');
  // Open the collapsed modifier section just as a customer would.
  await page.getByText('Personalizar platillo',{exact:true}).click();
  await page.getByRole('radio',{name:/Verde/}).check();await page.getByRole('button',{name:'Guardar en selección'}).click();
  await page.getByRole('heading',{name:'Mi selección personalizada'}).waitFor();await page.getByRole('textbox',{name:'Cupón para la selección'}).fill('LAB10');
  await page.getByRole('button',{name:'Revisar selección completa'}).click();await page.getByText('Total: $53.35',{exact:true}).waitFor();await capture('checkout-personalizado');
  await page.getByRole('button',{name:'Confirmar pedido personalizado'}).click();await page.getByRole('heading',{name:'Confirmación guardada'}).waitFor();await page.getByRole('button',{name:'Simular pago'}).click();await page.getByRole('heading',{name:'Pedido de prueba recibido'}).waitFor();await capture('checkout-recibo');
  assert.ok(reviewed&&confirmed);
  await page.goto(miniOrigin+'/telegram/?space=merchant');
  await page.getByRole('button',{name:'Aceptar pedido'}).waitFor();
  await page.getByRole('button',{name:'Listos',exact:true}).click();
  await page.getByText('No hay pedidos en esta categoría.').waitFor();
  await page.getByRole('button',{name:'Nuevos',exact:true}).click();
  await page.getByRole('button',{name:'Aceptar pedido'}).waitFor();await capture('restaurante');
  await page.getByRole('button',{name:'Gestionar fotografías'}).click();
  await page.getByRole('heading',{name:'Tacos al pastor',exact:true}).waitFor();await capture('carga-fotografias');
  const jpeg=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=160;c.height=120;const ctx=c.getContext('2d');ctx.fillStyle='#b45309';ctx.fillRect(0,0,160,120);return c.toDataURL('image/jpeg').split(',')[1]});
  await page.locator('input[type=file]').setInputFiles({name:'fixture.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')});
  await page.getByRole('button',{name:'Cargar foto principal'}).click();await page.getByText('Fotografía verificada y publicada en el catálogo de prueba.',{exact:true}).waitFor();assert.equal(uploaded,true);await capture('foto-verificada');
  await page.goto(miniOrigin+'/telegram/?space=driver');
  await page.getByText('Estás en línea',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Consultar mis entregas'}).click();
  await page.getByRole('button',{name:'Confirmar entrega'}).waitFor();await capture('repartidor');
  await page.goto(adminOrigin+'/admin-lab/');
  await page.getByRole('heading',{name:'Acceso administrativo'}).waitFor();await capture('admin-login');
  await page.getByLabel('Correo electrónico').fill('fixture@example.test');await page.getByLabel('Contraseña').fill('synthetic-only');await page.getByLabel('Código de autenticación').fill('123456');const loginResponse=page.waitForResponse(r=>r.url()===adminOrigin+'/admin-lab/login'&&r.request().method()==='POST');await page.getByRole('button',{name:'Iniciar sesión'}).click();const login=await loginResponse;assert.equal(login.status(),303,'admin native form must receive a redirect after verified login');
  await page.getByText('Pedidos activos',{exact:true}).waitFor();assert.equal(await page.locator('#summary article').count(),4);
  await page.getByRole('link',{name:'Pagos',exact:true}).click();await page.getByText('Operaciones de checkout, no ingresos ni saldo disponible.').waitFor();await capture('admin');const logoutResponse=page.waitForResponse(r=>r.url()===adminOrigin+'/admin-lab/logout'&&r.request().method()==='POST');await page.getByRole('button',{name:'Cerrar sesión'}).click();assert.equal((await logoutResponse).status(),303,'admin native logout must receive a redirect');await page.getByRole('heading',{name:'Acceso administrativo'}).waitFor();
  await context.close();
 }
 process.stdout.write('TALA_UX_BROWSER_PASS '+engine+'\n');
}finally{await browser?.close();await Promise.all([close(mini),close(admin)]);}
