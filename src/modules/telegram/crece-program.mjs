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
 if(/^(?:quiero afiliar mi restaurante|quiero afiliar mi negocio|me interesa afiliarme|como me afilio|como puedo afiliarme|como afilio mi restaurante|como registro mi restaurante|cuanto cuesta afiliarme|cuanto cuesta la afiliacion)$/.test(t)){
  return {text:'¡Qué gusto que te interese! La afiliación prevista no tiene costo de alta, mensualidad obligatoria ni exclusividad. La comisión estándar prevista es del 17% sobre productos.\n\nPara afiliar un restaurante debemos verificar al propietario, revisar las condiciones del programa, configurar su negocio y obtener la aprobación correspondiente.\n\nPor ahora puedo explicarte el programa de prueba y sus 27 beneficios. El alta comercial aún no está habilitada; no se ha enviado ninguna solicitud ni asignado una plaza. No compartas documentos ni datos reales en este chat.'};
 }
 const detail=t.match(/^beneficio ([1-9]|1\d|2[0-7])$/);
 if(!detail)return null;
 const b=manifest.benefits[Number(detail[1])-1];
 return {text:'Beneficio '+b.number+' · '+label(b)+'\n'+kind(b)+'.\nCondición de aceptación: '+b.acceptance+'\nEstado comercial: pendiente de certificación. Esta consulta no activa el beneficio ni registra una solicitud.'};
}


export function creceWelcome({consentPending=false}={}){
 return [
  '¡Hola! 👋 Bienvenido a TALA EATS. Soy tu asistente. Queremos ayudarte a digitalizar tu restaurante, llegar a más clientes y administrar tus ventas.',
  'Al afiliarte, podrás acceder al programa TALA EATS Crece, que contempla 27 beneficios, entre ellos:',
  '📸 Fotografías y catálogo digital.\n📢 Promoción y visibilidad local.\n🍽️ Menú Inteligente y códigos QR.\n🛵 Gestión de pedidos y entregas.\n📊 Reportes, herramientas financieras y asesoría.',
  'La afiliación prevista es gratuita, sin mensualidad obligatoria ni exclusividad. Comisión estándar prevista: 17% sobre productos. No garantizamos ventas.',
  'Actualmente estamos en un piloto privado, sin compras ni cobros reales. Los beneficios están sujetos a disponibilidad, certificación y autorización.',
  consentPending?'Antes de continuar, revisa los términos y la privacidad de prueba. No compartas información personal real ni bancaria.':'Puedes decir «Mis beneficios» para conocer los 27 o «Quiero afiliar mi restaurante» para informarte sobre la afiliación. La consulta no registra ni aprueba una afiliación.'
 ].join('\n\n');
}
