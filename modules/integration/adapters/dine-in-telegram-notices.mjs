/** Existing durable notification port, shared by runtime and DB acceptance. */
export function createDineInTelegramNotifier(config,registration,allowed){
  const noticeCursors=new Map();
  return async send=>{
   const messages={received:'El pago de mesa fue confirmado. Cocina recibió tu pedido.',
    confirmed:'Cocina confirmó tu pedido.',preparing:'Están preparando tu pedido.',
    ready:'Tu pedido está listo para servir.',delivered:'Tu pedido fue servido.',
    cancelled:'Tu pedido de mesa se canceló.'};
   for(const recipient of allowed){
    try{
     const page=await registration.withNoticeRecipient(Number(recipient),async(db,customerId,buyer)=>{
      const intents=(await db.query(`SELECT i.intent_id,i.m1_order_id FROM tala_integration_v2.stripe_test_checkout_intents i
       JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id)
       WHERE i.m4_customer_id=$1 AND i.m1_buyer_id=$2 AND b.customer_id=$1
       AND i.state IN ('verified','expired') AND i.m1_order_id IS NOT NULL
       AND ($3::uuid IS NULL OR i.intent_id>$3) ORDER BY i.intent_id LIMIT 26`,[customerId,buyer,noticeCursors.get(recipient)??null])).rows;
      return {intents,customerId,buyer};
     });
     for(const intent of page.intents.slice(0,25)){
      try{
       // Each notice commits separately, so a failed later send cannot
       // roll back previously delivered notices. Recheck consent each time.
       const order=(await config.ordersPool.query(`SELECT o.status,o.payment_status,
        ARRAY(SELECT DISTINCT e.new_status::text FROM tala_core_v2.order_events e WHERE e.order_id=o.id) AS history
        FROM tala_core_v2.orders o JOIN tala_core_v2.accounts a ON a.id=o.buyer_id AND a.role='customer' AND a.is_active
        WHERE o.id=$1 AND o.buyer_id=$2 AND o.fulfillment='dine_in'`,[intent.m1_order_id,page.buyer])).rows[0];
       if(!order)continue;
       for(const status of Object.keys(messages)){
        if(status!==order.status&&!order.history.includes(status))continue;
        await registration.withNoticeRecipient(Number(recipient),async(db,customerId,buyer)=>{
         if(customerId!==page.customerId||buyer!==page.buyer)return;
         const marked=await db.query(`INSERT INTO tala_integration_v2.dine_in_telegram_notices(intent_id,status)
          VALUES($1,$2) ON CONFLICT DO NOTHING`,[intent.intent_id,status]);
         if(marked.rowCount)await send(Number(recipient),{text:(status!==order.status?'Actualización anterior: ':'')+messages[status]+
          (status==='cancelled'&&order.payment_status==='refunded'?' Stripe TEST confirmó el reembolso total.':'')+'\nPedido '+intent.m1_order_id.slice(0,8)+(status==='delivered'||status==='cancelled'&&order.payment_status==='refunded'?'\nEscribe «Mi comprobante de mesa '+intent.m1_order_id.slice(0,8)+'» para ver el desglose.':'')});
        });
       }
      }catch{console.error('TELEGRAM_TABLE_NOTICE_RETRY');}
     }
     if(page.intents.length>25)noticeCursors.set(recipient,page.intents[24].intent_id);
     else noticeCursors.delete(recipient);
    }catch(error){
     if(!['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(error?.message))
      console.error('TELEGRAM_TABLE_NOTICE_RETRY');
    }
   }
  };
}
