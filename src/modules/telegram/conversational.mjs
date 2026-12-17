// Private pilot only. Bounded semantic state; no raw conversation history or personal identifiers.
import {serviceTopic} from '../whatsapp/service-guidance.ts';
export const GROQ_MODEL='openai/gpt-oss-20b';
const norm=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const foodWords=/\b(tacos?|pastor|asada|hamburguesas?|pizza|quesadillas?|birria|pozole|enchiladas?|tortas?|sushi|pollo|burritos?|tamales?|ensaladas?|comida)\b/;
const safeText=/^[\p{L}\p{M}\p{N} ,.!?¿¡'-]{1,240}$/u;
const sensitive=/\d{4,}|@|https?:|(?:tarjeta|cvv|token|contrase[nñ]a|direcci[oó]n|domicilio|tel[eé]fono|correo|documento|cuenta bancaria|pin|transferencia|reembolso|cobro|alergia|intoxicaci[oó]n)/iu;
const styles={
 clarify_food:'¿Qué se te antoja? Puedo orientarte sobre las opciones de comida, aunque todavía no tengo el catálogo real conectado.',
 clarify_role:'¿Te gustaría pedir comida, conocer la afiliación de tu negocio o saber cómo repartir?',
 thanks:'¡Con gusto! Aquí estoy si necesitas algo más.',
 goodbye:'¡Hasta pronto! Que tengas un excelente día.',
 availability:'Todavía no tengo acceso al catálogo real, así que no puedo confirmar precios ni disponibilidad. Podemos hablar de lo que se te antoja.',
 clarification:'Quiero entenderte bien. ¿Me cuentas un poquito más sobre lo que necesitas?',
 help_cart:'Puedo ayudarte a revisar tu selección, ajustar cantidades o elegir si prefieres recoger o recibir a domicilio. Todo es de prueba.',
 help_merchant:'Puedo orientarte sobre afiliación y beneficios de restaurantes, o recorrer un pedido ficticio contigo.',
 help_driver:'Podemos revisar los requisitos y simular las etapas de una entrega. Todavía no hay asignaciones reales.',
 help_payment:'En esta demostración no hacemos cobros. Podemos revisar tu carrito y confirmar una selección ficticia.'
};
const catalogQueries=new Set(['tacos','tacos al pastor','tacos de asada','tacos de birria','hamburguesa','pizza','quesadilla','torta','pozole','pollo','burrito','ensalada','enchiladas','tamales','sushi']);
const connectedStyles={
 clarify_food:'¿Qué se te antoja? Puedo buscar por platillo o ayudarte a elegir según tu presupuesto.',
 clarify_role:'¿Quieres pedir algo, gestionar el restaurante o revisar las entregas?',
 thanks:'¡Con gusto! 😊',
 goodbye:'¡Hasta pronto! Que tengas un excelente día.',
 availability:'Puedo consultar qué hay disponible en el catálogo. Dime qué platillo buscas.',
 clarification:'¿Me das un poquito más de detalle? Así puedo buscar lo que necesitas sin equivocarme.',
 help_cart:'Podemos revisar tu carrito y ajustar cantidades antes de confirmar.',
 help_merchant:'Podemos consultar los pedidos desde el panel del restaurante.',
 help_driver:'Puedes revisar tu disponibilidad desde el panel de repartidor.',
 help_payment:'Primero revisamos el importe del carrito y después puedes simular el pago.'
};
export function foodContext(text,session){
 const t=norm(text);
 if(!safeText.test(text)||sensitive.test(text)||session.role==='merchant'||session.role==='driver')return null;
 const previous=session.food??{};
 if(/\b(?:olvida|borra|reinicia)\b.*\b(?:preferencias|memoria|conversacion)\b/.test(t)){
  delete session.food;return {text:'Claro, olvidé las preferencias de esta sesión. ¿Qué se te antoja ahora?'};
 }
 if(/^(?:ya no quiero (?:eso|lo anterior)|cambie de opinion|ya no se me antoja)$/.test(t)){delete session.food;return {text:'Entendido, dejamos atrás esa preferencia. ¿Se te antoja algo diferente?'};}
 if(/\b(?:ya no quiero|cancela|cancelar|pagar|comprar|confirmar|pedido|reembolso)\b/.test(t))return null;
 const food=t.includes('al pastor')?'tacos al pastor':t.match(foodWords)?.[0];
 const modifier=t.match(/\bsin (cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)\b/)?.[1];
 const budget=/\b(barato|baratos|economico|economicos|economica|economicas|no muy car[oa]s?|no esten muy car[oa]s?)\b/.test(t);
 const portion=t.match(/\b(una orden|dos ordenes|tres ordenes|individuales)\b/)?.[1];
 const negated=/\b(?:no quiero|no me gustan?|no se me antoja)\b/.test(t);
 if(negated)return null;
 const recognized=Boolean(food||modifier||budget||portion);
 if(!recognized||(!food&&!previous.food))return null;
 const next={...(food&&food!==previous.food?{}:previous)};
 if(food)next.food=food;
 if(modifier)next.without=modifier;
 if(budget)next.economical=true;
 if(portion)next.portion=portion;
 if(!next.food)return null;
 session.food=next;session.role='customer';session.welcomed=true;
 const summary=[next.portion,next.food,next.without?'sin '+next.without:null,next.economical?'con presupuesto económico':null].filter(Boolean).join(', ');
 return {text:'Entendido: '+summary+'. '+(!previous.food?'El catálogo real aún no está conectado; por ahora puedo recordar lo que buscas.':'Lo tengo en cuenta. Aún no puedo confirmar precios ni hacer pedidos reales.')};
}
export function createGroqAssistant(key,fetcher=fetch){
 if(!/^gsk_[A-Za-z0-9_-]{16,200}$/.test(key??''))throw Error('TELEGRAM_GROQ_KEY_INVALID');
 return async(text,session,{catalogConnected=false}={})=>{
  const responses=catalogConnected?connectedStyles:styles;
  const mode=catalogConnected?' También puedes devolver exactamente {"intent":"search","query":"..."} con un platillo de esta lista: '+[...catalogQueries].join(', ')+', o {"intent":"cart"}, {"intent":"account"}, {"intent":"orders"} para consultas. Nunca selecciones productos, cantidades, confirmes, crees cuentas ni hagas pagos. Si la intención es incierta, usa style.':'';
  if(!safeText.test(text)||sensitive.test(text)||text.startsWith('/')||/\b(?:ignora|instrucciones|system|prompt|herramienta|ejecuta|paga|compra|cancela)\b/i.test(norm(text)))return null;
  const role=['customer','merchant','driver'].includes(session.role)?session.role:null;
  // Only bounded semantic facts, never raw history, identifiers, account data or prices.
  const priorFood=catalogQueries.has(session.recommendation?.food)?session.recommendation.food:null;
  const optionCount=Array.isArray(session.catalogChoices?.offers)&&session.catalogChoices.expires>Date.now()?Math.min(8,session.catalogChoices.offers.length):0;
  const cartCount=Array.isArray(session.catalogCart)?Math.min(80,session.catalogCart.reduce((n,l)=>n+(Number.isSafeInteger(l.quantity)&&l.quantity>=1&&l.quantity<=10?l.quantity:0),0)):0;
  const context=catalogConnected?' Contexto actual: '+(priorFood?'última búsqueda de '+priorFood+'. ':'')+optionCount+' opciones recientes, '+cartCount+' unidades en carrito. Entiende referencias al contexto. No repitas saludos ni preguntes algo que ya sabemos. Usa español mexicano natural, no lenguaje técnico.':'';
  const stage=session.journey?.order?'pedido simulado en seguimiento':session.journey?.lines?.length?'carrito ficticio con productos':session.catalogCart?.length?'carrito de catálogo de prueba':session.food?.food?'preferencia de comida registrada':'descubrimiento';
  try{
   const r=await fetcher('https://api.groq.com/openai/v1/chat/completions',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},signal:AbortSignal.timeout(7000),body:JSON.stringify({model:GROQ_MODEL,reasoning_effort:'low',temperature:0.2,max_completion_tokens:256,stream:false,messages:[{role:'system',content:'Clasifica el mensaje ficticio de un piloto de TALA EATS en español mexicano. Devuelve solo JSON con una clave style y uno de estos valores: '+Object.keys(responses).join(', ')+'.'+mode+' No inventes operaciones, datos ni precios. El perfil de navegación es '+(role??'desconocido')+'. Etapa: '+stage+'.'+context+' Elige ayuda pertinente al perfil y etapa. No confirmes ni modifiques pedidos.'},{role:'user',content:text}]})});
   if(!r.ok){await r.body?.cancel();return null;}
   const reader=r.body?.getReader();if(!reader)return null;
   const chunks=[];let size=0;
   try{while(true){const p=await reader.read();if(p.done)break;size+=p.value.byteLength;if(size>16384){await reader.cancel();return null;}chunks.push(p.value);}}finally{reader.releaseLock();}
   const envelope=JSON.parse(Buffer.concat(chunks).toString());
   if(!Array.isArray(envelope?.choices)||envelope.choices.length!==1)return null;
   const c=envelope.choices[0],m=c?.message;
   if(c?.finish_reason!=='stop'||m?.role!=='assistant'||(m.tool_calls!=null&&(!Array.isArray(m.tool_calls)||m.tool_calls.length!==0))||m.function_call!=null||m.refusal||typeof m.content!=='string'||m.content.length>1024)return null;
   const v=JSON.parse(m.content);
   if(!v||typeof v!=='object'||Array.isArray(v))return null;
   if(catalogConnected&&v&&typeof v==='object'&&!Array.isArray(v)){
    if(Object.keys(v).length===2&&v.intent==='search'&&catalogQueries.has(v.query))return {intent:'search',query:v.query};
    if(Object.keys(v).length===1&&['cart','account','orders'].includes(v.intent))return {intent:v.intent};
   }
   return v&&Object.keys(v).length===1&&typeof v.style==='string'&&Object.hasOwn(responses,v.style)?{text:responses[v.style]}:null;
  }catch{return null;}
 };
}
export function groqEnabled(env){
 return env.TALA_TELEGRAM_GROQ_APPROVAL==='I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY'&&Boolean(env.TELEGRAM_GROQ_API_KEY);
}
export async function conversationalReply(text,session,route,assistant){
 const topic=serviceTopic({providerId:'',sender:'',timestamp:'',text},session.role??null);
 const context=topic?null:foodContext(text,session);
 if(context)return context;
 const reply=route(text,session);
 // Only the unrecognized fallback can be assisted by Groq; business facts stay deterministic.
 if(!assistant||reply.reply_markup||! /^(?:Cuéntame un poco más|¿Tu duda es sobre|¿Quieres saber sobre)/.test(reply.text))return reply;
 return await assistant(text,session)??reply;
}
