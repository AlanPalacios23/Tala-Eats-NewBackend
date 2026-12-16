// Trusted host only. QR proof lives briefly in memory, not chat state.
import {randomUUID,randomBytes} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
export const tableChatIntent=text=>{
 if(typeof text!=='string')return null;
 const qr=text.match(/^\/start (t1_[A-Za-z0-9_-]{43})$/);
 if(qr)return {kind:'scan',qr:qr[1]};
 const confirm=text.match(/^Confirmar mesa ([a-f0-9]{8})$/);
 if(confirm)return {kind:'confirm',code:confirm[1]};
 const admission=text.match(/^C[oó]digo de mesa ([a-fA-F0-9]{16})$/i);
 if(admission)return {kind:'admission',code:admission[1].toLowerCase()};
 if(normalizeCustomerText(text)==='cancelar ingreso a mesa')return {kind:'cancel'};
 return null;
};
export function createNativeTableChat({tables,registration,allowed,clock=Date.now}){
 const pending=new Map();
 const expire=()=>{for(const [id,p] of pending)if(p.expires<=clock())pending.delete(id);};
 return {matches:u=>Boolean(tableChatIntent(u?.message?.text)),async handle(update){
  expire();
  const m=update?.message,id=m?.from?.id,action=tableChatIntent(m?.text);
  if(!action||m?.chat?.type!=='private'||m.chat.id!==id||m.from.is_bot!==false||!allowed.has(String(id)))return null;
  if(action.kind==='cancel'){pending.delete(id);return {text:'Ingreso cancelado. Puedes escanear nuevamente el QR.',reply_markup:{remove_keyboard:true}};}
  try{
   return await registration.withCustomer(update,async token=>{
    if(action.kind==='scan'){
     pending.delete(id);
     const t=await tables.previewTable(token,action.qr);
     if(!t.sessionId)return {text:'Esta mesa todavía no tiene una visita abierta. Pide al personal que la habilite.'};
     if(t.requiresAdmissionCode===true){
      pending.set(id,{qr:action.qr,sessionId:t.sessionId,requiresAdmissionCode:true,operationId:randomUUID(),expires:clock()+120000});
      return {text:'Encontré la mesa '+t.label+'. Pide al personal el código temporal y escribe Código de mesa seguido del código.',reply_markup:{keyboard:[[{text:'Cancelar ingreso a mesa'}]],resize_keyboard:true,one_time_keyboard:true}};
     }
     const code=randomBytes(4).toString('hex');
     pending.set(id,{qr:action.qr,sessionId:t.sessionId,code,operationId:randomUUID(),expires:clock()+120000});
     return {text:'Encontré la mesa '+t.label+'. Confirma que quieres unirte a esta visita. El QR no acredita por sí mismo presencia física.',reply_markup:{keyboard:[[{text:'Confirmar mesa '+code}],[{text:'Cancelar ingreso a mesa'}]],resize_keyboard:true,one_time_keyboard:true}};
    }
    const p=pending.get(id);
    if(!p||p.expires<=clock()||(p.requiresAdmissionCode?action.kind!=='admission':action.kind!=='confirm'||p.code!==action.code))return {text:'Esa confirmación caducó. Escanea nuevamente el QR de tu mesa.'};
    const joined=await tables.joinSession(token,{qrToken:p.qr,confirmedSessionId:p.sessionId,operationId:p.operationId,...(p.requiresAdmissionCode?{admissionCode:action.code}:{})});
    if(joined.joined!==true)throw Error('DINE_IN_SESSION_CHANGED');
    pending.delete(id);
    return {text:'¡Listo! Ya estás en tu mesa. ¿Qué se te antoja?',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
   });
  }catch(e){
   if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones y registra tu cuenta. Después vuelve a escanear el QR de la mesa.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
   return {text:'No pude confirmar el ingreso. Verifica que la mesa siga abierta y escanea nuevamente su QR.'};
  }
 }};
}
