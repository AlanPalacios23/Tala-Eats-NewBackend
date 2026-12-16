BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_NOTICES_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_integration_v2.dine_in_telegram_notices(
 intent_id uuid NOT NULL REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 status text NOT NULL CHECK(status IN ('received','confirmed','preparing','ready','delivered','cancelled')),
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intent_id,status)
);
REVOKE ALL ON tala_integration_v2.dine_in_telegram_notices FROM PUBLIC;
COMMIT;
