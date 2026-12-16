-- Private synthetic enrollment association, never authorizes a role.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M11_TELEGRAM_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_integration_v2.telegram_demo_enrollments (
 bot_id bigint NOT NULL REFERENCES tala_integration_v2.telegram_pilot_state(bot_id),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 m4_user_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash)
);
CREATE TRIGGER trg_telegram_demo_enrollments_immutable BEFORE UPDATE OR DELETE
 ON tala_integration_v2.telegram_demo_enrollments FOR EACH ROW
 EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
