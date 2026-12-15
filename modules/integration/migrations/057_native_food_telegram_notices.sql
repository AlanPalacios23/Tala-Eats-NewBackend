-- Durable current-state notice receipts for native Food, never table orders.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_integration_v2.native_food_telegram_notices (
 intent_id uuid NOT NULL REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 status text NOT NULL CHECK(status IN ('received','confirmed','preparing','ready','picked_up','on_the_way','delivered','cancelled')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intent_id,status)
);
COMMIT;
