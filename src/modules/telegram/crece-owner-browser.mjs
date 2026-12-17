// Private owner status panel. Never renders unverified approval or stores credentials.
function mountCreceOwner({root,tg}){
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const panel=node('article');panel.className='panel crece-owner';
 const feedback=node('p','Consulta tu afiliación y tus solicitudes.');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
 const detail=node('div');let busy=false;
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
   feedback.textContent='Información verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar tu afiliación. Actualiza o vuelve a iniciar sesión desde Telegram.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 refresh.onclick=load;panel.append(node('h2','TALA EATS Crece'),feedback,detail,refresh);root.append(panel);void load();
}
export const creceOwnerBrowserScript='window.TalaCreceOwner={mount:'+mountCreceOwner.toString()+'};';
