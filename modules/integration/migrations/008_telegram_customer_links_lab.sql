-- Internal Telegram identity association for the isolated pilot only.
-- No raw Telegram IDs, tokens, payment permissions, or customer profile copies.
BEGIN;
DO $gate$
BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M11_TELEGRAM_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.customer_identity_links') IS NULL THEN
  RAISE EXCEPTION 'M11_MIGRATION_003_REQUIRED';
 END IF;
END $gate$;
CREATE TABLE tala_integration_v2.telegram_customer_links (
 bot_id bigint NOT NULL CHECK(bot_id>0),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 m4_user_id uuid NOT NULL REFERENCES tala_integration_v2.customer_identity_links(m4_user_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 UNIQUE(bot_id,m4_user_id)
);
CREATE TABLE tala_integration_v2.telegram_customer_revocations (
 bot_id bigint NOT NULL,
 subject_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_customer_links(bot_id,subject_hash)
);
CREATE TRIGGER trg_m11_telegram_links_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_customer_links
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_m11_telegram_revocations_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_customer_revocations
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
