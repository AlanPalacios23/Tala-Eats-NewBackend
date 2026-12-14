/** Owner-scoped compare-and-set for durable group drafts. The caller holds
 * the existing table/operation locks and has already verified identity, price
 * and review fences. This is a second write-time version fence, not an auth port.
 */
import type {PoolClient} from 'pg';
import {IntegrationError} from '../src/events.js';
export async function writeOwnGroupDraft(c:PoolClient,input:{sessionId:string;customerId:string;expectedVersion:number;lines:readonly unknown[];customLines:readonly unknown[]}){
 const {sessionId,customerId,expectedVersion,lines,customLines}=input;
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=2147483646)throw new IntegrationError('DINE_IN_GROUP_VERSION_INVALID');
 const version=expectedVersion+1;
 const values=[sessionId,customerId,version,JSON.stringify(lines),JSON.stringify(customLines)];
 const result=expectedVersion===0
  ?await c.query(`INSERT INTO tala_integration_v2.dine_in_group_cart_contributions(session_id,customer_id,version,lines,custom_lines)
    VALUES($1,$2,$3,$4::jsonb,$5::jsonb) ON CONFLICT(session_id,customer_id) DO NOTHING`,values)
  :await c.query(`UPDATE tala_integration_v2.dine_in_group_cart_contributions
    SET version=$3,lines=$4::jsonb,custom_lines=$5::jsonb,updated_at=clock_timestamp()
    WHERE session_id=$1 AND customer_id=$2 AND version=$6`,[...values,expectedVersion]);
 if(result.rowCount!==1)throw new IntegrationError('DINE_IN_GROUP_VERSION_CONFLICT');
 return version;
}
