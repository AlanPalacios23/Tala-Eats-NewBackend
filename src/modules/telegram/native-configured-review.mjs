// Explicit review and optional authorized hosted TEST handoff; never confirms payment.
import {randomUUID,randomBytes} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const money=x=>{const n=BigInt(x);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
export function configuredReviewIntent(raw){
 if(typeof raw!=='string'||raw.length>100)return null;
 const t=normalizeCustomerText(raw);
 if(t==='mi comprobante de mesa')return {kind:'receipt'};
 const receipt=t.match(/^mi comprobante de mesa ([a-f0-9]{8})$/);
 if(receipt)return {kind:'receipt',reference:receipt[1]};
 if(t==='recuperar mi carrito')return {kind:'restore'};
 if(t==='mi pedido de mesa')return {kind:'status'};
 if(t==='recuperar enlace de pago')return {kind:'recoverCheckout'};
 const refund=t.match(/^confirmar reembolso ([a-f0-9]{8})$/);
 if(refund)return {kind:'refund',code:refund[1]};

 if(/^(?:revisar mi seleccion|revisar mi personalizacion)$/.test(t))return {kind:'preview',mode:'individual'};
 if(/^(?:revisar la mesa|revisar seleccion grupal)$/.test(t))return {kind:'preview',mode:'group'};
 if(t==='ver revision de mesa')return {kind:'read'};
 const pay=t.match(/^pagar prueba ([a-f0-9]{8})$/);
 if(pay)return {kind:'checkout',code:pay[1]};
 const m=t.match(/^(confirmar|aprobar) revision ([a-f0-9]{8})$/);
 return m?{kind:m[1]==='confirmar'?'freeze':'approve',code:m[2]}:null;
}
export function cleanConfiguredReviewState(v){
 if(!v||!uuid.test(v.visitId??'')||!uuid.test(v.operationId??'')||!hex.test(v.digest??'')||!/^[a-f0-9]{8}$/.test(v.code??'')||!Number.isSafeInteger(v.expires)||!['individual','group'].includes(v.mode)||!['freeze','approve','checkout'].includes(v.kind))return null;
 return {visitId:v.visitId,operationId:v.operationId,digest:v.digest,code:v.code,expires:v.expires,mode:v.mode,kind:v.kind,...(v.plain===true?{plain:true}:{})};
}
export function cleanTableRefund(v){
 if(!v||!uuid.test(v.visitId??'')||!uuid.test(v.orderId??'')||!/^[a-f0-9]{8}$/.test(v.code??'')||!Number.isSafeInteger(v.expires))return null;
 return {visitId:v.visitId,orderId:v.orderId,code:v.code,expires:v.expires};
}
function describe(q){
 if(!q||!Array.isArray(q.lines)||q.lines.length<1||q.lines.length>500)throw Error('DINE_IN_CUSTOM_REVIEW_INVALID');
 const lines=q.lines.map(l=>l.quantity+' × '+l.name+(l.labels?.length?' ('+l.labels.join(', ')+')':'')+' · '+money(BigInt(l.unitMinor)*BigInt(l.quantity))).join('\n');
 // The trusted host delivers long text in full before the approval keyboard.
 return lines+'\nProductos: '+money(q.itemsMinor)+' MXN\nServicio: '+money(q.serviceFeeMinor)+' MXN\nTotal: '+money(q.totalMinor)+' MXN';
}
export async function nativeConfiguredReviewReply(raw,session,port,now=Date.now()){
 const action=configuredReviewIntent(raw);
 if(!action)return null;
 if(typeof port.previewReview!=='function')return {text:'La revisión de personalizaciones no está habilitada en este entorno.'};
 const visitId=port.visit.sessionId;
 const keyboard=label=>({keyboard:[[{text:label}],[{text:'Ver revision de mesa'}]],resize_keyboard:true,one_time_keyboard:true});
 if(action.kind==='recoverCheckout'){
  if(typeof port.recoverCheckout!=='function')return {text:'La recuperación del enlace no está disponible.'};
  try{
   await port.assertVisit();const result=await port.recoverCheckout();const url=new URL(result.url);
   if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.port||url.username||url.password||!url.pathname.startsWith('/c/pay/cs_test_')||result.paymentConfirmed!==false||result.testOnly!==true)throw Error('CHECKOUT_TEST_LINK_INVALID');
   return {text:'Recuperé el enlace de tu misma compra Stripe TEST. El pago todavía requiere verificación. No utilices una tarjeta real.\n'+url.href,protect_content:true,link_preview_options:{is_disabled:true},reply_markup:keyboard('Mi pedido de mesa')};
  }catch{return {text:'No hay un enlace abierto que pueda recuperar con seguridad. Consulta Mi pedido de mesa; no inicies otra compra mientras el pago siga pendiente.',reply_markup:keyboard('Mi pedido de mesa')};}
 }
 if(action.kind==='restore'){
  if(typeof port.restore!=='function')return {text:'La recuperación del carrito no está disponible.'};
  try{
   const restored=await port.restore();
   return {text:restored?'Tu selección está disponible en Mi carrito.':'No encontré una selección vencida para recuperar. Revisa Mi carrito.',reply_markup:keyboard('Mi carrito')};
  }catch{return {text:'No pude recuperar la selección. Tu carrito actual se conservó.',reply_markup:keyboard('Mi carrito')};}
 }
 if(action.kind==='status'||action.kind==='refund'){
  if(typeof port.order!=='function')return {text:'La consulta de pagos no está habilitada.'};
  await port.assertVisit();
  if(action.kind==='refund'){
   const pending=cleanTableRefund(session.nativeTableRefund);
   if(!pending||pending.visitId!==visitId||pending.code!==action.code||pending.expires<=now)return {text:'Vuelve a consultar Mi pedido de mesa para confirmar.'};
   try{
    await port.order(pending.orderId);
    delete session.nativeTableRefund;
    return {text:'Reembolso total solicitado. Esperamos la confirmación de Stripe TEST.',reply_markup:keyboard('Mi pedido de mesa')};
   }catch{return {text:'No pude confirmar la solicitud. Consulta Mi pedido de mesa para ver el estado.',reply_markup:keyboard('Mi pedido de mesa')};}
  }
  delete session.nativeTableRefund;
  const row=await port.order();
  if(!row)return {text:'No tienes pedidos como pagador en esta visita.'};
  if(row.refund==='reviewed')return {text:'El reembolso fue rechazado y el restaurante reanudó el pedido. Consulta su estado en Mi pedido de mesa.',reply_markup:keyboard('Mi pedido de mesa')};
  if(row.refund)return {text:row.refund==='failed'?'Stripe TEST rechazó el reembolso. El pedido necesita revisión del personal.':'Reembolso total en proceso. La preparación está bloqueada.',reply_markup:keyboard('Mi pedido de mesa')};
  const statuses={awaiting_payment:'En espera de pago',received:'Pago confirmado, recibido por cocina',confirmed:'Confirmado por cocina',preparing:'En preparación',ready:'Listo para servir',delivered:'Servido',cancelled:'Cancelado'};
  const text='Pedido '+row.id.slice(0,8)+' · '+money(row.total_minor)+' MXN\n'+(statuses[row.status]??'En revisión')+(row.payment_status==='refunded'?' · Reembolso confirmado':'');
  if(row.status!=='received'||row.payment_status!=='paid'){
   const buttons=[[{text:'Mi pedido de mesa'}]];
   if(row.status==='awaiting_payment'&&typeof port.recoverCheckout==='function')buttons.push([{text:'Recuperar enlace de pago'}]);
   if(['paid','refunded'].includes(row.payment_status))buttons.push([{text:'Mi comprobante de mesa'}]);
   if(row.status==='cancelled'&&row.payment_status==='failed')buttons.push([{text:'Recuperar mi carrito'}]);
   return {text,reply_markup:{keyboard:buttons,resize_keyboard:true,one_time_keyboard:true}};
  }
  const code=randomBytes(4).toString('hex');
  session.nativeTableRefund={visitId,orderId:row.id,code,expires:now+120000};
  return {text:text+'\nAntes de que cocina confirme puedes cancelar el pedido completo y solicitar el reembolso total.',reply_markup:{keyboard:[[{text:'Mi pedido de mesa'}],[{text:'Confirmar reembolso '+code}]],resize_keyboard:true,one_time_keyboard:true}};
 }
 if(action.kind==='checkout'){
  const pending=cleanConfiguredReviewState(session.nativeConfiguredReview);
  if(typeof port.checkoutReview!=='function'||!pending||pending.kind!=='checkout'||pending.visitId!==visitId||pending.code!==action.code||pending.expires<=now)return {text:'La confirmación de compra de prueba ya no está vigente. Consulta tu revisión.'};
  try{
   await port.assertVisit();
   const result=await port.checkoutReview({reviewId:pending.operationId,expectedDraftDigest:pending.digest,...(pending.plain?{plain:true}:{}),confirmed:true});
   const url=new URL(result.url);
   if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.port||url.username||url.password||!url.pathname.startsWith('/c/pay/cs_test_')||result.paymentConfirmed!==false||result.testOnly!==true)throw Error('CHECKOUT_TEST_LINK_INVALID');
   return {protect_content:true,link_preview_options:{is_disabled:true},text:'Tu enlace de Stripe TEST está listo. El pedido sigue pendiente hasta verificar el pago. No utilices una tarjeta real. Escribe «Mi pedido de mesa» para ver el estado o solicitar la cancelación.\n'+url.href,reply_markup:keyboard('Pagar prueba '+pending.code)};
  }catch{return {text:'No pude confirmar el enlace de prueba. No inicies otra compra. Puedes reintentar esta misma operación mientras siga vigente.',reply_markup:keyboard('Pagar prueba '+pending.code)};}
 }
 if(action.kind==='preview'){
  delete session.nativeConfiguredReview;
  const p=await port.previewReview(action.mode);
  const text=describe(p);
  const code=randomBytes(4).toString('hex');
  const minutes=action.mode==='group'?4:2;
  session.nativeConfiguredReview={visitId,operationId:randomUUID(),digest:p.draftDigest,mode:action.mode,code,expires:now+minutes*60000,kind:'freeze',plain:p.plain===true};
  return {text:'Revisión de prueba '+(action.mode==='group'?'de toda la mesa':'de tu selección')+':\n'+text+'\nConfirmar congela esta revisión durante '+minutes+' minutos. No autoriza pagos.',reply_markup:keyboard('Confirmar revision '+code)};
 }
 if(action.kind==='read'){
  const existing=cleanConfiguredReviewState(session.nativeConfiguredReview);
  const row=await port.readActiveReview();
  if(!row){
   if(existing?.kind==='checkout'&&existing.visitId===visitId&&existing.expires>now&&typeof port.checkoutReview==='function')return {text:'Tienes una confirmación de compra de prueba vigente. Puedes continuar con la misma operación.',reply_markup:keyboard('Pagar prueba '+existing.code)};
   delete session.nativeConfiguredReview;
   return {text:'No tienes una revisión personalizada activa.'};
  }
  delete session.nativeConfiguredReview;
  const text=describe(row.quote);
  const expires=Date.parse(row.expiresAt);
  const sameCheckout=existing?.kind==='checkout'&&existing.visitId===visitId&&existing.operationId===row.reviewId&&existing.digest===row.draftDigest&&existing.expires===expires&&expires>now&&row.isPayer===true&&row.reviewComplete===true;
  const code=sameCheckout?existing.code:randomBytes(4).toString('hex');
  if(expires<=now)return {text:'La revisión caducó.'};
  const checkout=row.isPayer===true&&row.reviewComplete===true&&typeof port.checkoutReview==='function';
  if(checkout)session.nativeConfiguredReview={visitId,operationId:row.reviewId,digest:row.draftDigest,mode:row.mode,code,expires,kind:'checkout',plain:row.plain===true};
  else if(!row.ownApproved)session.nativeConfiguredReview={visitId,operationId:row.reviewId,digest:row.draftDigest,mode:row.mode,code,expires,kind:'approve',plain:row.plain===true};
  return {text:'Revisión de prueba:\n'+text+'\nAprobaciones: '+row.approvedCount+'/'+row.requiredApprovals+'. No se ha realizado ningún pago.',...(checkout?{reply_markup:keyboard('Pagar prueba '+code)}:!row.ownApproved?{reply_markup:keyboard('Aprobar revision '+code)}:{})};
 }
 const pending=cleanConfiguredReviewState(session.nativeConfiguredReview);
 if(!pending||pending.visitId!==visitId||pending.kind!==action.kind||pending.code!==action.code||pending.expires<=now)return {text:'La confirmación ya no está vigente. Consulta la revisión nuevamente.'};
 await port.assertVisit();
 const result=action.kind==='freeze'?await port.freezeReview({operationId:pending.operationId,mode:pending.mode,expectedDraftDigest:pending.digest,...(pending.plain?{plain:true}:{})}):await port.approveReview({reviewId:pending.operationId,expectedDraftDigest:pending.digest,...(pending.plain?{plain:true}:{})});
 delete session.nativeConfiguredReview;
 return {text:'Revisión '+(result.reviewComplete?'completa':'pendiente de otras aprobaciones')+' de prueba. '+result.approvedCount+'/'+result.requiredApprovals+' aprobaciones. No se creó pedido ni se realizó cobro.',reply_markup:{keyboard:[[{text:'Ver revision de mesa'}],[{text:'Mi carrito'}]],resize_keyboard:true,one_time_keyboard:true}};
}

export function tableReceiptReply(receipt){
 if(!receipt||!['paid','refunded'].includes(receipt.paymentStatus))
  return {text:'Todavía no hay un comprobante de pago verificado para tu último pedido de mesa.'};
 const lines=receipt.lines.map(line=>line.quantity+' × '+line.name+
  (line.modifierLabels?.length?' ('+line.modifierLabels.join(', ')+')':'')+' · '+money(line.lineTotalMinor));
 const footer=['Productos '+money(receipt.itemsMinor),'Servicio '+money(receipt.serviceFeeMinor),
  'Total '+money(receipt.totalMinor)+' MXN',receipt.paymentStatus==='refunded'?'Reembolso total confirmado':'Pago de prueba confirmado'].join('\n');
 const title='Comprobante de prueba '+receipt.orderId.slice(0,8);
 const detail=lines.join('\n');
 return {text:title+'\n'+detail+'\n'+footer,protect_content:true};
}
