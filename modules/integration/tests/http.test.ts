import test from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {createIntegrationLabHttpServer} from '../src/http-lab.js';
import {DATABASES,type DbKey} from '../src/admission.js';
import {IntegrationError} from '../src/events.js';
const urls=():Record<DbKey,string>=>Object.fromEntries(
 Object.entries(DATABASES).map(([key,db])=>[key,
  'postgresql://integration_ci:only_ci@127.0.0.1:5432/'+db])
) as Record<DbKey,string>;
test('M11 read-only shell reports source assembly without exposing writes',async()=>{
 const server=createIntegrationLabHttpServer({
  env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',
   CORE_V2_INTEGRATION_WRITES_ENABLED:'false'},dbUrls:urls()
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try{
  const health=await fetch(base+'/v1/integration/health');
  assert.equal(health.status,200);
  const body=await health.json() as Record<string,unknown>;
  assert.equal(body.tenSourcesAssembled,true);
  assert.equal(body.tenRealPortsConnected,false);
  assert.equal(body.commercialReady,false);
  assert.equal(health.headers.get('cache-control'),'private, no-store');
  const list=await fetch(base+'/v1/integration/modules');
  const data=await list.json() as {modules:Array<{sourceCopied:boolean}>};
  assert.equal(data.modules.length,10);
  assert.ok(data.modules.every(x=>x.sourceCopied));
  assert.equal((await fetch(base+'/v1/payments',{method:'POST',
   headers:{'content-type':'application/json'},body:'{}'})).status,404);
  assert.equal((await fetch(base+'/v1/integration/modules?admin=true')).status,404);
 }finally{
  await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
 }
});
test('M11 shell cannot run in production even with valid DB names',()=>{
 const original=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='production';
  assert.throws(()=>createIntegrationLabHttpServer({
   env:{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab'},
   dbUrls:urls()
  }),e=>e instanceof IntegrationError&&e.code==='M11_COMMERCIAL_DISABLED');
 }finally{
  if(original===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=original;
 }
});

test('local admin read-only UI requires explicit admission and independent authentication',async()=>{
 const {createLocalAdminAuthenticator}=await import('../src/admin-view-lab.js');
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 const secret='a'.repeat(64);let reads=0;
 const orders=Object.fromEntries(['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'].map(k=>[k,1]));
 const checkout=Object.fromEntries(['started','reserved','order_created','payment_created','verified','review','expired'].map(k=>[k,2]));
 const server=createIntegrationLabHttpServer({env:flags,dbUrls:urls(),admin:{authenticateHost:createLocalAdminAuthenticator(secret),read:async()=>{reads++;return {orders:{...orders,private:99},checkout,asOf:new Date().toISOString(),testOnly:true,commercialReady:false};}}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port,headers={Authorization:'Basic '+Buffer.from('admin:'+secret).toString('base64')};
 try{
  assert.equal((await fetch(base+'/admin-lab/snapshot')).status,401);assert.equal(reads,0);
  assert.equal((await fetch(base+'/admin-lab/',{headers})).status,200);
  assert.equal((await fetch(base+'/admin-lab/app.js',{headers})).status,200);
  assert.equal((await fetch(base+'/admin-lab/snapshot',{headers:{...headers,'X-Forwarded-For':'1.2.3.4'}})).status,403);
  assert.equal((await fetch(base+'/admin-lab/snapshot',{method:'POST',headers})).status,405);assert.equal(reads,0);
  const result=await fetch(base+'/admin-lab/snapshot',{headers});assert.equal(result.status,200);assert.equal(reads,1);assert.equal(result.headers.get('cache-control'),'private, no-store');assert.doesNotMatch(await result.text(),/private|secret/);
  delete process.env.TALA_ADMIN_VIEW_APPROVAL;assert.equal((await fetch(base+'/admin-lab/snapshot',{headers})).status,404);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('admin browser login has local origin, bounded form, HttpOnly cookie and logout without commercial actions',async()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 const token='b'.repeat(43);let logged=false,attempts=0;
 const server=createIntegrationLabHttpServer({env:flags,dbUrls:urls(),admin:{authenticateHost:async req=>logged&&req.headers.cookie==='tala_admin_lab='+token?{canReadAdmin:true}:null,read:async()=>{throw Error('not tested')},browserLogin:{login:async p=>{attempts++;if(p.totpCode!=='123456')throw Error('denied');logged=true;return token},logout:async()=>{logged=false}}}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port,form=new URLSearchParams({email:'fixture@example.test',password:'synthetic',totpCode:'123456'});
 const headers={Origin:base,'Content-Type':'application/x-www-form-urlencoded'};
 try{
  const loginPage=await fetch(base+'/admin-lab/');assert.equal(loginPage.headers.get('referrer-policy'),'same-origin');assert.match(await loginPage.text(),/Acceso administrativo/);
  assert.equal((await fetch(base+'/admin-lab/snapshot')).status,401);
  assert.equal((await fetch(base+'/admin-lab/login',{method:'POST',body:form,headers:{...headers,Origin:'https://example.org'}})).status,403);assert.equal(attempts,0);
  assert.equal((await fetch(base+'/admin-lab/login',{method:'POST',body:form,headers:{...headers,Origin:'null'}})).status,403);assert.equal(attempts,0);
  const login=await fetch(base+'/admin-lab/login',{method:'POST',body:form,headers,redirect:'manual'});assert.equal(login.status,303);assert.match(login.headers.get('set-cookie')??'',/HttpOnly; SameSite=Strict; Max-Age=900/);assert.equal(attempts,1);
  const cookie='tala_admin_lab='+token;
  assert.match(await (await fetch(base+'/admin-lab/',{headers:{Cookie:cookie}})).text(),/Cerrar sesión/);
  assert.equal((await fetch(base+'/admin-lab/snapshot',{method:'POST',headers:{...headers,Cookie:cookie}})).status,405);
  const logout=await fetch(base+'/admin-lab/logout',{method:'POST',headers:{...headers,Cookie:cookie},redirect:'manual'});assert.equal(logout.status,303);assert.match(logout.headers.get('set-cookie')??'',/Max-Age=0/);
  assert.equal((await fetch(base+'/admin-lab/snapshot',{headers:{Cookie:cookie}})).status,401);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('incident admin requires current cookie, explicit approval, same origin and exact closure fields',async()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB',TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 const token='b'.repeat(43),orderId='11111111-1111-4111-8111-111111111111',incidentId='22222222-2222-4222-8222-222222222222';
 let calls=0,reviews=0,active=true;
 const server=createIntegrationLabHttpServer({env:flags,dbUrls:urls(),admin:{authenticateHost:async req=>active&&req.headers.cookie==='tala_admin_lab='+token?{canReadAdmin:true}:null,read:async()=>{throw Error('not tested')},browserLogin:{login:async()=>token,logout:async()=>{active=false}},incidents:{list:async()=>({incidents:[{orderId,incidentId,reason:'other',reportedAt:new Date().toISOString(),status:'delivered',version:'5'}],testOnly:true,commercialReady:false}),review:async input=>{reviews++;assert.equal(input.sessionToken,token);return {orderId,incidentId,reviewRecorded:true,replayed:false,testOnly:true,commercialReady:false};},close:async input=>{calls++;assert.equal(input.sessionToken,token);return {orderId,incidentId,closed:true,replayed:false,testOnly:true,commercialReady:false};}}}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port,headers={Cookie:'tala_admin_lab='+token,Origin:base,'Content-Type':'application/json'},payload={orderId,incidentId,expectedVersion:'5'};
 try{
  assert.equal((await fetch(base+'/admin-lab/incidents')).status,401);
  assert.equal((await fetch(base+'/admin-lab/incidents',{headers})).status,200);
  assert.match(await (await fetch(base+'/admin-lab/',{headers})).text(),/Incidencias de entrega/);
  const send=(body:object,h=headers)=>fetch(base+'/admin-lab/incidents/close',{method:'POST',headers:h,body:JSON.stringify(body)});
  assert.equal((await send(payload,{...headers,Origin:'https://other.example'})).status,403);
  assert.equal((await send({...payload,refund:true})).status,400);
  assert.equal(calls,0);assert.equal((await send(payload)).status,200);assert.equal(calls,1);
  const review=(decision:string)=>fetch(base+'/admin-lab/incidents/review',{method:'POST',headers,body:JSON.stringify({...payload,decision})});
  assert.equal((await review('refund')).status,400);assert.equal(reviews,0);assert.equal((await review('custody_review')).status,200);assert.equal(reviews,1);
  active=false;assert.equal((await send(payload)).status,401);assert.equal(calls,1);assert.equal((await review('custody_review')).status,401);assert.equal(reviews,1);
  delete process.env.TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL;assert.equal((await fetch(base+'/admin-lab/incidents',{headers})).status,404);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
