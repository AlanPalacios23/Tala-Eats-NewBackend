/** M14 LAB1: quote only, never reserve, dispatch, or issue payment. */
import {createHash,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {Reply} from './replies.ts';
import {quoteOrder} from '../orders/pricing.ts';
export type DeliveryPoint={latitude:number,longitude:number};
export function parseDeliveryPoint(raw:unknown):DeliveryPoint{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M14_POINT_INVALID');
 const r=raw as Record<string,unknown>;
 if(typeof r.latitude!=='number'||typeof r.longitude!=='number'||!Number.isFinite(r.latitude)||!Number.isFinite(r.longitude)||Math.abs(r.latitude)>90||Math.abs(r.longitude)>180)throw Error('M14_POINT_INVALID');
 return {latitude:r.latitude,longitude:r.longitude};
}
export type DeliveryRoute={distanceMeters:number,source:'synthetic_lab'};
export type DeliveryPort={route(input:{storeId:string,branchId:string,destination:DeliveryPoint}):Promise<DeliveryRoute|null>,tariff:{version:string,baseMinor:number,perKmMinor:number,maxMeters:number}};
export function deliveryFeeLab(route:DeliveryRoute,tariff:DeliveryPort['tariff']){
 if(route.source!=='synthetic_lab'||!Number.isSafeInteger(route.distanceMeters)||route.distanceMeters<1||
 !/^[a-zA-Z0-9_.-]{1,40}$/.test(tariff.version)||!Number.isSafeInteger(tariff.maxMeters)||tariff.maxMeters<1||tariff.maxMeters>50000||
 !Number.isSafeInteger(tariff.baseMinor)||tariff.baseMinor<1||tariff.baseMinor>100000||
 !Number.isSafeInteger(tariff.perKmMinor)||tariff.perKmMinor<0||tariff.perKmMinor>100000||route.distanceMeters>tariff.maxMeters)throw Error('M14_QUOTE_UNAVAILABLE');
 return BigInt(tariff.baseMinor)+(BigInt(route.distanceMeters)*BigInt(tariff.perKmMinor)+999n)/1000n;
}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const money=(s:string)=>{const n=BigInt(s);return '$'+n/100n+'.'+(n%100n).toString().padStart(2,'0');};
type Quote={codeHash:string,feeMinor:string,totalMinor:string,itemsMinor:string,serviceMinor:string,distanceMeters:number,tariffVersion:string};
const reply=(body:string):Reply=>({type:'text',body});
export async function handleDeliveryQuote(c:PoolClient,input:{
 sender:string,command:'request'|'location'|'confirm'|'clear',cartDigest:string,storeId:string,branchId:string,
 lines:{unitMinor:bigint,quantity:number}[],port:DeliveryPort,point?:DeliveryPoint,code?:string,messageTimestamp:string
}):Promise<Reply>{
 const {sender,cartDigest,port}=input;
 if(input.command==='clear'){
  await c.query('DELETE FROM tala_whatsapp_v2.delivery_drafts WHERE sender_hash=$1',[sender]);return reply('Eliminé la cotización de entrega de prueba. El carrito sigue disponible para recoger.');
 }
 if(input.command==='request'){
  await c.query("INSERT INTO tala_whatsapp_v2.delivery_drafts(sender_hash,cart_digest,expires_at) VALUES($1,$2,clock_timestamp()+interval '5 minutes') ON CONFLICT(sender_hash) DO UPDATE SET cart_digest=excluded.cart_digest,requested_at=clock_timestamp(),expires_at=excluded.expires_at,quote=NULL,confirmed_at=NULL",[sender,cartDigest]);
  return {type:'location_request',body:'Comparte una ubicación fija para estimar el envío de prueba en Tala. Solo se usará para esta cotización; no envíes una ubicación en tiempo real. Caduca en cinco minutos.'};
 }
 const r=await c.query<{cart_digest:string,quote:Quote|null,confirmed_at:Date|null,requested_second:string}>("SELECT cart_digest,quote,confirmed_at,floor(extract(epoch from requested_at))::bigint::text AS requested_second FROM tala_whatsapp_v2.delivery_drafts WHERE sender_hash=$1 AND expires_at>clock_timestamp()",[sender]);
 const row=r.rows[0];
 if(!row||row.cart_digest!==cartDigest)return reply('La solicitud caducó o cambió el carrito. Escribe entrega a domicilio para volver a cotizar.');
 if(input.command==='confirm'){
  if(!row.quote||row.confirmed_at||row.quote.tariffVersion!==port.tariff.version||row.quote.codeHash!==hash(sender+'|'+input.code))return reply('La confirmación de entrega no es válida o ya fue utilizada.');
  // Confirmation is only an acknowledgement of the estimate, not route revalidation.
  const done=await c.query("UPDATE tala_whatsapp_v2.delivery_drafts SET confirmed_at=clock_timestamp() WHERE sender_hash=$1 AND cart_digest=$2 AND expires_at>clock_timestamp() AND confirmed_at IS NULL",[sender,cartDigest]);
  return done.rowCount===1?reply('Confirmaste el estimado de entrega de prueba por '+money(row.quote.totalMinor)+' MXN. No se creó un pedido, no se asignó repartidor ni se realizó un cobro.'):reply('La cotización caducó.');
 }
 if(row.quote)return reply('Ya existe una cotización. Escribe entrega a domicilio para generar otra.');
 if(!input.point||BigInt(input.messageTimestamp)<BigInt(row.requested_second))return reply('Comparte una ubicación nueva para esta solicitud.');
 // Consume the location request even if route is unavailable; no coordinate copy in quote table.
 await c.query('DELETE FROM tala_whatsapp_v2.delivery_drafts WHERE sender_hash=$1',[sender]);
 const route=await port.route({storeId:input.storeId,branchId:input.branchId,destination:parseDeliveryPoint(input.point)});
 if(!route)return reply('No puedo verificar una ruta de prueba dentro de cobertura. No calculé un costo de envío.');
 let fee:bigint;
 try{fee=deliveryFeeLab(route,port.tariff);}catch{return reply('La ruta queda fuera de la tarifa de prueba. No calculé un costo de envío.');}
 const q=quoteOrder({lines:input.lines,fulfillment:'delivery',deliveryFeeMinor:fee,driverBaseMinor:fee,tipMinor:0n});
 const code=randomBytes(12).toString('hex');
 const quote:Quote={codeHash:hash(sender+'|'+code),feeMinor:fee.toString(),totalMinor:q.totalMinor.toString(),itemsMinor:q.itemsMinor.toString(),serviceMinor:q.serviceFeeMinor.toString(),distanceMeters:route.distanceMeters,tariffVersion:port.tariff.version};
 await c.query("INSERT INTO tala_whatsapp_v2.delivery_drafts(sender_hash,cart_digest,expires_at,quote) VALUES($1,$2,clock_timestamp()+interval '5 minutes',$3::jsonb)",[sender,cartDigest,JSON.stringify(quote)]);
 return reply('Cotización simulada de entrega (ruta de laboratorio): '+(route.distanceMeters/1000).toFixed(2)+' km.\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceMinor)+'\nEnvío: '+money(quote.feeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nPara confirmar solo el estimado: confirmar entrega '+code+'. Caduca en 5 minutos. Sin reserva, pago ni ETA real.');
}
