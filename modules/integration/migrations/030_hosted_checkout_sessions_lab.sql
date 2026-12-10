BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_integration_v2.hosted_checkout_claims(
 intent_id uuid PRIMARY KEY REFERENCES tala_integration_v2.hosted_checkout_windows(intent_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.hosted_checkout_sessions(
 intent_id uuid PRIMARY KEY REFERENCES tala_integration_v2.hosted_checkout_claims(intent_id),
 session_id text NOT NULL UNIQUE CHECK(session_id ~ '^cs_test_[A-Za-z0-9_]+
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_hosted_claim_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_hosted_session_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_sessions FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_hosted_claim_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_hosted_session_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_sessions FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_hosted_claim_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_hosted_session_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_sessions FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_hosted_claim_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_hosted_session_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.hosted_checkout_sessions FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
