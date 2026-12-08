// Transport-neutral read-only pilot; no commerce, identities or payment writes.
import {naturalFoodIntent} from '../whatsapp/intelligence.ts';
import {serviceTopic,serviceReply} from '../whatsapp/service-guidance.ts';
const roles={customer:'Cliente',merchant:'Restaurante',driver:'Repartidor'};
const buttons=[[{text:'Pedir comida',callback_data:'role:customer'}],[{text:'Mi restaurante',callback_data:'role:merchant'},{text:'Soy repartidor',callback_data:'role:driver'}]];
const menu=(text)=>({text,reply_markup:{inline_keyboard:buttons}});
const normalized=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
export function parseUpdate(u,allowed){
 if(!Number.isSafeInteger(u?.update_id)||u.update_id<0)return null;
 const q=u.callback_query,m=q?.message??u.message,f=q?.from??m?.from;
 if(!m||m.chat?.type!=='private'||!Number.isSafeInteger(f?.id)||f.is_bot||m.chat.id!==f.id||!allowed.has(String(f.id)))return null;
 if(q&&(typeof q.id!=='string'||typeof q.data!=='string'||!/^role:(customer|merchant|driver)$/.test(q.data)))return null;
 const text=q?q.data:m.text;
 if(typeof text!=='string'||!text.trim()||text.length>500||/[\u0000-\u001f\u007f]/.test(text))return null;
 return {updateId:u.update_id,chatId:m.chat.id,text,callbackId:q?.id,date:m.date};
}
export function route(text,session={}){
 const t=normalized(text);
 const start=text.match(/^\/start(?: ([A-Za-z0-9_-]{1,64}))?$/);
 if(start||t==='/menu'||/^(hola|buenas|inicio)$/.test(t)){
  if(start?.[1])session.source=start[1]; // opaque attribution only; no authorization
  return menu('¡Hola! Soy TALA EATS. ¿Quieres pedir comida, afiliar tu restaurante o repartir con nosotros? Estamos en piloto privado, sin compras reales.');
 }
 const role=t.match(/^role:(customer|merchant|driver)$/)?.[1];
 if(role){session.role=role;return menu(role==='customer'?'¡Perfecto! Dime qué se te antoja y te oriento. El catálogo real aún no está conectado.':role==='merchant'?'¡Bienvenido! Pregúntame por afiliación, comisión o beneficios. Aún no registramos negocios reales.':'¡Bienvenido! Pregúntame por requisitos, entregas o ganancias. Aún no asignamos pedidos reales.');}
 const topic=serviceTopic({providerId:'',sender:'',timestamp:'',text},session.role??null);
 if(topic){const reply=serviceReply(topic);return menu(reply.body.replace(/por WhatsApp/g,'por Telegram').replace(/este número de prueba/gi,'este bot de prueba'));}
 if(/^(gracias|muchas gracias)[.! ]*$/.test(t))return menu('¡Con gusto! ¿En qué más te ayudo?');
 const intent=naturalFoodIntent(text);
 if(intent?.kind==='search'||intent?.kind==='discover'||/^(menu|restaurantes|comida)$/.test(t))return menu('Entiendo que quieres explorar comida. Estamos conectando el catálogo de TALA EATS; todavía no puedo confirmar productos, precios ni disponibilidad.');
 if(intent?.kind==='cart'||/^(carrito|mis pedidos|pagar|comprar)$/.test(t))return menu('Aún no están habilitados el carrito comercial, los pedidos ni los cobros. No compartas datos bancarios.');
 return menu('¿Qué necesitas? Puedo orientarte sobre comida, afiliación, repartidores y tarifas durante esta prueba.');
}
export function parseConfig(env){
 if(env.TALA_TELEGRAM_APPROVAL!=='I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE')throw Error('TELEGRAM_APPROVAL_REQUIRED');
 if(!/^\d{5,16}:[A-Za-z0-9_-]{20,100}$/.test(env.TELEGRAM_BOT_TOKEN??''))throw Error('TELEGRAM_TOKEN_INVALID');
 const ids=(env.TELEGRAM_TESTER_IDS??'').split(',');
 if(ids.length<1||ids.length>20||!ids.every(id=>/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id))))throw Error('TELEGRAM_TESTERS_REQUIRED');
 return {token:env.TELEGRAM_BOT_TOKEN,allowed:new Set(ids)};
}
export function telegramApi(token,fetcher=fetch){
 const methods=new Set(['getMe','getWebhookInfo','getUpdates','sendMessage','answerCallbackQuery']);
 return async(method,body={})=>{
  if(!methods.has(method))throw Error('TELEGRAM_METHOD_DENIED');
  let r,d;
  try{r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(method==='getUpdates'?35000:10000)});d=await r.json();}catch{throw Error('TELEGRAM_NETWORK');}
  if(!r.ok||d.ok!==true)throw Error('TELEGRAM_HTTP_'+r.status);
  return d.result;
 };
}
