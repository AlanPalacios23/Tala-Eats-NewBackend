// Same-origin UI for the existing private customer API.
export const customerCSS=' .customer-flow{display:grid;gap:16px}.customer-flow h2{font-size:19px;margin:0 0 10px}.customer-flow .panel{margin:0}.customer-flow .money{font-size:26px;font-weight:800;letter-spacing:-.8px;font-variant-numeric:tabular-nums}.customer-flow .order-card{padding:16px;border:1px solid #8884;border-radius:16px;margin-top:12px}.customer-flow .order-card h3{font-size:17px;margin:0 0 6px}.customer-flow .order-line{display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:6px 0}.customer-flow .progress{list-style:none;margin:16px 0;padding:0;display:grid;gap:10px}.customer-flow .progress li{display:flex;gap:9px;align-items:center;font-size:14px}.customer-flow .progress li:before{content:"";width:10px;height:10px;border-radius:50%;background:#8885}.customer-flow .progress li.done:before{background:#19965e}.customer-flow .progress li.current{font-weight:750}.customer-flow .progress li.current:before{background:#d52d4a;outline:3px solid #d52d4a33}.customer-flow .pin{font-size:30px;letter-spacing:4px;font-weight:800;font-variant-numeric:tabular-nums;text-align:center;padding:12px;background:var(--tg-theme-bg-color,#121212);border-radius:12px;overflow-wrap:anywhere}.customer-flow .success{border-color:#19965e88}.customer-flow button{min-height:48px}.customer-flow button.secondary{background:transparent;color:inherit;border:1px solid #8885}.customer-flow .order-status{font-weight:700;color:var(--tg-theme-text-color,#fff)}.customer-flow .route-diagram{width:100%;height:auto;max-height:260px;background:#8881;border:1px solid #8884;border-radius:14px;display:block}.customer-flow .route-controls{display:flex;gap:8px;flex-wrap:wrap}.customer-flow .route-controls button{flex:1}.customer-flow .delivery-feedback{margin:4px 0 12px;font-size:14px;line-height:1.5}.customer-flow .delivery-feedback[role=alert]{border-left:3px solid #d52d4a;padding-left:10px}.customer-flow button[aria-pressed=true]{border:2px solid #d52d4a}';
function customerClient(){
 const labels={awaiting_payment:'Pendiente de pago',received:'Recibido',confirmed:'Aceptado',preparing:'En preparación',ready:'Listo para recoger',delivered:'Entregado',cancelled:'Cancelado',canceled:'Cancelado'};
 const pickupStages=[['received','Pedido recibido'],['confirmed','Restaurante aceptó'],['preparing','En preparación'],['ready','Listo para recoger'],['delivered','Recogida confirmada']];
 const deliveryStages=[['received','Pedido recibido'],['confirmed','Restaurante aceptó'],['preparing','En preparación'],['ready','Listo para entregar'],['assigned','Repartidor asignado'],['picked_up','Pedido recogido'],['on_the_way','En camino'],['delivered','Entregado']];
 const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x};
 const money=v=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(v)/100);
 const errors={RECOVERY_REQUIRED:'Tienes una compra pendiente de revisar. Consulta tus pedidos antes de continuar.',BUSY:'Espera unos segundos y vuelve a intentar.',ACCOUNT_REQUIRED:'Crea tu cuenta para continuar.',CONFIRMED_REVIEW_REQUIRED:'El importe caducó. Revisa tu carrito nuevamente antes de pagar.',ROLE_REQUIRED:'Regresa al chat y selecciona el perfil cliente.',AUTH_EXPIRED:'Vuelve a abrir tu espacio desde Telegram.',ORIGIN_DENIED:'No pudimos verificar el origen de esta pantalla.',PIN_INVALID:'No se pudo generar el PIN. Actualiza tu pedido.',DELIVERY_OUTSIDE_COVERAGE:'Este destino está fuera de la cobertura del restaurante.',DELIVERY_UNAVAILABLE:'Este restaurante no tiene entregas disponibles en este momento.',DELIVERY_PLACE_UNAVAILABLE:'El domicilio ya no está disponible. Actualiza tus destinos.',DELIVERY_CART_CHANGED:'El carrito cambió o algún producto ya no está disponible. Revisa tu carrito.',DELIVERY_MODIFIER_UNAVAILABLE:'Este producto requiere personalización y no es compatible con esta compra a domicilio.'};
 function routeDiagram(d){
   let diagramZoom=1;
   const button=(label,fn)=>{const b=el('button','secondary',label);b.onclick=fn;return b};
   if(!d||!['relative_route','street_route'].includes(d.kind)||!Array.isArray(d.points)||d.points.length<2||d.points.length>65||d.points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isInteger(n)||n<0||n>100)))return null;
   const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('class','route-diagram');svg.setAttribute('role','img');svg.setAttribute('aria-label',d.kind==='street_route'?'Mapa del trayecto restante':'Esquema del trayecto restante, sin mapa de calles');
   const fit=()=>{const size=100/diagramZoom,center=d.points[Math.floor(d.points.length/2)];svg.setAttribute('viewBox',diagramZoom===1?'0 0 100 100':(center[0]-size/2)+' '+(center[1]-size/2)+' '+size+' '+size)};fit();
   if(d.kind==='street_route'){
    if(!Array.isArray(d.tiles)||d.tiles.length<1||d.tiles.length>4||d.tiles.some(t=>!t||![t.x,t.y,t.size].every(n=>Number.isFinite(n)&&n>=0&&n<=100)||t.size<=0||t.x+t.size>100||t.y+t.size>100||typeof t.data!=='string'||t.data.length>131100||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(t.data)))return null;
    for(const t of d.tiles){const tile=document.createElementNS(ns,'image');tile.setAttribute('href',t.data);tile.setAttribute('x',t.x);tile.setAttribute('y',t.y);tile.setAttribute('width',t.size);tile.setAttribute('height',t.size);svg.append(tile)}
   }
   const line=document.createElementNS(ns,'polyline');line.setAttribute('points',d.points.map(p=>p.join(',')).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','#2080de');line.setAttribute('stroke-width','3');line.setAttribute('stroke-linecap','round');line.setAttribute('stroke-linejoin','round');svg.append(line);
   for(const [point,color] of [[d.points[0],'#2080de'],[d.points[d.points.length-1],'#19965e']]){const mark=document.createElementNS(ns,'circle');mark.setAttribute('cx',point[0]);mark.setAttribute('cy',point[1]);mark.setAttribute('r','4');mark.setAttribute('fill',color);mark.setAttribute('stroke','white');mark.setAttribute('stroke-width','1');svg.append(mark)}
   const block=el('div');const controls=el('div','route-controls');controls.append(button('Acercar',()=>{diagramZoom=Math.min(2,diagramZoom+.25);fit()},true),button('Alejar',()=>{diagramZoom=Math.max(1,diagramZoom-.25);fit()},true),button('Ajustar',()=>{diagramZoom=1;fit()},true));block.append(svg,el('p','muted',d.kind==='street_route'?'Azul: repartidor aproximado · Verde: destino. © OpenStreetMap contributors':'Azul: repartidor aproximado · Verde: destino. Esquema de ruta, sin calles.'),controls);return block;
  }

 window.TalaRouteDiagram=routeDiagram;
 window.TalaCustomer={async mount({root,tg,checkout,cart=[],offline,digitalDelivery=false,deliveryPurchase=false,cartDeliveryAvailable=null,purchase,backToCatalog}){
  const flow=el('div','customer-flow'),notice=el('p','muted','Consultando tu cuenta…');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');root.append(flow);flow.append(notice);
  let inbox=null,account=null,orders=[],paid=null,busy=false,reviewInvalid=false,authExpired=false,pendingRecovery=false,customRecovery=null,places=null,deliveryQuote=null,selectedPlace=null,deliveryStatus='',deliveryError=false,tracking=null,trackingExpires=0,orderFilter='active',selectedShortcut='',fulfillment=checkout||cartDeliveryAvailable===false?'pickup':deliveryPurchase?'delivery':'pickup';
  const mutationActions=new Set(['simulate-payment','prepare-order','delivery-simulate']);
  const refreshUntil=Date.now()+240000;
  const shortcuts=el('div','workspace-nav');shortcuts.setAttribute('role','navigation');shortcuts.setAttribute('aria-label','Mi espacio');const body=el('div');flow.append(shortcuts,body);
  function button(label,fn,secondary=false){const b=el('button',secondary?'secondary':'',label);b.onclick=fn;return b}
  function panel(title){const p=el('section','panel workspace-section');p.append(el('h2','',title));body.append(p);return p}
  async function request(action,extra={},automatic=false){
   if(busy||authExpired||!root.contains(flow)||(pendingRecovery&&mutationActions.has(action)))return;busy=true;flow.setAttribute('aria-busy','true');for(const b of [...body.querySelectorAll('button'),...shortcuts.querySelectorAll('button')])b.disabled=true;
   let refreshOrders=false,definitiveRejection=false;
   const deliveryRead=action==='delivery-places'||action==='delivery-quote';
   if(deliveryRead){deliveryError=false;deliveryStatus=action==='delivery-quote'?'Calculando tu envío…':'Consultando tus destinos…';const local=body.querySelector('.delivery-feedback');if(local){local.textContent=deliveryStatus;local.setAttribute('role','status');}}
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
   try{
    const r=await fetch('/telegram/api/demo-account',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({initData:tg.initData,action,...extra})});
    const d=await r.json();if(!r.ok){definitiveRejection=['AUTH_EXPIRED','ROLE_REQUIRED','ORIGIN_DENIED','ACCOUNT_REQUIRED','CONFIRMED_REVIEW_REQUIRED','BUSY'].includes(d.error);if(['AUTH_EXPIRED','ROLE_REQUIRED','ORIGIN_DENIED'].includes(d.error)||r.status===401)authExpired=true;if(d.error==='CONFIRMED_REVIEW_REQUIRED')reviewInvalid=true;throw Error(errors[d.error]||'No se pudo completar. Intenta de nuevo.');}
    if(!root.contains(flow))return;
    if(action==='dashboard'||action==='profile'||action==='open'){
     account=d;if(Array.isArray(d.orders))orders=d.orders;
     notice.textContent=d.registered?'Tu cuenta está lista.':'Crea tu cuenta para continuar; no necesitamos datos personales reales.';
    }else if(['notifications','notification-read','notifications-read-all'].includes(action)){inbox=d;notice.textContent='Notificaciones actualizadas.';
    }else if(action==='orders'){const next=d.orders??[];if(automatic&&JSON.stringify(next)===JSON.stringify(orders))return;orders=next;notice.textContent=automatic?'Tu pedido tiene una actualización.':'Pedidos actualizados.';}
    else if(action==='custom-recovery'){customRecovery={result:d.recovery??null};notice.textContent='Confirmación consultada. No se ejecutó ningún pago.';}
    else if(action==='tracking'){tracking=d;trackingExpires=Date.now()+Math.max(0,Math.min(90,90-(d.location?.ageSeconds??90)))*1000;const current=d;setTimeout(()=>{if(tracking===current&&root.contains(flow)&&Date.now()>=trackingExpires){tracking={...current,location:null,etaMinutes:null,routeDistanceMeters:null,routeSource:null,routeDiagram:null};render()}},Math.max(0,trackingExpires-Date.now())+20);notice.textContent='Seguimiento actualizado.';}
    else if(action==='delivery-places'){places=d.places??[];deliveryQuote=null;selectedPlace=null;deliveryStatus='Elige un destino de prueba.';notice.textContent=deliveryStatus;}
    else if(action==='delivery-quote'){if(d.placeId!==extra.placeId||!d.review||!d.totals||!['itemsMinor','serviceFeeMinor','deliveryFeeMinor','totalMinor'].every(k=>typeof d.totals[k]==='string'&&/^\d+$/.test(d.totals[k])))throw Error('No se recibió una cotización válida. Intenta nuevamente.');deliveryQuote=d;deliveryStatus='Revisa el total de tu entrega antes de continuar.';notice.textContent=deliveryStatus;}
    else if(action==='simulate-payment'||action==='prepare-order'||action==='delivery-simulate'){
     paid=d;checkout=null;places=null;deliveryQuote=null;refreshOrders=true;notice.textContent=d.offlineSimulation?'¡Listo! Tu pedido fue recibido. No hubo un cobro real.':'Pedido preparado; el pago sigue pendiente.';
    }else if(action==='pickup-pin'||action==='delivery-pin'){
     const target=body.querySelector('[data-pin-order="'+extra.orderId+'"]');
     if(target){target.textContent=d.pin;target.hidden=false;}notice.textContent=action==='delivery-pin'?'PIN generado para esta entrega. Compártelo solo al recibir el pedido.':'PIN generado para esta recogida.';return;
    }
    render();
   }catch(e){
    if(!root.contains(flow))return;
    if(action==='tracking'){tracking=null;trackingExpires=0;render();}
    if(mutationActions.has(action)&&!definitiveRejection&&!authExpired){pendingRecovery=true;refreshOrders=true;notice.textContent='No pudimos confirmar la respuesta. Consulta tus pedidos antes de intentar otra compra.';}
    else if(!automatic||authExpired)notice.textContent=e.name==='AbortError'?'La conexión tardó demasiado. Intenta de nuevo.':e.message||'No pudimos completar la solicitud.';
    if(deliveryRead){deliveryQuote=null;deliveryError=true;deliveryStatus=e.name==='AbortError'?'La cotización tardó demasiado. Intenta nuevamente.':e.message||'No pudimos consultar tu domicilio.';}
    if(deliveryRead||account===null||reviewInvalid||authExpired||pendingRecovery)render();
   }
   finally{clearTimeout(timeout);busy=false;flow.setAttribute('aria-busy','false');for(const b of [...body.querySelectorAll('button'),...shortcuts.querySelectorAll('button')])b.disabled=cartDeliveryAvailable===false&&b.textContent==='A domicilio';}
   if(refreshOrders&&root.contains(flow)&&!authExpired)await request('orders',{},true);
  }
  function render(){
   body.replaceChildren();shortcuts.replaceChildren();
   if(authExpired){const p=panel('Tu acceso caducó');p.append(el('p','','Para proteger tu cuenta, vuelve a abrir tu espacio desde el chat.'),button('Volver al chat',()=>tg.close()));return;}
   if(pendingRecovery){const p=panel('Verifica tu pedido');p.append(el('p','','La conexión se interrumpió durante la solicitud. El pedido puede haberse guardado. No repetiremos la operación automáticamente.'),button('Consultar mis pedidos',()=>request('orders'),true),el('p','muted','Si no aparece, cierra y vuelve a abrir tu espacio para recuperar el estado del servidor.'));}
   if(paid){const p=panel(paid.offlineSimulation?'¡Pedido recibido!':'Pedido pendiente de pago');if(paid.offlineSimulation)p.classList.add('success');p.append(el('p','money',money(paid.totalMinor)),el('p','muted','Pedido #'+String(paid.orderId).slice(0,8).toUpperCase()),el('p','',paid.offlineSimulation?'El restaurante ya puede gestionar tu pedido de prueba.':'No se ha realizado ningún cobro. El pago remoto todavía no está habilitado.'));if(paid.cartCleared===true)cart=[];if(paid.cartCleared===false)p.append(el('p','muted','El pedido quedó guardado, pero el carrito no se pudo limpiar. Consulta tus pedidos antes de volver a comprar.'));p.append(button('Ver estado del pedido',()=>request('orders')));}
   if(account===null){const p=panel('Tu cuenta');p.append(button('Reintentar',()=>request(purchase?'dashboard':'profile')));return}
   if(!account.registered){
    const p=panel('Continúa con Telegram');p.append(el('p','','Crea tu cuenta de prueba con un toque, sin correo ni contraseña reales.'),button('Crear o recuperar cuenta DEMO',()=>request('open')));return;
   }
   if(account.customRecoveryEnabled===true){
    const recovery=panel('Recuperar compra personalizada');
    recovery.append(el('p','muted','Consulta tu última confirmación guardada, incluso si cerraste Telegram. No se repetirá el pago.'),button('Consultar última confirmación',()=>request('custom-recovery'),true));
    if(customRecovery){
     const r=customRecovery.result;
     if(!r)recovery.append(el('p','muted','No hay confirmaciones personalizadas guardadas.'));
     else{
      recovery.append(el('p','money',money(r.totalMinor)));
      if(r.order)recovery.append(el('p','muted','Pedido #'+String(r.order.orderId).slice(0,8).toUpperCase()));
      recovery.append(el('p','',r.status==='verified_lab'?'Pedido de prueba verificado. No hubo cobro real.':r.order?.paymentStatus==='refunded'?'El pedido figura como reembolsado. No vuelvas a pagar esta confirmación.':r.status==='not_observed'?'No se observó un pedido para esta confirmación. Esto no autoriza repetir la compra.':'El resultado requiere revisión. No repitas el pago.'));
     }
    }
   }
   if(deliveryPurchase&&cart.length&&!paid&&!pendingRecovery){
    const p=panel('¿Cómo quieres recibir tu pedido?');const modes=el('div','fulfillment-modes');modes.setAttribute('role','group');modes.setAttribute('aria-label','Modalidad de entrega');
    for(const [value,label] of [['pickup','Recoger'],['delivery','A domicilio']]){const b=button(label,()=>{if(busy||pendingRecovery||fulfillment===value||(value==='delivery'&&cartDeliveryAvailable===false))return;fulfillment=value;places=null;deliveryQuote=null;selectedPlace=null;deliveryStatus='';deliveryError=false;render()},true);b.setAttribute('aria-pressed',String(fulfillment===value));if(value==='delivery'&&cartDeliveryAvailable===false)b.disabled=true;modes.append(b)}p.append(modes);if(cartDeliveryAvailable===false){p.append(el('p','muted','Este restaurante solo ofrece recogida por ahora. Elige otro restaurante si quieres entrega a domicilio.'));if(backToCatalog)p.append(button('Cambiar restaurante',backToCatalog,true));}
   }
   if(fulfillment==='delivery'&&deliveryPurchase&&cartDeliveryAvailable!==false&&cart.length&&!paid&&!pendingRecovery){
    const p=panel('Entrega a domicilio');const feedback=el('p','delivery-feedback',deliveryStatus||'Selecciona tu domicilio para calcular el envío.');feedback.setAttribute('role',deliveryError?'alert':'status');feedback.setAttribute('aria-live','polite');p.append(feedback);
    if(deliveryQuote){if(selectedPlace)p.append(el('p','', 'Destino: '+selectedPlace.label));for(const [label,value] of [['Productos',deliveryQuote.totals.itemsMinor],['Servicio',deliveryQuote.totals.serviceFeeMinor],['Envío',deliveryQuote.totals.deliveryFeeMinor]]){const row=el('div','order-line');row.append(el('span','',label),el('strong','',money(value)));p.append(row)}p.append(el('p','money',money(deliveryQuote.totals.totalMinor)),el('p','muted',deliveryQuote.source==='canonical_distance_lab_tariff'?'Envío por distancia simulada · '+(deliveryQuote.distanceMeters/1000).toFixed(2)+' km. Sin cobro real.':'Tarifa fija de laboratorio. Sin cobro real.'),button('Confirmar y simular entrega',()=>request('delivery-simulate',{placeId:deliveryQuote.placeId,review:deliveryQuote.review})),button('Cambiar destino',()=>request('delivery-places'),true));}
    else if(places){if(!places.length)p.append(el('p','muted','No tienes destinos ficticios guardados. El administrador del laboratorio debe prepararlos.'));for(const place of places){const b=button(place.label,()=>{if(busy)return;selectedPlace=place;deliveryQuote=null;deliveryStatus='Calculando tu envío…';deliveryError=false;render();return request('delivery-quote',{placeId:place.id});},true);b.setAttribute('aria-pressed',String(selectedPlace?.id===place.id));p.append(b);}if(deliveryError){p.append(button('Actualizar destinos',()=>request('delivery-places'),true));if(backToCatalog)p.append(button('Editar carrito',backToCatalog,true));}}
    else p.append(el('p','muted','Elige un destino ficticio y revisa el importe completo.'),button('Elegir entrega a domicilio',()=>request('delivery-places'),true));
   }
   if(fulfillment==='pickup'&&checkout&&purchase&&!reviewInvalid&&!pendingRecovery&&!deliveryQuote&&!paid){
    const p=panel('Revisa y paga');for(const l of cart)p.append(el('p','muted',l));
    p.append(el('p','muted','Total confirmado · Para recoger'),el('p','money',money(checkout.totalMinor)),el('p','muted',offline?'Simulación de pago. No se realizará ningún cargo.':'Preparación de pedido. Sin pago remoto.'));
    p.append(button(offline?'Simular pago y crear pedido':'Preparar pedido de prueba',()=>request(offline?'simulate-payment':'prepare-order',{reviewId:checkout.id})));if(backToCatalog)p.append(button('Editar carrito',backToCatalog,true));
   }else if(fulfillment==='pickup'&&!paid&&cart.length&&!pendingRecovery){const p=panel('Tu carrito');for(const l of cart)p.append(el('p','',l));p.append(el('p','muted','Revisa y confirma el importe antes de continuar.'));if(backToCatalog)p.append(button(reviewInvalid?'Actualizar mi carrito':'Revisar carrito',backToCatalog));else p.append(button('Volver al chat',()=>tg.close()));}
   if(backToCatalog&&!pendingRecovery&&(!cart.length||paid?.cartCleared===true)){const explore=panel('¿Se te antoja algo más?');explore.append(button('Explorar catálogo',backToCatalog));}
   if(tracking){const p=panel('Seguimiento del pedido');p.append(el('p','muted','Pedido #'+tracking.orderId.slice(0,8).toUpperCase()),el('p','order-status',({assigned:'Repartidor asignado',picked_up:'Pedido recogido',on_the_way:'En camino',ready:'Listo para entregar'})[tracking.status]??labels[tracking.status]??'Estado por confirmar'));const fresh=tracking.status==='on_the_way'&&tracking.location&&Date.now()<trackingExpires;if(fresh){const diagram=routeDiagram(tracking.routeDiagram);if(diagram)p.append(diagram);p.append(el('p','','Ubicación aproximada compartida por el repartidor'),el('p','muted','La ubicación puede haber cambiado.'))}else p.append(el('p','muted','No hay una ubicación reciente compartida.'));p.append(el('p','muted',fresh&&tracking.routeSource==='osrm_local_lab'&&Number.isSafeInteger(tracking.etaMinutes)&&tracking.etaMinutes>0?'Trayecto estimado: '+tracking.etaMinutes+' min · '+(tracking.routeDistanceMeters/1000).toFixed(1)+' km. Sin tráfico en tiempo real.':'Hora de llegada aún no disponible.'),button('Actualizar seguimiento',()=>request('tracking',{orderId:tracking.orderId}),true),button('Cerrar seguimiento',()=>{tracking=null;trackingExpires=0;render()},true));}
   if(purchase){const history=panel('Mis pedidos');const active=o=>['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way'].includes(o.status);const activeOrders=orders.filter(active),pastOrders=orders.filter(o=>!active(o));
   const filters=el('div','fulfillment-modes');filters.setAttribute('role','group');filters.setAttribute('aria-label','Filtrar mis pedidos');
   for(const [value,label,count] of [['active','Activos',activeOrders.length],['past','Historial',pastOrders.length]]){const b=button(label+' ('+count+')',()=>{if(busy||orderFilter===value)return;orderFilter=value;render()},true);b.setAttribute('aria-pressed',String(orderFilter===value));filters.append(b)}
   history.append(filters,button('Actualizar pedidos',()=>request('orders'),true));const visible=orderFilter==='active'?activeOrders:pastOrders;
   if(!visible.length)history.append(el('p','muted',!orders.length?'Cuando hagas un pedido podrás consultar su progreso aquí.':orderFilter==='active'?'No tienes pedidos activos. Consulta tu historial.':'Todavía no tienes pedidos finalizados.'));
   for(const o of visible){
    const card=el('article','order-card');card.append(el('h3','','Pedido #'+o.orderId.slice(0,8).toUpperCase()),el('p','order-status',(o.fulfillment==='delivery'?({ready:'Listo para entregar',assigned:'Repartidor asignado',picked_up:'Pedido recogido',on_the_way:'En camino'})[o.status]:null)??labels[o.status]??'Estado por confirmar'),el('p','muted',({paid:'Pago de prueba conciliado',refunded:'Pago reembolsado',failed:'Pago no completado',cancelled:'Pago cancelado',canceled:'Pago cancelado'})[o.paymentStatus]??'Pago pendiente'));
    const details=el('details','order-details');details.append(el('summary','','Ver productos, cargos y progreso'));
    for(const l of o.lines??[]){const row=el('div','order-line');row.append(el('span','',l.quantity+' × '+l.name),el('strong','',money(l.lineTotalMinor)));details.append(row);if(Array.isArray(l.modifierLabels)&&l.modifierLabels.length)details.append(el('p','muted',l.modifierLabels.join(' · ')))}
    const mode=o.fulfillment==='delivery'?'Entrega a domicilio':o.fulfillment==='pickup'?'Recoger en restaurante':null;if(mode)card.append(el('p','muted',mode));
    for(const [label,value] of [['Productos',o.itemsMinor],['Servicio',o.serviceFeeMinor],['Envío',o.deliveryFeeMinor],['Propina',o.tipMinor]]){if(typeof value!=='string'||!/^\d+$/.test(value)||(['Envío','Propina'].includes(label)&&value==='0'))continue;const row=el('div','order-line');row.append(el('span','',label),el('span','',money(value)));details.append(row)}
    if(typeof o.discountMinor==='string'&&/^[1-9]\d*$/.test(o.discountMinor)){const row=el('div','order-line');row.append(el('span','','Descuento'),el('span','','−'+money(o.discountMinor)));details.append(row)}
    const total=el('div','order-line order-total');total.append(el('strong','','Total'),el('strong','',money(o.totalMinor)));card.append(total);
    if(o.status==='awaiting_payment')card.append(el('p','muted','El pago aún no está confirmado. No se iniciará la preparación hasta verificarlo.'));
    const stages=o.fulfillment==='pickup'?pickupStages:o.fulfillment==='delivery'?deliveryStages:[];
    const index=stages.findIndex(s=>s[0]===o.status);
    if(index>=0){const list=el('ol','progress');for(let i=0;i<stages.length;i++){const li=el('li',i===index?'current':i<index?'done':'',stages[i][1]);if(i===index)li.setAttribute('aria-current','step');list.append(li)}details.append(list)}
    card.append(details);
    if(o.status==='ready'&&o.fulfillment==='pickup'&&o.paymentStatus==='paid'&&offline){const pin=el('p','pin');pin.dataset.pinOrder=o.orderId;pin.hidden=true;card.append(button('Generar PIN de recogida',()=>request('pickup-pin',{orderId:o.orderId})),pin)}
    if(o.status==='on_the_way'&&o.fulfillment==='delivery'&&o.paymentStatus==='paid'&&digitalDelivery){const pin=el('p','pin');pin.dataset.pinOrder=o.orderId;pin.hidden=true;card.append(button('Generar PIN de entrega',()=>request('delivery-pin',{orderId:o.orderId})),pin)}
    if(o.fulfillment==='delivery'&&o.paymentStatus==='paid'&&['assigned','picked_up','on_the_way'].includes(o.status)&&digitalDelivery)card.append(button('Ver seguimiento',()=>request('tracking',{orderId:o.orderId}),true));
    history.append(card);
   }
   }
   const p=panel('Mi cuenta');p.append(el('p','',account.displayName||'Cliente de prueba'),el('p','muted',account.identityVerified===true?'Identidad verificada mediante Telegram':'Cuenta de prueba'),button('Consultar mi cuenta',()=>request(purchase?'dashboard':'profile'),true));
   let noticePanel=null;
   if(account.customerNoticesEnabled===true){
    noticePanel=panel('Notificaciones');
    noticePanel.append(el('p','muted',inbox===null?'Consulta los avisos de tu cuenta y pedidos.':inbox.unreadCount+' sin leer'),button(inbox===null?'Ver notificaciones':'Actualizar notificaciones',()=>request('notifications'),true));
    if(inbox){
     if(inbox.unreadCount>0)noticePanel.append(button('Marcar todas como leídas',()=>request('notifications-read-all'),true));
     if(!inbox.items.length)noticePanel.append(el('p','muted','No tienes notificaciones.'));
     for(const item of inbox.items){
      const card=el('article','order-card');
      card.append(el('h3','',item.title),el('p','',item.body),el('p','muted',(item.readAt?'Leída · ':'Sin leer · ')+new Date(item.createdAt).toLocaleString('es-MX')));
      if(!item.readAt)card.append(button('Marcar como leída',()=>request('notification-read',{notificationId:item.id}),true));
      noticePanel.append(card);
     }
     if(inbox.hasMore)noticePanel.append(el('p','muted','Se muestran los 20 avisos más recientes.'));
    }
   }
   // Jump within the same rendered state: never start a second purchase,
   // change roles or remount the account to navigate between sections.
   const sections=Array.from(body.children??[]);
   const targets=[['Compra',sections.find(x=>['¿Cómo quieres recibir tu pedido?','Revisa y paga','Tu carrito','Entrega a domicilio','¿Se te antoja algo más?'].includes(x.children?.[0]?.textContent))],['Seguimiento',sections.find(x=>x.children?.[0]?.textContent==='Seguimiento del pedido')],['Pedidos',sections.find(x=>x.children?.[0]?.textContent==='Mis pedidos')],['Cuenta',p],['Notificaciones',noticePanel]];
   for(const [name,target] of targets){if(!target)continue;const navButton=el('button','nav-chip',name);navButton.setAttribute('aria-current',String(name===selectedShortcut));navButton.onclick=()=>{if(busy)return;selectedShortcut=name;target.scrollIntoView?.({block:'start',behavior:'auto'});for(const n of shortcuts.children)n.setAttribute('aria-current',String(n===navButton));};shortcuts.append(navButton);}

  }
  render();await request(purchase?'dashboard':'profile');
  // Bounded foreground refresh only; stop when this screen disappears, auth expires or the PIN is visible.
  async function refresh(){
   if(!root.contains(flow)||authExpired||Date.now()>=refreshUntil)return;
   const active=pendingRecovery||orders.some(o=>['received','confirmed','preparing','ready','awaiting_payment','assigned','picked_up','on_the_way'].includes(o.status))||Boolean(paid&&!orders.some(o=>o.orderId===paid.orderId));
   if(tracking&&!busy&&!document.hidden&&!body.querySelector('.pin:not([hidden])'))await request('tracking',{orderId:tracking.orderId},true);
   else if(purchase&&account?.registered&&active&&(!checkout||pendingRecovery)&&(!cart.length||paid||pendingRecovery)&&!busy&&!document.hidden&&!body.querySelector('.pin:not([hidden])'))await request('orders',{},true);
   if(root.contains(flow)&&!authExpired&&Date.now()<refreshUntil)setTimeout(refresh,15000);
  }
  if(purchase)setTimeout(refresh,15000);
 }};
}
export const customerBrowserScript='('+customerClient.toString()+')();';
