import {createDemoAccessRegistry,isWithdrawal} from '../src/modules/telegram/onboarding.mjs';
import {parseConfig,parseUpdate,telegramApi,telegramPollBackoff} from '../src/modules/telegram/pilot.mjs';
import {createGroqAssistant,groqEnabled} from '../src/modules/telegram/conversational.mjs';
import {respondToPilot} from '../src/modules/telegram/respond.mjs';
import {sendNativeMenuReply,createNativeMenuPhotoSender} from '../src/modules/telegram/native-menu.mjs';
import {nativeSelectionCallback} from '../src/modules/telegram/native-menu-selection.mjs';
import {openPilotState} from '../src/modules/telegram/pilot-state.mjs';
import {withNativeTyping} from '../src/modules/telegram/native-typing.mjs';
import {creceCatalogStartIntent} from '../src/modules/telegram/native-crece-catalog-chat.mjs';
import {nativeGridButton} from '../src/modules/telegram/native-visual-grid.mjs';
import {miniAppConfig} from '../src/modules/telegram/miniapp-auth.mjs';
import {createMiniAppServer} from '../src/modules/telegram/miniapp-server.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {verifyReviewedRuntimeStart} from './telegram-menu-digital-start-gate.mjs';
function safeError(e){
 const m=e?.message;
 if(typeof m==='string'&&/^TELEGRAM_[A-Z0-9_]{1,64}$/.test(m))return m+(m==='TELEGRAM_NETWORK'&&/^[A-Z0-9_]{1,40}$/.test(e.networkCode??'')?' '+e.networkCode:'');
 return 'UNKNOWN';
}
async function main(){
 // Before Telegram, PostgreSQL, listeners or workers: revalidate actual child env.
 await verifyReviewedRuntimeStart();
 const {token,allowed}=parseConfig(process.env);
 const api=telegramApi(token);
 const nativeTyping=(id,work)=>withNativeTyping(id,(body,signal)=>telegramApi(token,(url,options)=>fetch(url,{...options,signal:AbortSignal.any([options.signal,signal])}))('sendChatAction',body),work);
 const assistant=groqEnabled(process.env)?createGroqAssistant(process.env.TELEGRAM_GROQ_API_KEY):null;
 const me=await api('getMe');
 if(!me?.is_bot)throw Error('TELEGRAM_BOT_INVALID');
 const hook=await api('getWebhookInfo');
 if(hook?.url)throw Error('TELEGRAM_EXISTING_WEBHOOK');
 let running=true,offset,failures=0,lastPollLog=0;
 const pgStateRequested=Boolean(process.env.TELEGRAM_STATE_DB_URL||process.env.TALA_TELEGRAM_STATE_APPROVAL);
 const state=pgStateRequested?await (await import('../modules/integration/adapters/telegram-pg-state.mjs')).openTelegramPostgresState(process.env,{botId:me.id,token,allowed,onLost:()=>{console.error('TELEGRAM_PG_STATE_LEASE_LOST_FATAL');process.exit(78);}}):openPilotState({directory:join(homedir(),'.config','tala-telegram'),botId:me.id,token,allowed});
 const nativeRequested=Boolean(process.env.TALA_TELEGRAM_NATIVE_CHAT_APPROVAL||process.env.TELEGRAM_NATIVE_PHONE_KEY||process.env.TELEGRAM_NATIVE_M4_PEPPER);
 if(nativeRequested&&!pgStateRequested)throw Error('TELEGRAM_NATIVE_CHAT_DB_ONLY');
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL&&(!nativeRequested||!process.env.TELEGRAM_CATALOG_DB_URL))throw Error('TELEGRAM_NATIVE_FOOD_PREREQUISITES');
 const nativeIdentity=nativeRequested?await (await import('../modules/integration/adapters/telegram-native-identity-runtime.mjs')).openTelegramNativeIdentityLab(process.env,{token,allowed,botUsername:me.username}):null;
 if(process.env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL&&!nativeIdentity?.menu)throw Error('TELEGRAM_DINE_IN_MENU_DISABLED');
 if(process.env.TALA_TELEGRAM_DINE_IN_QR_APPROVAL&&!nativeIdentity?.tableChat)throw Error('TELEGRAM_DINE_IN_QR_DISABLED');
 if(process.env.TALA_TELEGRAM_DINE_IN_CART_APPROVAL&&!nativeIdentity?.menu)throw Error('TELEGRAM_DINE_IN_CART_DISABLED');
 const nativePhotoSender=(nativeIdentity?.menu||nativeIdentity?.foodEntry)?createNativeMenuPhotoSender(token):null;
 const catalog=process.env.TELEGRAM_CATALOG_DB_URL?await (await import('../modules/integration/adapters/telegram-catalog-runtime.ts')).openTelegramCatalogLab(process.env):null;
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL&&(!nativeIdentity?.foodEntry||!catalog?.port?.discover))throw Error('TELEGRAM_NATIVE_FOOD_PREREQUISITES');
 const mini=miniAppConfig(process.env);
 const access=createDemoAccessRegistry();
 const demoExplicit=Boolean(process.env.TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL||process.env.TELEGRAM_DEMO_ACCOUNT_KEY);
 if(nativeIdentity&&demoExplicit)throw Error('TELEGRAM_NATIVE_DEMO_IDENTITY_CONFLICT');
 const accountRequested=demoExplicit||(!nativeIdentity&&Boolean(process.env.TELEGRAM_DEMO_USERS_DB_URL));
 if(accountRequested&&(!pgStateRequested||!mini||!catalog?.port?.preview))throw Error('TELEGRAM_DEMO_ACCOUNT_PREREQUISITES');
 const demoAccount=accountRequested?await (await import('../modules/integration/adapters/telegram-demo-account-runtime.ts')).openTelegramDemoAccountLab(process.env,{token,allowed,returnOrigin:new URL(mini.url).origin}):null;
 let tail=Promise.resolve(),pending=0;
 const serialize=async(fn)=>{if(pending>=16)throw Error('TELEGRAM_OPERATION_BUSY');pending++;const run=tail.then(fn);tail=run.catch(()=>{});try{return await run;}finally{pending--;}};
 const visualCatalogEnabled=Boolean(demoAccount&&catalog?.port&&typeof state.commitCatalog==='function');
 const server=mini?createMiniAppServer({token,allowed,state,access,serialize,mini,notify:demoAccount?.port.offlinePaymentEnabled&&allowed.size===1?async(chatId,message)=>{await api('sendMessage',{chat_id:chatId,...message});console.log('TELEGRAM_PRIVATE_NOTICE_SENT');}:undefined,catalogPort:visualCatalogEnabled?catalog.port:undefined,...(nativeIdentity?.foodEntry&&catalog?.port?.directoryPage?{nativeGrid:(id,session,payload)=>nativeIdentity.foodEntry.browseVerified(id,session,catalog.port,payload)}:{}),...(demoAccount?{demoAccount:{port:demoAccount.port,operator:demoAccount.operator,origin:new URL(mini.url).origin}}:{}),...(nativeIdentity?.operator?{independentOperator:{port:nativeIdentity.operator,origin:new URL(mini.url).origin}}:{})}):null;
 if(server){server.requestTimeout=10000;server.headersTimeout=5000;await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(mini.port,'127.0.0.1',resolve);});console.log('TELEGRAM_MINIAPP_LOOPBACK=READY');}
 let noticeRun=null;
 const noticeTimer=nativeIdentity?.notifyTableOrders?setInterval(()=>{
  if(noticeRun)return;
  noticeRun=nativeIdentity.notifyTableOrders((id,message)=>api('sendMessage',{chat_id:id,...message}))
   .catch(()=>console.error('TELEGRAM_TABLE_NOTICE_RETRY')).finally(()=>{noticeRun=null;});
 },10000):null;
 const started=Math.floor(Date.now()/1000);
 const shutdown=new AbortController();
 const stop=()=>{running=false;shutdown.abort();server?.close();};process.once('SIGTERM',stop);process.once('SIGINT',stop);
 console.log('TELEGRAM_PRIVATE_PILOT=READY; COMMERCE=DISABLED');
 console.log('TELEGRAM_CHAT_FIRST=READY');
 if(typeof me.username==='string'&&/^[A-Za-z0-9_]{5,32}$/.test(me.username))console.log('TELEGRAM_BOT_URL=https://t.me/'+me.username);
 console.log('TELEGRAM_STATE_BACKEND='+(pgStateRequested?'postgresql-lab':'private-file'));
 console.log('TELEGRAM_GROQ='+Boolean(assistant));
 console.log('TELEGRAM_M6_CATALOG_LAB='+Boolean(catalog));
 console.log('TELEGRAM_M1_QUOTE_LAB='+Boolean(catalog?.port?.preview));
 console.log('TELEGRAM_CUSTOMER_ACCESS_LAB='+Boolean(demoAccount));
 console.log('TELEGRAM_NATIVE_IDENTITY_LAB='+Boolean(nativeIdentity));
 console.log('TELEGRAM_DINE_IN_NATIVE_MENU='+Boolean(nativeIdentity?.menu));
 console.log('TELEGRAM_TEST_ORDER_PREPARATION='+Boolean(demoAccount?.port.purchaseEnabled));
 console.log('TELEGRAM_OFFLINE_PAYMENT_LAB='+Boolean(demoAccount?.port.offlinePaymentEnabled));
 console.log('TELEGRAM_OPERATOR_FIXTURES='+Boolean(demoAccount?.operator));
 console.log('TELEGRAM_VISUAL_CATALOG='+visualCatalogEnabled);
 console.log('TELEGRAM_PRIVATE_ORDER_NOTICES='+Boolean(demoAccount?.port.offlinePaymentEnabled&&allowed.size===1));
 console.log('TELEGRAM_STRIPE_CHECKOUT_EXECUTION='+Boolean(nativeIdentity?.menu?.hostedTest));
 try{while(running){
  try{
   const updates=await api('getUpdates',{...(offset===undefined?{}:{offset}),timeout:25,allowed_updates:['message','callback_query'],limit:50});
   if(!Array.isArray(updates))throw Error('TELEGRAM_INVALID_UPDATES');
   if(updates.length||Date.now()-lastPollLog>=300000){console.log('TELEGRAM_POLL_OK updates='+updates.length);lastPollLog=Date.now();}
   for(const rawUpdate of updates){
    let u=rawUpdate;
    if(!running)break;
    if(!Number.isSafeInteger(u?.update_id)||u.update_id<0)continue;
    if(offset!==undefined&&u.update_id<offset)continue;
    if(typeof u.callback_query?.data==='string'&&u.callback_query.data.startsWith('native:')){
     const mapped=nativeIdentity?.menu?nativeSelectionCallback(u,me.id,allowed):null;
     if(!mapped){offset=u.update_id+1;continue;}
     await api('answerCallbackQuery',{callback_query_id:mapped.callbackId}).catch(()=>{});
     if(nativeIdentity?.foodEntry&&state.get(mapped.message.chat.id).nativeFoodMode){
      offset=u.update_id+1;
      await api('sendMessage',{chat_id:mapped.message.chat.id,text:'Este botón pertenece a una mesa. Vuelve al menú de mesa para utilizarlo.'}).catch(()=>{});
      continue;
     }
     u={update_id:mapped.update_id,message:mapped.message};
    }
    // Native contacts are handled before text parsing, never sent to Groq,
    // stored in conversation state, or logged. The normal pilot stays unchanged.
    if(nativeIdentity&&u.message?.chat?.type==='private'&&u.message.chat.id===u.message.from?.id&&u.message.from.is_bot===false&&allowed.has(String(u.message.chat.id))&&Number.isSafeInteger(u.message.date)&&u.message.date>=started&&u.message.date<=Math.floor(Date.now()/1000)+60&&nativeIdentity.matches(u)){
     const id=u.message.chat.id;
     if(state.seen(id,u.update_id)){offset=u.update_id+1;continue;}
     const answer=await serialize(async()=>{
      const reply=await nativeIdentity.handle(u);
      if(!reply)return null;
      const session=state.get(id);
      // A changed or revoked native binding must not inherit an earlier Food draft.
      if(u.message.contact||/desvincular/i.test(u.message.text??'')){delete session.nativeFoodMode;delete session.nativeFoodBasket;delete session.nativeTableContext;delete session.nativeTastePreference;delete session.nativeMemoryDisabled;delete session.food;delete session.recommendation;}
      try{if(!await state.commit(id,u.update_id,session))return null;}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
      return reply;
     });
     offset=u.update_id+1;
     if(answer)try{await api('sendMessage',{chat_id:id,...answer});console.log('TELEGRAM_NATIVE_IDENTITY_REPLY_SENT');}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
     continue;
    }
    // Catalog links are disjoint from table links and never enter AI or state.
    if(creceCatalogStartIntent(u.message?.text)&&u.message?.chat?.type==='private'&&u.message.chat.id===u.message.from?.id&&u.message.from.is_bot===false&&allowed.has(String(u.message.chat.id))&&Number.isSafeInteger(u.message.date)&&u.message.date>=started&&u.message.date<=Math.floor(Date.now()/1000)+60){
     const id=u.message.chat.id;
     if(state.seen(id,u.update_id)){offset=u.update_id+1;continue;}
     const answer=await serialize(async()=>{
      const session=state.get(id);
      let reply;
      if(!nativeIdentity?.creceCatalogChat)reply={text:'Este catálogo de prueba no está habilitado.'};
      else if(session.onboarding?.role!=='customer'){
       reply=await respondToPilot('hola',session,{onboarding:{access,subject:id,chatVerified:true}});
       reply={...reply,text:reply.text+'\nDespués de registrar tu cuenta de cliente, vuelve a abrir el enlace del restaurante.'};
      }else reply=await nativeIdentity.creceCatalogChat.handle(u);
      if(!reply)return null;
      if(!await state.commit(id,u.update_id,session))return null;
      return reply;
     });
     offset=u.update_id+1;
     if(answer)try{await api('sendMessage',{chat_id:id,...answer});}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
     continue;
    }
    // Consume QR links before legacy routing; never pass the raw QR to AI
    // or persistent state. Unregistered guests receive normal onboarding.
    if(nativeIdentity?.tableChat&&u.message?.chat?.type==='private'&&u.message.chat.id===u.message.from?.id&&u.message.from.is_bot===false&&allowed.has(String(u.message.chat.id))&&Number.isSafeInteger(u.message.date)&&u.message.date>=started&&u.message.date<=Math.floor(Date.now()/1000)+60&&nativeIdentity.tableChat.matches(u)){
     const id=u.message.chat.id;
     if(state.seen(id,u.update_id)){offset=u.update_id+1;continue;}
     const answer=await serialize(async()=>{
      const session=state.get(id);
      let reply;
      if(session.onboarding?.role!=='customer'){
       reply=await respondToPilot('hola',session,{onboarding:{access,subject:id,chatVerified:true}});
       reply={...reply,text:reply.text+'\nDespués de registrarte, vuelve a escanear el QR de tu mesa.'};
      }else if(nativeIdentity.foodEntry&&session.nativeFoodMode){
       reply={text:'Estás en Food. Para ingresar a una mesa, elige volver al menú de mesa y escanea nuevamente el QR.',reply_markup:{keyboard:[[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}};
      }else{
       reply=await nativeIdentity.tableChat.handle(u);
       delete session.nativeTableContext;delete session.nativeMenuPage;delete session.nativeMenuSelection;delete session.nativeCartEdit;delete session.nativeConfiguredReview;
      }
      if(!reply)return null;
      try{if(!await state.commit(id,u.update_id,session))return null;}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
      return reply;
     });
     offset=u.update_id+1;
     if(answer)try{await api('sendMessage',{chat_id:id,...answer});}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
     continue;
    }
    // Explicit Food entry is disjoint from table intents. Reuse native identity,
    // keep the existing table/cart state untouched and never fall back to demo.
    if(nativeIdentity?.foodEntry&&u.message?.chat?.type==='private'&&u.message.chat.id===u.message.from?.id&&u.message.from.is_bot===false&&allowed.has(String(u.message.chat.id))&&nativeIdentity.foodEntry.matches(u,state.get(u.message.chat.id))&&Number.isSafeInteger(u.message.date)&&u.message.date>=started&&u.message.date<=Math.floor(Date.now()/1000)+60&&state.get(u.message.chat.id).onboarding?.role==='customer'){
     const id=u.message.chat.id;
     if(state.seen(id,u.update_id)){offset=u.update_id+1;continue;}
     const answer=await serialize(()=>nativeTyping(id,async()=>{
      const session=state.get(id);
      const reply=await nativeIdentity.foodEntry.handle(u,catalog.port,session,assistant);
      if(!reply)return null;
      try{if(!await state.commit(id,u.update_id,session))return null;}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
      return reply.menuCards?.some(c=>c.caption?.startsWith('Patrocinado · '))&&mini&&catalog?.port?.directoryPage?{...reply,reply_markup:nativeGridButton(mini)}:reply;
     }));
     offset=u.update_id+1;
     if(answer)try{await sendNativeMenuReply({api,photoSender:nativePhotoSender,chatId:id,reply:answer});}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
     continue;
    }
    // Native menu presentation is a separate read-only dine-in path. Never
    // fall back to pickup search or the old DEMO cart when the visit is absent.
    if(nativeIdentity?.menu&&u.message?.chat?.type==='private'&&u.message.chat.id===u.message.from?.id&&u.message.from.is_bot===false&&allowed.has(String(u.message.chat.id))&&Number.isSafeInteger(u.message.date)&&u.message.date>=started&&u.message.date<=Math.floor(Date.now()/1000)+60&&state.get(u.message.chat.id).onboarding?.role==='customer'&&nativeIdentity.menu.matches(u)){
     const id=u.message.chat.id;
     if(state.seen(id,u.update_id)){offset=u.update_id+1;continue;}
     const answer=await serialize(()=>nativeTyping(id,async()=>{
      const session=state.get(id);
      const reply=await nativeIdentity.menu.handle(u,session,assistant);
      if(!reply)return null;
      try{if(!await state.commit(id,u.update_id,session))return null;}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
      return reply;
     }));
     offset=u.update_id+1;
     if(answer)try{await sendNativeMenuReply({api,photoSender:nativePhotoSender,chatId:id,reply:answer});console.log('TELEGRAM_NATIVE_MENU_REPLY_SENT');}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
     continue;
    }
    const m=parseUpdate(u,allowed);
    if(nativeIdentity?.menu&&m&&/^\/start t1_[A-Za-z0-9_-]{43}$/.test(m.text))m.text='/start';
    if(!m){console.log('TELEGRAM_UPDATE_SKIPPED=NOT_ALLOWED_OR_UNSUPPORTED');offset=u.update_id+1;continue;}
    if(!m.callbackId&&(!Number.isSafeInteger(m.date)||m.date<started||m.date>Math.floor(Date.now()/1000)+60)){console.log('TELEGRAM_UPDATE_SKIPPED=STALE_OR_CLOCK');offset=u.update_id+1;continue;}
    if(state.seen(m.chatId,m.updateId)){console.log('TELEGRAM_UPDATE_SKIPPED=REPLAY');offset=u.update_id+1;continue;}
    console.log('TELEGRAM_MESSAGE_RECEIVED');
    if(m.callbackId)await api('answerCallbackQuery',{callback_query_id:m.callbackId}).catch(()=>{});
    await api('sendChatAction',{chat_id:m.chatId,action:'typing'}).catch(()=>{});
    const reply=await serialize(async()=>{
    const session=state.get(m.chatId);
    const beforeRole=session.onboarding?.role;
    let answer;
    if(nativeIdentity?.foodEntry&&session.nativeFoodMode&&!m.callbackId&&/^(?:términos y condiciones|terminos y condiciones|términos|terminos|aviso de privacidad|privacidad|acepto la demostración|acepto la demostracion)[?!. ]*$/i.test(m.text.trim())){
     answer=await respondToPilot(m.text,session,{onboarding:{access,subject:m.chatId,chatVerified:true}});
    }else if(nativeIdentity?.foodEntry&&session.nativeFoodMode&&m.callbackId&&!/^onboard:/.test(m.text)){
     answer={text:'Este botón no pertenece al contexto actual de Food. Usa las opciones de Food o vuelve al menú de mesa.'};
    }else if(nativeIdentity?.menu&&session.onboarding?.role==='customer'&&!isWithdrawal(m.text)&&!/^onboard:/.test(m.text)&&!/^\/start(?: |$)/.test(m.text)&&!/^role:(?:merchant|driver)$/.test(m.text)){
     answer=nativeIdentity.foodEntry&&!session.nativeTableContext?{text:'¡Claro! ¿Quieres pedir a domicilio, recoger tu pedido o consultar el menú de una mesa? Si aún no tienes cuenta, puedes registrarte aquí.',reply_markup:{keyboard:[[{text:'Pedir a domicilio'}],[{text:'Ver restaurantes para recoger'}],[{text:'Ver menú'}],[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}}:{text:'Puedo mostrarte el menú de tu mesa. Dime qué se te antoja, tu presupuesto o cuántas personas son. Si ya elegiste un producto, usa la indicación de su ficha o consulta «Mi carrito».',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    }else answer=await respondToPilot(m.text,session,{port:catalog?.port,assistant,mini,demoAccountEnabled:Boolean(demoAccount),demoPurchaseEnabled:Boolean(demoAccount?.port.purchaseEnabled),offlinePaymentEnabled:Boolean(demoAccount?.port.offlinePaymentEnabled),visualCatalogEnabled,onboarding:{access,subject:m.chatId,chatVerified:true}});
    if(nativeIdentity&&beforeRole!=='customer'&&session.onboarding?.role==='customer')answer={text:'¡Bienvenido! Para identificarte sin correo ni contraseña, registra tu cuenta de prueba. Antes de compartir tu contacto, revisa la indicación de privacidad del registro.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    // Persist before sending; if the process dies, do not apply the same mutation twice.
    try{if(!await state.commit(m.chatId,m.updateId,session,{withdrawal:isWithdrawal(m.text)}))return null;}catch{throw Error('TELEGRAM_STATE_COMMIT_FAILED');}
    return answer;});
    offset=u.update_id+1;
    if(!reply)continue;
    try{await api('sendMessage',{chat_id:m.chatId,...reply});console.log('TELEGRAM_REPLY_SENT');}catch(e){console.error('TELEGRAM_REPLY_FAILED '+safeError(e));}
   }
   failures=0;
  }catch(e){
   failures++;
   console.error('TELEGRAM_POLL_FAILED '+safeError(e));
   if(['TELEGRAM_STATE_COMMIT_FAILED','TELEGRAM_HTTP_409','TELEGRAM_HTTP_401'].includes(e.message))throw e;
    if(failures>=10)throw Error('TELEGRAM_POLL_STOPPED');
   if(running)try{await sleep(telegramPollBackoff(e,failures),undefined,{signal:shutdown.signal});}catch(error){if(!shutdown.signal.aborted)throw error;}
  }
 }}finally{if(noticeTimer)clearInterval(noticeTimer);await noticeRun;server?.close();await demoAccount?.close();await nativeIdentity?.close();await catalog?.close();await state.close?.();}
}
main().catch(e=>{console.error('TELEGRAM_RUNTIME_STOPPED '+safeError(e));process.exit(['TELEGRAM_STATE_COMMIT_FAILED','TELEGRAM_HTTP_409','TELEGRAM_HTTP_401','TELEGRAM_EXISTING_WEBHOOK','TELEGRAM_BOT_INVALID','TELEGRAM_PG_STATE_BUSY','TELEGRAM_PG_STATE_LOST','TELEGRAM_PRIVATE_START_REVIEW_REQUIRED'].includes(e?.message)?78:1);});
