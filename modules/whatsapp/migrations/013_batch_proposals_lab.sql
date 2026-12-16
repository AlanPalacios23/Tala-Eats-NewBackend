BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M13_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.batch_proposals (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 proof_hash text NOT NULL CHECK(proof_hash ~ '^[a-f0-9]{64}$'),
 draft_hash text NOT NULL CHECK(draft_hash ~ '^[a-f0-9]{64}$'),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 2 AND 3),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
REVOKE ALL ON TABLE tala_whatsapp_v2.batch_proposals FROM PUBLIC;
COMMIT;
