// Private owner panel. Never renders unverified approval or stores credentials.
function mountCreceOwner({root,tg}){
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const panel=node('article');panel.className='panel crece-owner';
 const feedback=node('p','Consulta tu afiliación y tus solicitudes.');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
 const detail=node('div');let busy=false;const pending=new Map();
 const labels={not_requested:'Sin solicitud',interested:'En revisión',approved:'Afiliación aprobada en prueba',declined:'Solicitud no aprobada'};
 const benefits={alta:'Alta y configuración',fotos:'Fotografías',kit:'Kit comercial',destacado:'Visibilidad destacada',redes:'Redes sociales',comisiones:'Asesoría de comisiones',soporte:'Soporte'};
 const states={requested:'Solicitado',in_progress:'En proceso',reported_completed:'Reportado como completado',declined:'No aprobado'};
 async function call(action,body={}){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch('/telegram/api/crece-owner',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({initData:tg.initData,action,body}),signal:controller.signal});
   const data=await response.json();
   if(!response.ok||data.testOnly!==true||data.commercialReady!==false)throw Error('CRECE_UNAVAILABLE');
   return data.result;
  }finally{clearTimeout(timeout);}
 }
 const refresh=node('button','Actualizar afiliación');refresh.type='button';
 function button(label,handler){
  const b=node('button',label);b.type='button';b.onclick=handler;return b;
 }
 async function mutate(action,key,body,message){
  if(busy||!panel.isConnected)return;
  if(typeof globalThis.crypto?.randomUUID!=='function'){feedback.textContent='No se pudo generar una operación segura. Vuelve a abrir Telegram.';return;}
  if(!pending.has(key))pending.set(key,globalThis.crypto.randomUUID());
  busy=true;refresh.disabled=true;
  // Remove stale controls while writing; every outcome is reconciled by a fresh read.
  detail.replaceChildren();feedback.textContent='Registrando tu solicitud…';
  let confirmed=false;
  try{
   const result=await call(action,{...body,operationId:pending.get(key)});
   if(action==='marketing-preference')confirmed=result?.marketingOptIn===body.marketingOptIn;
   if(action==='request-assistance')confirmed=typeof result?.requestId==='string'&&Object.hasOwn(states,result.status);
   if(action==='respond-assistance'||action==='respond-remediation')confirmed=result?.requestId===body.requestId&&result?.decision===body.decision&&result?.commerceActivated===false;
   if(confirmed)pending.delete(key);
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await load();
  if(panel.isConnected&&feedback.textContent==='Información verificada.')feedback.textContent=confirmed?message:'No se pudo confirmar la respuesta. Revisa el estado actualizado antes de intentar nuevamente.';
 }
 async function timeline(item){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando historial…';
  try{
   const data=await call('assistance-timeline',{requestId:item.requestId});
   if(!panel.isConnected)return;
   if(!data||data.requestId!==item.requestId||data.benefitId!==item.benefitId||!Array.isArray(data.events)||!data.events.length)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3',benefits[item.benefitId]),node('p','Historial de la solicitud'));
   for(const event of data.events){
    if(!event||!Object.hasOwn(states,event.status)||typeof event.note!=='string')throw Error('CRECE_UNAVAILABLE');
    detail.append(node('p',states[event.status]+' · '+event.note+(event.evidenceRecorded===true?' · Evidencia registrada':'')));
   }
   if(data.ownerResponse)detail.append(node('p',data.ownerResponse.decision==='accepted'?'Entrega aceptada':'Entrega en aclaración'));
   if(data.remediation)detail.append(node('p','Corrección reportada: '+String(data.remediation.note??'')),node('p',data.remediation.decision==='accepted'?'Corrección aceptada':data.remediation.decision==='disputed'?'Corrección en aclaración':'Corrección pendiente de tu respuesta'));
   const last=data.events[data.events.length-1];
   const action=data.remediation&&data.remediation.decision===null&&data.ownerResponse?.decision==='disputed'?'respond-remediation':!data.ownerResponse&&!data.remediation&&last.status==='reported_completed'&&last.evidenceRecorded===true?'respond-assistance':null;
   if(action){
    const note=node('textarea');note.maxLength=500;note.setAttribute('aria-label','Observación de entrega');note.placeholder='Explica qué falta si necesitas una aclaración';
    detail.append(node('p','Revisa la entrega antes de confirmar. La evidencia registrada no equivale a una certificación comercial.'),note);
    for(const [decision,label] of [['accepted','Aceptar entrega'],['disputed','Solicitar aclaración']]){
     detail.append(button(label,()=>{
      const value=(note.value??'').trim();
      if(value.length>500||(decision==='disputed'&&value.length<8)){feedback.textContent='Describe la aclaración con al menos 8 caracteres.';return;}
      return mutate(action,JSON.stringify([action,item.requestId,decision,value]),{requestId:item.requestId,decision,note:value},'Respuesta registrada para seguimiento.');
     }));
    }
   }
   detail.append(button('Volver a mis solicitudes',load));feedback.textContent='Historial verificado.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar el historial. Actualiza tu afiliación.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function load(){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando tu restaurante…';
  try{
   const status=await call('status');
   if(!panel.isConnected)return;
   if(!status||!Object.hasOwn(labels,status.status)||typeof status.founderSeatGranted!=='boolean'||status.founderSeatGranted!==(status.status==='approved'))throw Error('CRECE_UNAVAILABLE');
   const list=await call('list-assistance');
   if(!panel.isConnected)return;
   if(!Array.isArray(list))throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3',labels[status.status]),node('p',status.marketingOptIn===true?'Comunicaciones comerciales: autorizadas.':'Comunicaciones comerciales: no autorizadas.'),node('p','Entorno privado de prueba; no activa beneficios ni cobros reales.'),node('h3','Mis solicitudes'));
   if(list.length===0)detail.append(node('p','Todavía no hay solicitudes registradas.'));
   for(const item of list){
    if(!item||!Object.hasOwn(benefits,item.benefitId)||!Object.hasOwn(states,item.status))throw Error('CRECE_UNAVAILABLE');
    const row=node('p',benefits[item.benefitId]+' · '+states[item.status]);detail.append(row);
    if(typeof item.requestId==='string'&&/^[0-9a-f-]{36}$/i.test(item.requestId))detail.append(button('Ver historial: '+benefits[item.benefitId],()=>timeline(item)));
   }
   // The current status, not a locally optimistic flag, controls available actions.
   if(status.status!=='not_requested'){
    const next=status.marketingOptIn!==true;
    detail.append(button(next?'Autorizar comunicaciones comerciales':'Retirar autorización comercial',()=>mutate('marketing-preference','marketing:'+next,{marketingOptIn:next},'Preferencia registrada.')));
   }
   if(status.status==='approved'){
    const requested=new Set(list.map(item=>item.benefitId));
    for(const [benefitId,label] of Object.entries(benefits)){
     if(requested.has(benefitId)){pending.delete('benefit:'+benefitId);continue;}
     detail.append(button('Solicitar '+label,()=>mutate('request-assistance','benefit:'+benefitId,{benefitId},'Solicitud registrada para revisión.')));
    }
   }
   pending.delete('marketing:'+(status.marketingOptIn===true));
   feedback.textContent='Información verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar tu afiliación. Actualiza o vuelve a iniciar sesión desde Telegram.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 refresh.onclick=load;panel.append(node('h2','TALA EATS Crece'),feedback,detail,refresh);root.append(panel);void load();
}
export const creceOwnerBrowserScript='window.TalaCreceOwner={mount:'+mountCreceOwner.toString()+'};';
