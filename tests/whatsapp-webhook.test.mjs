import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import pg from 'pg';
import {buildReplyPayload,chooseLabReply,graphMessageRequest,serviceWindowOpen} from '../src/modules/whatsapp/replies.ts';
import {persistInbound} from '../src/modules/whatsapp/inbox.ts';
import {enqueueLabReplies,sendOneLabReply,quarantineStaleLabSends} from '../src/modules/whatsapp/outbox.ts';
import {WHATSAPP_PATH,signatureValid,parseInbound,createWhatsAppLabHandler} from '../src/modules/whatsapp/webhook.ts';
const cfg={appSecret:randomBytes(32).toString('hex'),verifyToken:randomBytes(32).toString('hex'),
 wabaId:'12345678901',phoneNumberId:'12345678902',allowedSenders:['5212345678901'],inboxKey:randomBytes(32)};
const payload=(id='wamid.'+randomUUID().replaceAll('-',''),text='Hola, quiero ordenar')=>({
 object:'whatsapp_business_account',entry:[{id:cfg.wabaId,changes:[{field:'messages',
 value:{messaging_product:'whatsapp',metadata:{phone_number_id:cfg.phoneNumberId},
 messages:[{id,from:cfg.allowedSenders[0],timestamp:'1796660000',type:'text',text:{body:text}}]}}]}]});
const raw=x=>Buffer.from(JSON.stringify(x));
const sig=x=>'sha256='+createHmac('sha256',cfg.appSecret).update(x).digest('hex');
test('M12 raw HMAC rejects tampering, malformed and missing signatures',()=>{
 const b=raw(payload());assert.equal(signatureValid(b,sig(b),cfg.appSecret),true);
 assert.equal(signatureValid(Buffer.concat([b,Buffer.from(' ')]),sig(b),cfg.appSecret),false);
 assert.equal(signatureValid(b,undefined,cfg.appSecret),false);
 assert.equal(signatureValid(b,'sha256=00',cfg.appSecret),false);
});
test('M12 strict WABA / phone scope and sender allowlist; no status as text',()=>{
 const p=payload();assert.equal(parseInbound(raw(p),cfg).length,1);
 p.entry[0].id='999999999';assert.throws(()=>parseInbound(raw(p),cfg));p.entry[0].id=cfg.wabaId;
 const v=p.entry[0].changes[0].value;v.metadata.phone_number_id='999999999';
 assert.throws(()=>parseInbound(raw(p),cfg));v.metadata.phone_number_id=cfg.phoneNumberId;
 v.messages[0].from='5211111111111';assert.deepEqual(parseInbound(raw(p),cfg),[]);
 delete v.messages;v.statuses=[{status:'delivered'}];assert.deepEqual(parseInbound(raw(p),cfg),[]);
 assert.throws(()=>parseInbound(Buffer.from('{'),cfg));
});
test('M12 refuses unsafe runtime without mounting public webhook',()=>{
 const previous=process.env.NODE_ENV;process.env.NODE_ENV='production';
 try{assert.throws(()=>createWhatsAppLabHandler({...cfg,pool:{}}),/M12_LAB_CONFIG_DENIED/);}
 finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
});
const url=process.env.PG_CI_URL??'';
const enabled=/\/tala_core_v2_test$/.test(url);
test('M12 loopback handshake, durable encrypted inbox, parallel duplicates and conflict', {skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const prev={node:process.env.NODE_ENV,runtime:process.env.CORE_V2_INTEGRATION_RUNTIME,public:process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED};
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const server=createServer(createWhatsAppLabHandler({...cfg,pool}));
 try{
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const endpoint='http://127.0.0.1:'+server.address().port+WHATSAPP_PATH;
  const query='?hub.mode=subscribe&hub.challenge=123456&hub.verify_token=';
  assert.equal(await (await fetch(endpoint+query+cfg.verifyToken)).text(),'123456');
  assert.equal((await fetch(endpoint+query+'wrong')).status,403);
  const p=payload(),b=raw(p),post=(bytes,signature)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':signature},body:bytes});
  assert.equal((await post(b,'sha256='+'0'.repeat(64))).status,403);
  const responses=await Promise.all(Array.from({length:12},()=>post(b,sig(b))));
  assert.ok(responses.every(x=>x.status===200));
  const provider=p.entry[0].changes[0].value.messages[0].id;
  const hash=createHmac('sha256',cfg.inboxKey).update('m12/id/v1\0'+provider).digest('hex');
  const rows=await pool.query('SELECT encrypted_payload FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash]);
  assert.equal(rows.rowCount,1);
  assert.equal(rows.rows[0].encrypted_payload.includes(Buffer.from(cfg.allowedSenders[0])),false);
  assert.equal(rows.rows[0].encrypted_payload.includes(Buffer.from('Hola, quiero ordenar')),false);
  const changed=raw(payload(provider,'Cambio de contenido'));
  assert.equal((await post(changed,sig(changed))).status,503);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash])).rows[0].n,1);
  await pool.query('DELETE FROM tala_whatsapp_v2.inbox WHERE message_hash=$1',[hash]);
 }finally{
  await new Promise(resolve=>server.close(resolve));await pool.end();
  for(const [key,value] of [['NODE_ENV',prev.node],['CORE_V2_INTEGRATION_RUNTIME',prev.runtime],['CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED',prev.public]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});

test('M12 reply payloads validate buttons, destination and Graph endpoint',()=>{
 const reply=chooseLabReply({text:'hola'});
 const request=graphMessageRequest(cfg.phoneNumberId,'v25.0',cfg.allowedSenders[0],reply);
 assert.equal(request.url,'https://graph.facebook.com/v25.0/'+cfg.phoneNumberId+'/messages');
 assert.equal(request.body.type,'interactive');
 assert.equal(request.body.interactive.action.buttons.length,3);
 assert.throws(()=>buildReplyPayload('https://invalid',reply));
 assert.throws(()=>buildReplyPayload(cfg.allowedSenders[0],{...reply,buttons:[...reply.buttons,reply.buttons[0]]}));
 const text=chooseLabReply({text:'food.orders',kind:'button'});
 assert.equal(text.type,'text');assert.match(text.body,/identidad/);
 const p=payload();const m=p.entry[0].changes[0].value.messages[0];
 m.type='interactive';m.interactive={type:'button_reply',button_reply:{id:'food.orders',title:'Mis pedidos'}};
 assert.equal(parseInbound(raw(p),cfg)[0].kind,'button');
});
test('M12 service window rejects future, invalid and expired timestamps',()=>{
 const now=1796660000000;
 assert.equal(serviceWindowOpen('1796660000',now),true);
 assert.equal(serviceWindowOpen(String(now/1000-86399),now),true);
 assert.equal(serviceWindowOpen(String(now/1000-86400),now),false);
 assert.equal(serviceWindowOpen('1796660001',now),false);
 assert.equal(serviceWindowOpen('bad',now),false);
});
test('M12 durable reply queue claims once, quarantines uncertainty and expires old messages',{skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const config={...cfg,pool,graphVersion:'v25.0'};
 const m=(age=0)=>({providerId:'wamid.'+randomUUID().replaceAll('-',''),sender:cfg.allowedSenders[0],timestamp:String(Math.floor(Date.now()/1000)-age),text:'hola'});
 const calls=[];
 const transport=async req=>{calls.push(req);return {providerId:'wamid.'+randomUUID().replaceAll('-','')}};
 try{
  const first=m();await persistInbound(config,[first,first]);
  assert.equal(await enqueueLabReplies(config),1);
  assert.equal(await enqueueLabReplies(config),0);
  const results=await Promise.all(Array.from({length:8},()=>sendOneLabReply(config,transport)));
  assert.equal(results.filter(x=>x==='accepted').length,1);assert.equal(calls.length,1);
  assert.equal(calls[0].body.to,first.sender);
  await persistInbound(config,[m()]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,async()=>{throw Error('simulated timeout')}),'uncertain');
  assert.equal(await sendOneLabReply(config,transport),'empty');assert.equal(calls.length,1);
  await persistInbound(config,[m(86401)]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'expired');assert.equal(calls.length,1);
  const crash=m();await persistInbound(config,[crash]);await enqueueLabReplies(config);
  await pool.query("UPDATE tala_whatsapp_v2.outbox SET state='sending',claim_id=gen_random_uuid(),claimed_at=clock_timestamp()-interval '6 minutes' WHERE state='queued'");
  assert.equal(await quarantineStaleLabSends(config),1);
  assert.equal(await sendOneLabReply(config,transport),'empty');
  const counts=await pool.query('SELECT state,count(*)::int AS n FROM tala_whatsapp_v2.outbox GROUP BY state ORDER BY state');
  assert.deepEqual(counts.rows,[{state:'accepted',n:1},{state:'expired',n:1},{state:'uncertain',n:2}]);
 }finally{
  await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});
 }
});

