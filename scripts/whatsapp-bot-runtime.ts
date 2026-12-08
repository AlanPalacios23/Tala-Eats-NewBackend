/** Canonical bot runtime, first admission mode: isolated test-number pilot.
 * Reuses M12 inbox/outbox, M13 conversation, M6 catalog. Never mounts commercial APIs.
 */
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createWhatsAppLabHandler,WHATSAPP_PATH} from '../src/modules/whatsapp/webhook.ts';
import {enqueueLabReplies,sendOneLabReply,quarantineStaleLabSends} from '../src/modules/whatsapp/outbox.ts';
import {createMetaPresence} from '../src/modules/whatsapp/meta-presence.ts';
import {resilientGroqFetch} from '../src/modules/whatsapp/groq-resilience.ts';
import {createGroqPresenter} from '../src/modules/whatsapp/groq-presenter.ts';
import {createGroqReadModel} from '../src/modules/whatsapp/groq-model.ts';
import {createMetaTestTransport} from '../src/modules/whatsapp/meta-transport.ts';
import {createWhatsAppFoodCatalogLab} from '../modules/integration/adapters/whatsapp-food-catalog-lab.ts';
import {createStore,createBranch,setBranchHours,changeStoreStatus} from '../modules/restaurants/src/stores.ts';
import {createProduct,createVariant} from '../modules/restaurants/src/catalog.ts';
import {readPilotConfig,verifyOfficialPilot} from './whatsapp-official-pilot.mjs';
import {verifyMetaSmokeAccount} from './whatsapp-smoke-preflight.mjs';
import {whatsappTx,type WhatsAppLabConfig} from '../src/modules/whatsapp/db.ts';
const fail=(code:string):never=>{throw Error(code);};
function dbUrl(value:string|undefined,name:string){
 if(!value) return fail('BOT_DB_MISSING');
 const u=new URL(value);
 if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='18433'||u.pathname!=='/'+name||u.username!=='whatsapp_pilot'||!u.password||u.search||u.hash)return fail('BOT_DB_DENIED');
 return value;
}
async function main(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||!['test-number','official-private-pilot'].includes(process.env.TALA_WHATSAPP_BOT_MODE??''))fail('BOT_MODE_DENIED');
 const cfg=readPilotConfig(),key=process.env.TALA_WHATSAPP_INBOX_KEY??'';
 if(!/^[a-f0-9]{64}$/.test(key)||cfg.port!==18287||cfg.mode!==process.env.TALA_WHATSAPP_BOT_MODE)fail('BOT_CONFIG_DENIED');
 const pool=new pg.Pool({connectionString:dbUrl(process.env.TALA_WHATSAPP_CORE_DB,'tala_core_v2_test'),max:4});
 const restaurants=new pg.Pool({connectionString:dbUrl(process.env.TALA_WHATSAPP_RESTAURANTS_DB,'tala_restaurants_v2_test'),max:4});
 const config:WhatsAppLabConfig={pool,inboxKey:Buffer.from(key,'hex'),phoneNumberId:cfg.phoneNumberId,graphVersion:cfg.graphVersion,allowedSenders:[cfg.tester],foodCatalog:createWhatsAppFoodCatalogLab(restaurants),botNavigationEnabled:true,intelligenceEnabled:true,conversationalUx:true,batchConversationEnabled:true,serviceGuidanceEnabled:true,semanticMemoryEnabled:true,advancedTurnsEnabled:true};
 if(process.env.TALA_WHATSAPP_GROQ_APPROVAL==='I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY'&&process.env.GROQ_API_KEY){const provider=resilientGroqFetch();config.groqReadModel=createGroqReadModel(process.env.GROQ_API_KEY,provider);config.groqPresenter=createGroqPresenter(process.env.GROQ_API_KEY,provider);}
  // Bounded diagnostic categories only: no content, IDs, tokens, or arbitrary provider data.
  let logWindow=Date.now(),logCount=0;
  const diagnostic=(event:string)=>{
   const now=Date.now();if(now-logWindow>=60000){logWindow=now;logCount=0;}
   if(logCount++<120)console.log('BOT_DIAG='+event);
  };
 config.metaPresence=createMetaPresence({phoneNumberId:cfg.phoneNumberId,graphVersion:cfg.graphVersion,recipient:cfg.tester,token:cfg.token,expiresAt:cfg.expiresAt,mode:cfg.mode});
 const transport=createMetaTestTransport({phoneNumberId:cfg.phoneNumberId,graphVersion:cfg.graphVersion,recipient:cfg.tester,token:cfg.token,expiresAt:cfg.expiresAt,diagnostic,mode:cfg.mode});
 let busy=false,closing=false,timer:ReturnType<typeof setInterval>|undefined,server:ReturnType<typeof createServer>|undefined;
 async function stop(){
  if(closing)return;closing=true;if(timer)clearInterval(timer);
  if(server)await new Promise<void>(ok=>server!.close(()=>ok()));
  while(busy)await new Promise(ok=>setTimeout(ok,100));
  await Promise.all([pool.end(),restaurants.end()]);
 }
 try{
  if(cfg.mode==='official-private-pilot')await verifyOfficialPilot(cfg);else await verifyMetaSmokeAccount(cfg,process.env.META_TEST_DISPLAY_PHONE);
  await whatsappTx(config,async c=>{
   const r=await c.query("SELECT to_regclass('tala_whatsapp_v2.bot_navigation') AS nav,to_regclass('tala_whatsapp_v2.food_drafts') AS cart,to_regclass('tala_whatsapp_v2.semantic_memory') AS memory");
   if(!r.rows[0]?.nav||!r.rows[0]?.cart||!r.rows[0]?.memory)fail('BOT_MIGRATIONS_REQUIRED');
   if((await c.query('SELECT 1 FROM tala_whatsapp_v2.inbox LIMIT 1')).rowCount)fail('BOT_FRESH_DB_REQUIRED');
  });
  const db=await restaurants.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!=='tala_restaurants_v2_test'||db.rows[0]?.local!==true)fail('BOT_DB_DENIED');
  if((await restaurants.query('SELECT 1 FROM tala_restaurants_v2.stores LIMIT 1')).rowCount)fail('BOT_FRESH_DB_REQUIRED');
  const id=randomUUID,actor={actorId:id()};
  const store=await createStore(restaurants,actor,{operationId:id(),slug:'tala-eats-demo',name:'Restaurante DEMO TALA EATS',kind:'restaurant'});
  const branch=await createBranch(restaurants,actor,{storeId:store.id,operationId:id(),name:'Sucursal ficticia',address:'Dirección ficticia de prueba',city:'tala',pickupEnabled:true,deliveryEnabled:false});
  await setBranchHours(restaurants,actor,{storeId:store.id,branchId:branch.id,expectedVersion:1,days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
  for(const [name,cents] of [['Tacos al pastor DEMO',6500],['Hamburguesa DEMO',9500],['Quesadilla DEMO',4500]] as const){
   const p=await createProduct(restaurants,actor,{storeId:store.id,operationId:id(),name,category:'Comida'});
   await createVariant(restaurants,actor,{storeId:store.id,productId:p.id,operationId:id(),label:'Orden de prueba',priceCents:cents,stockQuantity:20,trackStock:true});
  }
  await changeStoreStatus(restaurants,actor,{storeId:store.id,expectedVersion:1,status:'ready'});
  if(!(await config.foodCatalog!.search('tacos')).length)fail('BOT_FIXTURE_CATALOG_UNAVAILABLE');
  const handler=createWhatsAppLabHandler({...config,appSecret:cfg.appSecret,verifyToken:cfg.verifyToken,wabaId:cfg.wabaId,locationLabEnabled:false,diagnostic});
  server=createServer({requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
   if(closing||Date.now()>=cfg.expiresAt){res.writeHead(503);res.end('Test expired');return;}
   if(req.method==='GET'&&req.url==='/health'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({service:'tala-eats-whatsapp',mode:cfg.mode,commercialEnabled:false,catalog:'demo',engine:config.groqReadModel?'M12-M13-groq-intent':'M12-M13'}));return;
   }
   if(!req.url?.startsWith(WHATSAPP_PATH)){res.writeHead(404);res.end();return;}
   await handler(req,res);
  });
  await new Promise<void>((ok,bad)=>server!.listen(cfg.port,'127.0.0.1',ok).once('error',bad));
  timer=setInterval(async()=>{
   if(busy||closing||Date.now()>=cfg.expiresAt)return;busy=true;
   try{await quarantineStaleLabSends(config);await enqueueLabReplies(config);for(let i=0;i<5&&!closing;i++){const outcome=await sendOneLabReply(config,transport);if(outcome==='empty')break;diagnostic('OUTBOX_'+outcome.toUpperCase());}}
   catch{console.error('BOT_WORKER_FAILED');}finally{busy=false;}
  },1000);
  console.log('TALA_WHATSAPP_CANONICAL_TEST_NUMBER_READY');
  const exit=()=>{void stop().then(()=>process.exit(0)).catch(()=>process.exit(1));};
  process.once('SIGTERM',exit);process.once('SIGINT',exit);
  setTimeout(exit,Math.max(1,cfg.expiresAt-Date.now())).unref();
 }catch(e){await stop();throw e;}
}
main().catch(()=>{console.error('TALA_WHATSAPP_RUNTIME_DENIED');process.exitCode=1;});
