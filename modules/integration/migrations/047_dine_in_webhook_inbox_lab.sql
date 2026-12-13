-- Original authenticated TEST envelopes, encrypted by the host. No payment
-- authority resides here; existing M8/M11 reconcilers own all state changes.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'DINE_IN_WEBHOOK_INBOX_DB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_webhook_inbox (
 event_id text PRIMARY KEY CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 intent_id uuid NOT NULL REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 event_kind text NOT NULL CHECK(event_kind IN ('checkout.session.completed','checkout.session.expired','payment_intent.succeeded','refund.created','refund.updated','refund.failed')),
 body_hash text NOT NULL CHECK(body_hash ~ '^[a-f0-9]{64}$'),
 received_ms bigint NOT NULL CHECK(received_ms>0),
 envelope bytea NOT NULL CHECK(octet_length(envelope) BETWEEN 29 AND 100000),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ix_dine_in_webhook_inbox_intent ON tala_integration_v2.dine_in_webhook_inbox(intent_id,event_kind,received_at);
CREATE TRIGGER trg_dine_in_webhook_inbox_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_webhook_inbox FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_webhook_inbox FROM PUBLIC;
COMMIT;
