-- M12 LAB1 only; no production migration.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN
  RAISE EXCEPTION 'M12_LAB_DB_ONLY';
 END IF;
END $$;
CREATE SCHEMA tala_whatsapp_v2;
CREATE TABLE tala_whatsapp_v2.inbox (
 message_hash text PRIMARY KEY CHECK(message_hash ~ '^[a-f0-9]{64}$'),
 payload_hash text NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
 encrypted_payload bytea NOT NULL CHECK(octet_length(encrypted_payload) BETWEEN 29 AND 65536),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON SCHEMA tala_whatsapp_v2 FROM PUBLIC;
REVOKE ALL ON TABLE tala_whatsapp_v2.inbox FROM PUBLIC;
COMMIT;
