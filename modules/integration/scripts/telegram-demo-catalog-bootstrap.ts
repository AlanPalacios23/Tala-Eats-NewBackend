import assert from 'node:assert/strict';
import {seedTelegramDemoCatalog} from '../adapters/telegram-demo-catalog-seed.js';
import {openTelegramCatalogLab} from '../adapters/telegram-catalog-runtime.js';
async function main(){
 const result=await seedTelegramDemoCatalog(process.env);
 assert.deepEqual(result,{restaurants:10,products:100});
 const catalog=await openTelegramCatalogLab(process.env);
 try{
  const port=catalog.port;
  assert.equal((await port.discover()).length,10);
  const {respondToPilot}=await import(new URL('../../../src/modules/telegram/respond.mjs',import.meta.url).href);
  const {createDemoAccessRegistry}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href);
  const session={},access=createDemoAccessRegistry();
  const say=(text:string)=>respondToPilot(text,session,{port,onboarding:{access,subject:123456789,chatVerified:true}});
  await say('onboard:accept:v2');await say('role:customer');
  assert.match((await say('quiero tacos')).text,/Restaurante DEMO/);
  assert.match((await say('quiero dos del primero')).text,/Agregué 2/);
  assert.match((await say('revisar carrito')).text,/Cotización M6\/M1 conciliada/);
  assert.match((await say('sí, confirmo')).text,/Aún no se crea un pedido/);
  console.log('TELEGRAM_DEMO_RESTAURANTS=10');
  console.log('TELEGRAM_DEMO_PRODUCTS=100');
  console.log('TELEGRAM_DEMO_CHAT_M6_M1=PASS');
  console.log('TELEGRAM_COMMERCE=DISABLED');
 }finally{await catalog.close();}
}
main().catch(e=>{console.error('TELEGRAM_DEMO_BOOTSTRAP_FAILED',typeof e?.code==='string'&&/^[A-Z0-9_]{1,60}$/.test(e.code)?e.code:typeof e?.message==='string'&&/^TELEGRAM_[A-Z0-9_]{1,60}$/.test(e.message)?e.message:'CHECK_FAILED');process.exitCode=1;});
