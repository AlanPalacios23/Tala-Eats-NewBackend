BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.food_drafts (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 choices jsonb NOT NULL CHECK(jsonb_typeof(choices)='array' AND jsonb_array_length(choices)<=8),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines)<=20),
 choices_until timestamptz NOT NULL,
 cart_until timestamptz NOT NULL
);
REVOKE ALL ON TABLE tala_whatsapp_v2.food_drafts FROM PUBLIC;
COMMIT;
