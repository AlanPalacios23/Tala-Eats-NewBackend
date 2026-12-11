BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_integration_v2.telegram_order_location_shares(
 order_id uuid PRIMARY KEY, driver_id uuid NOT NULL, bot_id bigint NOT NULL,
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[0-9a-f]{64}$'),
 sequence bigint NOT NULL CHECK(sequence>0), expires_at timestamptz NOT NULL,
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_operator_links(bot_id,subject_hash)
);
COMMIT;
