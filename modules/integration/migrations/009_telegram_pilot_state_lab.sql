-- Private synthetic Telegram pilot, existing M11 database only.
BEGIN;
DO $gate$
BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M11_TELEGRAM_LAB_ONLY';
 END IF;
END $gate$;
CREATE TABLE tala_integration_v2.telegram_pilot_state (
 bot_id bigint PRIMARY KEY CHECK(bot_id>0),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 records jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK(jsonb_typeof(records)='object' AND octet_length(records::text)<=262144),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMIT;
