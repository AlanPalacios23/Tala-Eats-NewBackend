const form=document.querySelector('form');
const status=document.querySelector('[role=status]');
const orders=document.querySelector('#orders');
const tables=document.querySelector('#tables');
const qrResult=document.querySelector('#qr-result');
let pendingQr=null;
function showQr(result){qrResult.replaceChildren();append(qrResult,'h2','Enlace para QR · '+result.label);const field=append(qrResult,'textarea','');field.readOnly=true;field.rows=3;field.cols=24;field.value=result.qrLink;field.setAttribute('aria-label','Enlace de acceso a mesa');append(qrResult,'p','Guarda este enlace para generar el QR de la mesa. Al renovar el código, el anterior deja de funcionar.');}
async function qrCommand(action,input){const key=JSON.stringify([action,input]);if(pendingQr?.key!==key)pendingQr={key,operationId:crypto.randomUUID()};const result=await command(action,{...input,operationId:pendingQr.operationId});pendingQr=null;showQr(result);await refresh();}

function append(parent,tag,text){
 const element=document.createElement(tag);
 element.textContent=text;
 parent.append(element);
 return element;
}

async function command(action,input={}){
 const data=new FormData(form);
 const response=await fetch('/mesa/personal',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({action,sessionToken:data.get('token'),storeId:data.get('store'),branchId:data.get('branch'),...input})});
 const result=await response.json();
 if(!response.ok)throw Error(result.message??'Operación no disponible.');
 return result;
}

function button(parent,label,action,input){
 const control=append(parent,'button',label);
 control.addEventListener('click',()=>run(async()=>{
  if(action==='close'&&!window.confirm('¿Cerrar la visita y liberar esta mesa?'))return;
  if(action==='refund-reviewed'&&!window.confirm('Stripe rechazó el reembolso. ¿Reanudar la preparación del pedido pagado?'))return;
  await command(action,input);
  await refresh();
 }));
}

