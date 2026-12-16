-- A local native pickup may have M1/M8 committed before its Checkout window.
-- Only the trusted TEST coordinator can supply the original expired M6 deadline.
-- Preserve migration 050 and serialize fence/window/claim on the intent row.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
ALTER TABLE tala_integration_v2.native_food_pickup_nonissuance ADD COLUMN hold_expires_at timestamptz;
ALTER TABLE tala_integration_v2.native_food_pickup_nonissuance ADD CONSTRAINT native_food_missing_window_expiry CHECK(hold_expires_at IS NULL OR reason='expired');
CREATE OR REPLACE FUNCTION tala_integration_v2.guard_native_food_pickup_nonissuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
  SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i
  WHERE i.intent_id=NEW.intent_id AND i.state='payment_created' AND i.m1_order_id=NEW.order_id AND i.m8_payment_id=NEW.payment_id
  AND i.idempotency_key ~ '^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND (
   (NEW.hold_expires_at IS NULL AND EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_windows w WHERE w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id AND (NEW.reason='cancel_before_issue' OR w.expires_at<=clock_timestamp())))
   OR (NEW.reason='expired' AND NEW.hold_expires_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_windows w WHERE w.intent_id=i.intent_id))
  )
 ) OR EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=NEW.intent_id)
 OR EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=NEW.intent_id)
 OR EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=NEW.intent_id)
 THEN RAISE EXCEPTION 'NATIVE_FOOD_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION tala_integration_v2.guard_native_food_window_after_nonissuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=NEW.intent_id)
 THEN RAISE EXCEPTION 'NATIVE_FOOD_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_native_food_window_after_nonissuance BEFORE INSERT ON tala_integration_v2.hosted_checkout_windows FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.guard_native_food_window_after_nonissuance();
COMMIT;
