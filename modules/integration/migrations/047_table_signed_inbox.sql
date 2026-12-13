BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_INBOX_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_integration_v2.table_signed_inbox(
 intent_id uuid NOT NULL REFERENCES tala_integration_v2.hosted_checkout_claims(intent_id),
 kind text NOT NULL CHECK(kind IN ('checkout.session.completed','checkout.session.expired','payment_intent.succeeded')),
 event_id text NOT NULL CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 sealed bytea NOT NULL CHECK(octet_length(sealed) BETWEEN 29 AND 100000),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(intent_id,kind),
 UNIQUE(event_id)
);
CREATE INDEX table_signed_inbox_expiry ON tala_integration_v2.table_signed_inbox(expires_at);
REVOKE ALL ON tala_integration_v2.table_signed_inbox FROM PUBLIC;
COMMIT;
