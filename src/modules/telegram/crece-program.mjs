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
const descriptions=Object.freeze({
 "alta": "Te acompañamos en la configuración de tu negocio, catálogo y horarios, sin cuota de alta prevista.",
 "fotos": "Sesión de fotografías de productos, según cobertura y autorización de publicación.",
 "perfil": "Un espacio para presentar tu restaurante, menú y productos a los clientes.",
 "qr": "Un código QR para que tus clientes puedan acceder al catálogo o al menú de su mesa.",
 "kit": "Material de bienvenida y difusión para dar a conocer tu negocio.",
 "destacado": "Oportunidad de participar en espacios destacados de Fundadores, según cupo, fechas y aprobación.",
 "redes": "Apoyo para difundir tu negocio en redes sociales con tu autorización.",
 "whatsapp": "Comparte el enlace de tu restaurante por WhatsApp; el destino hacia Telegram está pendiente de habilitación.",
 "instagram": "Un enlace para compartir tu restaurante en Instagram; el destino hacia Telegram está pendiente de habilitación.",
 "cupones": "Ofrece descuentos con reglas, vigencia y financiación verificadas antes de aplicarlos.",
 "temporadas": "Participa en campañas de fechas especiales, sujetas a presupuesto y aprobación.",
 "pedidos": "Organiza tus pedidos y consulta su avance desde la recepción hasta la entrega.",
 "menu": "Administra productos, precios, opciones e inventario de tu restaurante.",
 "horarios": "Configura tus horarios y disponibilidad para recibir pedidos.",
 "cocina": "Organiza la preparación de los pedidos y avisa cuando estén listos.",
 "programados": "Planifica pedidos anticipados según horarios y capacidad disponible.",
 "combos": "Diseña paquetes de platillos con precios y disponibilidad comprobados.",
 "sucursales": "Administra cada sucursal con permisos, catálogo e inventario independientes.",
 "reportes": "Consulta el desempeño de tu negocio mediante reportes basados en ventas registradas.",
 "csv": "Exporta los datos autorizados de tus pedidos en formato CSV.",
 "wallet": "Consulta movimientos y saldos conciliados. No implica retiros habilitados.",
 "comisiones": "Recibe orientación sobre comisiones, tarifas y conciliación de tus ventas.",
 "soporte": "Solicita acompañamiento para resolver dudas e incidencias de tu restaurante.",
 "consejos": "Recibe sugerencias comerciales basadas en datos verificables, sin promesas de resultados.",
 "fidelidad": "Programa de recompensas sujeto a reglas, financiación y habilitación.",
 "empresas": "Gestiona propuestas de pedidos para empresas y eventos, según capacidad y aprobación.",
 "calidad": "Reconocimientos sujetos a indicadores comprobables y evaluación."
});
if(Object.keys(descriptions).length!==27||!all.every(id=>Object.hasOwn(descriptions,id)))throw Error('TELEGRAM_CRECE_COPY_INVALID');
const kind=b=>b.kind==='assisted'?'Acompañamiento personalizado':b.kind==='advanced'?'Herramienta avanzada':'Herramienta digital';
const serviceSummary='Con TALA EATS Food puedes ofrecer pedidos para recoger y entregas a domicilio. Con TALA EATS Menú Inteligente puedes digitalizar la atención dentro de tu restaurante: tus clientes escanean el QR de su mesa, consultan el menú, personalizan platillos, realizan pedidos individuales o grupales y pagan desde Telegram. Tu equipo recibe las comandas y gestiona la preparación, el servicio y el cierre de mesa.';
const menuDescription='🍽️ TALA EATS Menú Inteligente\n\nTransforma la atención dentro de tu restaurante. Cada mesa puede contar con un código QR para que tus clientes consulten el menú con fotografías y precios desde Telegram, sin instalar otra aplicación de TALA EATS.\n\nLos comensales pueden pedir individualmente o en grupo, personalizar sus platillos, revisar el total y confirmar el pago con tarjeta. Tu equipo recibe las comandas, organiza la preparación, marca los pedidos listos, confirma el servido y cierra la mesa.\n\nEl objetivo es agilizar la atención, reducir errores y facilitar la consulta de ventas. La habilitación depende de la configuración y autorización de tu restaurante. Los cobros y el alta comercial aún no están habilitados en este canal.';
const foodDescription='🛵 TALA EATS Food\n\nLleva tu restaurante a más clientes mediante pedidos para recoger y entregas a domicilio. Los clientes descubren tu negocio en Telegram, consultan el catálogo con fotografías, eligen sus platillos, personalizan sus pedidos y confirman el pago con tarjeta.\n\nTu equipo recibe los pedidos, confirma su preparación y los marca listos. Para entregas a domicilio, la plataforma contempla asignación de repartidor, tarifa según distancia, seguimiento y confirmación de entrega mediante PIN. También podrás consultar el historial de pedidos y las ventas conciliadas.\n\nLa comisión estándar prevista es del 17% sobre productos, sin cuota de alta ni mensualidad obligatoria. La habilitación depende de la cobertura, disponibilidad y autorización de tu restaurante. Los cobros y el alta comercial aún no están habilitados en este canal.';
const creceDescription='📈 TALA EATS Crece\n\nNuestro programa de acompañamiento para restaurantes afiliados reúne 27 beneficios en cinco áreas:\n\n• Identidad profesional: alta, fotografías, perfil, QR y kit de lanzamiento.\n• Visibilidad local: difusión, espacios destacados, cupones y campañas.\n• Operación digital: pedidos, menú, inventario, horarios, cocina y herramientas avanzadas.\n• Finanzas: reportes, exportaciones, consulta de saldos y orientación sobre comisiones.\n• Crecimiento: soporte, recomendaciones comerciales, fidelización, propuestas empresariales y reconocimientos.\n\nLos beneficios están sujetos a disponibilidad y condiciones; no se ha activado ninguna prestación. La afiliación prevista es gratuita y sin exclusividad. Los cobros y el alta comercial aún no están habilitados en este canal.\n\nPuedes decir «Mis beneficios» para conocer los 27.';
const serviceNext='¿Te gustaría conocer otro servicio de TALA EATS o saber cómo afiliar tu restaurante?';
const serviceOverview='Estos son nuestros tres servicios para restaurantes:\n\n🛵 TALA EATS Food: pedidos para recoger y entregas a domicilio.\n🍽️ TALA EATS Menú Inteligente: menú por QR, pedidos y atención de mesas desde Telegram.\n📈 TALA EATS Crece: 27 beneficios para acompañar el crecimiento de tu negocio.\n\nLa habilitación está sujeta a condiciones y autorización.';
function merchantServiceIntent(t){
 // Full-match informational grammar. No transactional suffix, no inferred consent.
 const value=t.replace(/^(?:y |tambien )/,'').replace(/^(?:hola|buenas)[, ]+/,'').replace(/^taka eats\b/,'tala eats');
 if(/^(?:servicios|otros servicios|demas servicios|que otros servicios (?:tienen|ofrecen)|que servicios (?:tienen|ofrecen)|cuentame (?:mas )?(?:de|sobre) (?:los |sus )?servicios|conocer (?:los |sus )?servicios)$/.test(value))return 'overview';
 const match=value.match(/^(?:(?:que es|como funciona|que incluye|cuentame(?: mas)? (?:de|del|sobre)|hablame (?:de|del|sobre)|quiero (?:conocer|saber mas (?:de|del|sobre))|dime (?:mas )?(?:de|del|sobre)) (?:el |la )?)?(?:(?:tala|taka) eats )?(food|menu inteligente|crece)$/);
 if(match)return match[1]==='menu inteligente'?'menu':match[1];
 if(/^(?:como funciona (?:el )?qr (?:de|en) (?:la |mi )?mesa|como funciona el servicio en mesa)$/.test(value))return 'menu';
 return null;
}
export function creceProgramReply(raw,session){
 if(session?.role!=='merchant'||session?.onboarding?.role!=='merchant'||typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 const service=merchantServiceIntent(t);
 if(service){const description=service==='food'?foodDescription:service==='menu'?menuDescription:service==='crece'?creceDescription:serviceOverview;return {text:description+'\n\n'+serviceNext};}
 if(/^(?:mis beneficios|ver beneficios|beneficios de afiliados|27 beneficios|beneficios para restaurantes|que beneficios tengo|que beneficios tendria|que beneficios ofrecen|cuales son los beneficios|que beneficios me ofrecen)$/.test(t)){
  return {text:['TALA EATS Crece · Programa de 27 beneficios','Conoce las herramientas y el acompañamiento que ofrece nuestro programa. No implica afiliación aprobada ni activación de beneficios.',...groups.map((g,i)=>'\n'+(i+1)+'. '+g.label+'\n'+g.ids.map(id=>{const b=byId.get(id);return b.number+'. '+label(b)+' — '+kind(b);}).join('\n')),'\nEscribe «Beneficio 10» para conocer su alcance. Cada beneficio está sujeto a disponibilidad y condiciones. No se ha contratado ni activado nada.'].join('\n')};
 }
 if(/^(?:quiero afiliar mi restaurante|quiero afiliar mi negocio|me interesa afiliarme|quiero afiliarme|deseo afiliarme|me quiero afiliar|quiero iniciar mi afiliacion|quiero iniciar la afiliacion|quiero comenzar la afiliacion|como me afilio|como puedo afiliarme|como afilio mi restaurante|como registro mi restaurante|cuanto cuesta afiliarme|cuanto cuesta la afiliacion)$/.test(t)){
  return {text:'¡Qué gusto que te interese! La afiliación prevista no tiene costo de alta, mensualidad obligatoria ni exclusividad. La comisión estándar prevista es del 17% sobre productos.\n\nPara afiliar un restaurante debemos verificar al propietario, revisar las condiciones del programa, configurar su negocio y obtener la aprobación correspondiente.\n\nEl alta comercial aún no está habilitada en este canal; no se ha enviado ninguna solicitud ni asignado una plaza. Puedo explicarte los 27 beneficios y las condiciones. No compartas documentos ni datos personales por aquí.'};
 }
 const detail=t.match(/^beneficio ([1-9]|1\d|2[0-7])$/);
 if(!detail)return null;
 const b=manifest.benefits[Number(detail[1])-1];
 return {text:'Beneficio '+b.number+' · '+label(b)+'\n'+kind(b)+'.\n'+descriptions[b.id]+'\nDisponibilidad: pendiente de habilitación. Esta consulta no activa el beneficio ni registra una solicitud.'};
}


export function creceWelcome({consentPending=false}={}){
 return [
  '¡Hola! 👋 Bienvenido a TALA EATS. Soy tu asistente. Queremos ayudarte a digitalizar tu restaurante, llegar a más clientes y administrar tus ventas.',
  serviceSummary,
  'Al afiliarte, podrás acceder al programa TALA EATS Crece, que contempla 27 beneficios, entre ellos:',
  '📸 Fotografías y catálogo digital.\n📢 Promoción y visibilidad local.\n🍽️ Menú Inteligente y códigos QR.\n🛵 Gestión de pedidos y entregas.\n📊 Reportes, herramientas financieras y asesoría.',
  'La afiliación prevista es gratuita, sin mensualidad obligatoria ni exclusividad. Comisión estándar prevista: 17% sobre productos. No garantizamos ventas.',
  'Los beneficios están sujetos a disponibilidad y condiciones. El alta comercial y los cobros todavía no están habilitados en este canal.',
  consentPending?'Antes de continuar, revisa los términos y el aviso de privacidad vigentes para este acceso. No compartas información personal ni bancaria.':'¿Te gustaría conocer más sobre Food, Menú Inteligente o Crece? También puedo explicarte cómo afiliar tu restaurante.'
 ].join('\n\n');
}
