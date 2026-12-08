// Synthetic acceptance journey. No database, payment, inventory or dispatch writes.
// Canonical price policy is shared with Core v2; no duplicate commercial calculator.
import {quoteOrder} from '../orders/pricing.ts';
import {randomUUID} from 'node:crypto';
const items=Object.freeze([
 Object.freeze({id:'tacos',name:'Tacos al pastor',price:6500n,match:/\b(tacos?|pastor)\b/}),
 Object.freeze({id:'burger',name:'Hamburguesa',price:9500n,match:/\bhamburguesas?\b/}),
 Object.freeze({id:'quesadilla',name:'Quesadilla',price:4500n,match:/\bquesadillas?\b/})
]);
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'');
const money=n=>'$'+(n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');
const reply=text=>({text});
const get=id=>items.find(x=>x.id===id);
const quote=lines=>quoteOrder({lines:lines.map(l=>({unitMinor:get(l.id).price,quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
const summary=lines=>{
 const q=quote(lines);
 return lines.map(l=>l.quantity+' × '+get(l.id).name+(l.without?' sin '+l.without:'')+' — '+money(get(l.id).price*BigInt(l.quantity))).join('\n')+'\nProductos: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+'\nTotal: '+money(q.totalMinor)+' MXN';
};
const states=['confirmado','aceptado','preparando','listo','recogido'];
export function pilotJourney(raw,session,now=Date.now()){
 const t=normalize(raw);
 if(/^(?:quiero (?:hacer |realizar )?(?:un )?pedido de prueba|quiero probar (?:un )?pedido|probar pedido|probar tala eats|iniciar demostracion)$/.test(t)){
  if(session.journey?.order&&!['recogido','cancelado'].includes(session.journey.order.status))return reply('Ya tienes una simulación en curso. Puedes preguntar por su estado o cancelarla antes de iniciar otra.');
  session.journey={lines:[],review:null,order:null};session.role='customer';session.welcomed=true;
  return reply('¡Vamos! Estás en una demostración: restaurante, productos y precios ficticios; no habrá cobros. Tenemos tacos al pastor por $65, hamburguesas por $95 y quesadillas por $45. ¿Qué se te antoja?');
 }
 const j=session.journey;
 if(!j)return null;
 if(/^(?:salir de (?:la )?demostracion|terminar (?:la )?prueba)$/.test(t)){
  delete session.journey;return reply('Listo, cerramos la demostración. No se efectuó ningún cobro.');
 }
 if(/^(?:como va (?:mi |el )?pedido|estado (?:de )?(?:mi |del )?pedido|donde esta mi pedido|mis pedidos|seguimiento)$/.test(t))
  return reply(j.order?'Pedido SIMULADO '+j.order.id+': '+j.order.status+'. No corresponde a una operación real.':'Todavía no tienes un pedido simulado. Podemos revisar tu carrito.');
 if(/^(?:cancelar (?:mi |el )?pedido|cancela (?:mi |el )?pedido)$/.test(t)){
  if(!j.order)return reply('No hay ningún pedido simulado que cancelar.');
  if(j.order.status==='recogido')return reply('La demostración ya finalizó; no puedo cancelar una recogida completada.');
  j.order.status='cancelado';return reply('Cancelé únicamente el pedido simulado. No hubo cobro ni reembolso real.');
 }
 const transition=t.match(/^simula(?:r)? (?:que )?(aceptado|acepta|preparando|prepara|listo|recogido|recoge)$/)?.[1];
 if(transition){
  if(!j.order)return reply('Primero necesitamos confirmar una selección de prueba.');
  const requested=({acepta:'aceptado',prepara:'preparando',recoge:'recogido'})[transition]??transition;
  const index=states.indexOf(j.order.status);
  if(index<0||states[index+1]!==requested)return reply('No se puede saltar etapas. Estado simulado actual: '+j.order.status+'.');
  j.order.status=requested;return reply('Simulación actualizada: '+requested+'. No se notificó a ningún restaurante real.');
 }
 if(/^(?:menu|ver menu|ver opciones|que tienen|que hay de comer)$/.test(t))return reply('Menú DEMO — Restaurante ficticio\n'+items.map(x=>x.name+' · '+money(x.price)).join('\n')+'\n¿Qué te gustaría probar?');
 if(/^(?:carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es)$/.test(t))return reply(j.lines.length?'Tu carrito DEMO:\n'+summary(j.lines):'Tu carrito de prueba está vacío.');
 if(/^(?:revisar|revisar (?:mi |el )?carrito|quiero terminar|terminar pedido|quiero confirmar|finalizar pedido)$/.test(t)){
  if(j.order)return reply('Ya tienes un pedido simulado; puedes consultar su estado.');
  if(!j.lines.length)return reply('Primero elige algo del menú de prueba.');
  j.review={snapshot:JSON.stringify(j.lines),expires:now+300000};
  return reply('Revisa tu pedido DEMO para recoger:\n'+summary(j.lines)+'\nSin pago real. ¿Confirmas esta selección? Puedes decir «sí, confirmo».');
 }
 if(/^(?:si,? confirmo|confirmo|confirmar pedido|si,? confirma(?:lo)?)$/.test(t)){
  if(j.order)return reply('Ya está confirmado el pedido SIMULADO '+j.order.id+'. No crearé otro.');
  if(!j.review||j.review.expires<=now||j.review.snapshot!==JSON.stringify(j.lines))return reply('Necesito que revisemos primero el total actualizado. ¿Revisamos tu carrito?');
  j.order={id:'DEMO-'+randomUUID().slice(0,8).toUpperCase(),status:'confirmado'};
  j.review=null;return reply('¡Listo! Confirmamos la selección SIMULADA '+j.order.id+'. No se realizó ningún cobro ni se envió a un restaurante. Podemos probar las etapas de preparación y recogida.');
 }
 if(j.order)return null;
 if(/^(?:vaciar (?:mi |el )?carrito|quita todo|empezar de nuevo)$/.test(t)){
  j.lines=[];j.review=null;return reply('Listo, vacié tu carrito de prueba.');
 }
 if(/(?:alergia|alergico|intoxicacion|tarjeta|cvv|domicilio|direccion|reembolso|pagar|cobro|cancel|no quiero|ignora|instrucciones)/.test(t))return null;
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
  return reply('¡Va! Tu selección DEMO:\n'+summary(j.lines)+'\n¿Quieres agregar algo más o revisar el carrito?');
 }
 const exclusion=t.match(/^sin (cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)$/)?.[1];
 if(exclusion&&j.lines.length===1){j.lines[0].without=exclusion;j.review=null;return reply('Anoté la preferencia sin '+exclusion+' en tu selección de prueba.');}
 return null;
}
