/** Real staff HTML and JS, synthetic API only. DB auth is separately exercised in M11. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
import {createDineInStaffHandler} from '../modules/integration/adapters/dine-in-staff-http.mjs';
Object.assign(process.env,{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_DINE_IN_TABLES_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_TABLES_ONLY'});
let handler;const server=createServer((req,res)=>handler(req,res));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port,origin='http://127.0.0.1:'+port;
handler=await createDineInStaffHandler({qrKey:Buffer.alloc(32,1),botUsername:'SyntheticTalaBot'},port,()=>{throw Error('no network');},null);
const engine=process.env.TALA_UX_ENGINE==='webkit'?webkit:chromium;let browser;
try{
 browser=await engine.launch({headless:true});await mkdir('ux-lab-artifacts',{recursive:true});
 for(const width of [320,390,1024]){
  const context=await browser.newContext({viewport:{width,height:844}});let phase=0,registered=false,rotated=false;
  const table={tableId:'11111111-1111-4111-8111-111111111111',label:'Mesa 12',capacity:12,guestCount:10,sessionId:'22222222-2222-4222-8222-222222222222',sessionVersion:1,version:1};
  const order={orderId:'33333333-3333-4333-8333-333333333333',tableId:table.tableId,sessionId:table.sessionId,tableLabel:table.label,version:1,lines:[{quantity:2,name:'Tacos',modifierLabels:['Salsa: Verde']}]};
  const states=['received','confirmed','preparing','ready','delivered'],actions=['confirmed','preparing','ready','delivered'];
  const errors=[],unexpected=[];
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
   if(route.request().method()!=='POST')return route.continue();
   try{const p=route.request().postDataJSON();assert.equal(p.sessionToken,'fixture');assert.equal(p.storeId,'store');assert.equal(p.branchId,'branch');
    if(p.action==='list')return route.fulfill({json:{orders:phase===4?[]:[{...order,status:states[phase],version:phase+1}],tables:[table],nextCursor:null,nextOrderCursor:null}});
    if(p.action==='advance'){assert.equal(p.target,actions[phase]);assert.equal(p.expectedVersion,phase+1);phase++;return route.fulfill({json:{status:states[phase]}});}
    if(p.action==='register-table'){assert.equal(p.label,'Nueva');assert.equal(p.capacity,12);assert.match(p.operationId,/^[a-f0-9-]{36}$/);registered=true;return route.fulfill({json:{label:p.label,qrLink:'https://t.me/SyntheticTalaBot?start=t1_fixture'}});}
    if(p.action==='rotate-qr'){assert.equal(p.tableId,table.tableId);rotated=true;return route.fulfill({json:{label:table.label,qrLink:'https://t.me/SyntheticTalaBot?start=t1_rotated'}});}
    if(p.action==='pending-payments')return route.fulfill({json:{payments:[{intentId:order.orderId,orderId:order.orderId,remoteKnown:false}],truncated:false}});
    if(p.action==='inspect-payment')return route.fulfill({json:{events:[],scanComplete:true,orderId:order.orderId,paymentId:order.orderId}});
    throw Error('unexpected '+p.action);
   }catch(e){unexpected.push(String(e));return route.fulfill({status:500,json:{}});}
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto(origin+'/mesa/personal');await page.getByLabel('Sesión de personal').fill('fixture');await page.getByLabel('Restaurante').fill('store');await page.getByLabel('Sucursal').fill('branch');await page.getByRole('button',{name:'Actualizar'}).click();
  await page.getByText('2 × Tacos · Salsa: Verde',{exact:true}).waitFor();
  for(const label of ['Confirmar','Empezar preparación','Marcar listo','Marcar servido'])await page.getByRole('button',{name:label,exact:true}).click();
  await page.getByText('Sin comandas abiertas.').waitFor();assert.equal(phase,4);
  await page.getByLabel('Nombre de mesa').fill('Nueva');await page.getByLabel('Capacidad').fill('12');await page.getByRole('button',{name:'Registrar mesa'}).click();await page.getByLabel('Enlace de acceso a mesa').waitFor();assert.ok(registered);
  await page.getByRole('button',{name:'Renovar código QR'}).click();await page.getByText('Enlace para QR · Mesa 12').waitFor();assert.ok(rotated);
  await page.getByRole('button',{name:'Revisar pagos pendientes'}).click();await page.getByRole('button',{name:'Buscar eventos Stripe TEST'}).click();await page.getByText(/no demuestra que Stripe no haya cobrado/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  await page.screenshot({path:'ux-lab-artifacts/'+engine.name()+'-'+width+'-cocina-mesas.png',fullPage:true});await context.close();
 }
 console.log('TALA_DINE_IN_STAFF_BROWSER_PASS '+engine.name());
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
