-- Correct PostgreSQL regex repetition limit in retained synthetic checkout schema.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M13_LAB_DB_ONLY'; END IF;
END $$;
ALTER TABLE tala_whatsapp_v2.sim_checkout DROP CONSTRAINT sim_checkout_session_id_check;
ALTER TABLE tala_whatsapp_v2.sim_checkout ADD CONSTRAINT sim_checkout_session_id_check
 CHECK(session_id IS NULL OR (char_length(session_id) BETWEEN 16 AND 264 AND session_id ~ '^cs_test_[a-zA-Z0-9_]+$'));
COMMIT;
