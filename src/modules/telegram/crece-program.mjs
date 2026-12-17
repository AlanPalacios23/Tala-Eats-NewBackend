// Public program information only; the merchant navigation role is not ownership proof.
import {readFileSync} from 'node:fs';
import {normalizeCustomerText} from './customer-intents.mjs';
const manifest=JSON.parse(readFileSync(new URL('../../../release/crece-commercial-certification.json',import.meta.url),'utf8'));
const groups=Object.freeze([
 {label:'Identidad profesional',ids:['alta','fotos','perfil','qr','kit']},
 {label:'Visibilidad local',ids:['destacado','redes','whatsapp','instagram','cupones','temporadas']},
 {label:'Operación digital',ids:['pedidos','menu','horarios','cocina','programados','combos','sucursales']},
 {label:'Finanzas transparentes',ids:['reportes','csv','wallet','comisiones']},
 {label:'Acompañamiento Crece',ids:['soporte','consejos','fidelidad','empresas','calidad']}
]);
const byId=new Map(manifest.benefits.map(b=>[b.id,b]));
const all=groups.flatMap(g=>g.ids);
if(manifest.commercialActivation!==false||manifest.approval!==null||manifest.benefits.length!==27||byId.size!==27||all.length!==27||new Set(all).size!==27||!all.every(id=>byId.has(id))||manifest.benefits.some(b=>b.status!=='blocked'||b.commercialEvidence.length))throw Error('TELEGRAM_CRECE_REGISTER_INVALID');
const label=b=>b.id==='whatsapp'?'Compartir enlace (adaptación a Telegram pendiente)':b.id==='instagram'?'Enlace para Instagram (validación de destino Telegram pendiente)':b.name;
const kind=b=>b.kind==='assisted'?'Asistido':b.kind==='advanced'?'Avanzado, sujeto a integración':'Base digital existente, sujeta a validación';
export function creceProgramReply(raw,session){
 if(session?.role!=='merchant'||session?.onboarding?.role!=='merchant'||typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:crece|tala eats crece|mis beneficios|ver beneficios|beneficios de afiliados|27 beneficios|beneficios para restaurantes)$/.test(t)){
  return {text:['TALA EATS Crece · Programa de 27 beneficios','Consulta informativa del piloto. No implica afiliación aprobada, activación comercial ni acceso a datos de tu negocio.',...groups.map((g,i)=>'\n'+(i+1)+'. '+g.label+'\n'+g.ids.map(id=>{const b=byId.get(id);return b.number+'. '+label(b)+' — '+kind(b);}).join('\n')),'\nEscribe «Beneficio 10» para conocer su alcance. Las funciones requieren verificación y autorización; no se ha contratado ni activado nada.'].join('\n')};
 }
 const detail=t.match(/^beneficio ([1-9]|1\d|2[0-7])$/);
 if(!detail)return null;
 const b=manifest.benefits[Number(detail[1])-1];
 return {text:'Beneficio '+b.number+' · '+label(b)+'\n'+kind(b)+'.\nCondición de aceptación: '+b.acceptance+'\nEstado comercial: pendiente de certificación. Esta consulta no activa el beneficio ni registra una solicitud.'};
}
