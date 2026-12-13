const form=document.querySelector('form');
const status=document.querySelector('[role=status]');
const orders=document.querySelector('#orders');
const tables=document.querySelector('#tables');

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
  append(card,'h3',(table?.label??order.tableId.slice(0,8))+' · '+order.orderId.slice(0,8));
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
 for(const table of data.tables){
  const row=append(tables,'article','');
  append(row,'p',table.label+' · '+(table.sessionId?table.guestCount+' comensales':'Disponible'));
  if(table.sessionId)button(row,'Cerrar mesa','close',{tableId:table.tableId,sessionId:table.sessionId,expectedVersion:table.sessionVersion});
  else button(row,'Abrir visita','open',{tableId:table.tableId});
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
form.addEventListener('submit',event=>{event.preventDefault();if(busy)return;resetPages();run(refresh);});
