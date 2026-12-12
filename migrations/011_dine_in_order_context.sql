-- Forward-only M1 native dine-in order context; no backfill, no checkout activation.
-- The M11 coordinator must authenticate the table session and bind it before
-- calling a future transactional checkout. Cross-database IDs are references,
-- not foreign keys or authorization proofs.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'tala_core_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_SCHEMA_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_core_v2.orders
 DROP CONSTRAINT orders_fulfillment_check,
 ADD CONSTRAINT orders_fulfillment_check CHECK (fulfillment IN ('pickup','delivery','dine_in')),
 ADD COLUMN dine_in_store_id uuid,
 ADD COLUMN dine_in_branch_id uuid,
 ADD COLUMN dine_in_table_id uuid,
 ADD COLUMN dine_in_session_id uuid;
ALTER TABLE tala_core_v2.orders ADD CONSTRAINT orders_dine_in_context_check CHECK (
 (fulfillment <> 'dine_in' AND dine_in_store_id IS NULL AND dine_in_branch_id IS NULL
  AND dine_in_table_id IS NULL AND dine_in_session_id IS NULL)
 OR
 (fulfillment = 'dine_in' AND dine_in_store_id IS NOT NULL AND dine_in_branch_id IS NOT NULL
  AND dine_in_table_id IS NOT NULL AND dine_in_session_id IS NOT NULL
  AND payment_method = 'stripe' AND delivery_address IS NULL
  AND status NOT IN ('assigned','picked_up','on_the_way')
  AND (status NOT IN ('received','confirmed','preparing','ready','delivered') OR payment_status='paid')
  AND (status <> 'awaiting_payment' OR payment_status='pending')
  AND pricing_policy_version = 'dine-in-2026-12-v1-17pct-7pct-cap2500'
  AND (price_snapshot->>'fulfillment') IS NOT DISTINCT FROM 'dine_in'
  AND (price_snapshot->>'policyVersion') IS NOT DISTINCT FROM pricing_policy_version
  AND (price_snapshot->>'deliveryFeeMinor') IS NOT DISTINCT FROM '0'
  AND (price_snapshot->>'driverPayableMinor') IS NOT DISTINCT FROM '0'
  AND (price_snapshot->>'tipMinor') IS NOT DISTINCT FROM '0'
  AND (price_snapshot->>'totalMinor') IS NOT DISTINCT FROM total_minor::text)
);
CREATE FUNCTION tala_core_v2.prevent_dine_in_context_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.dine_in_store_id IS DISTINCT FROM OLD.dine_in_store_id
 OR NEW.dine_in_branch_id IS DISTINCT FROM OLD.dine_in_branch_id
 OR NEW.dine_in_table_id IS DISTINCT FROM OLD.dine_in_table_id
 OR NEW.dine_in_session_id IS DISTINCT FROM OLD.dine_in_session_id THEN
  RAISE EXCEPTION 'DINE_IN_ORDER_CONTEXT_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_dine_in_context_immutable BEFORE UPDATE ON tala_core_v2.orders
 FOR EACH ROW EXECUTE FUNCTION tala_core_v2.prevent_dine_in_context_mutation();
CREATE INDEX idx_dine_in_order_session ON tala_core_v2.orders
 (dine_in_store_id,dine_in_branch_id,dine_in_session_id,created_at,id)
 WHERE fulfillment='dine_in';
COMMIT;