test('M12 contextual guest memory, M4 session pairing, replay and revocation', {skip:!enabled||!process.env.USERS_CI_URL,timeout:120000},async()=>{
 const {linkWhatsAppCustomerLab,revokeWhatsAppCustomerLab}=await import('../modules/integration/adapters/whatsapp-identity-lab.ts');
 const {registerCredentialedPendingUser,loginLabUser,logoutLabSession}=await import('../modules/users/src/auth.ts');
 const {issueLabEmailChallenge,verifyLabEmailChallenge}=await import('../modules/users/src/store.ts');
 const pool=new pg.Pool({connectionString:url,max:8});
 const usersPool=new pg.Pool({connectionString:process.env.USERS_CI_URL,max:4});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const senders=['5212345678911','5212345678912'];
 const whatsapp={...cfg,inboxKey:randomBytes(32),pool,graphVersion:'v25.0',allowedSenders:senders};
 const pepper=randomBytes(32),mailSecret=randomBytes(32),config={whatsapp,usersPool,usersPasswordPepper:pepper};
 const id=()=>randomUUID();
 const msg=(sender,text,age=0)=>({providerId:'wamid.'+id().replaceAll('-',''),sender,timestamp:String(Math.floor(Date.now()/1000)-age),text});
 const captured=[];
 const transport=async req=>{captured.push(req.body);return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(sender,text,age=0){
  await persistInbound(whatsapp,[msg(sender,text,age)]);
  await enqueueLabReplies(whatsapp);
  const count=captured.length;
  const result=await sendOneLabReply(whatsapp,transport);
  return {result,body:captured[count]};
 }
 const email='wa.'+id()+'@example.test',password='TalaM12-Lab#2026Clave Segura';
 try{
  const first=await talk(senders[0],'restaurantes');
  assert.equal(first.result,'accepted');assert.match(first.body.text.body,/catálogo/);
  assert.match((await talk(senders[0],'cuanto cuesta')).body.text.body,/catálogo/);
  assert.equal((await talk(senders[1],'cuanto cuesta')).body.type,'interactive');
  assert.equal((await talk(senders[0],'ayuda',60)).result,'expired');
  await pool.query("UPDATE tala_whatsapp_v2.conversations SET expires_at=clock_timestamp()-interval '1 second' WHERE sender_hash=$1",[createHmac('sha256',whatsapp.inboxKey).update('m12/sender/v1\0'+senders[0]).digest('hex')]);
  assert.equal((await talk(senders[0],'cuanto cuesta')).body.type,'interactive');
  const pair=await talk(senders[0],'vincular cuenta');
  const code=pair.body.text.body.match(/\b[a-f0-9]{32}\b/)[0];
  await assert.rejects(linkWhatsAppCustomerLab(config,{sessionToken:'invalid',code}));
  const created=await registerCredentialedPendingUser(usersPool,{email,displayName:'Prueba WhatsApp',password,secret:pepper,idempotencyKey:id()});
  const proof=await issueLabEmailChallenge(usersPool,{userId:created.user.id,secret:mailSecret});
  await verifyLabEmailChallenge(usersPool,{userId:created.user.id,actorId:created.user.id,token:proof.token,secret:mailSecret,expectedVersion:1,idempotencyKey:id()});
  const login=await loginLabUser(usersPool,{email,password,secret:pepper});
  const expired=(await talk(senders[1],'vincular cuenta')).body.text.body.match(/\b[a-f0-9]{32}\b/)[0];
  await pool.query("UPDATE tala_whatsapp_v2.pairing_challenges SET expires_at=clock_timestamp()-interval '1 second' WHERE code_hash=$1",[createHmac('sha256',whatsapp.inboxKey).update('m12/pair/v1\0'+expired).digest('hex')]);
  await assert.rejects(linkWhatsAppCustomerLab(config,{sessionToken:login.sessionToken,code:expired}),/M12_PAIRING_DENIED/);
  const results=await Promise.allSettled(Array.from({length:4},()=>linkWhatsAppCustomerLab(config,{sessionToken:login.sessionToken,code})));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.deepEqual(results.find(x=>x.status==='fulfilled').value,{linked:true,authorizationGranted:false});
  const links=await pool.query('SELECT sender_hash,m4_customer_id FROM tala_whatsapp_v2.customer_links WHERE m4_customer_id=$1',[created.user.id]);
  assert.equal(links.rowCount,1);assert.notEqual(links.rows[0].sender_hash,senders[0]);
  assert.equal((await revokeWhatsAppCustomerLab(config,{sessionToken:login.sessionToken})).revoked,true);
  assert.equal((await revokeWhatsAppCustomerLab(config,{sessionToken:login.sessionToken})).revoked,false);
  await logoutLabSession(usersPool,{sessionToken:login.sessionToken,secret:pepper});
  await assert.rejects(revokeWhatsAppCustomerLab(config,{sessionToken:login.sessionToken}));
 }finally{
  await Promise.all([pool.end(),usersPool.end()]);
  keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});
 }
});

