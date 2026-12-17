import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {request} from 'node:http';
import {nativeGridView,nativeGridButton,nativeGridCSS,nativeGridScript} from '../src/modules/telegram/native-visual-grid.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {createMiniAppServer} from '../src/modules/telegram/miniapp-server.mjs';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const offers=Array.from({length:9},(_,i)=>({storeId:id(i+1),branchId:id(i+21),variantId:id(i+41),name:'Tacos',label:'Orden',storeName:'Restaurante '+(i+1),branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10}));
const row=o=>({key:createHash('sha256').update(JSON.stringify([o.storeId,o.branchId])).digest('hex').slice(0,24),name:o.storeName,branch:o.branchName,pickup:true,delivery:true});
const rows=offers.map(row);
const photo='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
const port=()=>({directoryPage:async()=>({restaurants:rows,sponsored:rows.slice(0,8)}),menu:async k=>{const i=rows.findIndex(r=>r.key===k);return {restaurant:rows[i],offers:[offers[i]]};},read:async r=>offers.find(o=>o.variantId===r.variantId),present:async()=>({photo,description:'Ficha LAB'})});
const mini={url:'https://food.example.test/telegram/',port:18288};
test('P4.4 bounded sponsored grid, canonical menu and read-only action contract',async()=>{
 const p=port(),d=await nativeGridView(p,{action:'directory'},'pickup');
 assert.equal(d.readOnly,true);assert.equal(d.sponsored.length,6);assert.equal(d.sponsored[0].photo,photo);assert.deepEqual(d.restaurants,[rows[8]]);
 const m=await nativeGridView(p,{action:'menu',restaurantKey:d.sponsored[0].key},'pickup');
 assert.equal(m.offers.length,1);assert.equal(m.offers[0].priceMinor,'10000');assert.equal(m.restaurant.key,rows[0].key);
 for(const payload of [{action:'add',restaurantKey:rows[0].key},{action:'menu',restaurantKey:'bad'},{action:'directory',quantity:1}])await assert.rejects(nativeGridView(p,payload,'pickup'),/INVALID_REQUEST/);
 await assert.rejects(nativeGridView(p,{action:'menu',restaurantKey:rows[7].key},'pickup'),/OPERATION_FAILED/);
 assert.match(nativeGridCSS,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(nativeGridScript,/card\.onclick=\(\)=>load\('menu',r\.key\)/);
 assert.doesNotThrow(()=>new Function(nativeGridScript));
 assert.equal(new URL(nativeGridButton(mini).inline_keyboard[0][0].web_app.url).searchParams.get('view'),'native-grid');
});
test('P4.4 refreshed approval and stock, branch and photo verification',async()=>{
 const p=port();let calls=0;p.directoryPage=async()=>({restaurants:rows,sponsored:++calls===1?rows.slice(0,8):rows.slice(1,8)});
 p.present=async()=>({photo:'https://example.test/image.png'});
 const d=await nativeGridView(p,{action:'directory'},'pickup');
 assert.ok(d.sponsored.every(r=>r.key!==rows[0].key&&r.photo===null));assert.equal(d.sponsored.length,5);
 const q=port();q.read=async()=>({...offers[0],stock:0});
 assert.deepEqual((await nativeGridView(q,{action:'menu',restaurantKey:rows[0].key},'pickup')).offers,[]);
 const k=port();k.directoryPage=async()=>({restaurants:[{...rows[0],delivery:false}],sponsored:[]});
 assert.deepEqual((await nativeGridView(k,{action:'directory'},'delivery')).restaurants,[]);
});
test('P4.4 native account proof required; session and basket unchanged',async()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const session={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:1,role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:{catalogCart:[{...offers[0],quantity:1}]}},before=structuredClone(session);
 let proof=0;const make=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
 const entry=make(async(u,work)=>{proof++;assert.equal(u.message.from.id,17);return work('internal');});
 assert.equal((await entry.browseVerified(17,session,port(),{action:'directory'})).readOnly,true);
 assert.deepEqual(session,before);assert.equal(proof,1);
 await assert.rejects(entry.browseVerified(18,session,port(),{action:'directory'}),/ROLE_REQUIRED/);
 await assert.rejects(make(async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');}).browseVerified(17,session,port(),{action:'directory'}),/TELEGRAM_NATIVE_ACCOUNT_REQUIRED/);
 assert.deepEqual(session,before);
});
test('P4.4 existing Mini App route verifies origin, signed initData and invokes only native browse',async()=>{
 const token='synthetic-grid-fixture',allowed=new Set(['17']);let reads=0;
 const server=createMiniAppServer({token,allowed,mini,state:{get:id=>({id})},nativeGrid:async(id,s,p)=>{reads++;assert.equal(id,17);assert.equal(s.id,17);return nativeGridView(port(),p,'pickup');}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const fields={auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:17,is_bot:false})};
 const check=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
 const hash=createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(check).digest('hex');
 const initData=new URLSearchParams({...fields,hash}).toString();
 const post=(payload,origin='https://food.example.test')=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:server.address().port,path:'/telegram/api/native-grid',method:'POST',headers:{host:'food.example.test',origin,'content-type':'application/json'}},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(body)}));});req.on('error',reject);req.end(JSON.stringify(payload));});
 try{
  const ok=await post({initData,action:'directory'});assert.equal(ok.status,200);assert.equal(ok.body.sponsored.length,6);
  assert.equal((await post({initData,action:'directory'},'https://wrong.example.test')).status,403);
  assert.notEqual((await post({initData:'invalid',action:'directory'})).status,200);assert.equal(reads,1);
  assert.equal((await post({initData,action:'add'})).status,400);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
