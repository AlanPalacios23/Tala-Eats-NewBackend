-- M3 LAB only: driver self-retention after merchant cash remittance.
BEGIN;
DO $guard$ BEGIN
 IF current_database() NOT IN ('tala_finance_v2_test','tala_finance_v2_lab') THEN RAISE EXCEPTION 'FINANCE_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_finance_v2.driver_cash_retentions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 original_journal_id uuid NOT NULL UNIQUE,
 order_id uuid NOT NULL UNIQUE,
 restaurant_id uuid NOT NULL,
 driver_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
 platform_due_minor bigint NOT NULL CHECK(platform_due_minor BETWEEN 0 AND 1000000000000),
 source_event_key text NOT NULL UNIQUE CHECK(source_event_key ~ '^[a-f0-9]{64}$'),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 lines jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(original_journal_id,order_id,restaurant_id) REFERENCES tala_finance_v2.journals(id,order_id,restaurant_id)
);
CREATE FUNCTION tala_finance_v2.verify_driver_cash_retention()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE j tala_finance_v2.journals%ROWTYPE; expected jsonb;
BEGIN
 SELECT * INTO j FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF NOT FOUND OR j.order_id<>NEW.order_id OR j.restaurant_id<>NEW.restaurant_id OR j.snapshot_hash<>NEW.snapshot_hash
 OR j.snapshot->>'fulfillment'<>'delivery'
 OR (j.snapshot->>'driverPayableMinor')::bigint<>NEW.amount_minor
 OR (j.snapshot->>'platformGrossMinor')::bigint<>NEW.platform_due_minor
 OR NOT EXISTS(SELECT 1 FROM tala_finance_v2.merchant_cash_remittances m WHERE m.original_journal_id=j.id AND m.driver_id=NEW.driver_id)
 OR NOT EXISTS(SELECT 1 FROM tala_finance_v2.driver_held_claims c WHERE c.original_journal_id=j.id AND c.driver_id=NEW.driver_id AND c.amount_minor=NEW.amount_minor)
 OR EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=j.id)
 THEN RAISE EXCEPTION 'FINANCE_DRIVER_CASH_RETENTION_INVALID' USING ERRCODE='23514'; END IF;
 expected:=jsonb_build_array(
 jsonb_build_object('accountCode','liability.delivery_held','side','debit','amountMinor',NEW.amount_minor::text),
 jsonb_build_object('accountCode','asset.external_clearing_pending','side','credit','amountMinor',NEW.amount_minor::text));
 IF NEW.lines IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FINANCE_DRIVER_CASH_RETENTION_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_driver_cash_retention_check BEFORE INSERT ON tala_finance_v2.driver_cash_retentions FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_driver_cash_retention();
CREATE TRIGGER trg_driver_cash_retention_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.driver_cash_retentions FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();
CREATE VIEW tala_finance_v2.driver_cash_retention_postings AS
 SELECT r.id AS retention_id,r.original_journal_id,r.order_id,r.restaurant_id,r.driver_id,r.recorded_at,
 p.line->>'accountCode' AS account_code,p.line->>'side' AS side,(p.line->>'amountMinor')::bigint AS amount_minor
 FROM tala_finance_v2.driver_cash_retentions r CROSS JOIN LATERAL jsonb_array_elements(r.lines) p(line);
CREATE OR REPLACE VIEW tala_finance_v2.driver_held_balances AS
 SELECT c.driver_id,sum(CASE WHEN r.id IS NULL AND t.id IS NULL THEN c.amount_minor ELSE 0 END)::bigint AS pending_minor,
 0::bigint AS available_minor FROM tala_finance_v2.driver_held_claims c
 LEFT JOIN tala_finance_v2.held_reversals r ON r.original_journal_id=c.original_journal_id
 LEFT JOIN tala_finance_v2.driver_cash_retentions t ON t.original_journal_id=c.original_journal_id GROUP BY c.driver_id;
CREATE OR REPLACE VIEW tala_finance_v2.held_liabilities AS
 WITH movements AS (
 SELECT account_code,amount_minor::numeric AS minor FROM tala_finance_v2.postings WHERE side='credit'
 UNION ALL SELECT account_code,-amount_minor::numeric FROM tala_finance_v2.reversal_postings WHERE side='debit'
 UNION ALL SELECT account_code,-amount_minor::numeric FROM tala_finance_v2.cash_remittance_postings WHERE account_code='liability.merchant_pending'
 UNION ALL SELECT account_code,-amount_minor::numeric FROM tala_finance_v2.driver_cash_retention_postings WHERE side='debit'
 ) SELECT account_code,sum(minor)::bigint AS held_minor FROM movements GROUP BY account_code;
CREATE VIEW tala_finance_v2.driver_cash_platform_due AS
 SELECT driver_id,sum(platform_due_minor)::bigint AS due_minor FROM tala_finance_v2.driver_cash_retentions GROUP BY driver_id;
COMMIT;
