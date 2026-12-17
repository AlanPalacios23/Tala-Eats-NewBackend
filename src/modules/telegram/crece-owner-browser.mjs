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
   if(confirmed)pending.delete(key);
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await load();
  if(panel.isConnected&&feedback.textContent==='Información verificada.')feedback.textContent=confirmed?message:'No se pudo confirmar la respuesta. Revisa el estado actualizado antes de intentar nuevamente.';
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
