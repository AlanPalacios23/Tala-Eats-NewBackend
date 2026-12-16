BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.bot_navigation (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 selected_space text NOT NULL CHECK(selected_space IN ('customer','merchant','driver')),
 expires_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE tala_whatsapp_v2.bot_navigation FROM PUBLIC;
COMMIT;
