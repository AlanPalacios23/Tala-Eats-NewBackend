// M1 order access requires the exact frozen M11 visit and buyer, not only its order ID.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function readScopedDineInOrder(pool,buyer,intent){
 const values=[intent?.m1_order_id,buyer,intent?.session_id,intent?.store_id,intent?.branch_id,intent?.table_id];
 if(!values.every(v=>typeof v==='string'&&uuid.test(v)))return null;
 const rows=(await pool.query(`SELECT id,status,payment_status,total_minor::text FROM tala_core_v2.orders
    WHERE id=$1 AND buyer_id=$2 AND dine_in_session_id=$3 AND dine_in_store_id=$4
    AND dine_in_branch_id=$5 AND dine_in_table_id=$6 AND fulfillment='dine_in'`,values)).rows;
 return rows.length===1?rows[0]:null;
}
