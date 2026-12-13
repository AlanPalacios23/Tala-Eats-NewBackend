BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_integration_v2.hosted_checkout_windows(
 intent_id uuid PRIMARY KEY REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 payment_id uuid NOT NULL UNIQUE,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_m11_hosted_checkout_windows_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_windows FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