test('M12 real M6 Food discovery, isolated carts, V4 quote and stale offer rejection',{skip:!enabled||!process.env.RESTAURANTS_CI_URL,timeout:120000},async()=>{
 const {createWhatsAppFoodCatalogLab}=await import('../modules/integration/adapters/whatsapp-food-catalog-lab.ts');
 const {createStore,createBranch,setBranchHours,changeStoreStatus}=await import('../modules/restaurants/src/stores.ts');
 const {createProduct,createVariant,setVariantPrice,adjustStock}=await import('../modules/restaurants/src/catalog.ts');
 const pool=new pg.Pool({connectionString:url,max:8});
 const restaurants=new pg.Pool({connectionString:process.env.RESTAURANTS_CI_URL,max:4});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const previous=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const senders=['5212345678921','5212345678922'];
 const foodCatalog=createWhatsAppFoodCatalogLab(restaurants);
 const config={...cfg,pool,inboxKey:randomBytes(32),allowedSenders:senders,graphVersion:'v25.0',foodCatalog};
 const id=()=>randomUUID(),tag='taco'+id().slice(0,8);
 async function merchant(kind='restaurant',city='tala',stock=5){
  const actor={actorId:id()};
  const store=await createStore(restaurants,actor,{operationId:id(),slug:'wa-'+id().slice(0,15),name:'Restaurante '+tag,kind});
  const branch=await createBranch(restaurants,actor,{storeId:store.id,operationId:id(),name:'Sucursal Centro',address:'Calle de prueba 123',city,pickupEnabled:true,deliveryEnabled:false});
  await setBranchHours(restaurants,actor,{storeId:store.id,branchId:branch.id,expectedVersion:1,days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
  const product=await createProduct(restaurants,actor,{storeId:store.id,operationId:id(),name:tag,category:'Comida'});
  const variant=await createVariant(restaurants,actor,{storeId:store.id,productId:product.id,operationId:id(),label:'Orden familiar',priceCents:25000,stockQuantity:stock,trackStock:true});
  await changeStoreStatus(restaurants,actor,{storeId:store.id,expectedVersion:1,status:'ready'});
  if(stock===0)throw Error('fixture uses stocked merchant');
  return {actor,store,branch,variant};
 }
 const sent=[];
 const transport=async req=>{sent.push(req.body);return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(sender,text){
  const input={providerId:'wamid.'+id().replaceAll('-',''),sender,timestamp:String(Math.floor(Date.now()/1000)),text};
  await persistInbound(config,[input,input]);await enqueueLabReplies(config);
  const n=sent.length;
  assert.equal(await sendOneLabReply(config,transport),'accepted');
  assert.equal(sent.length,n+1);
  return sent[n].text.body;
 }
 try{
  const a=await merchant(),b=await merchant();
  await merchant('grocery');await merchant('restaurant','tequila');
  const found=await foodCatalog.search(tag);
  assert.equal(found.length,2);
  assert.ok(found.every(x=>[a.branch.id,b.branch.id].includes(x.branchId)));
  assert.ok(!JSON.stringify(found).includes(a.actor.actorId));
  assert.match(await talk(senders[0],'restaurantes'),/Restaurantes de prueba abiertos/);
  const listing=await talk(senders[0],'buscar '+tag);
  const refs=[...listing.matchAll(/^([a-f0-9]{8}) · /gm)].map(x=>x[1]);
  assert.equal(refs.length,2);
  assert.match(await talk(senders[1],'agregar '+refs[0]+' 2'),/no está disponible/);
  assert.match(await talk(senders[0],'agregar '+refs[0]+' 2'),/Agregué 2/);
  assert.match(await talk(senders[0],'agregar '+refs[1]+' 1'),/otra|otro/);
  assert.match(await talk(senders[0],'carrito'),/Total estimado: \$525\.00 MXN/);
  assert.match(await talk(senders[0],'cantidad '+refs[0]+' 1'),/Cantidad actualizada a 1/);
  assert.match(await talk(senders[0],'carrito'),/Total estimado: \$267\.50 MXN/);
  assert.match(await talk(senders[0],'cantidad '+refs[0]+' 10'),/disponibilidad cambió/);
  assert.match(await talk(senders[0],'cantidad '+refs[0]+' 2'),/Cantidad actualizada a 2/);
  assert.match(await talk(senders[1],'carrito'),/vacío/);
  const current=found.find(x=>x.variantId===found[0].variantId);
  const chosen=current.branchId===a.branch.id?a:b;
  await setVariantPrice(restaurants,chosen.actor,{storeId:chosen.store.id,variantId:chosen.variant.id,expectedVersion:1,priceCents:26000});
  assert.match(await talk(senders[0],'carrito'),/carrito cambió/);
  assert.match(await talk(senders[0],'agregar '+refs[0]+' 1'),/precio o la disponibilidad cambió/);
  assert.match(await talk(senders[0],'quitar '+refs[0]),/eliminado/);
  const soldOut=chosen===a?b:a;
  await adjustStock(restaurants,soldOut.actor,{storeId:soldOut.store.id,variantId:soldOut.variant.id,operationId:id(),delta:-5,reason:'waste'});
  assert.equal((await foodCatalog.search(tag)).length,1);
  assert.equal((await foodCatalog.read({storeId:soldOut.store.id,branchId:soldOut.branch.id,variantId:soldOut.variant.id})),null);
  assert.match(await talk(senders[0],'vaciar carrito'),/Vacié/);
  const stock=await foodCatalog.read({storeId:chosen.store.id,branchId:chosen.branch.id,variantId:chosen.variant.id});
  assert.equal(stock.stock,5,'drafts never reserve stock');
 }finally{
  await Promise.all([pool.end(),restaurants.end()]);
  keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i]});
 }
});

