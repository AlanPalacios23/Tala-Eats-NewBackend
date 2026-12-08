/** M4 authenticated merchant + M6 exact store staff authorization.
 * Internal LAB only. No public endpoint, cross-database atomicity or live authority. */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {tx,access} from '../../restaurants/src/db.js';
import {setModifierGroupsLab,validateModifierGroups} from '../../../src/modules/whatsapp/modifiers.ts';
import {retailerId} from '../../../src/modules/whatsapp/meta-catalog.ts';
import type {OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
import type {WhatsAppLabConfig} from '../../../src/modules/whatsapp/db.ts';
type Config={whatsapp:WhatsAppLabConfig,usersPool:Pool,restaurantsPool:Pool,usersPasswordPepper:Buffer};
async function check(pool:Pool,name:string){
 const r=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
}
export async function configureMerchantModifiersLab(config:Config,input:{sessionToken:string,ref:OfferRef,groups:unknown}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M12_LAB_ONLY');
 retailerId(input.ref);const groups=validateModifierGroups(input.groups);
 await check(config.usersPool,'tala_users_v2_test');await check(config.restaurantsPool,'tala_restaurants_v2_test');
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['merchant']});
 // M6 staff must be explicitly assigned; an M4 role alone is insufficient.
 await tx(config.restaurantsPool,async c=>{
  await access(c,input.ref.storeId,actor.userId,['owner','manager']);
  const r=await c.query("SELECT 1 FROM tala_restaurants_v2.branches b JOIN tala_restaurants_v2.variants v ON v.store_id=b.store_id JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id WHERE b.store_id=$1::uuid AND b.id=$2::uuid AND v.id=$3::uuid AND b.city='tala' AND b.is_active AND v.is_active AND p.is_active AND p.archived_at IS NULL",[input.ref.storeId,input.ref.branchId,input.ref.variantId]);
  if(r.rowCount!==1)throw Error('M12_MODIFIER_SCOPE_DENIED');
 },true);
 // Separate databases: LAB proof is a point-in-time check, not a transactional
 // commercial grant. Future M6-owned writer/audit required before live.
 return setModifierGroupsLab(config.whatsapp,input.ref,groups);
}
