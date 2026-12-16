import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {createLocalOsrmRouteLab} from '../adapters/local-osrm-route-lab.js';
test('private local route adapter validates OSRM protocol, rejects redirects and never fabricates ETA',async()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_OSRM_ROUTE_APPROVAL:'I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 let mode='ok',calls=0;
 const server=createServer((req,res)=>{
  calls++;assert.match(req.url??'',/^\/route\/v1\/driving\/-103\.700000,20\.650000;-103\.690000,20\.650000\?/);
  if(mode==='redirect'){res.writeHead(302,{location:'http://127.0.0.1:1/'}).end();return;}
  res.setHeader('content-type','application/json');
  if(mode==='missing'){res.end(JSON.stringify({code:'NoRoute'}));return;}
  res.end(JSON.stringify({code:'Ok',routes:[{distance:1500.1,duration:240.5,geometry:{type:'LineString',coordinates:mode==='bad'?[[999,20.65],[-103.69,20.65]]:[[-103.7,20.65],[-103.69,20.65]]}}]}));
 });
 try{
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const route=createLocalOsrmRouteLab({port:(server.address() as AddressInfo).port}),input={origin:{latitude:20.65,longitude:-103.7},destination:{latitude:20.65,longitude:-103.69}};
  delete process.env.TALA_OSRM_ROUTE_APPROVAL;
  await assert.rejects(route(input),/ROUTE_DISABLED/);assert.equal(calls,0);
  process.env.TALA_OSRM_ROUTE_APPROVAL=flags.TALA_OSRM_ROUTE_APPROVAL;
  const r=await route(input);assert.equal(r.distanceMeters,1501);assert.equal(r.durationSeconds,241);assert.equal(r.trafficVerified,false);assert.equal(r.commercialReady,false);
  for(const next of ['bad','missing','redirect']){mode=next;await assert.rejects(route(input),/ROUTE_UNAVAILABLE/);}
  assert.throws(()=>createLocalOsrmRouteLab({port:80}),/CONFIG_INVALID/);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
