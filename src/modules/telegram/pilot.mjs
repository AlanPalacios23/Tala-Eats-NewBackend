// Transport-neutral read-only pilot; no commerce, identities or payment writes.
import {naturalFoodIntent} from '../whatsapp/intelligence.ts';
import {serviceTopic,serviceReply} from '../whatsapp/service-guidance.ts';
const buttons=[[{text:'Pedir comida',callback_data:'role:customer'}],[{text:'Mi restaurante',callback_data:'role:merchant'},{text:'Soy repartidor',callback_data:'role:driver'}]];
const menu=(text)=>({text,reply_markup:{inline_keyboard:buttons}});
const normalized=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
export function parseUpdate(u,allowed){
 if(!Number.isSafeInteger(u?.update_id)||u.update_id<0)return null;
 const q=u.callback_query,m=q?.message??u.message,f=q?.from??m?.from;
 if(!m||m.chat?.type!=='private'||!Number.isSafeInteger(f?.id)||f.is_bot||m.chat.id!==f.id||!allowed.has(String(f.id)))return null;
 if(q&&(typeof q.id!=='string'||typeof q.data!=='string'||!/^(?:role:(?:customer|merchant|driver)|onboard:(?:terms|privacy|accept:v2|decline:v2)|demo:(?:menu|cart|review|status)|catalog:(?:cart|review|pick:[1-8]:[a-f0-9]{12}(?::(?:[1-9]|10))?|confirm:[a-f0-9-]{36}))$/.test(q.data)))return null;
 const text=q?q.data:m.text;
 if(typeof text!=='string'||!text.trim()||text.length>500||/[\u0000-\u001f\u007f]/.test(text))return null;
 return {updateId:u.update_id,chatId:m.chat.id,text,callbackId:q?.id,date:m.date};
}
export function navigationRequest(text){
 const t=normalized(text).replace(/^[¿¡]+|[?!.]+$/g,'').trim();
 const request=t.replace(/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|hey)[,!. ]+/,'');
 return request.match(/^role:(customer|merchant|driver)$/)?.[1]
  ?? (/^(?:soy cliente|quiero pedir comida|quiero comprar comida|quiero cambiar a cliente|me gustaria pedir comida|quiero volver a pedir comida)$/.test(request)?'customer':null)
  ?? (/^(?:soy (?:un )?(?:restaurante|dueno de (?:un |mi )?restaurante)|tengo (?:un |mi )?(?:restaurante|negocio)|quiero (?:afiliar|registrar|dar de alta) (?:mi |un )?(?:restaurante|negocio))$/.test(request)?'merchant':null)
  ?? (/^(?:soy repartidor|quiero (?:ser repartidor|repartir|trabajar como repartidor))$/.test(request)?'driver':null);
}
export function route(text,session={}){
 const t=normalized(text).replace(/^[¿¡]+|[?!.]+$/g,'').trim();
 // Telegram emits /start when the user taps its native Start button or opens a QR deep link.
 // Consume it silently as an entry event. Never ask people to type a command.
 const start=text.match(/^\/start(?: ([A-Za-z0-9_-]{1,64}))?$/);
 if(start?.[1]&&!session.source)session.source=start[1];
 const say=text=>({text});
 const welcome=()=>menu('¡Hola! Soy el asistente de TALA EATS. 😊 Cuéntame, ¿qué se te antoja hoy? También puedo orientarte si tienes un restaurante o quieres repartir. Estamos en piloto privado, sin compras reales. Si quieres recorrer una compra simulada, dime «quiero probar un pedido».');
 if(start||/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|inicio)$/.test(t)){
  if(!session.welcomed){session.welcomed=true;return welcome();}
  return say(session.role==='merchant'?'¡Hola de nuevo! ¿En qué te ayudo con tu restaurante?':session.role==='driver'?'¡Hola de nuevo! ¿Qué necesitas saber sobre las entregas?':'¡Hola de nuevo! ¿Qué se te antoja hoy?');
 }
 if(/^(cambiar perfil|cambiar espacio|ver opciones|que puedes hacer|ayuda)$/.test(t))return menu('Puedo ayudarte a explorar comida, conocer la afiliación de restaurantes o resolver dudas de repartidores. ¿Qué necesitas?');
 const request=t.replace(/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|hey)[,!. ]+/,'');
 const role=navigationRequest(text);
 if(role){
  session.role=role;session.welcomed=true;
  const demo=session.journey?.order;
  if(role==='merchant'&&demo&&!['recogido','entregado','cancelado'].includes(demo.status))return say('Espacio restaurante DEMO. Tienes el pedido simulado '+demo.id+' en estado '+demo.status+'. Puedes revisar el pedido, aceptarlo, comenzar su preparación y marcarlo listo.');
  if(role==='driver'&&demo&&!['recogido','entregado','cancelado'].includes(demo.status))return say(session.journey.mode==='delivery'?'Espacio repartidor DEMO. El pedido simulado '+demo.id+' está en '+demo.status+'. Cuando el restaurante lo marque listo, podrás tomar la entrega de prueba.':'Este pedido simulado es para recoger; no requiere repartidor. Puedes explorar las entregas desde este espacio de demostración.');
  return say(role==='customer'?'¡Perfecto! Dime qué se te antoja. El catálogo real aún no está conectado.':role==='merchant'?'¡Qué gusto! Puedo explicarte cómo será la afiliación de tu negocio, la comisión y los beneficios. ¿Qué te interesa saber?':'¡Excelente! Puedo orientarte sobre los requisitos y cómo funcionarán las entregas. ¿Qué te gustaría saber?');
 }
 const topic=serviceTopic({providerId:'',sender:'',timestamp:'',text:request},session.role??null);
 if(topic){const reply=serviceReply(topic);return say(reply.body.replace(/por WhatsApp/g,'por Telegram').replace(/este número/gi,'este bot').replace(/en este número/gi,'en este bot'));}
 if(/^(gracias|muchas gracias)$/.test(t))return say('¡Con gusto! Aquí estoy si necesitas algo más.');
 if(/^(adios|hasta luego|nos vemos)$/.test(t))return say('¡Hasta pronto! 😊');
 const intent=naturalFoodIntent(request);
 if(intent?.kind==='search'||intent?.kind==='discover'||/^(menu|restaurantes|comida|tengo hambre)$/.test(request)){
  session.role??='customer';session.welcomed=true;
  return say('¡Vamos a buscar algo rico! Estamos conectando el catálogo de TALA EATS; todavía no puedo confirmar productos, precios ni disponibilidad.');
 }
 if(intent?.kind==='cart'||/^(carrito|mis pedidos|pagar|comprar)$/.test(request))return say('Aún no están habilitados el carrito comercial, los pedidos ni los cobros. No compartas datos bancarios.');
 if(/^\//.test(text))return say('Puedes hablarme directamente, como en cualquier chat. ¿En qué te ayudo?');
 if(!session.welcomed){session.welcomed=true;return welcome();}
 return say(session.role==='merchant'?'¿Tu duda es sobre la afiliación, las comisiones o los beneficios de tu restaurante?':session.role==='driver'?'¿Quieres saber sobre los requisitos, las entregas o las ganancias?':'Cuéntame un poco más. ¿Buscas algún platillo o necesitas ayuda con TALA EATS?');
}
export function parseConfig(env){
 if(env.TALA_TELEGRAM_APPROVAL!=='I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE')throw Error('TELEGRAM_APPROVAL_REQUIRED');
 if(!/^\d{5,16}:[A-Za-z0-9_-]{20,100}$/.test(env.TELEGRAM_BOT_TOKEN??''))throw Error('TELEGRAM_TOKEN_INVALID');
 const ids=(env.TELEGRAM_TESTER_IDS??'').split(',');
 if(ids.length<1||ids.length>20||!ids.every(id=>/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id))))throw Error('TELEGRAM_TESTERS_REQUIRED');
 return {token:env.TELEGRAM_BOT_TOKEN,allowed:new Set(ids)};
}
// Polling only: do not automatically retry ambiguous message sends.
export function telegramPollBackoff(error,failures){
 const fallback=Math.min(30000,1000*2**Math.min(failures,5));
 const seconds=error?.retryAfterSeconds;
 return error?.message==='TELEGRAM_HTTP_429'&&Number.isSafeInteger(seconds)&&seconds>=1&&seconds<=86400
  ?Math.max(fallback,seconds*1000):fallback;
}
export function telegramApi(token,fetcher=fetch){
 const methods=new Set(['getMe','getWebhookInfo','getUpdates','sendMessage','answerCallbackQuery','sendChatAction']);
 return async(method,body={})=>{
  if(!methods.has(method))throw Error('TELEGRAM_METHOD_DENIED');
  let r,d;
  try{r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(method==='getUpdates'?35000:10000)});d=await r.json();}catch(e){
   const code=e?.cause?.code??e?.code;
   const safe=['ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_SOCKET'].includes(code)?code:e?.name==='TimeoutError'?'TIMEOUT':'UNKNOWN';
   const error=Error('TELEGRAM_NETWORK');error.networkCode=safe;throw error;
  }
  if(!r.ok||d?.ok!==true){
   const error=Error('TELEGRAM_HTTP_'+r.status);
   // Only a bounded, integer provider cooldown is retained; never log response content.
   const seconds=d?.parameters?.retry_after;
   if(r.status===429&&Number.isSafeInteger(seconds)&&seconds>=1&&seconds<=86400)error.retryAfterSeconds=seconds;
   throw error;
  }
  return d.result;
 };
}
