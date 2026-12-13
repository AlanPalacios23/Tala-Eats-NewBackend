// Explicit review and optional authorized hosted TEST handoff; never confirms payment.
import {randomUUID,randomBytes} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const money=x=>{const n=BigInt(x);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
export function configuredReviewIntent(raw){
 if(typeof raw!=='string'||raw.length>100)return null;
 const t=normalizeCustomerText(raw);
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
 return {visitId:v.visitId,operationId:v.operationId,digest:v.digest,code:v.code,expires:v.expires,mode:v.mode,kind:v.kind};
}
function describe(q){
 if(!q||!Array.isArray(q.lines)||q.lines.length<1||q.lines.length>500)throw Error('DINE_IN_CUSTOM_REVIEW_INVALID');
 const lines=q.lines.map(l=>l.quantity+' × '+l.name+(l.labels.length?' ('+l.labels.join(', ')+')':'')+' · '+money(BigInt(l.unitMinor)*BigInt(l.quantity))).join('\n');
 // Never ask someone to approve an incomplete visible review.
 if(lines.length>2400)return null;
 return lines+'\nProductos: '+money(q.itemsMinor)+' MXN\nServicio: '+money(q.serviceFeeMinor)+' MXN\nTotal: '+money(q.totalMinor)+' MXN';
}
export async function nativeConfiguredReviewReply(raw,session,port,now=Date.now()){
 const action=configuredReviewIntent(raw);
 if(!action)return null;
 if(typeof port.previewReview!=='function')return {text:'La revisión de personalizaciones no está habilitada en este entorno.'};
 const visitId=port.visit.sessionId;
 const keyboard=label=>({keyboard:[[{text:label}],[{text:'Ver revision de mesa'}]],resize_keyboard:true,one_time_keyboard:true});
 if(action.kind==='checkout'){
  const pending=cleanConfiguredReviewState(session.nativeConfiguredReview);
  if(typeof port.checkoutReview!=='function'||!pending||pending.kind!=='checkout'||pending.visitId!==visitId||pending.code!==action.code||pending.expires<=now)return {text:'La confirmación de compra de prueba ya no está vigente. Consulta tu revisión.'};
  try{
   await port.assertVisit();
   const result=await port.checkoutReview({reviewId:pending.operationId,expectedDraftDigest:pending.digest,confirmed:true});
   const url=new URL(result.url);
   if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.port||url.username||url.password||!url.pathname.startsWith('/c/pay/cs_test_')||result.paymentConfirmed!==false||result.testOnly!==true)throw Error('CHECKOUT_TEST_LINK_INVALID');
   return {text:'Tu enlace de Stripe TEST está listo. El pedido sigue pendiente hasta verificar el pago. No utilices una tarjeta real.\n'+url.href,reply_markup:keyboard('Pagar prueba '+pending.code)};
  }catch{return {text:'No pude confirmar el enlace de prueba. No inicies otra compra. Puedes reintentar esta misma operación mientras siga vigente.',reply_markup:keyboard('Pagar prueba '+pending.code)};}
 }
 if(action.kind==='preview'){
  delete session.nativeConfiguredReview;
  const p=await port.previewReview(action.mode);
  const text=describe(p);
  if(!text)return {text:'La selección es demasiado extensa para revisar completa en este chat. No se ha aprobado ni cobrado.'};
  const code=randomBytes(4).toString('hex');
  session.nativeConfiguredReview={visitId,operationId:randomUUID(),digest:p.draftDigest,mode:action.mode,code,expires:now+120000,kind:'freeze'};
  return {text:'Revisión de prueba '+(action.mode==='group'?'de toda la mesa':'de tu selección')+':\n'+text+'\nConfirmar solo congela esta revisión durante dos minutos. No autoriza pagos.',reply_markup:keyboard('Confirmar revision '+code)};
 }
 if(action.kind==='read'){
  const existing=cleanConfiguredReviewState(session.nativeConfiguredReview);
  if(existing?.kind==='checkout'&&existing.visitId===visitId&&existing.expires>now&&typeof port.checkoutReview==='function')return {text:'Tienes una confirmación de compra de prueba vigente. Puedes continuar con la misma operación.',reply_markup:keyboard('Pagar prueba '+existing.code)};
  delete session.nativeConfiguredReview;
  const row=await port.readActiveReview();
  if(!row)return {text:'No tienes una revisión personalizada activa.'};
  const text=describe(row.quote);
  if(!text)return {text:'La revisión es demasiado extensa para aprobar en este chat. No se ha cobrado.'};
  const expires=Date.parse(row.expiresAt),code=randomBytes(4).toString('hex');
  if(expires<=now)return {text:'La revisión caducó.'};
  const checkout=row.isPayer===true&&row.reviewComplete===true&&typeof port.checkoutReview==='function';
  if(checkout)session.nativeConfiguredReview={visitId,operationId:row.reviewId,digest:row.draftDigest,mode:row.mode,code,expires,kind:'checkout'};
  else if(!row.ownApproved)session.nativeConfiguredReview={visitId,operationId:row.reviewId,digest:row.draftDigest,mode:row.mode,code,expires,kind:'approve'};
  return {text:'Revisión de prueba:\n'+text+'\nAprobaciones: '+row.approvedCount+'/'+row.requiredApprovals+'. No se ha realizado ningún pago.',...(checkout?{reply_markup:keyboard('Pagar prueba '+code)}:!row.ownApproved?{reply_markup:keyboard('Aprobar revision '+code)}:{})};
 }
 const pending=cleanConfiguredReviewState(session.nativeConfiguredReview);
 if(!pending||pending.visitId!==visitId||pending.kind!==action.kind||pending.code!==action.code||pending.expires<=now)return {text:'La confirmación ya no está vigente. Consulta la revisión nuevamente.'};
 await port.assertVisit();
 const result=action.kind==='freeze'?await port.freezeReview({operationId:pending.operationId,mode:pending.mode,expectedDraftDigest:pending.digest}):await port.approveReview({reviewId:pending.operationId,expectedDraftDigest:pending.digest});
 delete session.nativeConfiguredReview;
 return {text:'Revisión '+(result.reviewComplete?'completa':'pendiente de otras aprobaciones')+' de prueba. '+result.approvedCount+'/'+result.requiredApprovals+' aprobaciones. No se creó pedido ni se realizó cobro.',reply_markup:{keyboard:[[{text:'Ver revision de mesa'}],[{text:'Mi carrito'}]],resize_keyboard:true,one_time_keyboard:true}};
}
