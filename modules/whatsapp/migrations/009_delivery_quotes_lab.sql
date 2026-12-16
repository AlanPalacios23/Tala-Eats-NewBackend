BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M14_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.delivery_drafts (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 cart_digest text NOT NULL CHECK(cart_digest ~ '^[a-f0-9]{64}$'),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 quote jsonb CHECK(quote IS NULL OR jsonb_typeof(quote)='object'),
 confirmed_at timestamptz,
 CHECK(confirmed_at IS NULL OR quote IS NOT NULL)
);
REVOKE ALL ON TABLE tala_whatsapp_v2.delivery_drafts FROM PUBLIC;
COMMIT;
