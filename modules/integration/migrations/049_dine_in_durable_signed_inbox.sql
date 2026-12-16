-- Keep only authenticated encrypted ingress evidence while the intent is unresolved.
-- Historical rows retain their original five-minute freshness requirement.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_DURABLE_INBOX_LAB_ONLY';
 END IF;
END $$;
ALTER TABLE tala_integration_v2.table_signed_inbox
 ADD COLUMN received_at_ms bigint,
 ADD COLUMN body_sha256 text,
 ADD CONSTRAINT table_signed_inbox_receipt_check CHECK (
  (received_at_ms IS NULL AND body_sha256 IS NULL)
  OR (received_at_ms IS NOT NULL AND received_at_ms>=0 AND body_sha256 IS NOT NULL AND body_sha256 ~ '^[a-f0-9]{64}$')
 );
COMMIT;