test('M12 native order webhook accepts MXN decimal display prices and rejects invalid or duplicate lines',async()=>{
 const {parseNativeOrder}=await import('../src/modules/whatsapp/native-order.ts');
 const sku='te-food-'+'a'.repeat(40);
 const order={catalog_id:'12345678901',product_items:[{product_retailer_id:sku,quantity:'2',item_price:'250.50',currency:'MXN'}]};
 assert.deepEqual(parseNativeOrder(order),{catalogId:order.catalog_id,items:[{retailerId:sku,quantity:2,displayMinor:'25050'}]});
 const p=payload();const m=p.entry[0].changes[0].value.messages[0];m.type='order';m.order=order;
 assert.equal(parseInbound(raw(p),cfg)[0].kind,'order');
 assert.equal(parseInbound(raw(p),cfg)[0].order.items[0].displayMinor,'25050');
 for(const patch of [{currency:'USD'},{quantity:'0'},{quantity:11},{item_price:'250.001'},{item_price:-1},{product_retailer_id:'fake'}]){
  assert.throws(()=>parseNativeOrder({...order,product_items:[{...order.product_items[0],...patch}]}));
 }
 assert.throws(()=>parseNativeOrder({...order,product_items:[order.product_items[0],order.product_items[0]]}));
});
test('M12 native cart imports atomically through simulated catalog and live LAB offer checks',{skip:!enabled,timeout:90000},async()=>{
 const {retailerId}=await import('../src/modules/whatsapp/meta-catalog.ts');
 const {stageCatalogItem,simulateOneCatalogSync}=await import('../src/modules/whatsapp/meta-sync.ts');
 const {parseNativeOrder}=await import('../src/modules/whatsapp/native-order.ts');
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const id=()=>randomUUID(),sender='5212345678941',catalogId='12345678991',origin='https://catalog.example.test';
 const offer={storeId:id(),branchId:id(),variantId:id(),storeName:'Restaurante LAB',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:5,tracked:true};
 const other={...offer,branchId:id(),variantId:id()};
 let current={...offer};
 const config={...cfg,pool,inboxKey:randomBytes(32),graphVersion:'v25.0',allowedSenders:[sender],nativeCatalogId:catalogId,catalogId,assetOrigin:origin,
 approvedAsset:async()=>({imageUrl:origin+'/image.webp',productUrl:origin+'/food',description:'Orden de tacos',brand:'LAB'}),
 foodCatalog:{discover:async()=>[],search:async()=>[],read:async ref=>ref.variantId===offer.variantId?current:ref.variantId===other.variantId?other:null}};
 const sku=retailerId(offer),sku2=retailerId(other);
 const item=(s=sku,price='250.00')=>({product_retailer_id:s,quantity:2,item_price:price,currency:'MXN'});
 const received=[];
 const transport=async req=>{received.push(req.body.text.body);return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(data,kind='order',providerId='wamid.'+id().replaceAll('-','')){
  const m={providerId,sender,timestamp:String(Math.floor(Date.now()/1000)),text:kind==='order'?'native_cart':data,...(kind==='order'?{kind,order:parseNativeOrder(data)}:{})};
  await persistInbound(config,[m,m]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'accepted');return received.at(-1);
 }
 const order=(items=[item()],catalog_id=catalogId)=>({catalog_id,product_items:items});
 try{
  await stageCatalogItem(config,offer);await stageCatalogItem(config,other);
  assert.match(await talk(order()),/pendientes de sincronización/);
  await simulateOneCatalogSync(config,async()=>({id:'12345678993'}));
  await simulateOneCatalogSync(config,async()=>({id:'12345678994'}));
  assert.match(await talk(order([item()],'12345678992')),/No puedo importar/);
  assert.match(await talk(order([item(sku,'1.00')])),/precio del catálogo cambió/);
  assert.match(await talk(order([item(),item(sku2)])),/por restaurante y sucursal/);
  assert.match(await talk('carrito','text'),/vacío/);
  const imported=await talk(order());
  assert.match(imported,/Total estimado: \$525\.00 MXN/);
  const line=imported.match(/^([a-f0-9]{8}) · /m)[1];
  const review=await talk('revisar carrito','text');
  const code=review.match(/confirmar carrito ([a-f0-9]{16})/)[1];
  assert.match(await talk('confirmar carrito '+code,'text'),/Confirmaste el contenido/);
  assert.match(await talk('confirmar carrito '+code,'text'),/no es válida o ya fue utilizada/);
  const nextCode=(await talk('revisar carrito','text')).match(/confirmar carrito ([a-f0-9]{16})/)[1];
  assert.match(await talk('cantidad '+line+' 1','text'),/Cantidad actualizada a 1/);
  assert.match(await talk('confirmar carrito '+nextCode,'text'),/no es válida/);
  assert.match(await talk('cantidad '+line+' 2','text'),/Cantidad actualizada a 2/);
  const stale=(await talk('revisar carrito','text')).match(/confirmar carrito ([a-f0-9]{16})/)[1];
  current={...offer,priceMinor:'26000',version:2};
  assert.match(await talk('confirmar carrito '+stale,'text'),/carrito cambió/);
  current={...offer};
  assert.match(await talk(order()),/carrito activo/);
  assert.match(await talk('carrito','text'),/Total estimado: \$525\.00 MXN/);
  assert.match(await talk('vaciar carrito','text'),/Vacié/);
  current={...offer,stock:1};
  assert.match(await talk(order()),/ya no está disponible/);
  assert.match(await talk('carrito','text'),/vacío/);
  current={...offer,priceMinor:'26000',version:2};
  assert.match(await talk(order()),/precio del catálogo cambió/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M12 native product list builds the official interactive message shape',()=>{
 const ids=['te-food-'+'a'.repeat(40),'te-food-'+'b'.repeat(40)];
 const reply={type:'products',body:'Elige productos de prueba',catalogId:'12345678901',retailerIds:ids};
 const message=buildReplyPayload(cfg.allowedSenders[0],reply);
 assert.equal(message.type,'interactive');
 assert.equal(message.interactive.type,'product_list');
 assert.equal(message.interactive.action.catalog_id,reply.catalogId);
 assert.deepEqual(message.interactive.action.sections[0].product_items,ids.map(id=>({product_retailer_id:id})));
 assert.throws(()=>buildReplyPayload(cfg.allowedSenders[0],{...reply,retailerIds:[ids[0],ids[0]]}));
});

test('M12 modifier definitions and Flow response contracts reject untrusted options',async()=>{
 const {validateModifierGroups,applyModifierGroup,priceModifiers}=await import('../src/modules/whatsapp/modifiers.ts');
 const {parseModifierFlowResponse}=await import('../src/modules/whatsapp/flow-reply.ts');
 const groups=validateModifierGroups([{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'roja',title:'Roja',extraMinor:'0'}]},{id:'extras',title:'Extras',min:0,max:1,options:[{id:'queso',title:'Queso',extraMinor:'1500'}]}]);
 assert.equal(priceModifiers(groups).valid,false);
 assert.throws(()=>applyModifierGroup(groups,undefined,'salsa',[]));
 assert.throws(()=>applyModifierGroup(groups,undefined,'salsa',['verde','roja']));
 assert.throws(()=>applyModifierGroup(groups,undefined,'extras',['fake']));
 assert.throws(()=>validateModifierGroups([{...groups[0],options:[{id:'bad',title:'Bad',extraMinor:'-1'}]}]));
 const selected=applyModifierGroup(groups,applyModifierGroup(groups,undefined,'salsa',['verde']),'extras',['queso']);
 assert.equal(priceModifiers(groups,selected).extraMinor,1500n);
 assert.equal(priceModifiers(groups,selected).valid,true);
 assert.equal(priceModifiers(validateModifierGroups([{...groups[0],title:'Salsa nueva'},groups[1]]),selected).valid,false);
 const token='a'.repeat(48);
 assert.deepEqual(parseModifierFlowResponse(JSON.stringify({flow_token:token,options:['queso']})),{flowToken:token,options:['queso']});
 assert.throws(()=>parseModifierFlowResponse(JSON.stringify({flow_token:token,options:['queso'],price:0})));
 const p=payload();const m=p.entry[0].changes[0].value.messages[0];m.type='interactive';m.interactive={type:'nfm_reply',nfm_reply:{response_json:JSON.stringify({flow_token:token,options:['queso']})}};
 assert.equal(parseInbound(raw(p),cfg)[0].kind,'flow');
 const built=buildReplyPayload(cfg.allowedSenders[0],{type:'modifier_flow',body:'Personaliza',flowId:'12345678901',token,product:'Tacos',group:'Extras',options:[{id:'queso',title:'Queso (+$15.00)'}]});
 assert.equal(built.interactive.action.parameters.mode,'draft');
 assert.equal(built.interactive.action.parameters.flow_action_payload.screen,'CUSTOMIZE');
});
test('M12 modifiers and draft Flow integrate with cart V4, one-time token and stale schema',{skip:!enabled,timeout:90000},async()=>{
 const {setModifierGroupsLab}=await import('../src/modules/whatsapp/modifiers.ts');
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const id=()=>randomUUID(),sender='5212345678951',other='5212345678952';
 const offer={storeId:id(),branchId:id(),variantId:id(),storeName:'LAB',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:5,tracked:true};
 const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'roja',title:'Roja',extraMinor:'0'}]},{id:'extras',title:'Extras',min:0,max:1,options:[{id:'queso',title:'Queso',extraMinor:'1500'}]}];
 const config={...cfg,pool,inboxKey:randomBytes(32),allowedSenders:[sender,other],graphVersion:'v25.0',modifierFlowId:'12345678901',
 foodCatalog:{discover:async()=>[],search:async()=>[offer],read:async()=>offer}};
 const responses=[],transport=async req=>{responses.push(req.body);return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(text,who=sender,flow){
  const m={providerId:'wamid.'+id().replaceAll('-',''),sender:who,timestamp:String(Math.floor(Date.now()/1000)),text,...(flow?{kind:'flow',flow}:{})};
  await persistInbound(config,[m,m]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'accepted');
  const result=responses.at(-1);
  return result.type==='text'?result.text.body:result;
 }
 try{
  await setModifierGroupsLab(config,offer,groups);
  const list=await talk('buscar tacos'),ref=list.match(/^([a-f0-9]{8}) · /m)[1];
  await talk('agregar '+ref+' 2');
  assert.match(await talk('revisar carrito'),/Completa o actualiza/);
  assert.match(await talk('personalizar '+ref),/salsa/);
  const form=await talk('personalizar '+ref+' salsa');
  const token=form.interactive.action.parameters.flow_token;
  assert.match(await talk('modifier_flow',other,{flowToken:token,options:['verde']}),/caducó o tu carrito cambió/);
  assert.match(await talk('modifier_flow',sender,{flowToken:token,options:[]}),/Selecciona opciones válidas/);
  assert.match(await talk('modifier_flow',sender,{flowToken:token,options:['verde']}),/Guardé tus opciones/);
  assert.match(await talk('modifier_flow',sender,{flowToken:token,options:['verde']}),/caducó o tu carrito cambió/);
  const review=await talk('revisar carrito'),code=review.match(/confirmar carrito ([a-f0-9]{16})/)[1];
  const extra=await talk('personalizar '+ref+' extras');
  const extraToken=extra.interactive.action.parameters.flow_token;
  assert.match(await talk('modifier_flow',sender,{flowToken:extraToken,options:['queso']}),/Extras por unidad: \$15\.00/);
  assert.match(await talk('carrito'),/Total estimado: \$555\.00 MXN/);
  assert.match(await talk('confirmar carrito '+code),/no es válida/);
  const stale=await talk('personalizar '+ref+' extras');
  await setModifierGroupsLab(config,offer,[groups[0],{...groups[1],options:[{id:'queso',title:'Queso',extraMinor:'2000'}]}]);
  assert.match(await talk('modifier_flow',sender,{flowToken:stale.interactive.action.parameters.flow_token,options:['queso']}),/Las opciones cambiaron/);
  assert.match(await talk('revisar carrito'),/Completa o actualiza/);
  assert.match(await talk('opciones '+ref+' salsa verde'),/Guardé tus opciones/);
  assert.match(await talk('opciones '+ref+' extras queso'),/Extras por unidad: \$20\.00/);
  assert.match(await talk('carrito'),/Total estimado: \$565\.00 MXN/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M12 split lines, aggregate stock, notes and review Flow content confirmation',{skip:!enabled,timeout:90000},async()=>{
 const {setModifierGroupsLab,cartModifierDigest}=await import('../src/modules/whatsapp/modifiers.ts');
 assert.equal(cartModifierDigest([{a:1,b:2}]),cartModifierDigest([{b:2,a:1}]));
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const id=()=>randomUUID(),sender='5212345678961',other='5212345678962';
 const offer={storeId:id(),branchId:id(),variantId:id(),storeName:'LAB',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:3,tracked:true};
 const groups=[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'},{id:'roja',title:'Roja',extraMinor:'1000'}]}];
 const config={...cfg,pool,inboxKey:randomBytes(32),allowedSenders:[sender,other],graphVersion:'v25.0',reviewFlowId:'12345678901',foodCatalog:{discover:async()=>[],search:async()=>[offer],read:async()=>offer}};
 let response;
 const transport=async req=>{response=req.body;return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(text,who=sender,flow){
  const m={providerId:'wamid.'+id().replaceAll('-',''),sender:who,timestamp:String(Math.floor(Date.now()/1000)),text,...(flow?{kind:'flow',flow}:{})};
  await persistInbound(config,[m,m]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'accepted');
  return response.type==='text'?response.text.body:response;
 }
 try{
  await setModifierGroupsLab(config,offer,groups);
  const ref=(await talk('buscar tacos')).match(/^([a-f0-9]{8}) · /m)[1];
  await talk('agregar '+ref+' 2');
  await talk('opciones '+ref+' salsa verde');
  const split=(await talk('separar '+ref+' 1')).match(/línea ([a-f0-9]{8})/)[1];
  assert.notEqual(split,ref);
  await talk('opciones '+split+' salsa roja');
  assert.match(await talk('nota '+split+' Sin cebolla'),/Guardé la instrucción/);
  assert.match(await talk('cantidad '+ref+' 3'),/disponibilidad cambió/);
  assert.match(await talk('carrito'),/Total estimado: \$535\.00 MXN/);
  const review=await talk('revisar carrito'),parameters=review.interactive.action.parameters;
  assert.equal(parameters.flow_action_payload.screen,'REVIEW_CART');
  assert.match(parameters.flow_action_payload.data.summary,/Sin cebolla/);
  assert.match(parameters.flow_action_payload.data.summary,/Verde/);
  assert.match(parameters.flow_action_payload.data.summary,/Roja/);
  const token=parameters.flow_token;
  assert.match(await talk('flow',other,{flowToken:token,options:['confirm']}),/caducó/);
  assert.match(await talk('flow',sender,{flowToken:token,options:[]}),/No confirmaste/);
  assert.match(await talk('flow',sender,{flowToken:token,options:['confirm']}),/Confirmaste el contenido/);
  assert.match(await talk('flow',sender,{flowToken:token,options:['confirm']}),/ya fue utilizada/);
  const next=(await talk('revisar carrito')).interactive.action.parameters.flow_token;
  await talk('nota '+split+' ninguna');
  assert.match(await talk('flow',sender,{flowToken:next,options:['confirm']}),/caducó/);
  assert.match(await talk('entrega a domicilio'),/todavía no está cotizada/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M12 merchant modifier adapter rejects unauthenticated and nonmerchant sessions',{skip:!enabled||!process.env.USERS_CI_URL||!process.env.RESTAURANTS_CI_URL,timeout:90000},async()=>{
 const {configureMerchantModifiersLab}=await import('../modules/integration/adapters/whatsapp-merchant-modifiers-lab.ts');
 const {registerCredentialedPendingUser,loginLabUser}=await import('../modules/users/src/auth.ts');
 const {issueLabEmailChallenge,verifyLabEmailChallenge}=await import('../modules/users/src/store.ts');
 const pool=new pg.Pool({connectionString:url,max:4}),usersPool=new pg.Pool({connectionString:process.env.USERS_CI_URL,max:4}),restaurantsPool=new pg.Pool({connectionString:process.env.RESTAURANTS_CI_URL,max:4});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const ref={storeId:randomUUID(),branchId:randomUUID(),variantId:randomUUID()},secret=randomBytes(32),mail=randomBytes(32);
 const config={whatsapp:{...cfg,pool,graphVersion:'v25.0'},usersPool,restaurantsPool,usersPasswordPepper:secret};
 try{
  await assert.rejects(configureMerchantModifiersLab(config,{sessionToken:'invalid',ref,groups:[]}));
  const email='wa-mod.'+randomUUID()+'@example.test',password='TalaM12#2026 Password';
  const created=await registerCredentialedPendingUser(usersPool,{email,displayName:'Cliente LAB',password,secret,idempotencyKey:randomUUID()});
  const proof=await issueLabEmailChallenge(usersPool,{userId:created.user.id,secret:mail});
  await verifyLabEmailChallenge(usersPool,{userId:created.user.id,actorId:created.user.id,token:proof.token,secret:mail,expectedVersion:1,idempotencyKey:randomUUID()});
  const login=await loginLabUser(usersPool,{email,password,secret});
  await assert.rejects(configureMerchantModifiersLab(config,{sessionToken:login.sessionToken,ref,groups:[]}),e=>e.code==='USERS_ROLE_DENIED');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tala_whatsapp_v2.food_modifier_schemas WHERE store_id=$1',[ref.storeId])).rows[0].n,0);
 }finally{await Promise.all([pool.end(),usersPool.end(),restaurantsPool.end()]);keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M13 natural search and ordinal cart proposal require one-use scoped confirmation',{skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const id=()=>randomUUID(),sender='5212345678971',other='5212345678972';
 const offer={storeId:id(),branchId:id(),variantId:id(),storeName:'LAB',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:5,tracked:true};
 const config={...cfg,pool,inboxKey:randomBytes(32),allowedSenders:[sender,other],graphVersion:'v25.0',intelligenceEnabled:true,foodCatalog:{discover:async()=>[],search:async()=>[offer],read:async()=>offer}};
 let response;
 const transport=async req=>{response=req.body;return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(text,who=sender){
  const m={providerId:'wamid.'+id().replaceAll('-',''),sender:who,timestamp:String(Math.floor(Date.now()/1000)),text};
  await persistInbound(config,[m,m]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'accepted');
  return response.text.body;
 }
 try{
  assert.match(await talk('Se me antojan tacos'),/Productos de prueba disponibles/);
  const proposal=await talk('Quiero dos del primero'),code=proposal.match(/aceptar propuesta ([a-f0-9]{24})/)[1];
  assert.match(await talk('carrito'),/vacío/);
  assert.match(await talk('aceptar propuesta '+code,other),/caducó/);
  assert.match(await talk('aceptar propuesta '+code),/Agregué 2/);
  assert.match(await talk('aceptar propuesta '+code),/ya fue utilizada/);
  assert.match(await talk('carrito'),/Total estimado: \$525\.00 MXN/);
  const next=(await talk('Quiero uno del primero')).match(/aceptar propuesta ([a-f0-9]{24})/)[1];
  await talk('vaciar carrito');
  assert.match(await talk('aceptar propuesta '+next),/La propuesta cambió/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M14 location request contract, opt-in parsing, integer tariff and digital handoff policy',async()=>{
 const {parseDeliveryPoint,deliveryFeeLab}=await import('../src/modules/whatsapp/delivery-quote.ts');
 const {deliveryStatusText,previewDigitalDeliveryTransitionLab}=await import('../src/modules/whatsapp/delivery-status.ts');
 const p=payload(),m=p.entry[0].changes[0].value.messages[0];
 m.type='location';m.location={latitude:20.65,longitude:-103.7,name:'ignored',address:'ignored'};
 assert.equal(parseInbound(raw(p),cfg).length,0);
 assert.deepEqual(parseInbound(raw(p),{...cfg,locationLabEnabled:true})[0].location,{latitude:20.65,longitude:-103.7});
 assert.throws(()=>parseDeliveryPoint({latitude:91,longitude:0}));
 const built=buildReplyPayload(cfg.allowedSenders[0],{type:'location_request',body:'Comparte ubicación'});
 assert.equal(built.interactive.type,'location_request_message');
 assert.equal(built.interactive.action.name,'send_location');
 const tariff={version:'fixture-v1',baseMinor:2000,perKmMinor:500,maxMeters:10000};
 assert.equal(deliveryFeeLab({source:'synthetic_lab',distanceMeters:3101},tariff),3551n);
 assert.throws(()=>deliveryFeeLab({source:'synthetic_lab',distanceMeters:10001},tariff));
 assert.equal(deliveryStatusText('on_the_way'),'Pedido en camino');
 assert.throws(()=>deliveryStatusText('unknown'));
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 try{
  assert.throws(()=>previewDigitalDeliveryTransitionLab({current:'ready',target:'assigned',actor:'system'}),/M14_VERIFIED_PAYMENT_REQUIRED/);
  assert.equal(previewDigitalDeliveryTransitionLab({current:'ready',target:'assigned',actor:'system',paymentVerified:true}).executable,false);
  assert.throws(()=>previewDigitalDeliveryTransitionLab({current:'on_the_way',target:'delivered',actor:'driver',paymentVerified:true}),/DELIVERY_PIN_REQUIRED/);
  assert.equal(previewDigitalDeliveryTransitionLab({current:'on_the_way',target:'delivered',actor:'driver',paymentVerified:true,deliveryPinVerified:true}).status,'delivered');
 }finally{keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});
test('M14 delivery quote consent, per-sender scope, V4 total, confirmation replay and cart invalidation',{skip:!enabled,timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const id=()=>randomUUID(),sender='5212345678981',other='5212345678982';
 const offer={storeId:id(),branchId:id(),variantId:id(),storeName:'LAB',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:5,tracked:true};
 let calls=0,covered=true;
 const config={...cfg,pool,inboxKey:randomBytes(32),allowedSenders:[sender,other],graphVersion:'v25.0',foodCatalog:{discover:async()=>[],search:async()=>[offer],read:async()=>offer},delivery:{tariff:{version:'fixture-v1',baseMinor:2000,perKmMinor:500,maxMeters:10000},route:async()=>{calls++;return covered?{source:'synthetic_lab',distanceMeters:4000}:null;}}};
 let response;
 const transport=async req=>{response=req.body;return {providerId:'wamid.'+id().replaceAll('-','')}};
 async function talk(text,who=sender,location){
  const m={providerId:'wamid.'+id().replaceAll('-',''),sender:who,timestamp:String(Math.floor(Date.now()/1000)),text,...(location?{kind:'location',location}:{})};
  await persistInbound(config,[m,m]);await enqueueLabReplies(config);
  assert.equal(await sendOneLabReply(config,transport),'accepted');
  return response.type==='text'?response.text.body:response;
 }
 try{
  const point={latitude:20.65,longitude:-103.7};
  const ref=(await talk('buscar tacos')).match(/^([a-f0-9]{8}) · /m)[1];
  await talk('agregar '+ref+' 2');
  assert.match(await talk('location',sender,point),/solicitud caducó/);
  assert.equal(calls,0);
  const request=await talk('entrega a domicilio');
  assert.equal(request.interactive.type,'location_request_message');
  assert.match(await talk('location',other,point),/vacío/);
  assert.equal(calls,0);
  const estimate=await talk('location',sender,point);
  assert.match(estimate,/Total estimado: \$565\.00 MXN/);
  const code=estimate.match(/confirmar entrega ([a-f0-9]{24})/)[1];
  assert.match(await talk('confirmar entrega '+code),/Confirmaste el estimado/);
  assert.match(await talk('confirmar entrega '+code),/ya fue utilizada/);
  assert.match(await talk('location',sender,point),/Ya existe una cotización/);
  await talk('entrega a domicilio');
  const second=(await talk('location',sender,point)).match(/confirmar entrega ([a-f0-9]{24})/)[1];
  await talk('cantidad '+ref+' 1');
  assert.match(await talk('confirmar entrega '+second),/solicitud caducó/);
  await talk('entrega a domicilio');covered=false;
  assert.match(await talk('location',sender,point),/No puedo verificar una ruta/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});
