/** Synthetic pilot: model generates conversational questions, while backend facts remain byte-for-byte intact. */
import type {Reply} from './replies.ts';
import {GROQ_MODEL} from './groq-model.ts';
const endpoint='https://api.groq.com/openai/v1/chat/completions';
const suffix='\n¿Cuál se te antoja? Por ejemplo: quiero dos del primero.';
const words=new Set('cual cuales que te se antoja antojan gusta gustan gustaria prefieres quieres deseas elegir probar pedir comer de del la las el los estas estos esas esos opciones opcion platillo platillos producto productos hoy primero una uno algo mas ver conocer escoger seleccionar'.split(' '));
export function safeQuestion(value:unknown):string|null{
 if(typeof value!=='string'||value.length>100||!/^[¿][\p{L}\p{M} ,]+[?]$/u.test(value))return null;
 const normalized=value.slice(1,-1).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().split(/[ ,]+/);
 if(normalized.length<3||normalized.length>16||!normalized.every(w=>words.has(w)))return null;
 if(!/^(cual|cuales|que)\b/.test(normalized.join(' '))||!normalized.some(w=>['antoja','antojan','gusta','gustan','gustaria','prefieres','quieres','deseas'].includes(w)))return null;
 return value;
}
export function personalizeSearchReply(reply:Reply,question:unknown):Reply{
 const accepted=safeQuestion(question);
 if(!accepted||reply.type!=='text'||!reply.body.startsWith('Encontré estas opciones del catálogo DEMO:\n')||!reply.body.endsWith(suffix))return reply;
 // Facts and the selection order remain intact; no generated statement or operation is permitted.
 return {...reply,body:reply.body.slice(0,-suffix.length)+'\n'+accepted+'\nPuedes responder con el nombre o la opción que prefieras.'};
}
export type GroqPresenter=(reply:Reply)=>Promise<Reply>;
export function createGroqPresenter(key:string,fetcher:typeof fetch=fetch):GroqPresenter{
 if(!/^gsk_[A-Za-z0-9_-]{16,200}$/.test(key))throw Error('GROQ_KEY_INVALID');
 return async reply=>{
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_WHATSAPP_GROQ_APPROVAL!=='I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY'||reply.type!=='text'||!reply.body.startsWith('Encontré estas opciones del catálogo DEMO:\n')||!reply.body.endsWith(suffix))return reply;
  try{
   const r=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(5000),body:JSON.stringify({model:GROQ_MODEL,reasoning_effort:'low',temperature:0.5,max_completion_tokens:256,stream:false,messages:[{role:'system',content:'Eres TALA EATS. Escribe únicamente una pregunta breve en español mexicano para invitar a elegir un platillo. No hagas afirmaciones ni menciones precios, cantidades, marcas, pagos o información personal. Empieza con ¿Cuál o ¿Qué y termina con ?. Ejemplo: ¿Cuál de estas opciones te gusta más?'},{role:'user',content:'Acabo de mostrar opciones de comida disponibles en un catálogo ficticio.'}]})});
   if(!r.ok){await r.body?.cancel().catch(()=>{});return reply;}
   const reader=r.body?.getReader();if(!reader)return reply;
   const chunks:Uint8Array[]=[];let size=0;
   try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>16384){await reader.cancel();return reply;}chunks.push(part.value);}}finally{reader.releaseLock();}
   const result=JSON.parse(Buffer.concat(chunks).toString('utf8')).choices?.[0];
   if(result?.finish_reason!=='stop'||result.message?.role!=='assistant'||result.message.tool_calls?.length)return reply;
   return personalizeSearchReply(reply,result.message.content);
  }catch{return reply;}
 };
}
