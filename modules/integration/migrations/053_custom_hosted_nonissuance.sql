-- Reuse the existing pickup nonissuance fence for custom review orders.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE OR REPLACE FUNCTION tala_integration_v2.guard_native_food_pickup_nonissuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
  SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i
  WHERE i.intent_id=NEW.intent_id AND i.state='payment_created' AND i.m1_order_id=NEW.order_id AND i.m8_payment_id=NEW.payment_id
  AND i.idempotency_key ~ '^(native-food-pickup-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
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
CREATE OR REPLACE FUNCTION tala_integration_v2.guard_native_food_pickup_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id AND idempotency_key ~ '^(native-food-pickup-|custom-review-)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}) THEN
  PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=NEW.intent_id)
   OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id AND state='payment_created')
   OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=NEW.intent_id AND expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'NATIVE_FOOD_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
) THEN
  PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=NEW.intent_id)
   OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id AND state='payment_created')
   OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_windows WHERE intent_id=NEW.intent_id AND expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'NATIVE_FOOD_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
COMMIT;
