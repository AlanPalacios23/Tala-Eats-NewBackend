BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M13_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.guest_tastes (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 tastes jsonb NOT NULL CHECK(jsonb_typeof(tastes)='array' AND jsonb_array_length(tastes)<=3),
 expires_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE tala_whatsapp_v2.guest_tastes FROM PUBLIC;
COMMIT;
