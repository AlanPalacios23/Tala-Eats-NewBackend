-- M3 LAB: recorded staff receipt of platform cash, not bank reconciliation.
BEGIN;
DO $guard$ BEGIN
 IF current_database() NOT IN ('tala_finance_v2_test','tala_finance_v2_lab') THEN RAISE EXCEPTION 'FINANCE_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_finance_v2.platform_cash_receipts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 original_journal_id uuid NOT NULL UNIQUE,
 order_id uuid NOT NULL UNIQUE,
 restaurant_id uuid NOT NULL,
 driver_id uuid NOT NULL,
 staff_id uuid NOT NULL,
 operation_id uuid NOT NULL UNIQUE,
 evidence_sha256 text NOT NULL UNIQUE CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 lines jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(original_journal_id,order_id,restaurant_id) REFERENCES tala_finance_v2.journals(id,order_id,restaurant_id)
);
CREATE FUNCTION tala_finance_v2.verify_platform_cash_receipt()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE j tala_finance_v2.journals%ROWTYPE; expected jsonb;
BEGIN
 SELECT * INTO j FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF NOT FOUND OR j.order_id<>NEW.order_id OR j.restaurant_id<>NEW.restaurant_id OR j.snapshot_hash<>NEW.snapshot_hash
 OR j.snapshot->>'fulfillment'<>'delivery' OR (j.snapshot->>'platformGrossMinor')::bigint<>NEW.amount_minor
 OR NOT EXISTS(SELECT 1 FROM tala_finance_v2.driver_cash_retentions t WHERE t.original_journal_id=j.id AND t.driver_id=NEW.driver_id AND t.platform_due_minor=NEW.amount_minor)
 OR EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=j.id)
 THEN RAISE EXCEPTION 'FINANCE_PLATFORM_CASH_RECEIPT_INVALID' USING ERRCODE='23514'; END IF;
 expected:=jsonb_build_array(
 jsonb_build_object('accountCode','asset.platform_cash_received_lab','side','debit','amountMinor',NEW.amount_minor::text),
 jsonb_build_object('accountCode','asset.external_clearing_pending','side','credit','amountMinor',NEW.amount_minor::text));
 IF NEW.lines IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FINANCE_PLATFORM_CASH_RECEIPT_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_platform_cash_receipt_check BEFORE INSERT ON tala_finance_v2.platform_cash_receipts FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_platform_cash_receipt();
CREATE TRIGGER trg_platform_cash_receipt_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.platform_cash_receipts FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();
CREATE VIEW tala_finance_v2.platform_cash_receipt_postings AS
 SELECT r.id AS receipt_id,r.original_journal_id,r.order_id,r.restaurant_id,r.driver_id,r.recorded_at,
 p.line->>'accountCode' AS account_code,p.line->>'side' AS side,(p.line->>'amountMinor')::bigint AS amount_minor
 FROM tala_finance_v2.platform_cash_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) p(line);
CREATE OR REPLACE VIEW tala_finance_v2.driver_cash_platform_due AS
 SELECT t.driver_id,sum(t.platform_due_minor-COALESCE(r.amount_minor,0))::bigint AS due_minor
 FROM tala_finance_v2.driver_cash_retentions t LEFT JOIN tala_finance_v2.platform_cash_receipts r ON r.original_journal_id=t.original_journal_id GROUP BY t.driver_id;
COMMIT;
