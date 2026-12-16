import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {requireLabOperatorMfa} from '../../users/src/auth.ts';
import {createMerchantIdentityBridgeLab} from './merchant-identity-bridge-lab.ts';
import {createDineInExistingIdentityService} from './dine-in-existing-identity.ts';

export async function createDineInStaffHandler(config,port,refunds,hostedClient){
 async function refundState(orderId){
  return (await config.integrationPool.query(`SELECT i.intent_id,i.m8_payment_id,i.m1_buyer_id,i.idempotency_key
   FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id)
   WHERE i.m1_order_id=$1 AND i.state='verified'`,[orderId])).rows[0];
 }
 async function inspectRefund(orderId){
  const intent=await refundState(orderId);
  if(!intent)return null;
  const fence=(await config.ordersPool.query(`SELECT f.payload->>'operationId' AS operation
   FROM tala_core_v2.outbox f WHERE f.aggregate_id=$1 AND f.event_type='order.refund.requested.test'
    AND NOT EXISTS (SELECT 1 FROM tala_core_v2.outbox r WHERE r.aggregate_id=f.aggregate_id
     AND r.event_type='order.dine_in.refund.failed.reviewed.test' AND r.payload->>'operationId'=f.payload->>'operationId')`,[orderId])).rows[0];
  if(!fence)return null;
  const evidence=await config.paymentsPool.query(`SELECT r.id,r.state,r.provider_ref,
    EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_events e WHERE e.refund_id=r.id
     AND e.payment_id=r.payment_id AND e.outcome='applied' AND e.kind IN ('refund.created','refund.updated','refund.failed')) AS signed
   FROM tala_payments_v2.refunds r WHERE r.payment_id=$1`,[intent.m8_payment_id]);
  const row=evidence.rows[0];
  return {intent,operation:fence.operation,refundId:row?.id,
   state:evidence.rowCount>1?'pending':row?.state==='failed'&&row.signed&&row.provider_ref?'failed':row?.provider_ref?'pending':'retry'};
 }
 async function releaseFailed(orderId,info,actorId){
  const integration=await config.integrationPool.connect();
  try{
   await integration.query('BEGIN');
   await integration.query('SELECT pg_advisory_xact_lock(hashtextextended($1,7651))',[info.intent.m1_buyer_id+'|'+info.intent.idempotency_key]);
   const current=await inspectRefund(orderId);
   if(current?.state!=='failed'||current.operation!==info.operation)throw Error('REFUND_REVIEW_UNAVAILABLE');
   const orders=await config.ordersPool.connect();
   try{
    await orders.query('BEGIN');
    const row=await orders.query(`UPDATE tala_core_v2.orders SET version=version+1,updated_at=now()
     WHERE id=$1 AND buyer_id=$2 AND fulfillment='dine_in' AND status='received' AND payment_status='paid' RETURNING version`,[orderId,info.intent.m1_buyer_id]);
    if(!row.rowCount)throw Error('REFUND_REVIEW_UNAVAILABLE');
    const key=createHash('sha256').update('dine-in-reviewed-refund|'+orderId+'|'+current.operation).digest('hex');
    await orders.query(`INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload)
     VALUES($1,$2,'order.dine_in.refund.failed.reviewed.test',$3)`,[orderId,key,JSON.stringify({orderId,operationId:current.operation,refundId:current.refundId,reviewedBy:actorId,testOnly:true})]);
    await orders.query('COMMIT');
   }catch(error){await orders.query('ROLLBACK');throw error;}finally{orders.release();}
   await integration.query('COMMIT');
  }catch(error){await integration.query('ROLLBACK');throw error;}finally{integration.release();}
 }
 const merchant=createMerchantIdentityBridgeLab(config);
 const tables=createDineInExistingIdentityService({...config,requireAdmissionCode:true});
 const script=await readFile(new URL('./dine-in-staff-ui.mjs',import.meta.url));
 return async(req,res)=>{
  const send=(code,body,type='application/json; charset=utf-8')=>{
   res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});
   res.end(body);
  };
  if(req.headers.host!=='127.0.0.1:'+port)return send(404,'{}');
  if(req.method==='GET'&&req.url==='/mesa/personal.js')return send(200,script,'application/javascript; charset=utf-8');
  if(req.method==='GET'&&req.url==='/mesa/personal')return send(200,`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cocina · Tala Eats</title><script src="/mesa/personal.js" defer></script><main><h1>Cocina y mesas</h1><form><label>Sesión de personal <input type="password" name="token" autocomplete="off" required></label> <label>Restaurante <input name="store" required></label> <label>Sucursal <input name="branch" required></label> <button>Actualizar</button></form><p role="status"></p><section id="qr-result" aria-live="polite"></section><section id="orders"></section><section id="tables"></section></main></html>`,'text/html; charset=utf-8');
  if(req.method!=='POST'||req.url!=='/mesa/personal'||req.headers.origin!=='http://127.0.0.1:'+port||req.headers['content-type']!=='application/json')return send(404,'{}');
  try{
   let size=0;
   const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>4096)return send(413,'{}');chunks.push(chunk);}
   const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   const {sessionToken,storeId,branchId,action,tableId,sessionId}=input;
   if(typeof sessionToken!=='string'||sessionToken.length>512)return send(403,'{}');
   const requireStaffMfa=()=>requireLabOperatorMfa(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,role:'merchant'});
   // All staff reads and mutations require a current MFA-verified merchant session.
   try{await requireStaffMfa();}catch{return send(403,'{}');}
   const scope={storeId,branchId};
   if(action==='list'){
    const queue=await merchant.listDineInKitchenOrders({sessionToken,...scope,limit:50,...(input.afterOrderId===undefined?{}:{afterOrderId:input.afterOrderId})});
    const registry=await tables.listStaffTables(sessionToken,{...scope,limit:50,...(input.afterTableId===undefined?{}:{afterTableId:input.afterTableId})});
    const orders=[];
    const labels=queue.orders.length?(await config.integrationPool.query('SELECT id,label FROM tala_integration_v2.dine_in_tables WHERE store_id=$1 AND branch_id=$2 AND id=ANY($3::uuid[])',[scope.storeId,scope.branchId,[...new Set(queue.orders.map(o=>o.tableId))]])).rows:[];
    const labelById=new Map(labels.map(t=>[t.id,t.label]));
    for(const order of queue.orders){
     const refund=order.status==='received'?await inspectRefund(order.orderId):null;
     orders.push({...order,tableLabel:labelById.get(order.tableId),refund:refund?.state});
    }
    return send(200,JSON.stringify({...queue,...registry,orders}));
   }
   // Merchant scope is resolved before any provider diagnostic. This route
   // neither changes an intent nor exposes raw events or card/customer data.
   if(action==='pending-payments'||action==='inspect-payment'){
    const authorized=await merchant.resolveReadScope({sessionToken,...scope});
    const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
    if(!uuid.test(tableId??'')||!uuid.test(sessionId??'')||(action==='inspect-payment'&&!uuid.test(input.intentId??'')))return send(400,'{}');
    const pending=(await config.integrationPool.query(`SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,b.expected_total_minor::text,extract(epoch from w.expires_at)::int AS expires, floor(extract(epoch from i.created_at))::bigint AS created,s.session_id AS remote_session
     FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id)
     JOIN tala_integration_v2.dine_in_sessions v ON v.id=b.session_id
     JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id) JOIN tala_integration_v2.hosted_checkout_windows w USING(intent_id)
     LEFT JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id)
     WHERE b.store_id=$1 AND b.branch_id=$2 AND v.table_id=$3 AND v.id=$4 AND v.closed_at IS NULL AND i.state='payment_created' AND w.payment_id=i.m8_payment_id AND ($5::uuid IS NULL OR i.intent_id=$5)
     ORDER BY i.intent_id LIMIT 51`,[scope.storeId,scope.branchId,tableId,sessionId,action==='inspect-payment'?input.intentId:null])).rows;
    const eligible=[];
    for(const p of pending.slice(0,50)){
     const proof=await config.ordersPool.query(`SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND restaurant_id=$2 AND fulfillment='dine_in' AND dine_in_store_id=$3 AND dine_in_branch_id=$4 AND dine_in_table_id=$5 AND dine_in_session_id=$6 AND total_minor=$7 AND payment_method='stripe'`,[p.m1_order_id,authorized.m1RestaurantId,scope.storeId,scope.branchId,tableId,sessionId,p.expected_total_minor]);
     if(proof.rowCount===1)eligible.push(p);
    }
    if(action==='pending-payments')return send(200,JSON.stringify({payments:eligible.map(p=>({intentId:p.intent_id,orderId:p.m1_order_id,expiresAt:new Date(p.expires*1000).toISOString(),remoteKnown:Boolean(p.remote_session)})),truncated:pending.length>50,testOnly:true}));
    if(eligible.length!==1||!hostedClient)return send(409,JSON.stringify({message:'Pago no disponible para conciliación.'}));
    const p=eligible[0];
    const diagnostic=await hostedClient.findRecoveryEvents({orderId:p.m1_order_id,paymentId:p.m8_payment_id,totalMinor:p.expected_total_minor,expires:p.expires,created:Number(p.created),sessionId:p.remote_session});
    await requireStaffMfa();
    await merchant.resolveReadScope({sessionToken,...scope});
    return send(200,JSON.stringify({...diagnostic,orderId:p.m1_order_id,paymentId:p.m8_payment_id}));
   }
   const operationId=randomUUID();
   if(action==='advance'){
    const {orderId,target,expectedVersion}=input;
    const next=await merchant.advanceDineInKitchenOrder({...scope,sessionToken,operationId,tableId,sessionId,orderId,target,expectedVersion});
    return send(200,JSON.stringify(next));
   }
   if(action==='refund-retry'||action==='refund-reviewed'){
    const {orderId}=input;
    const queue=await merchant.listDineInKitchenOrders({sessionToken,...scope,limit:1,orderId});
    if(!queue.orders.some(o=>o.orderId===orderId&&o.status==='received'))return send(403,'{}');
    const info=await inspectRefund(orderId);
    await requireStaffMfa();
    if(action==='refund-retry'&&info?.state==='retry')await refunds(info.intent.intent_id);
    else if(action==='refund-reviewed'&&info?.state==='failed'){
     const actor=await requireStaffMfa();
     await releaseFailed(orderId,info,actor.userId);
    }
    else return send(409,JSON.stringify({message:'El reembolso cambió. Actualiza la comanda.'}));
    return send(200,'{}');
   }
   if(action==='register-table'||action==='rotate-qr'){
    if(!/^[A-Za-z0-9_]{5,32}$/.test(config.botUsername??''))return send(409,JSON.stringify({message:'No se verificó el usuario del bot.'}));
    const operationId=input.operationId;
    const result=action==='register-table'
     ?await tables.registerTable(sessionToken,{...scope,operationId,label:input.label,capacity:input.capacity})
     :await tables.rotateQr(sessionToken,{...scope,operationId,tableId,expectedVersion:input.expectedVersion});
    return send(200,JSON.stringify({tableId:result.tableId,label:result.label,version:result.version,qrLink:'https://t.me/'+config.botUsername+'?start='+result.qrToken}));
   }
   if(action==='admission-code'){
    const result=await tables.readAdmissionCode(sessionToken,{...scope,tableId,sessionId});
    return send(200,JSON.stringify(result));
   }
   if(action==='open'){
    const next=await tables.openSession(sessionToken,{...scope,operationId,tableId});
    return send(200,JSON.stringify(next));
   }
   if(action==='close'){
    const next=await tables.closeSession(sessionToken,{...scope,operationId,tableId,sessionId,expectedVersion:input.expectedVersion});
    return send(200,JSON.stringify(next));
   }
   send(400,'{}');
  }catch(error){
   const messages={
    DINE_IN_CLOSE_PENDING_ORDER:'La mesa todavía tiene pedidos o pagos pendientes.',
    DINE_IN_CLOSE_PENDING_CHECKOUT:'La mesa todavía tiene un pago en proceso.',
     DINE_IN_CLOSE_PENDING_COMPENSATION:'El reembolso está confirmado, pero aún falta restaurar el inventario. La mesa permanece abierta.',
    DINE_IN_VERSION_CONFLICT:'La mesa cambió. Actualiza la vista.',
    M11_MERCHANT_REFUND_IN_PROGRESS:'El pedido tiene un reembolso pendiente de resolver.',
    M13_HOSTED_EVENT_MISMATCH:'La evidencia Stripe no coincide con la compra. El pedido permanece bloqueado para revisión.',
    M13_HOSTED_NETWORK_UNCERTAIN:'No fue posible consultar Stripe TEST. No se cambió ningún pago ni inventario.'
   };
   send(409,JSON.stringify({message:messages[error?.code??error?.message]??'No se pudo completar la operación. Verifica tu sesión, sucursal y estado del pedido.'}));
  }
 };
}
