-- Extend existing single pending Food checkout fence to native delivery.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
 IF EXISTS(SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents
  WHERE (idempotency_key LIKE 'native-food-pickup-%' OR idempotency_key LIKE 'custom-review-%' OR idempotency_key LIKE 'native-food-delivery-%')
  AND state IN ('started','reserved','order_created','payment_created','review')
  GROUP BY m1_buyer_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'NATIVE_FOOD_DUPLICATE_PENDING_REVIEW_REQUIRED'; END IF;
END $$;
DROP INDEX tala_integration_v2.ux_food_pickup_buyer_pending;
CREATE UNIQUE INDEX ux_food_pickup_buyer_pending
 ON tala_integration_v2.stripe_test_checkout_intents(m1_buyer_id)
 WHERE (idempotency_key LIKE 'native-food-pickup-%' OR idempotency_key LIKE 'custom-review-%' OR idempotency_key LIKE 'native-food-delivery-%')
 AND state IN ('started','reserved','order_created','payment_created','review');
COMMIT;
