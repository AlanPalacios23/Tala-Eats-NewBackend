/** Grounded public guidance. No account access, refund, assignment or human handoff is claimed. */
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
export type ServiceTopic='merchant_fee'|'merchant_setup'|'driver_setup'|'driver_earnings'|'customer_fee'|'payment_methods'|'late_order'|'wrong_order'|'refund'|'human_help'|'food_safety'|'frustration';
const normalize=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/^[¿¡]/,'');
export function serviceTopic(m:InboundText,space:'customer'|'merchant'|'driver'|null=null):ServiceTopic|null{
 if(m.kind||m.text.length>300)return null;
 const t=normalize(m.text);
 if(/\b(?:alergia|alergico|alergica|anafilaxia|intoxicacion|me intoxique|comida en mal estado)\b/.test(t))return 'food_safety';
 if(/\b(?:reembolso|devolucion|devuelv[ae]n? mi dinero|cobro duplicado|me cobraron dos veces)\b/.test(t))return 'refund';
 if(/\b(?:pedido|comida|orden)\b.*\b(?:no llega|no ha llegado|no llego|tarda|retrasado|retrasada|demora|lleva mucho)\b/.test(t)||/\b(?:no me ha llegado|no me llego|no me llega)\b.*\b(?:pedido|comida|orden)\b/.test(t))return 'late_order';
 if(/\b(?:pedido|comida|orden)\b.*\b(?:equivocad[oa]|incomplet[oa]|incorrect[oa]|faltan|falto|fria|frio)\b/.test(t)||/\b(?:me falt[ao]|me mandaron mal)\b.*\b(?:producto|platillo|pedido|comida)\b/.test(t))return 'wrong_order';
 if(/\b(?:hablar|comunicarme|contactar)\b.*\b(?:persona|humano|agente|asesor|soporte)\b/.test(t)||/^(?:quiero un humano|atencion humana|soporte humano)[.!? ]*$/.test(t))return 'human_help';
 if(/\b(?:comision|comisiones|porcentaje|cuanto (?:me )?cobran)\b/.test(t)&&(space==='merchant'||/\b(?:restaurante|negocio|afiliado|vender|ventas)\b/.test(t)))return 'merchant_fee';
 if(/\b(?:requisitos|como|que necesito)\b/.test(t)&&/\b(?:afiliar|afiliarme|afiliacion|registrar|registrarme|dar de alta)\b/.test(t)&&(space==='merchant'||/\b(?:restaurante|negocio)\b/.test(t)))return 'merchant_setup';
 if(/\b(?:requisitos|como|que necesito)\b/.test(t)&&/\b(?:repartidor|repartir|entregas|registrarme)\b/.test(t)&&(space==='driver'||/\b(?:repartidor|repartir)\b/.test(t)))return 'driver_setup';
 if(/\b(?:cuanto|ganancias|ganar|ganaria|ganare|pagan|ingresos|liquidaciones)\b/.test(t)&&(space==='driver'||/\b(?:repartidor|repartir|por entrega)\b/.test(t)))return 'driver_earnings';
 if(/\b(?:tarifa de servicio|comision del cliente|cuanto cobran por usar|cargo de servicio)\b/.test(t))return 'customer_fee';
 if(/\b(?:formas de pago|metodos de pago|como pago|aceptan efectivo|aceptan tarjeta|pagar en efectivo|pagar con tarjeta)\b/.test(t))return 'payment_methods';
 if(/\b(?:no me entiendes|no entiendes|no me ayudas|pesimo servicio|muy mal servicio|no funciona el bot)\b/.test(t))return 'frustration';
 return null;
}
export function serviceReply(topic:ServiceTopic):Reply{
 const text=(body:string):Reply=>({type:'text',body});
 switch(topic){
 case 'merchant_fee':return text('Te explico: la comisión prevista para restaurantes afiliados es del 17% sobre los productos vendidos. Por ejemplo, en una venta de $100, la comisión base sería $17. La liquidación definitiva depende de las condiciones y conciliación aplicables. En esta prueba no hay ventas reales.');
 case 'merchant_setup':return {type:'buttons',body:'¡Qué gusto que quieras sumar tu negocio! La afiliación definitiva requerirá verificar al responsable, el negocio y su cuenta de cobro. Por ahora solo puedo registrar tu interés de prueba, sin documentos ni datos bancarios.',buttons:[{id:'food.nav_register_merchant',title:'Conocer registro'}]};
 case 'driver_setup':return {type:'buttons',body:'¡Claro! Para repartir con TALA EATS tendremos que verificar tu identidad, vehículo y cuenta de cobro. Todavía no estamos dando de alta repartidores reales, pero puedes conocer el registro de prueba.',buttons:[{id:'food.nav_register_driver',title:'Conocer registro'}]};
 case 'driver_earnings':return text('Las ganancias dependerán de las entregas que aceptes y de la tarifa cotizada para cada una. La política prevista conserva las propinas completas para el repartidor. No puedo prometer una cantidad fija ni mostrar un saldo sin una cuenta verificada. Aún no hay entregas reales.');
 case 'customer_fee':return text('La tarifa de servicio prevista es del 7% del valor de los productos, con un máximo de $25 MXN por pedido. La entrega y los extras se cotizan aparte cuando correspondan. En esta prueba no se realizan cobros.');
 case 'payment_methods':return text('Para el lanzamiento tenemos previsto aceptar tarjetas de crédito y débito mediante Stripe. No aceptaremos efectivo inicialmente. Por ahora los cobros reales están desactivados; no envíes datos de tu tarjeta por WhatsApp.');
 case 'late_order':return text('Entiendo que esperar tu comida puede ser frustrante. En este número de prueba no puedo consultar entregas reales ni confirmar dónde está un repartidor. No quiero darte una hora inventada. ¿Tu duda es sobre cómo funcionará el seguimiento o una prueba del asistente?');
 case 'wrong_order':return text('Qué pena que tu pedido no haya salido como esperabas. En esta prueba no tengo acceso a pedidos reales ni puedo autorizar una compensación. Puedo explicarte cómo debería reportarse el problema; no envíes datos personales ni comprobantes aquí.');
 case 'refund':return text('Entiendo que quieras aclarar ese cobro. Este número es de prueba y no realiza pagos ni reembolsos reales. No puedo confirmar un movimiento bancario desde aquí. Si hay un cargo real que no reconoces, revisa tu cuenta y contacta a tu banco o al comercio correspondiente. No compartas datos de tarjeta.');
 case 'human_help':return text('Entiendo que prefieras hablar con una persona. Soy el asistente virtual de prueba y aún no tengo un canal humano conectado. No puedo transferirte ni prometer que alguien te responderá. Puedo orientarte mientras tanto.');
 case 'food_safety':return text('Gracias por avisarme. No puedo garantizar ingredientes ni ausencia de contaminación cruzada. Si tienes una alergia, confirma directamente con el restaurante antes de consumir. Si tienes síntomas graves, como dificultad para respirar, busca atención médica de emergencia. Este asistente no verifica pedidos reales.');
 case 'frustration':return text('Perdón, no te entendí bien. Quiero ayudarte sin hacerte repetir todo. ¿Qué necesitas resolver ahora: buscar comida, revisar tu carrito o consultar otra cosa?');
 }
}
