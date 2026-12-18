// Private owner panel. Never renders unverified approval or stores credentials.
function mountCreceOwner({root,tg}){
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const panel=node('article');panel.className='panel crece-owner';
 const feedback=node('p','Consulta tu afiliación y tus solicitudes.');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
 const detail=node('div');let busy=false;const pending=new Map();let recoveryKey=null,closureKey=null;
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
 function readStockPending(key){
  if(!key||!globalThis.localStorage||typeof globalThis.navigator?.locks?.request!=='function')throw Error('CRECE_RECOVERY_UNAVAILABLE');
  const raw=globalThis.localStorage.getItem(key);
  if(raw===null)return null;
  if(typeof raw!=='string'||raw.length>512)throw Error('CRECE_RECOVERY_INVALID');
  const value=JSON.parse(raw),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!value||Object.keys(value).length!==(Object.hasOwn(value,'branchId')?5:4)||(Object.hasOwn(value,'branchId')&&!uuid.test(value.branchId))||!['variantId','operationId','delta','reason'].every(k=>Object.hasOwn(value,k))||!uuid.test(value.variantId)||!uuid.test(value.operationId)||!Number.isSafeInteger(value.delta)||value.delta===0||Math.abs(value.delta)>1000000||!['restock','correction','waste'].includes(value.reason)||(value.reason==='restock'&&value.delta<0)||(value.reason==='waste'&&value.delta>0))throw Error('CRECE_RECOVERY_INVALID');
  return value;
 }
 async function writeCatalog(action,body,afterProductId,reload=()=>catalog(afterProductId)){
  if(busy||!panel.isConnected)return;
  if(!globalThis.confirm('¿Confirmas este cambio de catálogo en el entorno privado de prueba?'))return;
  const key=recoveryKey;
  if(action!=='catalog-price'&&!key){feedback.textContent='La recuperación de inventario no está disponible en este dispositivo.';return;}
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Guardando cambio…';
  let confirmed=false;
  try{
   if(action==='catalog-price'){
    const result=await call(action,body);
    confirmed=result?.testOnly===true&&result?.commercialReady===false&&result?.id===body.variantId&&result?.priceCents===body.priceCents&&result?.version===body.expectedVersion+1;
   }else{
    await globalThis.navigator.locks.request(key,{ifAvailable:true},async lock=>{
     if(!lock||!panel.isConnected||recoveryKey!==key)return;
     const prior=readStockPending(key);
     let command;
     if(prior){
      if(body.operationId!==prior.operationId||body.variantId!==prior.variantId||body.delta!==prior.delta||body.reason!==prior.reason||body.branchId!==prior.branchId)return;
      command=prior;
     }else{
      // A retry from a stale window must never mint a new operation.
      if(body.operationId||typeof globalThis.crypto?.randomUUID!=='function')return;
      command={...body,operationId:globalThis.crypto.randomUUID()};
      const encoded=JSON.stringify(command);
      globalThis.localStorage.setItem(key,encoded);
      if(globalThis.localStorage.getItem(key)!==encoded)throw Error('CRECE_RECOVERY_UNAVAILABLE');
     }
     if(action!==(command.branchId?'branch-stock-adjust':'catalog-stock'))return;
     const result=await call(action,command);
     confirmed=result?.testOnly===true&&result?.commercialReady===false&&typeof result.id==='string'&&typeof result.replayed==='boolean'&&Number.isSafeInteger(result.before)&&Number.isSafeInteger(result.after)&&result.after-result.before===command.delta;
     if(confirmed)globalThis.localStorage.removeItem(key);
    });
   }
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await reload();
  if(['Catálogo verificado.','Inventario verificado.'].includes(feedback.textContent))feedback.textContent=confirmed?'Cambio registrado. Consulta el valor actualizado.':action!=='catalog-price'?'Respuesta no confirmada. Solo reintenta la misma operación de inventario; no registres otra hasta resolverla.':'Respuesta no confirmada. Revisa el precio actualizado antes de volver a cambiarlo.';
 }
 async function catalog(afterProductId=null){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando catálogo…';
  try{
   const data=await call('catalog-details',{afterProductId});
   if(!panel.isConnected)return;
   if(!data||data.commercialReady!==false||data.financialWrites!==false||typeof data.sourceMayBeTruncated!=='boolean'||!Array.isArray(data.products)||data.products.length>10)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Mi catálogo'),node('p','Consulta de prueba. Los precios y existencias pueden cambiar; no son una cotización.'));
   if(data.sourceMayBeTruncated)detail.append(node('p','La fuente alcanzó su límite de consulta. El catálogo puede estar incompleto.'));
   if(!data.products.length)detail.append(node('p','No hay productos en esta página.'));
   recoveryKey=null;let outstanding=null,stockRecoveryAvailable=false;
   if(data.editable===true&&typeof data.recoveryScope==='string'&&/^[a-f0-9]{64}$/.test(data.recoveryScope)){
    const key='tala-crece-stock-v1:'+data.recoveryScope;
    try{outstanding=readStockPending(key);recoveryKey=key;stockRecoveryAvailable=true;}catch{}
   }
   if(data.editable===true&&!stockRecoveryAvailable)detail.append(node('p','La recuperación segura no está disponible. Los ajustes de inventario están deshabilitados.'));
   if(outstanding)detail.append(node('p','Ajuste de inventario pendiente de confirmar: '+outstanding.delta+' ('+outstanding.reason+').'),button('Reintentar el mismo ajuste',()=>writeCatalog(outstanding.branchId?'branch-stock-adjust':'catalog-stock',outstanding,afterProductId)));
   const money=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
   for(const p of data.products){
    if(!p||typeof p.name!=='string'||typeof p.active!=='boolean'||typeof p.variantsTruncated!=='boolean'||!Array.isArray(p.variants)||p.variants.length>20)throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',p.name),node('p',p.active?'Producto activo':'Producto inactivo'));
    for(const v of p.variants){
     if(!v||typeof v.name!=='string'||typeof v.active!=='boolean'||typeof v.priceMinor!=='string'||!/^[0-9]{1,12}$/.test(v.priceMinor)||!['shared','branch','untracked'].includes(v.stockMode)||(v.stockMode==='shared'?!(Number.isSafeInteger(v.sharedStock)&&v.sharedStock>=0):v.sharedStock!==null))throw Error('CRECE_UNAVAILABLE');
     const stock=v.stockMode==='shared'?'Existencias compartidas: '+v.sharedStock:v.stockMode==='branch'?'Inventario por sucursal: consulta disponibilidad':'Sin seguimiento de existencias';
     card.append(node('p',v.name+' · '+money.format(Number(v.priceMinor)/100)+' · '+(v.active?'Activa':'Inactiva')+' · '+stock));
     if(data.editable===true&&p.active&&v.active){
      if(typeof v.variantId!=='string'||!/^[0-9a-f-]{36}$/i.test(v.variantId)||!Number.isSafeInteger(v.version)||v.version<1)throw Error('CRECE_UNAVAILABLE');

      const price=node('input');price.type='text';price.inputMode='decimal';price.setAttribute('aria-label','Nuevo precio de '+v.name+' en MXN');price.value=(Number(v.priceMinor)/100).toFixed(2);
      card.append(price,button('Guardar precio',()=>{
       const value=String(price.value??'').trim();
       if(!/^[0-9]{1,7}([.][0-9]{1,2})?$/.test(value)){feedback.textContent='Ingresa un precio válido con hasta dos decimales.';return;}
       const [whole,fraction='']=value.split('.'),priceCents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
       if(priceCents<1||priceCents>100000000||priceCents===Number(v.priceMinor)){feedback.textContent='Ingresa un precio diferente y válido.';return;}
       return writeCatalog('catalog-price',{variantId:v.variantId,expectedVersion:v.version,priceCents},afterProductId);
      }));
      if(v.stockMode==='shared'&&stockRecoveryAvailable&&!outstanding){
       const delta=node('input');delta.type='number';delta.step='1';delta.setAttribute('aria-label','Cambio de unidades de '+v.name);
       const reason=node('select');reason.setAttribute('aria-label','Motivo del ajuste');
       for(const [value,label] of [['restock','Reposición'],['correction','Corrección'],['waste','Merma']]){const option=node('option',label);option.value=value;reason.append(option);}
       card.append(delta,reason,button('Registrar ajuste de inventario',()=>{
        const change=Number(delta.value),why=reason.value;
        if(!Number.isSafeInteger(change)||change===0||Math.abs(change)>1000000||!['restock','correction','waste'].includes(why)||(why==='restock'&&change<0)||(why==='waste'&&change>0)||v.sharedStock+change<0){feedback.textContent='Revisa las unidades y el motivo del ajuste.';return;}
        return writeCatalog('catalog-stock',{variantId:v.variantId,delta:change,reason:why},afterProductId);
       }));
      }
     }
    }
    if(p.variantsTruncated)card.append(node('p','Solo se muestran las primeras 20 variantes.'));
    detail.append(card);
   }
   if(typeof data.nextCursor==='string'&&/^[0-9a-f-]{36}$/i.test(data.nextCursor))detail.append(button('Siguiente página',()=>catalog(data.nextCursor)));
   if(afterProductId)detail.append(button('Primera página',()=>catalog()));
   detail.append(button('Volver a mis solicitudes',load));feedback.textContent='Catálogo verificado.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar el catálogo. Actualiza tu afiliación.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function physicalStock(branchId,afterVariantId=null){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;recoveryKey=null;detail.replaceChildren();feedback.textContent='Consultando inventario de sucursal…';
  try{
   const data=await call('branch-stock',{branchId,afterVariantId});
   if(!panel.isConnected)return;
   if(!data||data.branchId!==branchId||data.commercialReady!==false||data.financialWrites!==false||data.sharedStockIncluded!==false||typeof data.sourceMayBeTruncated!=='boolean'||!Array.isArray(data.balances)||data.balances.length>20)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Inventario de sucursal'),node('p','Solo existencias físicas de esta sucursal. No incluye inventario compartido.'));
   if(data.sourceMayBeTruncated)detail.append(node('p','La fuente alcanzó su límite de consulta. Los resultados pueden estar incompletos.'));
   let outstanding=null,stockRecoveryAvailable=false;
   if(data.editable===true&&typeof data.recoveryScope==='string'&&/^[a-f0-9]{64}$/.test(data.recoveryScope)){
    const key='tala-crece-stock-v1:'+data.recoveryScope;
    try{outstanding=readStockPending(key);recoveryKey=key;stockRecoveryAvailable=true;}catch{}
   }
   const reload=()=>physicalStock(branchId,afterVariantId);
   if(data.editable===true&&!stockRecoveryAvailable)detail.append(node('p','La recuperación segura no está disponible. Los ajustes están deshabilitados.'));
   if(outstanding)detail.append(node('p','Ajuste pendiente de confirmar: '+outstanding.delta+' ('+outstanding.reason+').'),button('Reintentar el mismo ajuste',()=>writeCatalog(outstanding.branchId?'branch-stock-adjust':'catalog-stock',outstanding,null,reload)));
   if(!data.balances.length)detail.append(node('p','No hay variantes con inventario físico en esta página.'));
   for(const row of data.balances){
    if(!row||typeof row.variantId!=='string'||!/^[0-9a-f-]{36}$/i.test(row.variantId)||!Number.isSafeInteger(row.quantity)||row.quantity<0||!Number.isSafeInteger(row.version)||row.version<0||typeof row.active!=='boolean'||(row.productName!==null&&typeof row.productName!=='string')||(row.variantName!==null&&typeof row.variantName!=='string'))throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',(row.productName??'Producto sin nombre disponible')+' · '+(row.variantName??'Variante sin nombre disponible')),node('p','Existencias físicas: '+row.quantity));
    if(data.editable===true&&row.active&&stockRecoveryAvailable&&!outstanding){
     const delta=node('input');delta.type='number';delta.step='1';delta.setAttribute('aria-label','Cambio de unidades');
     const reason=node('select');reason.setAttribute('aria-label','Motivo del ajuste');
     for(const [value,label] of [['restock','Reposición'],['correction','Corrección'],['waste','Merma']]){const option=node('option',label);option.value=value;reason.append(option);}
     card.append(delta,reason,button('Registrar ajuste de sucursal',()=>{
      const change=Number(delta.value),why=reason.value;
      if(!Number.isSafeInteger(change)||change===0||Math.abs(change)>1000000||!['restock','correction','waste'].includes(why)||(why==='restock'&&change<0)||(why==='waste'&&change>0)||row.quantity+change<0){feedback.textContent='Revisa las unidades y el motivo del ajuste.';return;}
      return writeCatalog('branch-stock-adjust',{branchId,variantId:row.variantId,delta:change,reason:why},null,reload);
     }));
    }
    detail.append(card);
   }
   if(typeof data.nextCursor==='string'&&/^[0-9a-f-]{36}$/i.test(data.nextCursor))detail.append(button('Siguiente página',()=>physicalStock(branchId,data.nextCursor)));
   if(afterVariantId)detail.append(button('Primera página',()=>physicalStock(branchId)));
   detail.append(button('Volver a sucursales',()=>branches()));feedback.textContent='Inventario verificado.';
  }catch{if(panel.isConnected){recoveryKey=null;detail.replaceChildren();feedback.textContent='No pudimos verificar el inventario de sucursal.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function publicCatalogPreview(afterProductId=null){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando vista del catálogo…';
  try{
   const data=await call('public-catalog-preview',{afterProductId});
   if(!panel.isConnected)return;
   if(!data||typeof data.name!=='string'||typeof data.description!=='string'||data.currency!=='MXN'||data.publicPublished!==false||data.shareUrl!==null||data.availabilityConfirmed!==false||data.commercialReady!==false||data.financialWrites!==false||typeof data.sourceMayBeTruncated!=='boolean'||!Array.isArray(data.products)||data.products.length>10)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3',data.name),node('p',data.description),node('p','Vista previa privada del catálogo para clientes. No publicada. Precios informativos; no confirma disponibilidad, pedidos ni cobros.'));
   if(data.publicationPreflight!==undefined){
    const p=data.publicationPreflight,labels={STORE_NOT_READY:'Completa la configuración operativa de tu restaurante.',DESCRIPTION_MISSING:'Agrega una descripción comercial.',ACTIVE_CATALOG_MISSING:'Agrega productos y variantes activos.',CATALOG_MAY_BE_TRUNCATED:'Revisa el catálogo completo antes de publicar.'};
    if(!p||!Number.isSafeInteger(data.profileVersion)||data.profileVersion<1||!Array.isArray(p.blockers)||p.blockers.length>4||p.blockers.some(k=>typeof k!=='string'||!Object.hasOwn(labels,k))||new Set(p.blockers).size!==p.blockers.length||p.basicContentReady!==(p.blockers.length===0)||p.publicationAuthorized!==false||p.atomicSnapshotVerified!==false)throw Error('CRECE_UNAVAILABLE');
    detail.append(node('h3','Preparación del perfil comercial'));
    if(p.basicContentReady)detail.append(node('p','Contenido básico preparado. Falta autorización y validación integral antes de publicar.'));
    else for(const k of p.blockers)detail.append(node('p',labels[k]));
   }
   if(data.sourceMayBeTruncated)detail.append(node('p','La fuente alcanzó su límite; la vista puede estar incompleta.'));
   if(!data.products.length)detail.append(node('p','No hay productos activos en esta página.'));
   const money=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
   for(const p of data.products){
    if(!p||typeof p.name!=='string'||typeof p.description!=='string'||typeof p.category!=='string'||typeof p.variantsTruncated!=='boolean'||!Array.isArray(p.variants)||p.variants.length<1||p.variants.length>20)throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',p.name),node('p',p.category),node('p',p.description));
    for(const v of p.variants){
     if(!v||typeof v.name!=='string'||typeof v.priceMinor!=='string'||!/^[0-9]{1,12}$/.test(v.priceMinor))throw Error('CRECE_UNAVAILABLE');
     card.append(node('p',v.name+' · '+money.format(Number(v.priceMinor)/100)));
    }
    if(p.variantsTruncated)card.append(node('p','Se muestran hasta 20 variantes.'));
    detail.append(card);
   }
   if(typeof data.nextCursor==='string'&&/^[0-9a-f-]{36}$/i.test(data.nextCursor))detail.append(button('Siguiente página',()=>publicCatalogPreview(data.nextCursor)));
   if(afterProductId)detail.append(button('Primera página',()=>publicCatalogPreview()));
   detail.append(button('Volver al perfil',profile));feedback.textContent='Vista previa verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar la vista previa.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function profile(){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando perfil…';
  try{
   const data=await call('owner-profile');
   if(!panel.isConnected)return;
   if(!data||typeof data.name!=='string'||typeof data.description!=='string'||typeof data.slug!=='string'||!['draft','ready','paused'].includes(data.status)||!Number.isSafeInteger(data.version)||data.version<1||data.publicPublished!==false||data.shareUrl!==null||data.commercialReady!==false||data.financialWrites!==false)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Mi perfil comercial'),node('p','Vista privada de prueba. No está publicada ni dispone de enlace o QR comercial.'));
   detail.append(node('p','Identificador: '+data.slug),node('p','Estado interno: '+({draft:'Borrador',ready:'Preparado en prueba',paused:'Pausado'}[data.status])));
   if(data.editable===true){
    const name=node('input'),description=node('textarea');name.maxLength=100;description.maxLength=1000;name.value=data.name;description.value=data.description;name.setAttribute('aria-label','Nombre comercial');description.setAttribute('aria-label','Descripción comercial');
    detail.append(node('p','Nombre comercial'),name,node('p','Descripción'),description,button('Guardar perfil',()=>{
     const nextName=String(name.value??'').trim(),nextDescription=String(description.value??'').trim();
     if(nextName.length<2||nextName.length>100||nextDescription.length>1000){feedback.textContent='Revisa el nombre y la descripción.';return;}
     if(nextName===data.name&&nextDescription===data.description){feedback.textContent='No hay cambios por guardar.';return;}
     return saveProfile({expectedVersion:data.version,name:nextName,description:nextDescription});
    }));
   }else detail.append(node('h3',data.name),node('p',data.description));
   detail.append(button('Vista previa para clientes',()=>publicCatalogPreview()),button('Volver a mis solicitudes',load));feedback.textContent='Perfil verificado.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar el perfil.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function saveProfile(body){
  if(busy||!panel.isConnected)return;
  if(!globalThis.confirm('¿Confirmas modificar el perfil privado del restaurante? No se publicará.'))return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Guardando perfil…';let confirmed=false;
  try{
   const result=await call('owner-profile-save',body);
   confirmed=result?.testOnly===true&&result?.commercialReady===false&&result?.publicPublished===false&&result?.version===body.expectedVersion+1;
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await profile();
  if(feedback.textContent==='Perfil verificado.')feedback.textContent=confirmed?'Perfil guardado en prueba.':'Respuesta no confirmada. Revisa el perfil actualizado antes de volver a editar.';
 }
 function readClosurePending(key,branchId){
  if(!key||!globalThis.localStorage||typeof globalThis.navigator?.locks?.request!=='function')throw Error('CRECE_RECOVERY_UNAVAILABLE');
  const raw=globalThis.localStorage.getItem(key);
  if(raw===null)return null;
  if(typeof raw!=='string'||raw.length>768)throw Error('CRECE_RECOVERY_INVALID');
  const v=JSON.parse(raw),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
  if(!v||Array.isArray(v)||Object.keys(v).length!==5||!['branchId','operationId','startsAt','endsAt','reason'].every(k=>Object.hasOwn(v,k))||v.branchId!==branchId||typeof v.operationId!=='string'||!uuid.test(v.operationId)||!iso(v.startsAt)||!iso(v.endsAt)||Date.parse(v.endsAt)<=Date.parse(v.startsAt)||Date.parse(v.endsAt)-Date.parse(v.startsAt)>31*86400000||!['holiday','maintenance','emergency','other'].includes(v.reason))throw Error('CRECE_RECOVERY_INVALID');
  return v;
 }
 async function closureEditor(row){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;closureKey=null;detail.replaceChildren();feedback.textContent='Consultando cierres excepcionales…';
  const branchId=row.branchId,labels={holiday:'Día festivo',maintenance:'Mantenimiento',emergency:'Emergencia',other:'Otro'};
  const local=new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
  const fromLocal=value=>{
   if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(value))throw Error('DATE');
   const wanted=Date.parse(value+':00.000Z');
   if(!Number.isFinite(wanted)||new Date(wanted).toISOString().slice(0,16)!==value)throw Error('DATE');
   let instant=wanted;
   const localEpoch=ms=>{
    const p=Object.fromEntries(local.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
    return Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));
   };
   for(let i=0;i<3;i++)instant+=wanted-localEpoch(instant);
   if(localEpoch(instant)!==wanted)throw Error('DATE');
   return new Date(instant).toISOString();
  };
  try{
   const data=await call('branch-closures',{branchId});
   if(!panel.isConnected)return;
   if(!data||data.branchId!==branchId||data.commercialReady!==false||data.financialWrites!==false||data.timeZone!=='America/Mexico_City'||typeof data.sourceMayBeTruncated!=='boolean'||!Array.isArray(data.closures)||data.closures.length>100)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Cierres excepcionales · '+row.name),node('p','Hora local de Ciudad de México. Un cierre bloquea disponibilidad durante el intervalo; no cancela pedidos existentes.'));
   if(data.sourceMayBeTruncated)detail.append(node('p','Se muestran hasta 100 cierres; el historial puede estar incompleto.'));
   if(!data.closures.length)detail.append(node('p','No hay cierres registrados.'));
   let outstanding=null,available=false;
   if(data.editable===true&&typeof data.recoveryScope==='string'&&/^[a-f0-9]{64}$/.test(data.recoveryScope)){
    const key='tala-crece-closure-v1:'+data.recoveryScope;
    try{outstanding=readClosurePending(key,branchId);closureKey=key;available=true;}catch{}
   }
   const key=closureKey;
   if(data.editable===true&&!available)detail.append(node('p','La recuperación segura no está disponible. Los cambios de cierres están deshabilitados.'));
   for(const item of data.closures){
    if(!item||typeof item.closureId!=='string'||!/^[0-9a-f-]{36}$/i.test(item.closureId)||!iso(item.startsAt)||!iso(item.endsAt)||Date.parse(item.endsAt)<=Date.parse(item.startsAt)||!Object.hasOwn(labels,item.reason)||(item.cancelledAt!==null&&!iso(item.cancelledAt)))throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',labels[item.reason]),node('p',local.format(new Date(item.startsAt))+' — '+local.format(new Date(item.endsAt))),node('p',item.cancelledAt?'Cancelado':Date.parse(item.endsAt)<=Date.now()?'Finalizado':'Programado o vigente'));
    if(data.editable===true&&available&&!outstanding&&item.cancelledAt===null&&Date.parse(item.endsAt)>Date.now())card.append(button('Cancelar cierre',()=>saveClosure('branch-closure-cancel',{branchId,closureId:item.closureId},row,key)));
    detail.append(card);
   }
   if(data.editable===true&&available){
    if(outstanding)detail.append(node('p','Hay una creación sin confirmar. Reintenta exactamente la misma operación antes de registrar otra.'),button('Reintentar cierre pendiente',()=>saveClosure('branch-closure-create',outstanding,row,key)));
    else{
     const start=node('input'),end=node('input'),reason=node('select');start.type=end.type='datetime-local';start.setAttribute('aria-label','Inicio del cierre, hora de Ciudad de México');end.setAttribute('aria-label','Fin del cierre, hora de Ciudad de México');reason.setAttribute('aria-label','Motivo del cierre');
     for(const [value,label] of Object.entries(labels)){const option=node('option',label);option.value=value;reason.append(option);}
     detail.append(node('h3','Programar un cierre'),node('p','Inicio'),start,node('p','Fin'),end,reason,button('Programar cierre',()=>{
      let startsAt,endsAt;
      try{startsAt=fromLocal(String(start.value??''));endsAt=fromLocal(String(end.value??''));if(Date.parse(endsAt)<=Math.max(Date.parse(startsAt),Date.now())||Date.parse(endsAt)-Date.parse(startsAt)>31*86400000||!Object.hasOwn(labels,reason.value))throw Error('DATE');}catch{feedback.textContent='Revisa el intervalo y el motivo; máximo 31 días, con fin futuro.';return;}
      return saveClosure('branch-closure-create',{branchId,startsAt,endsAt,reason:reason.value},row,key);
     }));
    }
   }
   detail.append(button('Volver a sucursales',()=>branches()));feedback.textContent='Cierres verificados.';
  }catch{if(panel.isConnected){closureKey=null;detail.replaceChildren();feedback.textContent='No pudimos verificar los cierres.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function saveClosure(action,body,row,key){
  if(busy||!panel.isConnected||!key||closureKey!==key)return;
  if(!globalThis.confirm(action==='branch-closure-create'?'¿Confirmas programar este cierre excepcional?':'¿Confirmas cancelar este cierre?'))return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Guardando cierre…';let confirmed=false;
  try{
   await globalThis.navigator.locks.request(key,{ifAvailable:true},async lock=>{
    if(!lock||!panel.isConnected||closureKey!==key)return;
    const prior=readClosurePending(key,row.branchId);
    let command=body;
    if(action==='branch-closure-create'){
     if(prior){
      if(!['branchId','operationId','startsAt','endsAt','reason'].every(k=>body[k]===prior[k]))return;
      command=prior;
     }else{
      if(body.operationId||typeof globalThis.crypto?.randomUUID!=='function')return;
      command={...body,operationId:globalThis.crypto.randomUUID()};
      const encoded=JSON.stringify(command);
      globalThis.localStorage.setItem(key,encoded);
      if(globalThis.localStorage.getItem(key)!==encoded)throw Error('CRECE_RECOVERY_UNAVAILABLE');
     }
    }else if(prior)return;
    const result=await call(action,command);
    confirmed=result?.testOnly===true&&result?.commercialReady===false&&result.branchId===command.branchId&&result.existingOrdersCancelled===false&&(action==='branch-closure-create'?typeof result.id==='string'&&typeof result.replayed==='boolean':result.id===command.closureId&&result.cancelled===true);
    if(confirmed&&action==='branch-closure-create')globalThis.localStorage.removeItem(key);
   });
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await closureEditor(row);
  if(feedback.textContent==='Cierres verificados.')feedback.textContent=confirmed?'Cambio registrado.':'Respuesta no confirmada. Revisa el historial antes de otra modificación.';
 }
 async function scheduleEditor(row){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando horarios…';
  const branchId=row.branchId;
  try{
   const data=await call('branch-schedule',{branchId});
   if(!panel.isConnected)return;
   if(!data||data.branchId!==branchId||data.commercialReady!==false||data.financialWrites!==false||data.capacityConfirmed!==false||data.timeZone!=='America/Mexico_City'||!Number.isSafeInteger(data.version)||data.version<1||!Array.isArray(data.slots)||data.slots.length>28||typeof data.availability?.isOpen!=='boolean'||data.availability.branchId!==branchId)throw Error('CRECE_UNAVAILABLE');
   const days=['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'],byDay=Array.from({length:7},()=>[]);
   const format=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
   for(const slot of data.slots){
    if(!slot||!Number.isInteger(slot.weekday)||slot.weekday<0||slot.weekday>6||!Number.isInteger(slot.openMinute)||slot.openMinute<0||slot.openMinute>=1440||!Number.isInteger(slot.closeMinute)||slot.closeMinute<0||slot.closeMinute>=1440||typeof slot.closesNextDay!=='boolean'||(slot.closesNextDay?slot.closeMinute>slot.openMinute:slot.closeMinute<=slot.openMinute)||byDay[slot.weekday].length>=4)throw Error('CRECE_UNAVAILABLE');
    byDay[slot.weekday].push(format(slot.openMinute)+'-'+format(slot.closesNextDay&&slot.closeMinute===0?1440:slot.closeMinute));
   }
   detail.append(node('h3','Horarios · '+row.name),node('p','Hora local: Ciudad de México. '+(data.availability.isOpen?'Dentro de disponibilidad':'No disponible actualmente')+'. No garantiza capacidad ni cancela pedidos.'));
   const fields=[];
   for(let weekday=0;weekday<7;weekday++){
    const current=byDay[weekday].join(', ')||'cerrado';
    if(data.editable===true){
     const input=node('input');input.type='text';input.maxLength=64;input.value=current;input.setAttribute('aria-label',days[weekday]+' horario');fields.push(input);
     detail.append(node('p',days[weekday]),input);
    }else detail.append(node('p',days[weekday]+': '+current));
   }
   if(data.editable===true){
    detail.append(node('p','Escribe cerrado o hasta cuatro intervalos HH:MM-HH:MM separados por comas. Ejemplo: 10:00-15:00, 18:00-02:00. Un cierre anterior a la apertura corresponde al día siguiente.'));
    const minute=(value,close)=>{const parts=value.split(':'),h=Number(parts[0]),m=Number(parts[1]);if(m>59||h>24||(h===24&&(!close||m!==0)))throw Error('HORARIO');return h*60+m;};
    detail.append(button('Guardar semana completa',()=>{
     let week;
     try{
      week=fields.map((field,weekday)=>{
       const value=String(field.value??'').trim().toLowerCase();
       if(value==='cerrado')return {weekday,closed:true};
       const chunks=value.split(',').map(x=>x.trim());
       if(chunks.length<1||chunks.length>4)throw Error('HORARIO');
       const intervals=chunks.map(chunk=>{
        if(!/^[0-9]{2}:[0-9]{2}-[0-9]{2}:[0-9]{2}$/.test(chunk))throw Error('HORARIO');
        const [start,end]=chunk.split('-'),openMinute=minute(start,false),closeMinute=minute(end,true);
        if(openMinute===closeMinute)throw Error('HORARIO');
        return {openMinute,closeMinute};
       });
       return {weekday,closed:false,intervals};
      });
     }catch{feedback.textContent='Revisa todos los días: usa cerrado o intervalos válidos.';return;}
     return saveSchedule('branch-schedule-save',{branchId,expectedVersion:data.version,days:week});
    }));
    if(typeof row.active==='boolean'&&row.version===data.version)detail.append(button(row.active?'Pausar sucursal':'Reactivar sucursal',()=>saveSchedule('branch-active',{branchId,expectedVersion:data.version,active:!row.active})));
    else detail.append(node('p','Para cambiar la pausa, vuelve a consultar las sucursales y su versión actual.'));
   }
   detail.append(button('Volver a sucursales',()=>branches()));feedback.textContent='Horario verificado.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar el horario.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function saveSchedule(action,body){
  if(busy||!panel.isConnected)return;
  if(!globalThis.confirm(action==='branch-active'?'¿Confirmas cambiar la disponibilidad de esta sucursal? Los pedidos existentes no se cancelan.':'¿Confirmas reemplazar el horario de los siete días de esta sucursal?'))return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Guardando horario…';
  let confirmed=false;
  try{
   const result=await call(action,body);
   confirmed=result?.testOnly===true&&result?.commercialReady===false&&result.branchId===body.branchId&&result.version===body.expectedVersion+1&&(action==='branch-active'?(result.active===body.active&&result.existingOrdersCancelled===false):result.updatedDays===7);
  }catch{}finally{busy=false;refresh.disabled=false;}
  if(!panel.isConnected)return;
  await branches();
  if(feedback.textContent==='Disponibilidad verificada.')feedback.textContent=confirmed?'Cambio registrado. Consulta nuevamente el horario.':'Cambio no confirmado. Consulta el horario actualizado antes de volver a editar.';
 }
 async function wallet(row){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando movimientos contables…';
  try{
   const data=await call('branch-wallet',{branchId:row.branchId});
   if(!panel.isConnected)return;
   const unsigned=v=>typeof v==='string'&&/^[0-9]{1,30}$/.test(v);
   const signed=v=>typeof v==='string'&&/^-?[0-9]{1,30}$/.test(v);
   const kinds={allocation_held:'Asignación contable',full_held_reversal:'Reversión contable',merchant_cash_remittance:'Remesa contabilizada'};
   if(!data||data.branchId!==row.branchId||data.currency!=='MXN'||data.source!=='M3'||data.internalAccountingOnly!==true||data.singleSnapshotVerified!==false||data.stripeReconciled!==false||data.withdrawalsAuthorized!==false||data.financialWrites!==false||data.commercialReady!==false||data.availableMinor!=='0'||!unsigned(data.pendingMinor)||typeof data.hasMore!=='boolean'||!Array.isArray(data.entries)||data.entries.length>25)throw Error('CRECE_UNAVAILABLE');
   if(data.entries.some(e=>!e||!Object.hasOwn(kinds,e.kind)||!signed(e.pendingDeltaMinor)||typeof e.recordedAt!=='string'||!Number.isFinite(Date.parse(e.recordedAt))))throw Error('CRECE_UNAVAILABLE');
   const money=v=>{const n=BigInt(v),abs=n<0n?-n:n;return (n<0n?'-':'')+'
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();
  const from=node('input'),to=node('input');from.type=to.type='date';
  const today=new Date().toISOString().slice(0,10);
  from.value=range?.from??today;to.value=range?.to??today;from.max=to.max=today;
  from.setAttribute('aria-label','Desde UTC');to.setAttribute('aria-label','Hasta UTC');
  const day=v=>typeof v==='string'&&/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const query=()=>{
   if(!day(from.value)||!day(to.value)||to.value>today||to.value<from.value||Date.parse(to.value)-Date.parse(from.value)>30*86400000){feedback.textContent='Selecciona hasta 31 días UTC válidos, sin fechas futuras.';return;}
   return reportEditor(row,{from:from.value,to:to.value});
  };
  try{
   detail.append(node('h3','Reportes · '+row.name),node('p','Periodo UTC. Máximo 31 días.'),from,to,button('Consultar reporte',query),button('Volver a sucursales',()=>branches()));
   feedback.textContent='Selecciona el periodo.';
   if(!range)return;
   const data=await call('branch-report',{branchId:row.branchId,...range});
   if(!panel.isConnected)return;
   const fields=['ordersCompleted','ordersCanceled','deliveriesCompleted','paymentsConfirmed','refundsConfirmed','orderGmvCents','paymentsCents','refundsCents','netPaymentFlowCents'];
   const valid=(v,k)=>typeof v==='string'&&(k==='netPaymentFlowCents'?/^-?[0-9]{1,30}$/:/^[0-9]{1,30}$/).test(v);
   if(!data||data.branchId!==row.branchId||data.from!==range.from||data.to!==range.to||data.timeZone!=='UTC'||data.currency!=='MXN'||data.source!=='M10'||data.ingestedEventsMatch!==true||data.derivedNotLedger!==true||data.sourceCompletenessVerified!==false||data.commercialReady!==false||data.financialWrites!==false||!Array.isArray(data.days)||data.days.length>31||!data.totals)throw Error('CRECE_UNAVAILABLE');
   const dates=new Set();
   for(const d of data.days){
    if(!d||!day(d.date)||d.date<range.from||d.date>range.to||dates.has(d.date)||fields.some(k=>!valid(d[k],k)))throw Error('CRECE_UNAVAILABLE');
    dates.add(d.date);
   }
   if(fields.some(k=>!valid(data.totals[k],k)||data.days.reduce((n,d)=>n+BigInt(d[k]),0n)!==BigInt(data.totals[k])))throw Error('CRECE_UNAVAILABLE');
   const csv=['date,'+fields.join(','),...data.days.map(d=>[d.date,...fields.map(k=>d[k])].join(','))].join('\r\n')+'\r\n';
   if(data.csv!==csv)throw Error('CRECE_UNAVAILABLE');
   const money=v=>{const n=BigInt(v),abs=n<0n?-n:n;return (n<0n?'-':'')+'$'+(abs/100n).toString()+'.'+(abs%100n).toString().padStart(2,'0')+' MXN';};
   detail.append(node('p','Datos analíticos M10 consistentes con eventos registrados. No equivalen a saldo del comercio ni a conciliación Stripe. La integridad de eventos de origen no está confirmada.'));
   detail.append(node('p','Pedidos completados: '+data.totals.ordersCompleted),node('p','Cancelados: '+data.totals.ordersCanceled),node('p','Entregas: '+data.totals.deliveriesCompleted),node('p','Importe de pedidos: '+money(data.totals.orderGmvCents)),node('p','Pagos registrados: '+money(data.totals.paymentsCents)),node('p','Reembolsos registrados: '+money(data.totals.refundsCents)));
   const csvBox=node('textarea');csvBox.value=csv;csvBox.readOnly=true;csvBox.setAttribute('aria-label','CSV verificado para copiar');detail.append(node('p','CSV de este periodo (centavos MXN). Selecciona y copia el contenido.'),csvBox);
   if(typeof globalThis.Blob==='function'&&typeof globalThis.URL?.createObjectURL==='function'&&typeof globalThis.URL?.revokeObjectURL==='function'){
    detail.append(button('Descargar CSV',()=>{
     if(busy||!panel.isConnected||!csvBox.isConnected||!detail.contains(csvBox))return;
     let url=null,link=null;
     try{
      // Only the exact validated in-memory report is exported. No network,
      // storage, credentials, merchant IDs or arbitrary filename input.
      url=globalThis.URL.createObjectURL(new globalThis.Blob([csv],{type:'text/csv;charset=utf-8'}));
      link=node('a');link.href=url;link.download='tala-eats-reporte-'+range.from+'-'+range.to+'.csv';link.rel='noopener';
      detail.append(link);link.click();
      feedback.textContent='Descarga solicitada. Si Telegram no la admite, copia el contenido CSV.';
     }catch{feedback.textContent='No se pudo solicitar la descarga. Copia el contenido CSV.';}
     finally{
      link?.remove();
      if(url!==null)setTimeout(()=>globalThis.URL.revokeObjectURL(url),1000);
     }
    }));
   }
   feedback.textContent='Reporte verificado.';
  }catch{if(panel.isConnected)feedback.textContent='No pudimos verificar el reporte para este periodo.';}
  finally{busy=false;refresh.disabled=false;}
 }
 async function branches(afterBranchId=null){
  if(busy||!panel.isConnected)return;
  closureKey=null;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando disponibilidad y catálogo…';
  try{
   const data=await call('branch-overview',{afterBranchId});
   if(!panel.isConnected)return;
   if(!data||data.commercialReady!==false||data.financialWrites!==false||data.capacityConfirmed!==false||data.sharedStockIsNotAdditive!==true||!Array.isArray(data.branches)||data.branches.length>15)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Disponibilidad de mi restaurante'),node('p','Consulta de prueba. Los horarios no garantizan capacidad de preparación ni aceptación de pedidos.'));
   const reasons={STORE_NOT_READY:'Restaurante no disponible',BRANCH_PAUSED:'Sucursal pausada',EXCEPTIONAL_CLOSURE:'Cierre excepcional',OUTSIDE_HOURS:'Fuera de horario',OPEN:'Dentro de horario'};
   const counts={enabledVariants:'Variantes habilitadas',disabledVariants:'Variantes deshabilitadas',physicalInStock:'Variantes con stock local',physicalSoldOut:'Variantes agotadas localmente',physicalLowStock:'Variantes con stock local bajo',sharedTracked:'Variantes con stock compartido',sharedSoldOut:'Variantes compartidas agotadas',untracked:'Variantes sin control de stock'};
   if(!data.branches.length)detail.append(node('p','No hay sucursales en esta página.'));
   for(const row of data.branches){
    if(!row||typeof row.name!=='string'||typeof row.city!=='string'||!Object.hasOwn(reasons,row.reason)||typeof row.open!=='boolean'||typeof row.pickupAvailable!=='boolean'||typeof row.deliveryAvailable!=='boolean'||!row.catalog||!Object.keys(counts).every(k=>Number.isSafeInteger(row.catalog[k])&&row.catalog[k]>=0))throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',row.name+' · '+row.city),node('p',reasons[row.reason]),node('p','Recogida: '+(row.pickupAvailable?'Disponible por horario':'No disponible')+' · Entrega: '+(row.deliveryAvailable?'Disponible por horario':'No disponible')));
    for(const [key,label] of Object.entries(counts))card.append(node('p',label+': '+row.catalog[key]));
    if(typeof row.branchId==='string'&&/^[0-9a-f-]{36}$/i.test(row.branchId))card.append(button('Consultar inventario de sucursal',()=>physicalStock(row.branchId)),button('Consultar horarios de sucursal',()=>scheduleEditor(row)),button('Consultar cierres excepcionales',()=>closureEditor(row)));
    if(data.reportAvailable===true&&typeof row.branchId==='string'&&/^[0-9a-f-]{36}$/i.test(row.branchId))card.append(button('Reportes y CSV',()=>reportEditor(row)));
    if(data.walletAvailable===true&&typeof row.branchId==='string'&&/^[0-9a-f-]{36}$/i.test(row.branchId))card.append(button('Consultar Wallet',()=>wallet(row)));
    detail.append(card);
   }
   detail.append(node('p','El stock compartido no debe sumarse entre sucursales.'));
   if(typeof data.nextCursor==='string'&&/^[0-9a-f-]{36}$/i.test(data.nextCursor))detail.append(button('Siguiente página',()=>branches(data.nextCursor)));
   if(afterBranchId)detail.append(button('Primera página',()=>branches()));
   detail.append(button('Volver a mis solicitudes',load));feedback.textContent='Disponibilidad verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar la disponibilidad. Actualiza tu afiliación.';}}
  finally{busy=false;refresh.disabled=false;}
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
  recoveryKey=null;closureKey=null;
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
    detail.append(button('Consultar menú, stock y horarios',()=>branches()));
    detail.append(button('Consultar productos y precios',()=>catalog()));
    detail.append(button('Mi perfil comercial',profile));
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
+(abs/100n).toString()+'.'+(abs%100n).toString().padStart(2,'0')+' MXN';};
   detail.append(node('h3','Wallet · '+row.name),node('p','Saldo contable pendiente: '+money(data.pendingMinor)),node('p','Disponible para retirar: $0.00 MXN'),node('p','Prueba de contabilidad interna. No es dinero disponible ni conciliación Stripe. Saldo y movimientos no tienen una instantánea conjunta verificada.'));
   detail.append(node('h3','Movimientos recientes'));
   if(!data.entries.length)detail.append(node('p','Sin movimientos registrados.'));
   for(const e of data.entries)detail.append(node('p',kinds[e.kind]+' · '+money(e.pendingDeltaMinor)+' · '+new Date(e.recordedAt).toISOString()));
   if(data.hasMore)detail.append(node('p','Se muestran hasta 25 movimientos; no es el historial completo.'));
   detail.append(button('Actualizar Wallet',()=>wallet(row)),button('Volver a sucursales',()=>branches()));feedback.textContent='Consulta contable verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar el Wallet.';}}
  finally{busy=false;refresh.disabled=false;}
 }
 async function reportEditor(row,range=null){
  if(busy||!panel.isConnected)return;
  busy=true;refresh.disabled=true;detail.replaceChildren();
  const from=node('input'),to=node('input');from.type=to.type='date';
  const today=new Date().toISOString().slice(0,10);
  from.value=range?.from??today;to.value=range?.to??today;from.max=to.max=today;
  from.setAttribute('aria-label','Desde UTC');to.setAttribute('aria-label','Hasta UTC');
  const day=v=>typeof v==='string'&&/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const query=()=>{
   if(!day(from.value)||!day(to.value)||to.value>today||to.value<from.value||Date.parse(to.value)-Date.parse(from.value)>30*86400000){feedback.textContent='Selecciona hasta 31 días UTC válidos, sin fechas futuras.';return;}
   return reportEditor(row,{from:from.value,to:to.value});
  };
  try{
   detail.append(node('h3','Reportes · '+row.name),node('p','Periodo UTC. Máximo 31 días.'),from,to,button('Consultar reporte',query),button('Volver a sucursales',()=>branches()));
   feedback.textContent='Selecciona el periodo.';
   if(!range)return;
   const data=await call('branch-report',{branchId:row.branchId,...range});
   if(!panel.isConnected)return;
   const fields=['ordersCompleted','ordersCanceled','deliveriesCompleted','paymentsConfirmed','refundsConfirmed','orderGmvCents','paymentsCents','refundsCents','netPaymentFlowCents'];
   const valid=(v,k)=>typeof v==='string'&&(k==='netPaymentFlowCents'?/^-?[0-9]{1,30}$/:/^[0-9]{1,30}$/).test(v);
   if(!data||data.branchId!==row.branchId||data.from!==range.from||data.to!==range.to||data.timeZone!=='UTC'||data.currency!=='MXN'||data.source!=='M10'||data.ingestedEventsMatch!==true||data.derivedNotLedger!==true||data.sourceCompletenessVerified!==false||data.commercialReady!==false||data.financialWrites!==false||!Array.isArray(data.days)||data.days.length>31||!data.totals)throw Error('CRECE_UNAVAILABLE');
   const dates=new Set();
   for(const d of data.days){
    if(!d||!day(d.date)||d.date<range.from||d.date>range.to||dates.has(d.date)||fields.some(k=>!valid(d[k],k)))throw Error('CRECE_UNAVAILABLE');
    dates.add(d.date);
   }
   if(fields.some(k=>!valid(data.totals[k],k)||data.days.reduce((n,d)=>n+BigInt(d[k]),0n)!==BigInt(data.totals[k])))throw Error('CRECE_UNAVAILABLE');
   const csv=['date,'+fields.join(','),...data.days.map(d=>[d.date,...fields.map(k=>d[k])].join(','))].join('\r\n')+'\r\n';
   if(data.csv!==csv)throw Error('CRECE_UNAVAILABLE');
   const money=v=>{const n=BigInt(v),abs=n<0n?-n:n;return (n<0n?'-':'')+'$'+(abs/100n).toString()+'.'+(abs%100n).toString().padStart(2,'0')+' MXN';};
   detail.append(node('p','Datos analíticos M10 consistentes con eventos registrados. No equivalen a saldo del comercio ni a conciliación Stripe. La integridad de eventos de origen no está confirmada.'));
   detail.append(node('p','Pedidos completados: '+data.totals.ordersCompleted),node('p','Cancelados: '+data.totals.ordersCanceled),node('p','Entregas: '+data.totals.deliveriesCompleted),node('p','Importe de pedidos: '+money(data.totals.orderGmvCents)),node('p','Pagos registrados: '+money(data.totals.paymentsCents)),node('p','Reembolsos registrados: '+money(data.totals.refundsCents)));
   const csvBox=node('textarea');csvBox.value=csv;csvBox.readOnly=true;csvBox.setAttribute('aria-label','CSV verificado para copiar');detail.append(node('p','CSV de este periodo (centavos MXN). Selecciona y copia el contenido.'),csvBox);
   if(typeof globalThis.Blob==='function'&&typeof globalThis.URL?.createObjectURL==='function'&&typeof globalThis.URL?.revokeObjectURL==='function'){
    detail.append(button('Descargar CSV',()=>{
     if(busy||!panel.isConnected||!csvBox.isConnected||!detail.contains(csvBox))return;
     let url=null,link=null;
     try{
      // Only the exact validated in-memory report is exported. No network,
      // storage, credentials, merchant IDs or arbitrary filename input.
      url=globalThis.URL.createObjectURL(new globalThis.Blob([csv],{type:'text/csv;charset=utf-8'}));
      link=node('a');link.href=url;link.download='tala-eats-reporte-'+range.from+'-'+range.to+'.csv';link.rel='noopener';
      detail.append(link);link.click();
      feedback.textContent='Descarga solicitada. Si Telegram no la admite, copia el contenido CSV.';
     }catch{feedback.textContent='No se pudo solicitar la descarga. Copia el contenido CSV.';}
     finally{
      link?.remove();
      if(url!==null)setTimeout(()=>globalThis.URL.revokeObjectURL(url),1000);
     }
    }));
   }
   feedback.textContent='Reporte verificado.';
  }catch{if(panel.isConnected)feedback.textContent='No pudimos verificar el reporte para este periodo.';}
  finally{busy=false;refresh.disabled=false;}
 }
 async function branches(afterBranchId=null){
  if(busy||!panel.isConnected)return;
  closureKey=null;
  busy=true;refresh.disabled=true;detail.replaceChildren();feedback.textContent='Consultando disponibilidad y catálogo…';
  try{
   const data=await call('branch-overview',{afterBranchId});
   if(!panel.isConnected)return;
   if(!data||data.commercialReady!==false||data.financialWrites!==false||data.capacityConfirmed!==false||data.sharedStockIsNotAdditive!==true||!Array.isArray(data.branches)||data.branches.length>15)throw Error('CRECE_UNAVAILABLE');
   detail.append(node('h3','Disponibilidad de mi restaurante'),node('p','Consulta de prueba. Los horarios no garantizan capacidad de preparación ni aceptación de pedidos.'));
   const reasons={STORE_NOT_READY:'Restaurante no disponible',BRANCH_PAUSED:'Sucursal pausada',EXCEPTIONAL_CLOSURE:'Cierre excepcional',OUTSIDE_HOURS:'Fuera de horario',OPEN:'Dentro de horario'};
   const counts={enabledVariants:'Variantes habilitadas',disabledVariants:'Variantes deshabilitadas',physicalInStock:'Variantes con stock local',physicalSoldOut:'Variantes agotadas localmente',physicalLowStock:'Variantes con stock local bajo',sharedTracked:'Variantes con stock compartido',sharedSoldOut:'Variantes compartidas agotadas',untracked:'Variantes sin control de stock'};
   if(!data.branches.length)detail.append(node('p','No hay sucursales en esta página.'));
   for(const row of data.branches){
    if(!row||typeof row.name!=='string'||typeof row.city!=='string'||!Object.hasOwn(reasons,row.reason)||typeof row.open!=='boolean'||typeof row.pickupAvailable!=='boolean'||typeof row.deliveryAvailable!=='boolean'||!row.catalog||!Object.keys(counts).every(k=>Number.isSafeInteger(row.catalog[k])&&row.catalog[k]>=0))throw Error('CRECE_UNAVAILABLE');
    const card=node('article');card.append(node('h3',row.name+' · '+row.city),node('p',reasons[row.reason]),node('p','Recogida: '+(row.pickupAvailable?'Disponible por horario':'No disponible')+' · Entrega: '+(row.deliveryAvailable?'Disponible por horario':'No disponible')));
    for(const [key,label] of Object.entries(counts))card.append(node('p',label+': '+row.catalog[key]));
    if(typeof row.branchId==='string'&&/^[0-9a-f-]{36}$/i.test(row.branchId))card.append(button('Consultar inventario de sucursal',()=>physicalStock(row.branchId)),button('Consultar horarios de sucursal',()=>scheduleEditor(row)),button('Consultar cierres excepcionales',()=>closureEditor(row)));
    if(data.reportAvailable===true&&typeof row.branchId==='string'&&/^[0-9a-f-]{36}$/i.test(row.branchId))card.append(button('Reportes y CSV',()=>reportEditor(row)));
    detail.append(card);
   }
   detail.append(node('p','El stock compartido no debe sumarse entre sucursales.'));
   if(typeof data.nextCursor==='string'&&/^[0-9a-f-]{36}$/i.test(data.nextCursor))detail.append(button('Siguiente página',()=>branches(data.nextCursor)));
   if(afterBranchId)detail.append(button('Primera página',()=>branches()));
   detail.append(button('Volver a mis solicitudes',load));feedback.textContent='Disponibilidad verificada.';
  }catch{if(panel.isConnected){detail.replaceChildren();feedback.textContent='No pudimos verificar la disponibilidad. Actualiza tu afiliación.';}}
  finally{busy=false;refresh.disabled=false;}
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
  recoveryKey=null;closureKey=null;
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
    detail.append(button('Consultar menú, stock y horarios',()=>branches()));
    detail.append(button('Consultar productos y precios',()=>catalog()));
    detail.append(button('Mi perfil comercial',profile));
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
