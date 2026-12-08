import {parseConfig,parseUpdate,route,telegramApi} from '../src/modules/telegram/pilot.mjs';
import {conversationalReply,createGroqAssistant,groqEnabled} from '../src/modules/telegram/conversational.mjs';
import {pilotJourney} from '../src/modules/telegram/food-journey.mjs';
import {openPilotState} from '../src/modules/telegram/pilot-state.mjs';
import {miniAppConfig,miniAppButton} from '../src/modules/telegram/miniapp-auth.mjs';
import {createMiniAppServer} from '../src/modules/telegram/miniapp-server.mjs';
import {catalogCartReply} from '../src/modules/telegram/catalog-cart.mjs';
import {catalogReply} from '../src/modules/telegram/catalog-reader.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
async function main(){
 const {token,allowed}=parseConfig(process.env);
 const api=telegramApi(token);
 const assistant=groqEnabled(process.env)?createGroqAssistant(process.env.TELEGRAM_GROQ_API_KEY):null;
 const me=await api('getMe');
 if(!me?.is_bot)throw Error('TELEGRAM_BOT_INVALID');
 const hook=await api('getWebhookInfo');
 if(hook?.url)throw Error('TELEGRAM_EXISTING_WEBHOOK');
 let running=true,offset,failures=0;
 const pgStateRequested=Boolean(process.env.TELEGRAM_STATE_DB_URL||process.env.TALA_TELEGRAM_STATE_APPROVAL);
 const state=pgStateRequested?await (await import('../modules/integration/adapters/telegram-pg-state.mjs')).openTelegramPostgresState(process.env,{botId:me.id,token,allowed}):openPilotState({directory:join(homedir(),'.config','tala-telegram'),botId:me.id,token,allowed});
 const catalog=process.env.TELEGRAM_CATALOG_DB_URL?await (await import('../modules/integration/adapters/telegram-catalog-runtime.ts')).openTelegramCatalogLab(process.env):null;
 const mini=miniAppConfig(process.env);
 const server=mini?createMiniAppServer({token,allowed,state}):null;
 if(server){server.requestTimeout=10000;server.headersTimeout=5000;await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(mini.port,'127.0.0.1',resolve);});console.log('TELEGRAM_MINIAPP_LOOPBACK=READY');}
 const started=Math.floor(Date.now()/1000);
 const stop=()=>{running=false;server?.close();};process.once('SIGTERM',stop);process.once('SIGINT',stop);
 console.log('TELEGRAM_PRIVATE_PILOT=READY; COMMERCE=DISABLED');
 console.log('TELEGRAM_STATE_BACKEND='+(pgStateRequested?'postgresql-lab':'private-file'));
 console.log('TELEGRAM_GROQ='+Boolean(assistant));
 console.log('TELEGRAM_M6_CATALOG_LAB='+Boolean(catalog));
 try{while(running){
  try{
   const updates=await api('getUpdates',{...(offset===undefined?{}:{offset}),timeout:25,allowed_updates:['message','callback_query'],limit:50});
   if(!Array.isArray(updates))throw Error('TELEGRAM_INVALID_UPDATES');
   for(const u of updates){
    if(!running)break;
    if(!Number.isSafeInteger(u?.update_id)||u.update_id<0)continue;
    if(offset!==undefined&&u.update_id<offset)continue;
    const m=parseUpdate(u,allowed);
    if(!m||(!m.callbackId&&(!Number.isSafeInteger(m.date)||m.date<started||m.date>Math.floor(Date.now()/1000)+60))){offset=u.update_id+1;continue;}
    if(state.seen(m.chatId,m.updateId)){offset=u.update_id+1;continue;}
    const session=state.get(m.chatId);
    if(m.callbackId)await api('answerCallbackQuery',{callback_query_id:m.callbackId}).catch(()=>{});
    await api('sendChatAction',{chat_id:m.chatId,action:'typing'}).catch(()=>{});
    const wantsSpace=/^(?:abrir|ver|mostrar)(?: mi| el)? (?:espacio|panel|mini app|aplicacion|aplicación)[.!? ]*$/iu.test(m.text.trim());
    const markup=wantsSpace?miniAppButton(mini,session.role??'customer'):null;
    const reply=wantsSpace?(markup?{text:'Aquí tienes tu espacio de prueba en TALA EATS.',reply_markup:markup}:{text:'Tu espacio todavía no está disponible en este piloto. Podemos seguir por aquí.'}):pilotJourney(m.text,session)??await catalogCartReply(m.text,session,catalog?.port)??await catalogReply(m.text,session,catalog?.port)??await conversationalReply(m.text,session,route,assistant);
    // Persist before sending; if the process dies, do not apply the same mutation twice.
    try{if(!await state.commit(m.chatId,m.updateId,session)){offset=u.update_id+1;continue;}}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
    offset=u.update_id+1;
    try{await api('sendMessage',{chat_id:m.chatId,...reply});}catch{console.error('TELEGRAM_REPLY_FAILED');}
   }
   failures=0;
  }catch(e){
   failures++;
   console.error(/^TELEGRAM_HTTP_\d+$/.test(e.message)?e.message:'TELEGRAM_POLL_FAILED');
   if(e.message==='TELEGRAM_STATE_COMMIT_FAILED'||e.message==='TELEGRAM_HTTP_409'||e.message==='TELEGRAM_HTTP_401'||failures>=10)throw Error('TELEGRAM_POLL_STOPPED');
   if(running)await sleep(Math.min(30000,1000*2**Math.min(failures,5)));
  }
 }}finally{server?.close();await catalog?.close();await state.close?.();}
}
main().catch(()=>{console.error('TELEGRAM_RUNTIME_STOPPED');process.exit(1);});
