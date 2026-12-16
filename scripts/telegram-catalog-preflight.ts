/** Read-only operator probe. Does not poll Telegram, start PM2, seed data or write orders. */
import {openTelegramCatalogLab} from '../modules/integration/adapters/telegram-catalog-runtime.ts';
async function main(){
 if(!process.env.TELEGRAM_CATALOG_DB_URL){
  console.log('TELEGRAM_CATALOG_PREFLIGHT=NOT_CONFIGURED');
  process.exitCode=2;return;
 }
 const catalog=await openTelegramCatalogLab(process.env);
 try{
  const branches=await catalog.port.discover();
  if(!Array.isArray(branches))throw Error('TELEGRAM_CATALOG_INVALID');
  console.log('TELEGRAM_CATALOG_PREFLIGHT=READ_ONLY_READY');
  console.log('TELEGRAM_CATALOG_DISCOVERABLE_SAMPLE='+branches.length);
  console.log('TELEGRAM_CATALOG_QUOTE_PORT='+('preview' in catalog.port&&typeof catalog.port.preview==='function'?'CONFIGURED':'DISABLED'));
  if(branches.length===0)console.log('TELEGRAM_CATALOG_WARNING=NO_DISCOVERABLE_TEST_BRANCHES');
  console.log('TELEGRAM_COMMERCE=DISABLED');
 }finally{await catalog.close();}
}
main().catch(()=>{console.error('TELEGRAM_CATALOG_PREFLIGHT=FAILED');process.exitCode=1;});
