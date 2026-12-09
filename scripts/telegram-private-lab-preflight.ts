import {parseConfig} from '../src/modules/telegram/pilot.mjs';
import {miniAppConfig} from '../src/modules/telegram/miniapp-auth.mjs';
import {openTelegramCatalogLab} from '../modules/integration/adapters/telegram-catalog-runtime.ts';
import {openTelegramDemoAccountLab} from '../modules/integration/adapters/telegram-demo-account-runtime.ts';
async function main(){
 const {token,allowed}=parseConfig(process.env);
 const mini=miniAppConfig(process.env);
 if(!mini||allowed.size!==1)throw Error('TELEGRAM_PRIVATE_PREFLIGHT_CONFIG');
 const catalog=await openTelegramCatalogLab(process.env);
 try{
  if(!catalog.port.preview||!(await catalog.port.discover()).length)throw Error('TELEGRAM_PRIVATE_PREFLIGHT_CATALOG');
  const runtime=await openTelegramDemoAccountLab(process.env,{token,allowed,returnOrigin:new URL(mini.url).origin});
  try{
   if(!runtime.port.purchaseEnabled||!runtime.port.offlinePaymentEnabled||!runtime.operator)throw Error('TELEGRAM_PRIVATE_PREFLIGHT_PORTS');
   console.log('TELEGRAM_PRIVATE_LAB_PORTS=READY');
   console.log('TELEGRAM_REMOTE_PAYMENT=DISABLED');
  }finally{await runtime.close();}
 }finally{await catalog.close();}
}
main().catch(e=>{console.error('TELEGRAM_PRIVATE_LAB_PREFLIGHT_FAILED',typeof e?.message==='string'&&/^TELEGRAM_[A-Z0-9_]{1,70}$/.test(e.message)?e.message:'CHECK_FAILED');process.exitCode=1;});
