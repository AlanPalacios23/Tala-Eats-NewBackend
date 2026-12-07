-- M12 LAB2 only.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.outbox (
 message_hash text PRIMARY KEY REFERENCES tala_whatsapp_v2.inbox(message_hash),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','accepted','uncertain','expired')),
 claim_id uuid,
 claimed_at timestamptz,
 provider_hash text CHECK(provider_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((state IN ('queued','expired') AND claim_id IS NULL AND claimed_at IS NULL AND provider_hash IS NULL)
 OR (state IN ('sending','uncertain') AND claim_id IS NOT NULL AND claimed_at IS NOT NULL AND provider_hash IS NULL)
 OR (state='accepted' AND claim_id IS NOT NULL AND claimed_at IS NOT NULL AND provider_hash IS NOT NULL))
);
CREATE INDEX whatsapp_outbox_queue_idx ON tala_whatsapp_v2.outbox(created_at,message_hash) WHERE state='queued';
REVOKE ALL ON TABLE tala_whatsapp_v2.outbox FROM PUBLIC;
COMMIT;