function paymentRecovery(parent,table){
 const panel=append(parent,'section','');
 const control=append(panel,'button','Revisar pagos pendientes');
 const output=append(panel,'div','');
 control.addEventListener('click',()=>run(async()=>{
  const scope={tableId:table.tableId,sessionId:table.sessionId};
  const data=await command('pending-payments',scope);
  output.replaceChildren();
  if(!data.payments.length)append(output,'p','Sin solicitudes de Stripe pendientes en esta visita.');
  for(const payment of data.payments){
   const item=append(output,'article','');
   append(item,'p','Pedido '+payment.orderId.slice(0,8)+' · '+(payment.remoteKnown?'Sesión localizada':'Respuesta de Stripe no registrada'));
   const button=append(item,'button','Buscar eventos Stripe TEST');
   const result=append(item,'div','');
   button.addEventListener('click',()=>run(async()=>{
    const diagnostic=await command('inspect-payment',{...scope,intentId:payment.intentId});
    result.replaceChildren();
    append(result,'p','Referencia local: '+diagnostic.orderId+' · Pago '+diagnostic.paymentId);
    if(!diagnostic.events.length)append(result,'p','Sin evidencia encontrada en esta búsqueda. El pedido permanece bloqueado; no demuestra que Stripe no haya cobrado.');
    else{
     append(result,'p','Solicita al operador autorizado de Stripe TEST reenviar estos eventos al webhook de mesa. El sistema conciliará únicamente tras verificar sus firmas y el estado remoto.');
     for(const event of diagnostic.events)append(result,'p',event.type+' · '+event.eventId);
    }
    if(!diagnostic.scanComplete)append(result,'p','Búsqueda limitada; consulta el historial de Stripe TEST por las referencias locales.');
   }));
  }
  if(data.truncated)append(output,'p','Hay más solicitudes pendientes; solicita revisión administrativa.');
 }));
}
const pages={orders:[null],tables:[null]};
function resetPages(){pages.orders=[null];pages.tables=[null];}
function pager(parent,key,next){
 const nav=append(parent,'nav','');
 const move=direction=>run(async()=>{
  const previous=[...pages[key]];
  if(direction==='next')pages[key].push(next);else pages[key].pop();
  try{await refresh();}catch(error){pages[key]=previous;throw error;}
 });
 if(pages[key].length>1){const b=append(nav,'button','Anterior');b.addEventListener('click',()=>move('previous'));}
 append(nav,'span',' Página '+pages[key].length+' ');
 if(next){const b=append(nav,'button','Siguiente');b.addEventListener('click',()=>move('next'));}
}
async function refresh(){
 const afterOrderId=pages.orders.at(-1),afterTableId=pages.tables.at(-1);
 const data=await command('list',{...(afterOrderId?{afterOrderId}:{}),...(afterTableId?{afterTableId}:{})});
 orders.replaceChildren();
 tables.replaceChildren();
 append(orders,'h2','Comandas');
 if(!data.orders.length)append(orders,'p','Sin comandas abiertas.');
 const transitions={received:['confirmed','Confirmar'],confirmed:['preparing','Empezar preparación'],
  preparing:['ready','Marcar listo'],ready:['delivered','Marcar servido']};
 for(const order of data.orders){
  const card=append(orders,'article','');
  const table=data.tables.find(table=>table.tableId===order.tableId);
  append(card,'h3',(order.tableLabel??table?.label??order.tableId.slice(0,8))+' · '+order.orderId.slice(0,8));
  const items=append(card,'ul','');
  for(const line of order.lines)
   append(items,'li',line.quantity+' × '+line.name+(line.modifierLabels?.length?' · '+line.modifierLabels.join(', '):''));
  const next=transitions[order.status];
  if(order.refund==='retry')button(card,'Reintentar envío del reembolso','refund-retry',{orderId:order.orderId});
  else if(order.refund==='failed')button(card,'Reanudar pedido tras reembolso rechazado','refund-reviewed',{orderId:order.orderId});
  else if(order.refund==='pending')append(card,'p','Reembolso pendiente de conciliación.');
  else if(next)button(card,next[1],'advance',{orderId:order.orderId,tableId:order.tableId,sessionId:order.sessionId,expectedVersion:order.version,target:next[0]});
 }
 pager(orders,'orders',data.nextOrderCursor);
 append(tables,'h2','Mesas');
 const registration=append(tables,'section','');
 const label=append(registration,'label','Nombre de mesa '),name=append(label,'input','');name.maxLength=80;name.required=true;
 const seatsLabel=append(registration,'label',' Capacidad '),seats=append(seatsLabel,'input','');seats.type='number';seats.min='1';seats.max='200';seats.value='10';
 const create=append(registration,'button','Registrar mesa');
 create.addEventListener('click',()=>run(()=>qrCommand('register-table',{label:name.value,capacity:Number(seats.value)})));
 for(const table of data.tables){
  const row=append(tables,'article','');
  append(row,'p',table.label+' · '+(table.sessionId?table.guestCount+' comensales':'Disponible'));
  if(table.sessionId){const admission=append(row,'button','Código temporal de ingreso');admission.addEventListener('click',()=>run(async()=>{const result=await command('admission-code',{tableId:table.tableId,sessionId:table.sessionId});qrResult.replaceChildren();append(qrResult,'h2','Código de ingreso · '+table.label);append(qrResult,'p',result.code);append(qrResult,'p','Entrega solo a comensales presentes. Vence: '+new Date(result.expiresAt).toLocaleTimeString());}));button(row,'Cerrar mesa','close',{tableId:table.tableId,sessionId:table.sessionId,expectedVersion:table.sessionVersion});paymentRecovery(row,table);}
  else button(row,'Abrir visita','open',{tableId:table.tableId});
  const rotate=append(row,'button','Renovar código QR');rotate.addEventListener('click',()=>run(async()=>{if(!window.confirm('¿Invalidar el QR anterior y generar otro?'))return;await qrCommand('rotate-qr',{tableId:table.tableId,expectedVersion:table.version});}));
 }
 pager(tables,'tables',data.nextCursor);
}

let busy=false;
async function run(work){
 if(busy)return;
 busy=true;
 status.textContent='Actualizando…';
 try{await work();status.textContent='';}
 catch(error){status.textContent=error.message;}
 finally{busy=false;}
}
form.addEventListener('submit',event=>{event.preventDefault();if(busy)return;resetPages();pendingQr=null;qrResult.replaceChildren();run(refresh);});
