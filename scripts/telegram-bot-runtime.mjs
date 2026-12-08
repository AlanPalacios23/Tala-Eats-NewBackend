import {parseConfig,parseUpdate,route,telegramApi} from '../src/modules/telegram/pilot.mjs';
import {conversationalReply,createGroqAssistant,groqEnabled} from '../src/modules/telegram/conversational.mjs';
import {pilotJourney} from '../src/modules/telegram/food-journey.mjs';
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
 const sessions=new Map();
 const started=Math.floor(Date.now()/1000);
 process.once('SIGTERM',()=>{running=false;});process.once('SIGINT',()=>{running=false;});
 console.log('TELEGRAM_PRIVATE_PILOT=READY; COMMERCE=DISABLED');
 console.log('TELEGRAM_GROQ='+Boolean(assistant));
 while(running){
  try{
   const updates=await api('getUpdates',{...(offset===undefined?{}:{offset}),timeout:25,allowed_updates:['message','callback_query'],limit:50});
   if(!Array.isArray(updates))throw Error('TELEGRAM_INVALID_UPDATES');
   for(const u of updates){
    if(!running)break;
    if(!Number.isSafeInteger(u?.update_id)||u.update_id<0)continue;
    if(offset!==undefined&&u.update_id<offset)continue;
    offset=u.update_id+1;
    const m=parseUpdate(u,allowed);
    if(!m||(!m.callbackId&&(!Number.isSafeInteger(m.date)||m.date<started||m.date>Math.floor(Date.now()/1000)+60)))continue;
    const session=sessions.get(m.chatId)??{};
    sessions.set(m.chatId,session);
    if(m.callbackId)await api('answerCallbackQuery',{callback_query_id:m.callbackId}).catch(()=>{});
    await api('sendChatAction',{chat_id:m.chatId,action:'typing'}).catch(()=>{});
    const reply=pilotJourney(m.text,session)??await conversationalReply(m.text,session,route,assistant);
    try{await api('sendMessage',{chat_id:m.chatId,...reply});}catch{console.error('TELEGRAM_REPLY_FAILED');}
   }
   failures=0;
  }catch(e){
   failures++;
   console.error(/^TELEGRAM_HTTP_\d+$/.test(e.message)?e.message:'TELEGRAM_POLL_FAILED');
   if(e.message==='TELEGRAM_HTTP_409'||e.message==='TELEGRAM_HTTP_401'||failures>=10)throw Error('TELEGRAM_POLL_STOPPED');
   if(running)await sleep(Math.min(30000,1000*2**Math.min(failures,5)));
  }
 }
}
main().catch(()=>{console.error('TELEGRAM_RUNTIME_STOPPED');process.exitCode=1;});
