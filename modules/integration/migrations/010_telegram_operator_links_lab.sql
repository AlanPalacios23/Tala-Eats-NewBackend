-- Isolated Telegram operator associations; never provisions roles or memberships.
BEGIN;
DO $gate$
BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M11_TELEGRAM_LAB_ONLY';
 END IF;
END $gate$;
CREATE TABLE tala_integration_v2.telegram_operator_links (
 bot_id bigint NOT NULL CHECK(bot_id>0),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 m1_account_id uuid NOT NULL,
 role text NOT NULL CHECK(role IN ('merchant','driver')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 UNIQUE(bot_id,m1_account_id)
);
CREATE TABLE tala_integration_v2.telegram_operator_revocations (
 bot_id bigint NOT NULL,
 subject_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_operator_links(bot_id,subject_hash)
);
CREATE TRIGGER trg_m11_telegram_operator_links_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_operator_links
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_m11_telegram_operator_revocations_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_operator_revocations
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
