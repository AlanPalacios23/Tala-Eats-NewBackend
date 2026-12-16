-- Private synthetic consent evidence; retained only in the disposable M11 database.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M11_TELEGRAM_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_integration_v2.telegram_demo_consent_events (
 bot_id bigint NOT NULL REFERENCES tala_integration_v2.telegram_pilot_state(bot_id),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 state_revision bigint NOT NULL CHECK(state_revision>0),
 kind text NOT NULL CHECK(kind IN ('accepted','withdrawn')),
 policy_version text NOT NULL CHECK(policy_version ~ '^private-demo-[0-9]{4}-[0-9]{2}-v[0-9]{1,4}$'),
 terms_hash text NOT NULL CHECK(terms_hash ~ '^[a-f0-9]{64}$'),
 privacy_hash text NOT NULL CHECK(privacy_hash ~ '^[a-f0-9]{64}$'),
 accepted_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash,state_revision)
);
CREATE TRIGGER trg_telegram_demo_consent_immutable BEFORE UPDATE OR DELETE
 ON tala_integration_v2.telegram_demo_consent_events FOR EACH ROW
 EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
