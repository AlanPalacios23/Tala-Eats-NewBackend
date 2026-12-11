import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {createPrivateStreetMapLab} from '../adapters/private-street-map-lab.js';
test('local street tile contract denies by default and falls back on provider errors',async()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_LOCAL_TILE_APPROVAL:'I_APPROVE_PRIVATE_OSM_TILE_PREVIEW_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));Object.assign(process.env,flags);
 const header=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(header);header.write('IHDR',12);header.writeUInt32BE(256,16);header.writeUInt32BE(256,20);
 let calls=0,fail=false;
 const server=createServer((req,res)=>{calls++;assert.match(req.url??'',/^\/\d+\/\d+\/\d+\.png$/);if(fail){res.writeHead(302,{location:'http://127.0.0.1:1/'}).end();return;}res.writeHead(200,{'Content-Type':'image/png'}).end(header);});
 try{
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const map=createPrivateStreetMapLab((server.address() as AddressInfo).port),geometry=[[-103.7,20.65],[-103.699,20.651],[-103.698,20.651]] as const;
  delete process.env.TALA_LOCAL_TILE_APPROVAL;assert.equal(await map(geometry),null);assert.equal(calls,0);
  process.env.TALA_LOCAL_TILE_APPROVAL=flags.TALA_LOCAL_TILE_APPROVAL;
  const view=await map(geometry);assert.ok(view);assert.equal(view.kind,'street_route');assert.ok(view.tiles.length<=4);assert.ok(view.tiles.every(t=>t.data.startsWith('data:image/png;base64,')));assert.ok(view.points.every(p=>p.every(n=>n>=0&&n<=100)));
  assert.doesNotMatch(JSON.stringify(view),/127\.0\.0\.1|103\.7|20\.65/);
  fail=true;assert.equal(await map(geometry),null);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
