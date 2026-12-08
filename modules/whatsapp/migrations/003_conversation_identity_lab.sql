-- M12 LAB3: pseudonymous conversation state and one-time identity pairing.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.conversations (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 topic text NOT NULL CHECK(topic IN ('home','catalog','orders','help','link')),
 last_provider_second bigint NOT NULL CHECK(last_provider_second BETWEEN 1000000000 AND 9999999999),
 last_message_hash text NOT NULL CHECK(last_message_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_whatsapp_v2.pairing_challenges (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 code_hash text NOT NULL UNIQUE CHECK(code_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
CREATE TABLE tala_whatsapp_v2.customer_links (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 m4_customer_id uuid NOT NULL UNIQUE,
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 CHECK(revoked_at IS NULL OR revoked_at>=linked_at)
);
REVOKE ALL ON ALL TABLES IN SCHEMA tala_whatsapp_v2 FROM PUBLIC;
COMMIT;
