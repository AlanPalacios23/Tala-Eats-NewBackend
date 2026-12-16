BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M13_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.semantic_memory (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 events jsonb NOT NULL CHECK(jsonb_typeof(events)='array' AND jsonb_array_length(events)<=8),
 expires_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE tala_whatsapp_v2.semantic_memory FROM PUBLIC;
COMMIT;
