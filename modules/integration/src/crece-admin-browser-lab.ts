// Existing local admin dashboard extension. No automatic approvals or fabricated evidence.
function creceAdminClient(){
 const root=document.getElementById('crece-admin-list'),feedback=document.getElementById('crece-admin-status'),refresh=document.getElementById('crece-admin-refresh');
 if(!root||!feedback||!refresh)return;
 const node=(tag,value)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;return e;};
 const button=(label,handler)=>{const e=node('button',label);e.type='button';e.onclick=handler;return e;};
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const hash=/^[0-9a-f]{64}$/;
 const benefits={alta:'Alta y configuración',fotos:'Fotografías',kit:'Kit comercial',destacado:'Visibilidad destacada',redes:'Redes sociales',comisiones:'Asesoría de comisiones',soporte:'Soporte'};
 const labels={interested:'En revisión',approved:'Aprobada',declined:'Rechazada',requested:'Solicitado',in_progress:'En proceso',reported_completed:'Entrega reportada'};
 const reasons={information_incomplete:'Información incompleta',not_eligible:'No elegible',pilot_full:'Cupo agotado',owner_request:'Solicitud del propietario',other:'Otro'};
 let busy=false,mode='applications',cursor=null;const pending=new Map();
 async function call(path,body){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
  try{
   const r=await fetch('/admin-lab/crece/'+path,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),signal:controller.signal});
   if(!r.ok)throw Error('UNAVAILABLE');const d=await r.json();
   if(d.testOnly!==true||d.commercialReady!==false||!Object.hasOwn(d,'result'))throw Error('UNAVAILABLE');return d.result;
  }finally{clearTimeout(timeout);}
 }
 async function mutate(path,body){
  if(busy)return;
  if(typeof globalThis.crypto?.randomUUID!=='function'){feedback.textContent='No se puede generar una operación segura.';return;}
  if(!globalThis.confirm('¿Registrar esta decisión de prueba? Verifica el expediente y la evidencia antes de continuar. No activa servicios comerciales.'))return;
  const key=JSON.stringify([path,body]);if(!pending.has(key))pending.set(key,globalThis.crypto.randomUUID());
  busy=true;refresh.disabled=true;root.replaceChildren();feedback.textContent='Registrando decisión…';
  let confirmed=false;
  try{const result=await call(path,{...body,operationId:pending.get(key)});confirmed=!!result&&typeof result.replayed==='boolean';if(confirmed)pending.delete(key);}catch{}
  finally{busy=false;refresh.disabled=false;}
  await load(null);
  if(feedback.textContent==='Datos verificados.')feedback.textContent=confirmed?'Decisión registrada. Consulta el estado actualizado.':'No se confirmó la respuesta. Revisa el estado antes de repetir.';
 }
 function application(row){
  if(!row||!uuid.test(row.applicationId)||!uuid.test(row.storeId)||!['interested','approved','declined'].includes(row.status))throw Error('INVALID');
  const card=node('article');card.className='metric';card.append(node('h3','Solicitud '+row.applicationId),node('p','Restaurante '+row.storeId),node('p',labels[row.status]));
  if(row.status==='interested'){
   const reason=node('select');reason.setAttribute('aria-label','Motivo de rechazo');const empty=node('option','Selecciona un motivo');empty.value='';reason.append(empty);
   for(const [value,label] of Object.entries(reasons)){const opt=node('option',label);opt.value=value;reason.append(opt);}
   card.append(button('Aprobar afiliación',()=>mutate('application-review',{applicationId:row.applicationId,decision:'approved'})),reason,button('Rechazar afiliación',()=>{if(!Object.hasOwn(reasons,reason.value)){feedback.textContent='Selecciona el motivo de rechazo.';return;}return mutate('application-review',{applicationId:row.applicationId,decision:'declined',reasonCode:reason.value});}));
  }return card;
 }
 function assistance(row){
  if(!row||!uuid.test(row.requestId)||!uuid.test(row.storeId)||!Object.hasOwn(benefits,row.benefitId)||!['requested','in_progress','reported_completed','declined'].includes(row.status))throw Error('INVALID');
  const card=node('article');card.className='metric';card.append(node('h3',benefits[row.benefitId]),node('p','Solicitud '+row.requestId),node('p','Restaurante '+row.storeId),node('p',labels[row.status]));
  if(row.ownerDecision)card.append(node('p',row.ownerDecision==='accepted'?'Propietario: aceptada':'Propietario: en aclaración'));
  if(row.remediationState)card.append(node('p','Corrección: '+({awaiting_owner:'Pendiente de respuesta',accepted:'Aceptada',escalation_required:'Requiere revisión'}[row.remediationState]??'Estado no reconocido')));
  if(['requested','in_progress'].includes(row.status)||(row.status==='reported_completed'&&row.ownerDecision==='disputed'&&row.remediationState===null)){
   const note=node('textarea');note.maxLength=500;note.setAttribute('aria-label','Observaciones del servicio');
   const evidence=node('input');evidence.maxLength=64;evidence.setAttribute('aria-label','SHA-256 del entregable revisado');evidence.placeholder='SHA-256 del entregable revisado';
   const review=(status)=>{const value=note.value.trim(),digest=evidence.value.trim();if(value.length>500||(['declined','reported_completed','remediation'].includes(status)&&value.length<8)){feedback.textContent='Registra una observación de al menos 8 caracteres.';return;}if(['reported_completed','remediation'].includes(status)&&!hash.test(digest)){feedback.textContent='Se requiere el SHA-256 del entregable real revisado.';return;}return status==='remediation'?mutate('assistance-remediation',{requestId:row.requestId,note:value,evidenceSha256:digest}):mutate('assistance-review',{requestId:row.requestId,status,note:value,...(status==='reported_completed'?{evidenceSha256:digest}:{})});};
   card.append(node('p','Observaciones'),note);
   if(row.status==='requested')card.append(button('Iniciar atención',()=>review('in_progress')));
   if(row.status==='in_progress'||row.status==='reported_completed')card.append(node('p','Evidencia del entregable revisado (no certifica por sí sola la entrega).'),evidence,button(row.status==='in_progress'?'Reportar entrega':'Registrar corrección',()=>review(row.status==='in_progress'?'reported_completed':'remediation')));
   if(row.status!=='reported_completed')card.append(button('Rechazar solicitud',()=>review('declined')));
  }return card;
 }
 async function load(next=null){
  if(busy)return;busy=true;refresh.disabled=true;root.replaceChildren();feedback.textContent='Consultando…';
  try{
   const data=await call(mode,{limit:25,...(next?{cursor:next}:{})});
   const rows=mode==='applications'?data?.applicants:data?.requests;
   if(!Array.isArray(rows)||rows.length>25)throw Error('INVALID');
   if(mode==='applications'){if(![data.capacity,data.seatsApproved,data.seatsRemaining].every(n=>Number.isSafeInteger(n)&&n>=0)||data.seatsApproved+data.seatsRemaining!==data.capacity)throw Error('INVALID');root.append(node('p','Cupo de prueba: '+data.seatsApproved+' / '+data.capacity+' aprobado. Disponibles: '+data.seatsRemaining));}
   for(const row of rows)root.append(mode==='applications'?application(row):assistance(row));
   if(!rows.length)root.append(node('p','No hay registros en esta página.'));
   cursor=data.nextCursor??null;
   if(cursor)root.append(button('Siguiente página',()=>load(cursor)));
   if(next)root.append(button('Primera página',()=>load(null)));
   feedback.textContent='Datos verificados.';
  }catch{root.replaceChildren();cursor=null;feedback.textContent='No pudimos verificar los registros. Actualiza o inicia sesión nuevamente.';}
  finally{busy=false;refresh.disabled=false;}
 }
 document.getElementById('crece-admin-applications').onclick=()=>{if(!busy){mode='applications';return load(null);}};
 document.getElementById('crece-admin-assistance').onclick=()=>{if(!busy){mode='assistance';return load(null);}};
 refresh.onclick=()=>load(null);void load();
}
export const creceAdminBrowserScript='('+creceAdminClient.toString()+')();';
