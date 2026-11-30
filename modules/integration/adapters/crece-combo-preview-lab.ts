/** Crece combo quote rehearsal using the actual M6 catalog.
 * No publication, stock reservation, checkout or payment. The trusted LAB
 * host supplies a persisted proposal and branch identity; no public route.
 */
import type {Pool} from 'pg';
import {readOfferSnapshot} from '../../restaurants/src/catalog.js';
import {getBranchAvailability} from '../../restaurants/src/stores.js';
import {quoteOrder} from '../../../src/modules/orders/pricing.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
import {IntegrationError,validUuid} from '../src/events.js';

const fail=(code:string):never=>{throw new IntegrationError(code);};
type Variant={variantId:string;quantity:number};
export async function previewCreceComboLab(config:{integrationPool:Pool;restaurantsPool:Pool},
 input:{storeId:string;branchId:string;draftId:string;revision:number;quantity:number}){
 if(process.env.NODE_ENV==='production'||
    process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  return fail('M11_CRECE_COMMERCIAL_DISABLED');
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId),
  draftId=validUuid(input.draftId);
 if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100||
    !Number.isSafeInteger(input.quantity)||input.quantity<1||input.quantity>100)
  return fail('M11_CRECE_COMBO_INPUT_INVALID');
 const [integration,restaurants]=await Promise.all([
  config.integrationPool.query<{db:string}>('SELECT current_database() AS db'),
  config.restaurantsPool.query<{db:string}>('SELECT current_database() AS db')]);
 if(integration.rows[0]?.db!=='tala_integration_v2_test'||
    restaurants.rows[0]?.db!=='tala_restaurants_v2_test')
  return fail('M11_CRECE_LAB_ONLY');
 const draft=await config.integrationPool.query<{revision:number;proposal:unknown}>(
  'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d '+
  'JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
  "WHERE d.id=$1::uuid AND d.store_id=$2::uuid AND d.feature_id='combos' "+
  'ORDER BY v.revision DESC LIMIT 1',[draftId,storeId]);
 const row=draft.rows[0]??fail('M11_CRECE_DRAFT_NOT_FOUND');
 if(row.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
 const proposal=normalizeCreceDraft('combos',row.proposal);
 const variants=proposal.variants as Variant[];
 const at=new Date();
 const availability=await getBranchAvailability(config.restaurantsPool,{storeId,branchId,at})
  .catch(()=>null);
 if(!availability?.pickupAvailable)return fail('M11_CRECE_COMBO_BRANCH_UNAVAILABLE');
 const lines=await Promise.all(variants.map(async v=>{
  const offer=await readOfferSnapshot(config.restaurantsPool,{storeId,branchId,variantId:v.variantId,at})
   .catch(()=>null);
  if(!offer||offer.store_id!==storeId||offer.branch_id!==branchId||
     offer.variant_id!==v.variantId||offer.available!==true||offer.currency!=='MXN'||
     offer.track_stock!==true||!Number.isSafeInteger(offer.stock_quantity)||
     offer.stock_quantity<0||typeof offer.price_cents!=='string'||
     !/^(0|[1-9]\d{0,11})$/.test(offer.price_cents))
   return fail('M11_CRECE_COMBO_OFFER_UNAVAILABLE');
  return Object.freeze({variantId:v.variantId,name:offer.product_name+' — '+offer.variant_label,
   quantityPerCombo:v.quantity,requiredStock:v.quantity*input.quantity,
   availableStock:offer.stock_quantity,version:offer.variant_version,
   unitMinor:offer.price_cents,capacity:Math.floor(offer.stock_quantity/v.quantity)});
 }));
 const availableCombos=Math.min(...lines.map(l=>l.capacity));
 if(availableCombos<input.quantity)return fail('M11_CRECE_COMBO_STOCK_INSUFFICIENT');
 const individual=lines.reduce((sum,line)=>sum+BigInt(line.unitMinor)*BigInt(line.quantityPerCombo),0n);
 const price=BigInt(proposal.priceMinor as number);
 if(price>individual)return fail('M11_CRECE_COMBO_PRICE_ABOVE_INDIVIDUAL');
 // Company-funded promotion: price is the customer product amount, not
 // the merchant's base. Keep original item fees and restaurant payable.
 const q=quoteOrder({lines:[{unitMinor:individual,quantity:input.quantity}],fulfillment:'pickup',
  deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 const subsidy=(individual-price)*BigInt(input.quantity);
 const platform=q.platformGrossMinor-subsidy;
 const total=q.totalMinor-subsidy;
 if(total!==q.merchantPayableMinor+platform)return fail('M11_CRECE_COMBO_ALLOCATION_INVALID');
 return Object.freeze({storeId,branchId,draftId,revision:row.revision,title:proposal.title as string,
  quantity:input.quantity,availableCombos,lines,individualUnitMinor:String(individual),
  comboUnitMinor:String(price),savingsMinor:String((individual-price)*BigInt(input.quantity)),
  currency:'MXN' as const,itemsMinor:String(q.itemsMinor),
  merchantCommissionMinor:String(q.merchantCommissionMinor),
  merchantPayableMinor:String(q.merchantPayableMinor),serviceFeeMinor:String(q.serviceFeeMinor),
  financing:'platform_funded_original_fee_base' as const,
  platformSubsidyMinor:String(subsidy),illustrativePlatformNetMinor:String(platform),
  additionalPlatformFundingMinor:String(platform<0n?-platform:0n),
  illustrativeTotalMinor:String(total),checkedAt:at.toISOString(),
  published:false as const,stockReserved:false as const,commercialReady:false as const});
}
