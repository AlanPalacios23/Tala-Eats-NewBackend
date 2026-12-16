BEGIN;
DO $$ BEGIN IF current_database()<>'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF; END $$;
CREATE TABLE tala_whatsapp_v2.registration_interest (
 sender_hash text NOT NULL CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 role text NOT NULL CHECK(role IN ('customer','merchant','driver')),
 status text NOT NULL DEFAULT 'interest_only' CHECK(status='interest_only'),
 consent_version text NOT NULL CHECK(consent_version='demo-interest-v1'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(sender_hash,role)
);
REVOKE ALL ON TABLE tala_whatsapp_v2.registration_interest FROM PUBLIC;
COMMIT;
