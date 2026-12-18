// P5.2: deterministic presentation from verified discovery results, not free-text AI rewriting.
const money=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
export const choiceHint=quantity=>'Dime «agrega '+quantity+' opción 1» o «Quiero '+quantity+' órdenes de la 1» (cambia cantidad y opción).';
export const catalogChoiceMessage=quantity=>'¡Mira estas opciones del catálogo! '+(quantity>1?'Busqué '+quantity+' unidades. ':'')+choiceHint(quantity)+' Los precios se verifican nuevamente al elegir. No agregué productos.';
export function foodDiscoveryMessage(visual,original,intent,mode){
 const count=Array.isArray(visual.menuCards)?visual.menuCards.length:0;
 // Do not advertise results if presentation failed. The authoritative error is preserved.
 if(visual!==original&&!count)return visual.text;
 const scope=intent.p3Economic?'Comparé opciones de tacos, hamburguesas, pizza y quesadillas del catálogo consultado; no es una búsqueda de todo el mercado.':'';
 const intro=count?(count===1?'Encontré una opción vigente.':'Encontré '+count+' opciones vigentes.'):original.text;
 const estimate=(intent.budgetMinor!==null?'Presupuesto: '+money(intent.budgetMinor)+' MXN. ':'')+'Filtro estimado para '+intent.quantity+' unidad(es), con servicio, sin incluir otros productos del carrito'+(mode==='delivery'?' ni envío o propina; el total a domicilio se verifica al cotizar.':'. El total se verifica al revisar el carrito.');
 return [scope,intro,estimate,choiceHint(intent.quantity)+' Los precios se verifican nuevamente al elegir. No agregué productos.'].filter(Boolean).join('\n');
}
export function tableDiscoveryMessage({count,quantity,budgetMinor,hasNext,canSelect}){
 const intro=count?(count===1?'Encontré una opción del menú de prueba.':'Encontré '+count+' opciones del menú de prueba.')+(quantity>1?' Calculé una unidad por comensal.':'')+(budgetMinor!==null?' Presupuesto: '+money(budgetMinor)+' MXN.':''):'No encontré una opción individual que cumpla esos criterios en esta página.';
 return intro+'\n'+(count?(canSelect?'Elige un producto desde su ficha. ':'')+'Los precios se revalidarán al elegir. ':'')+'No se agregó nada al carrito.'+(hasNext?'\nPuedes pedir «más opciones».':'');
}
export function nativePickupGuidance(answer,text,guidance=''){
 // Only visual search cards own their selection instructions. Receipts and confirmations
 // retain their existing text and payment guidance exactly.
 if(Array.isArray(answer.menuCards)&&answer.menuCards.length)return text+guidance;
 return text+guidance+'\n\nPuedes elegir por número, pedir una cantidad o escribir «Mi carrito». No hay reserva ni pago.';
}
