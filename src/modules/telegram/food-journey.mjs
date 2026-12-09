// Synthetic acceptance journey. No database, payment, inventory or dispatch writes.
// Canonical price policy is shared with Core v2; no duplicate commercial calculator.
import {quoteOrder} from '../orders/pricing.ts';
import {randomUUID,randomInt,createHash,timingSafeEqual} from 'node:crypto';
const items=Object.freeze([
 Object.freeze({id:'tacos',name:'Tacos al pastor',price:6500n,match:/\b(tacos?|pastor)\b/}),
 Object.freeze({id:'burger',name:'Hamburguesa',price:9500n,match:/\bhamburguesas?\b/}),
 Object.freeze({id:'quesadilla',name:'Quesadilla',price:4500n,match:/\bquesadillas?\b/})
]);
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'');
const money=n=>'$'+(n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');
const reply=text=>({text});
const stepsButton=(text,rows)=>({text,reply_markup:{inline_keyboard:rows.map(row=>row.map(([text,callback_data])=>({text,callback_data})))}});
const cartActions=text=>stepsButton(text,[[['Ver carrito','demo:cart'],['Revisar pedido','demo:review']],[['Ver menú','demo:menu']]]);
const get=id=>items.find(x=>x.id===id);
const quote=(lines,mode='pickup')=>quoteOrder({lines:lines.map(l=>({unitMinor:get(l.id).price,quantity:l.quantity})),fulfillment:mode,deliveryFeeMinor:mode==='delivery'?3500n:0n,driverBaseMinor:mode==='delivery'?3500n:0n,tipMinor:0n});
const summary=(lines,mode='pickup')=>{
 const q=quote(lines,mode);
 return lines.map(l=>l.quantity+' × '+get(l.id).name+(l.without?' sin '+l.without:'')+' — '+money(get(l.id).price*BigInt(l.quantity))).join('\n')+'\nProductos: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+(mode==='delivery'?'\nEnvío DEMO: '+money(q.deliveryFeeMinor):'')+'\nTotal: '+money(q.totalMinor)+' MXN';
};
const states=['confirmado','aceptado','preparando','listo','recogido'];
const deliveryStates=['confirmado','aceptado','preparando','listo','asignado','en camino','entregado'];
const terminal=['recogido','entregado','cancelado'];
const reviewSnapshot=j=>JSON.stringify({lines:j.lines,mode:j.mode??'pickup'});
const pinHash=(id,pin)=>createHash('sha256').update(id+':'+pin).digest('hex');

/** Role-scoped synthetic merchant and courier steps. These never call M1/M6/M8. */
export function pilotOperatorJourney(raw,session){
 if(!['merchant','driver'].includes(session?.role)||typeof raw!=='string')return null;
 const j=session.journey,o=j?.order;
 const t=normalize(raw);
 const view=/^(?:(?:ver|revisar) (?:el )?(?:pedido|pedido de prueba|pedido demo|pedidos de prueba)|como va (?:el )?pedido (?:de )?(?:prueba|demo))$/.test(t);
 const state=()=>o?'Pedido DEMO '+o.id+' · '+o.status+' · '+(j.mode==='delivery'?'entrega a domicilio':'recogida')+'. No hay operación real.':'No hay un pedido simulado activo. Cambia al espacio cliente para iniciar la demostración.';
 if(view)return reply(state());
 if(!o||terminal.includes(o.status))return null;
 if(session.role==='merchant'){
  if(/^(?:lo acepto|acepto (?:el )?pedido(?: de (?:prueba|demo|simulado))?|aceptar (?:el )?pedido(?: de (?:prueba|demo|simulado))?|acepta (?:el )?pedido(?: de (?:prueba|demo|simulado))?)$/.test(t)){
   if(o.status!=='confirmado')return reply('Ese pedido DEMO no está pendiente de aceptación. Estado actual: '+o.status+'.');
   o.status='aceptado';return reply('Pedido DEMO aceptado. Puedes decir «empezar preparación de prueba». No se notificó a ningún restaurante.');
  }
  if(/^(?:(?:empezar|iniciar|comenzar) (?:la )?preparacion(?: de prueba| demo)?|lo preparo|lo voy a preparar)$/.test(t)){
   if(o.status!=='aceptado')return reply('Primero acepta el pedido DEMO. Estado actual: '+o.status+'.');
   o.status='preparando';return reply('Pedido DEMO en preparación. Cuando esté listo, di «marcar pedido listo de prueba».');
  }
  if(/^(?:(?:marcar|poner) (?:el )?pedido (?:como )?listo(?: de prueba| demo)?|pedido listo|ya esta listo)$/.test(t)){
   if(o.status!=='preparando')return reply('El pedido DEMO debe estar en preparación antes de marcarlo listo.');
   o.status='listo';return reply(j.mode==='delivery'?'Pedido DEMO listo. Cambia al espacio repartidor para simular la entrega.':'Pedido DEMO listo para recoger. No se avisó a un cliente real.');
  }
  return null;
 }
 if(j.mode!=='delivery')return /^(?:aceptar|tomar) (?:la )?entrega (?:de )?(?:prueba|demo)$/.test(t)?reply('Este pedido DEMO es para recoger; no hay una entrega asignable.'):null;
 if(/^(?:aceptar|tomar) (?:la )?entrega(?: de (?:prueba|demo))?$/.test(t)||/^(?:la tomo|acepto esta entrega)$/.test(t)){
  if(o.status!=='listo')return reply('La entrega DEMO solo se puede tomar cuando el restaurante la marca lista. Estado actual: '+o.status+'.');
  o.status='asignado';return reply('Entrega DEMO asignada a este espacio de prueba. Di «salir a entregar pedido de prueba» para continuar.');
 }
 if(/^(?:salir a entregar|iniciar entrega|pedido en camino|ya voy en camino|voy en camino)(?: (?:el )?pedido)?(?: de prueba| demo)?$/.test(t)){
  if(o.status!=='asignado')return reply('Primero toma una entrega DEMO disponible.');
  const pin=String(randomInt(1000,10000));o.status='en camino';o.pinDigest=pinHash(o.id,pin);o.pinAttempts=0;
  return reply('La entrega DEMO va en camino. PIN de prueba: '+pin+'. Envíame esos cuatro dígitos para simular la recepción. Nunca uses un PIN real.');
 }
 const pin=t.match(/^(?:(?:mi )?pin(?: es)? |es |el codigo es )?([0-9]{4})$/)?.[1];
 if(pin){
  if(o.status!=='en camino'||!o.pinDigest||o.pinAttempts>=3)return reply('La validación del PIN DEMO no está disponible. No se completó ninguna entrega real.');
  o.pinAttempts++;
  if(!timingSafeEqual(Buffer.from(pinHash(o.id,pin),'hex'),Buffer.from(o.pinDigest,'hex')))return reply('PIN DEMO incorrecto. Intentos restantes: '+Math.max(0,3-o.pinAttempts)+'.');
  o.status='entregado';delete o.pinDigest;delete o.pinAttempts;
  return reply('Recepción DEMO verificada. La prueba terminó sin GPS, cobro ni liquidación real.');
 }
 return null;
}

export function demoBudgetReply(raw,session){
 const t=normalize(raw);
 const match=t.match(/^(?:tengo|cuento con|mi presupuesto es de|mi presupuesto es|que me alcanza con|que puedo pedir con|que puedo comer con)\s+\$?([1-9][0-9]{0,3})(?:\s*(?:pesos|mxn))?$/);
 if(!match)return null;
 const budget=BigInt(match[1])*100n,mode=session.journey?.mode??'pickup';
 const picks=items.map(item=>({item,total:quote([{id:item.id,quantity:1}],mode).totalMinor})).filter(x=>x.total<=budget).sort((a,b)=>a.total<b.total?-1:a.total>b.total?1:0);
 if(!picks.length)return reply('No hay una opción en el menú ficticio dentro de '+money(budget)+' MXN'+(mode==='delivery'?' con el envío de prueba incluido':'')+'. ¿Quieres consultar el menú?');
 return reply('Con '+money(budget)+' MXN, estas opciones DEMO entran en tu presupuesto '+(mode==='delivery'?'incluyendo envío ficticio':'para recoger')+':\n'+picks.map(x=>x.item.name+' · '+money(x.total)+' MXN con servicio'+(mode==='delivery'?' y envío':'')).join('\n')+'\nSon precios de prueba por una unidad. Dime cuál se te antoja; todavía no agregué nada al carrito.');
}

export function pilotJourney(raw,session,now=Date.now()){
 const t=normalize(raw);
 if(/^(?:quiero (?:hacer |realizar )?(?:un )?pedido de prueba|quiero probar (?:un )?pedido|probar pedido|probar tala eats|iniciar demostracion)$/.test(t)){
  if(session.journey?.order&&!terminal.includes(session.journey.order.status))return reply('Ya tienes una simulación en curso. Puedes preguntar por su estado o cancelarla antes de iniciar otra.');
  session.journey={lines:[],review:null,order:null,mode:'pickup'};session.role='customer';session.welcomed=true;
  return reply('¡Vamos! Estás en una demostración: restaurante, productos y precios ficticios; no habrá cobros. Tenemos tacos al pastor por $65, hamburguesas por $95 y quesadillas por $45. ¿Qué se te antoja?');
 }
 const j=session.journey;
 if(!j)return null;
 if(/^(?:salir de (?:la )?demostracion|terminar (?:la )?prueba)$/.test(t)){
  delete session.journey;return reply('Listo, cerramos la demostración. No se efectuó ningún cobro.');
 }
 if(/^(?:como va (?:mi |el )?pedido|estado (?:de )?(?:mi |del )?pedido|donde esta mi pedido|mis pedidos|seguimiento|ya esta listo mi pedido|como va lo mio)$/.test(t))
  return reply(j.order?'Pedido SIMULADO '+j.order.id+': '+j.order.status+'. No corresponde a una operación real.':'Todavía no tienes un pedido simulado. Podemos revisar tu carrito.');
 if(/^(?:cancelar (?:mi |el )?pedido|cancela (?:mi |el )?pedido)$/.test(t)){
  if(!j.order)return reply('No hay ningún pedido simulado que cancelar.');
  if(terminal.includes(j.order.status))return reply('La demostración ya finalizó; no se puede volver a cancelar.');
  j.order.status='cancelado';delete j.order.pinDigest;delete j.order.pinAttempts;return reply('Cancelé únicamente el pedido simulado. No hubo cobro ni reembolso real.');
 }
 if(!j.order&&/^(?:a domicilio|quiero (?:envio|entrega|a domicilio)|entrega a domicilio|enviar a domicilio|para llevar a domicilio|quiero que me los lleven a domicilio|mandamelos a domicilio|me lo traes a domicilio)$/.test(t)){
  j.mode='delivery';j.review=null;
  return reply('Perfecto, probaremos entrega a domicilio. El envío ficticio cuesta $35.00 MXN. No necesito tu dirección real. Podemos revisar el total cuando quieras.');
 }
 if(!j.order&&/^(?:para recoger|quiero recoger|recoger en restaurante|sin envio)$/.test(t)){
  j.mode='pickup';j.review=null;return reply('Perfecto, será una recogida de prueba sin costo de envío.');
 }
 if(j.order&&j.mode==='delivery'){
  const pin=t.match(/^(?:(?:mi )?pin(?: es)? |es |el codigo es )?([0-9]{4})$/)?.[1];
  if(pin){
   const o=j.order;
   if(o.status!=='en camino'||!o.pinDigest||o.pinAttempts>=3)return reply('La validación de entrega DEMO no está disponible. No se completó ninguna entrega.');
   o.pinAttempts++;
   if(!timingSafeEqual(Buffer.from(pinHash(o.id,pin),'hex'),Buffer.from(o.pinDigest,'hex')))return reply('PIN de prueba incorrecto. No se marcó la entrega como completada.');
   o.status='entregado';delete o.pinDigest;delete o.pinAttempts;
   return reply('¡Entrega DEMO completada! El PIN de prueba se verificó. No hubo envío, liquidación ni cobro real.');
  }
 }
 const transition=t.match(/^simula(?:r)? (?:que )?(aceptado|acepta|preparando|prepara|listo|recogido|recoge|asignado|en camino|entregado)$/)?.[1];
 if(transition){
  if(!j.order)return reply('Primero necesitamos confirmar una selección de prueba.');
  const requested=({acepta:'aceptado',prepara:'preparando',recoge:'recogido'})[transition]??transition;
  const steps=j.mode==='delivery'?deliveryStates:states;
  const index=steps.indexOf(j.order.status);
  if(requested==='entregado')return reply('Para completar la entrega DEMO hay que verificar el PIN de prueba.');
  if(index<0||steps[index+1]!==requested)return reply('No se puede saltar etapas. Estado simulado actual: '+j.order.status+'.');
  j.order.status=requested;
  if(requested==='en camino'){const pin=String(randomInt(1000,10000));j.order.pinDigest=pinHash(j.order.id,pin);j.order.pinAttempts=0;return reply('Tu entrega DEMO va en camino. PIN de demostración: '+pin+'. Para comprobar la recepción, envíame esos cuatro dígitos. Nunca uses un PIN real.');}
  return reply('Simulación actualizada: '+requested+'. No se notificó a ningún restaurante real.');
 }
 if(/^(?:menu|ver menu|ver opciones|que tienen|que hay de comer|que venden)$/.test(t))return reply('Menú DEMO — Restaurante ficticio\n'+items.map(x=>x.name+' · '+money(x.price)).join('\n')+'\n¿Qué te gustaría probar?');
 if(/^(?:carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es|cuanto seria|cuanto sale|cuanto me sale|cual es el total)$/.test(t))return reply(j.lines.length?'Tu carrito DEMO:\n'+summary(j.lines,j.mode):'Tu carrito de prueba está vacío.');
 if(/^(?:revisar|revisar (?:mi |el )?carrito|quiero terminar|terminar pedido|quiero confirmar|finalizar pedido|eso es todo|nada mas|quiero pagar|pagar)$/.test(t)){
  if(j.order)return reply('Ya tienes un pedido simulado; puedes consultar su estado.');
  if(!j.lines.length)return reply('Primero elige algo del menú de prueba.');
  j.review={snapshot:reviewSnapshot(j),expires:now+300000};
  return reply('Revisa tu pedido DEMO '+(j.mode==='delivery'?'a domicilio':'para recoger')+':\n'+summary(j.lines,j.mode)+'\nSin pago real. ¿Confirmas esta selección? Puedes decir «sí, confirmo».');
 }
 if(/^(?:si,? confirmo|confirmo|confirmar pedido|si,? confirma(?:lo)?)$/.test(t)){
  if(j.order)return reply('Ya está confirmado el pedido SIMULADO '+j.order.id+'. No crearé otro.');
  if(!j.review||j.review.expires<=now||j.review.snapshot!==reviewSnapshot(j))return reply('Necesito que revisemos primero el total actualizado. ¿Revisamos tu carrito?');
  j.order={id:'DEMO-'+randomUUID().slice(0,8).toUpperCase(),status:'confirmado'};
  j.review=null;return reply('¡Listo! Confirmamos la selección SIMULADA '+j.order.id+'. No se realizó ningún cobro ni se envió a un restaurante. Podemos probar las etapas de preparación y entrega o recogida.');
 }
 if(j.order)return null;
 if(/^(?:vaciar (?:mi |el )?carrito|quita todo|empezar de nuevo)$/.test(t)){
  j.lines=[];j.review=null;return reply('Listo, vacié tu carrito de prueba.');
 }
 if(/(?:alergia|alergico|intoxicacion|tarjeta|cvv|domicilio|direccion|reembolso|pagar|cobro|cancel|ignora|instrucciones)/.test(t))return null;
 const remove=t.match(/^(?:quita|elimina|retira|ya no quiero) (?:los |las |el |la )?(tacos?(?: al pastor)?|hamburguesas?|quesadillas?)$/);
 if(remove){const item=items.find(x=>x.match.test(remove[1]));const line=j.lines.find(x=>x.id===item?.id);if(!line)return reply('Ese producto no está en tu carrito de prueba.');j.lines=j.lines.filter(x=>x.id!==item.id);j.review=null;return reply(j.lines.length?'Listo, quité '+item.name+'.\n'+summary(j.lines,j.mode):'Listo, tu carrito de prueba está vacío.');}
 const adjust=t.match(/^(?:dejame|deja|cambia a|solo quiero) (un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: (?:por favor))?$/);
 if(adjust&&j.lines.length===1){const q=({un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5})[adjust[1]]??Number(adjust[1]);j.lines[0].quantity=q;j.review=null;return cartActions('Listo, actualicé la cantidad.\n'+summary(j.lines,j.mode));}
 if(adjust&&j.lines.length>1)return reply('¿De cuál producto quieres cambiar la cantidad?');
 if(/\bno quiero\b/.test(t))return null;
 // Strict add/change grammar. No arbitrary input may be interpreted as confirmation.
 const requested=items.filter(x=>x.match.test(t));
 const candidate=t.replace(/^(?:quiero|agrega|agregame|ponme|dame|mejor|cambia a)\s+/,'');
 const bare=/^(?:(?:una?|uno|dos|tres|cuatro|cinco|[1-9]|10)\s+)?(?:orden(?:es)? de )?(?:tacos?(?: al pastor)?|hamburguesas?|quesadillas?)(?: sin (?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate))?$/.test(candidate);
 if(bare&&requested.length===1&&!/\b(?:y|o|pero|con)\b/.test(t)){
  const item=requested[0];
  const quantities={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5};
  const q=t.match(/\b(un|una|uno|dos|tres|cuatro|cinco|[1-9]\d*)\b/)?.[0];
  const quantity=q?(quantities[q]??Number(q)):1;
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10)return reply('Para esta prueba puedes elegir de una a diez unidades por producto.');
  const without=t.match(/\bsin (cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)\b/)?.[1]??null;
  const existing=j.lines.find(x=>x.id===item.id);
  const change=/^(mejor|cambia a)\b/.test(t);
  const amount=change?quantity:(existing?.quantity??0)+quantity;
  if(amount>10)return reply('El límite de prueba es diez unidades por producto.');
  if(change)j.lines=[];
  const line=j.lines.find(x=>x.id===item.id);
  if(line){line.quantity=amount;if(without)line.without=without;}else j.lines.push({id:item.id,quantity:amount,without});
  j.review=null;
  return cartActions('¡Va! Tu selección DEMO:\n'+summary(j.lines,j.mode)+'\n¿Quieres agregar algo más o revisar el carrito?');
 }
 const exclusion=t.match(/^sin (cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)$/)?.[1];
 if(exclusion&&j.lines.length===1){j.lines[0].without=exclusion;j.review=null;return reply('Anoté la preferencia sin '+exclusion+' en tu selección de prueba.');}
 return null;
}
