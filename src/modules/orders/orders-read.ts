/** Read-only Orders projections: permissioned details, public lifecycle and buyer receipt.
 * No logistics, finance, payment providers, PINs or internal outbox payloads.
 */
import type {Pool} from 'pg';
import {OrderServiceError} from './checkout.ts';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Role='customer'|'merchant'|'driver';

export type OrderHistoryEntry={
  from:string|null;to:string;occurredAt:string;
};
export type OrderTimeline={
  orderId:string;status:string;version:string;history:OrderHistoryEntry[];
};
export async function readOrderTimeline(
  pool:Pool,actorId:string,actorRole:Role,orderId:string
):Promise<OrderTimeline>{
  if(!uuid.test(actorId)||!uuid.test(orderId)||
    !['customer','merchant','driver'].includes(actorRole))
    throw new OrderServiceError('ORDER_INVALID');
  // One statement supplies both current state and history from the same MVCC
  // snapshot. SQL authorization prevents existence leaks between roles.
  // Only actual state transitions are public. Hide event payload, PIN, cash
  // attestations, audit actor IDs, idempotency keys and private outbox data.
  const result=await pool.query<{
    id:string;status:string;version:string;history:OrderHistoryEntry[];
  }>(`
    SELECT o.id,o.status,o.version,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'from',e.previous_status,'to',e.new_status,
          'occurredAt',e.occurred_at
        ) ORDER BY e.id)
        FROM tala_core_v2.order_events e
        WHERE e.order_id=o.id
          AND e.previous_status IS DISTINCT FROM e.new_status
      ),'[]'::jsonb) AS history
    FROM tala_core_v2.orders o
    WHERE o.id=$1::uuid AND (
      ($3::text='customer' AND o.buyer_id=$2::uuid)
      OR ($3::text='merchant' AND EXISTS (
        SELECT 1 FROM tala_core_v2.restaurant_memberships m
        WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2::uuid
          AND m.is_active=true
      ))
      OR ($3::text='driver' AND EXISTS (
        SELECT 1 FROM tala_core_v2.order_driver_assignments d
        JOIN tala_core_v2.driver_profiles p ON p.account_id=d.driver_id
        JOIN tala_core_v2.accounts a ON a.id=d.driver_id
        WHERE d.order_id=o.id AND d.driver_id=$2::uuid AND p.approved=true
          AND a.is_active=true AND a.role='driver'
      ))
    )`,[orderId,actorId,actorRole]);
  const row=result.rows[0];
  if(!row)throw new OrderServiceError('ORDER_NOT_FOUND');
  return {orderId:row.id,status:row.status,version:row.version,history:row.history};
}

export type OrderReceipt={
  orderId:string;status:string;paymentMethod:string;paymentStatus:string;
  currency:string;fulfillment:string;itemsMinor:string;serviceFeeMinor:string;
  deliveryFeeMinor:string;tipMinor:string;totalMinor:string;discountMinor?:string;
  lines:{name:string;quantity:number;unitMinor:string;lineTotalMinor:string;modifierLabels?:string[]}[];
};

const isMinor=(value:unknown):value is string=>
  typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value);

/** Customer/kitchen presentation of frozen choices only. No current menu,
 * modifier prices, schema internals or IDs are exposed to either interface. */
export function frozenOrderModifierLabels(snapshot:Record<string,unknown>,line:{productId?:string;name:string;quantity:number;unitMinor:string}):string[]|undefined{
  if(!snapshot.customizationEvidenceId)return undefined;
  if(typeof snapshot.customizationEvidenceId!=='string'||!uuid.test(snapshot.customizationEvidenceId)||
    !line.productId||!uuid.test(line.productId)||!Array.isArray(snapshot.lines))
    throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  const matches=snapshot.lines.filter(x=>x&&typeof x==='object'&&x.productId===line.productId);
  const frozen=matches[0];
  if(matches.length!==1||frozen.name!==line.name||frozen.quantity!==line.quantity||
    frozen.unitMinor!==line.unitMinor||!Array.isArray(frozen.modifierLabels)||frozen.modifierLabels.length>64||
    !frozen.modifierLabels.every((x:unknown)=>typeof x==='string'&&x.length>0&&x.length<=200))
    throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  return [...frozen.modifierLabels];
}

