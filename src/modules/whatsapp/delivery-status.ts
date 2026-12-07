/** Render only trusted order status. No driver coordinates, PIN or payment claims. */
import {transitionOrder,type OrderStatus,type TransitionInput} from '../orders/order-machine.ts';
const labels:Record<OrderStatus,string>={awaiting_payment:'Pendiente de verificación de pago',received:'Pedido recibido',confirmed:'Restaurante confirmó el pedido',preparing:'Preparando tu comida',ready:'Pedido listo',assigned:'Repartidor asignado',picked_up:'Pedido recogido',on_the_way:'Pedido en camino',delivered:'Pedido entregado',cancelled:'Pedido cancelado'};
export function deliveryStatusText(status:string){
 if(!Object.hasOwn(labels,status))throw Error('M14_STATUS_INVALID');
 return labels[status as OrderStatus];
}
/** Digital delivery policy preview for trusted synthetic fixtures only. M1 owns transitions.
 * Does not write orders, generate PINs, authenticate couriers or send notifications. */
export function previewDigitalDeliveryTransitionLab(input:Omit<TransitionInput,'paymentMethod'|'fulfillment'>){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M14_LAB_ONLY');
 if(input.paymentVerified!==true)throw Error('M14_VERIFIED_PAYMENT_REQUIRED');
 return {status:transitionOrder({...input,paymentMethod:'stripe',fulfillment:'delivery'}),executable:false as const};
}
