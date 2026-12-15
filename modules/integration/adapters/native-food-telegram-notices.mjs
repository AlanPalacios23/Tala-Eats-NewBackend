/** Native Food notices only. Registration owns the recipient and current
 * consent lock; the receipt marker commits only after send succeeds.
 * An ambiguous Telegram response can cause a duplicate, never a false ACK.
 * This is a current-state notifier, not a replay of historical transitions. */
import {readBoundNativeFoodOrderLab} from './telegram-native-food-order-read-lab.ts';
import {readM8TestPayment} from './m8-test-boundary.ts';
import {inspectM6StockHold} from '../m6-extension/reservations.ts';
export function nativeFoodNoticesRequested(env,available){
 if(!env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL)return false;
 if(env.TALA_TELEGRAM_NATIVE_FOOD_NOTICES_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_NOTICES_ONLY'||!available||
    env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
    env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY')throw Error('TELEGRAM_NATIVE_FOOD_NOTICES_DISABLED');
 return true;
}
const pattern='^(native-food-pickup-|native-food-delivery-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
const messages={received:'Verificamos tu pago de prueba. El restaurante recibió tu pedido.',confirmed:'El restaurante confirmó tu pedido.',preparing:'Están preparando tu pedido.',ready:'Tu pedido está listo.',picked_up:'Tu repartidor recogió el pedido.',on_the_way:'Tu pedido va en camino.',delivered:'Tu pedido fue entregado.',cancelled:'Tu pedido de prueba fue cancelado.'};
export function createNativeFoodTelegramNotifier(c,registration,allowed){
 if(!nativeFoodNoticesRequested(process.env,true)||typeof registration?.withNoticeRecipient!=='function'||!(allowed instanceof Set)||allowed.size<1||allowed.size>20)throw Error('TELEGRAM_NATIVE_FOOD_NOTICES_DISABLED');
 const cursors=new Map();
 let active=false;
 return async send=>{
  if(active)return;
  active=true;
  try{
   if(!nativeFoodNoticesRequested(process.env,true)||typeof send!=='function')throw Error('TELEGRAM_NATIVE_FOOD_NOTICES_DISABLED');
   for(const [pool,name] of [[c.ordersPool,'tala_core_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.integrationPool,'tala_integration_v2_test']]){
    const d=(await pool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
    if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_FOOD_NOTICES_DB_ONLY');
   }
   for(const recipient of allowed){
    try{
     const page=await registration.withNoticeRecipient(Number(recipient),async(db,customerId,buyer)=>{
      const intents=(await db.query(`
       SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.state,i.idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents i
       WHERE i.m4_customer_id=$1 AND i.m1_buyer_id=$2 AND i.idempotency_key ~ $3 AND i.state IN ('verified','expired')
       AND i.m1_order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings t WHERE t.intent_id=i.intent_id)
       AND ($4::uuid IS NULL OR i.intent_id>$4) ORDER BY i.intent_id LIMIT 26`,[customerId,buyer,pattern,cursors.get(recipient)??null])).rows;
      return {intents,customerId,buyer};
     });
     for(const intent of page.intents.slice(0,25)){
      try{
       await registration.withNoticeRecipient(Number(recipient),async(db,customerId,buyer)=>{
        if(customerId!==page.customerId||buyer!==page.buyer)return;
        // Re-read the exact binding after consent revalidation, never use chat inputs.
        const row=(await db.query(`
         SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,i.state,i.idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents i
         WHERE i.intent_id=$1 AND i.m4_customer_id=$2 AND i.m1_buyer_id=$3 AND i.idempotency_key ~ $4
         AND i.state IN ('verified','expired') AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings t WHERE t.intent_id=i.intent_id)`,[intent.intent_id,customerId,buyer,pattern])).rows[0];
        if(!row?.m1_order_id)return;
        const mode=row.idempotency_key.startsWith('native-food-delivery-')?'delivery':'pickup';
        const receipt=await readBoundNativeFoodOrderLab(c,customerId,buyer,row,mode);
        if(!Object.hasOwn(messages,receipt.status))return;
        if(receipt.status==='cancelled'){
         if(receipt.paymentStatus!=='refunded'){
          if(row.state!=='expired'||!row.m8_payment_id)return;
          const p=await readM8TestPayment(c.paymentsPool,{actorId:customerId,canReadPayments:true},row.m8_payment_id);
          const hold=await inspectM6StockHold(c.restaurantsPool,row.intent_id);
          if(p.state!=='canceled'||p.provider!=='stripe_test'||p.orderRef!==receipt.orderId||p.customerRef!==customerId||p.currency!=='MXN'||String(p.amountCents)!==receipt.totalMinor||hold?.state!=='released')return;
         }
        }else if(receipt.paymentStatus!=='paid'||row.state!=='verified')return;
        const marked=await db.query('INSERT INTO tala_integration_v2.native_food_telegram_notices(intent_id,status) VALUES($1,$2) ON CONFLICT DO NOTHING',[row.intent_id,receipt.status]);
        if(!marked.rowCount)return;
        const ref=receipt.orderId.slice(0,8),closed=receipt.status==='delivered'||receipt.paymentStatus==='refunded';
        const result=await send(Number(recipient),{text:(mode==='delivery'?'Food · Domicilio':'Food · Recogida')+' | '+messages[receipt.status]+(receipt.paymentStatus==='refunded'?' Stripe TEST confirmó el reembolso total.':'')+'\nPedido '+ref+(closed?'\nEn esta modalidad, escribe «Mi comprobante '+ref+'» para consultar el desglose.':''),protect_content:true});
        if(result===false||result?.ok===false)throw Error('TELEGRAM_NATIVE_FOOD_NOTICE_SEND_FAILED');
       });
      }catch{console.error('TELEGRAM_NATIVE_FOOD_NOTICE_RETRY');}
     }
     if(page.intents.length>25)cursors.set(recipient,page.intents[24].intent_id);else cursors.delete(recipient);
    }catch(e){if(!['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))console.error('TELEGRAM_NATIVE_FOOD_NOTICE_RETRY');}
   }
  }finally{active=false;}
 };
}