export async function readBuyerReceipt(
  pool:Pool,buyerId:string,orderId:string
):Promise<OrderReceipt>{
  if(!uuid.test(buyerId)||!uuid.test(orderId))
    throw new OrderServiceError('ORDER_INVALID');
  // Consistent SQL snapshot: never reprice with the current catalog and never
  // leak merchant commission, internal driver pay or platform margins.
  const result=await pool.query<{
    id:string;status:string;payment_method:string;payment_status:string;
    currency:string;fulfillment:string;total_minor:string;pricing_policy_version:string;
    price_snapshot:Record<string,unknown>;
    lines:{productId:string;name:string;quantity:number;unitMinor:string;lineNumber:number}[];
  }>(`
    SELECT o.id,o.status,o.payment_method,o.payment_status,o.currency,
      o.fulfillment,o.total_minor,o.pricing_policy_version,o.price_snapshot,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'productId',l.product_id,'name',l.product_name_snapshot,'quantity',l.quantity,'lineNumber',l.line_number,
          'unitMinor',l.unit_minor::text
        ) ORDER BY l.line_number)
        FROM tala_core_v2.order_lines l WHERE l.order_id=o.id
      ),'[]'::jsonb) AS lines
    FROM tala_core_v2.orders o
    WHERE o.id=$1::uuid AND o.buyer_id=$2::uuid`,[orderId,buyerId]);
  const row=result.rows[0];
  if(!row)throw new OrderServiceError('ORDER_NOT_FOUND');
  const snapshot=row.price_snapshot;
  const items=snapshot?.itemsMinor,service=snapshot?.serviceFeeMinor,
    delivery=snapshot?.deliveryFeeMinor,tip=snapshot?.tipMinor??'0';
  if(!isMinor(row.total_minor)||!isMinor(items)||!isMinor(service)||
    !isMinor(delivery)||!isMinor(tip)||row.lines.length===0||
    !row.lines.every(line=>Number.isSafeInteger(line.quantity)&&
      line.quantity>0&&isMinor(line.unitMinor)))
    throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  const configured=snapshot.dineInConfiguredReview;
  if(configured!==undefined){
    const marker=configured as Record<string,unknown>|null;
    if(row.fulfillment!=='dine_in'||row.payment_method!=='stripe'||row.currency!=='MXN'||
      snapshot.fulfillment!=='dine_in'||snapshot.customizationEvidenceId!==undefined||
      !marker||typeof marker!=='object'||Array.isArray(marker)||
      typeof marker.reviewId!=='string'||!uuid.test(marker.reviewId)||
      typeof marker.draftDigest!=='string'||!(/^[a-f0-9]{64}$/).test(marker.draftDigest)||
      marker.expectedTotalMinor!==row.total_minor||snapshot.totalMinor!==row.total_minor||
      !Array.isArray(snapshot.lines)||snapshot.lines.length!==row.lines.length)
      throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  }
  const lines=row.lines.map((line,index)=>{
    let modifierLabels:string[]|undefined;
    if(configured!==undefined){
      const frozen=(snapshot.lines as Record<string,unknown>[])[index];
      if(line.lineNumber!==index+1||!line.productId||!uuid.test(line.productId)||
        !frozen||frozen.productId!==line.productId||frozen.name!==line.name||
        frozen.quantity!==line.quantity||frozen.unitMinor!==line.unitMinor)
        throw new OrderServiceError('RECEIPT_UNAVAILABLE');
      if(frozen.configurationId!==undefined){
        if(typeof frozen.configurationId!=='string'||!(/^[a-f0-9]{64}$/).test(frozen.configurationId)||
          !Array.isArray(frozen.modifierLabels)||frozen.modifierLabels.length>64||
          !frozen.modifierLabels.every((x:unknown)=>typeof x==='string'&&x.length>0&&x.length<=200))
          throw new OrderServiceError('RECEIPT_UNAVAILABLE');
        modifierLabels=[...frozen.modifierLabels];
      }else if(frozen.modifierLabels!==undefined||frozen.modifierSelections!==undefined)
        throw new OrderServiceError('RECEIPT_UNAVAILABLE');
    }else modifierLabels=frozenOrderModifierLabels(snapshot,line);
    return {name:line.name,quantity:line.quantity,unitMinor:line.unitMinor,
      lineTotalMinor:(BigInt(line.unitMinor)*BigInt(line.quantity)).toString(),
      ...(modifierLabels?.length?{modifierLabels}:{})};
  });
  const original=BigInt(items)+BigInt(service)+BigInt(delivery)+BigInt(tip);
  let discountMinor:string|undefined;
  // Project only the customer-facing frozen discount for the explicit coupon
  // policy. Do not import M11 or accept arbitrary discounts on legacy orders.
  const couponPolicy='pilot-2026-12-v4-crece-platform-coupon-lab';
  if(row.pricing_policy_version===couponPolicy||snapshot.policyVersion===couponPolicy){
    const a=snapshot.couponApplication as Record<string,unknown>|undefined;
    if(row.pricing_policy_version!==couponPolicy||snapshot.policyVersion!==couponPolicy||
      row.payment_method!=='stripe'||!['pickup','delivery'].includes(row.fulfillment)||row.currency!=='MXN'||
      (row.fulfillment==='pickup'&&(delivery!=='0'||tip!=='0'))||
      (row.fulfillment==='delivery'&&(delivery==='0'||snapshot.fulfillment!=='delivery'||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_NATIVE_DELIVERY_COUPON_OPERATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_OPERATION_ONLY'))||!a||typeof a!=='object'||Array.isArray(a)||
      !isMinor(a.discountMinor)||!isMinor(a.originalTotalMinor)||!isMinor(a.customerTotalMinor)||
      !Number.isSafeInteger(a.percentBps)||Number(a.percentBps)<100||Number(a.percentBps)>5000||
      a.originalTotalMinor!==String(original)||snapshot.originalTotalMinor!==String(original)||
      a.customerTotalMinor!==row.total_minor||snapshot.totalMinor!==row.total_minor||
      BigInt(a.discountMinor)<=0n||BigInt(a.discountMinor)>BigInt(items)||
      BigInt(a.discountMinor)!==(BigInt(items)*BigInt(Number(a.percentBps))+5000n)/10000n||
      original-BigInt(a.discountMinor)<=0n)
      throw new OrderServiceError('RECEIPT_UNAVAILABLE');
    discountMinor=a.discountMinor;
  }else if(snapshot.couponApplication!==undefined||snapshot.originalTotalMinor!==undefined){
    throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  }
  if(lines.reduce((sum,line)=>sum+BigInt(line.lineTotalMinor),0n)!==BigInt(items)||
    original-BigInt(discountMinor??'0')!==BigInt(row.total_minor))
    throw new OrderServiceError('RECEIPT_UNAVAILABLE');
  return {
    orderId:row.id,status:row.status,paymentMethod:row.payment_method,
    paymentStatus:row.payment_status,currency:row.currency,
    fulfillment:row.fulfillment,itemsMinor:items,serviceFeeMinor:service,
    deliveryFeeMinor:delivery,tipMinor:tip,totalMinor:row.total_minor,...(discountMinor?{discountMinor}:{}),lines
  };
}
