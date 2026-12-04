-- M3 LAB: reclassify gross clearing into net Stripe receivable and fee expense.
-- No bank deposit, transfer, release of liabilities or payout.
BEGIN;
DO $guard$ BEGIN
 IF current_database() NOT IN ('tala_finance_v2_test','tala_finance_v2_lab') THEN RAISE EXCEPTION 'FINANCE_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_finance_v2.stripe_test_charge_postings(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 original_journal_id uuid NOT NULL UNIQUE,
 order_id uuid NOT NULL UNIQUE,
 restaurant_id uuid NOT NULL,
 payment_id uuid NOT NULL UNIQUE,
 balance_transaction_id text NOT NULL UNIQUE CHECK(balance_transaction_id ~ '^txn_[A-Za-z0-9]{4,128}$'),
 gross_minor bigint NOT NULL CHECK(gross_minor BETWEEN 1 AND 100000000),
 fee_minor bigint NOT NULL CHECK(fee_minor>=0),
 net_minor bigint NOT NULL CHECK(net_minor>=0),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 lines jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(gross_minor=fee_minor+net_minor),
 FOREIGN KEY(original_journal_id,order_id,restaurant_id) REFERENCES tala_finance_v2.journals(id,order_id,restaurant_id)
);
CREATE FUNCTION tala_finance_v2.verify_stripe_test_charge_posting()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE j tala_finance_v2.journals%ROWTYPE; expected jsonb;
BEGIN
 SELECT * INTO j FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF NOT FOUND OR j.order_id<>NEW.order_id OR j.restaurant_id<>NEW.restaurant_id OR j.snapshot_hash<>NEW.snapshot_hash
 OR j.snapshot->>'fulfillment'<>'delivery' OR (j.snapshot->>'totalMinor')::bigint<>NEW.gross_minor
 OR EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=j.id)
 OR EXISTS(SELECT 1 FROM tala_finance_v2.merchant_cash_remittances WHERE original_journal_id=j.id)
 OR NOT EXISTS(SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE original_journal_id=j.id)
 THEN RAISE EXCEPTION 'FINANCE_STRIPE_CHARGE_INVALID' USING ERRCODE='23514'; END IF;
 expected:=(CASE WHEN NEW.net_minor>0 THEN jsonb_build_array(jsonb_build_object('accountCode','asset.stripe_test_receivable','side','debit','amountMinor',NEW.net_minor::text)) ELSE '[]'::jsonb END)
 ||(CASE WHEN NEW.fee_minor>0 THEN jsonb_build_array(jsonb_build_object('accountCode','expense.stripe_test_processing','side','debit','amountMinor',NEW.fee_minor::text)) ELSE '[]'::jsonb END)
 ||jsonb_build_array(jsonb_build_object('accountCode','asset.external_clearing_pending','side','credit','amountMinor',NEW.gross_minor::text));
 IF NEW.lines IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FINANCE_STRIPE_CHARGE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_stripe_charge_check BEFORE INSERT ON tala_finance_v2.stripe_test_charge_postings FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_stripe_test_charge_posting();
CREATE TRIGGER trg_stripe_charge_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.stripe_test_charge_postings FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();
-- Same original lock prevents cash/Stripe crossover and incorrect full inversion.
CREATE FUNCTION tala_finance_v2.reject_cash_or_reversal_after_stripe_charge()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 PERFORM 1 FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=NEW.original_journal_id)
 THEN RAISE EXCEPTION 'FINANCE_STRIPE_CHARGE_ALREADY_POSTED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_cash_stripe_guard BEFORE INSERT ON tala_finance_v2.merchant_cash_remittances FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_cash_or_reversal_after_stripe_charge();
CREATE TRIGGER trg_reversal_stripe_guard BEFORE INSERT ON tala_finance_v2.held_reversals FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_cash_or_reversal_after_stripe_charge();
CREATE VIEW tala_finance_v2.stripe_test_charge_ledger AS
 SELECT s.id AS posting_id,s.order_id,s.payment_id,s.balance_transaction_id,s.recorded_at,
 p.line->>'accountCode' AS account_code,p.line->>'side' AS side,(p.line->>'amountMinor')::bigint AS amount_minor
 FROM tala_finance_v2.stripe_test_charge_postings s CROSS JOIN LATERAL jsonb_array_elements(s.lines) p(line);
COMMIT;
