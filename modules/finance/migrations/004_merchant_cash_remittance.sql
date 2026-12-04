-- M3: append-only cash merchant remittance accounting, LAB only.
-- Evidence is authorized by M11; no bank settlement, provider payout or LIVE.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_finance_v2_test','tala_finance_v2_lab') THEN
  RAISE EXCEPTION 'FINANCE_LAB_ONLY';
 END IF;
END $guard$;
CREATE TABLE tala_finance_v2.merchant_cash_remittances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 original_journal_id uuid NOT NULL UNIQUE,
 order_id uuid NOT NULL UNIQUE,
 restaurant_id uuid NOT NULL,
 driver_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
 source_event_key text NOT NULL UNIQUE CHECK(source_event_key ~ '^[a-f0-9]{64}$'),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 lines jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(original_journal_id,order_id,restaurant_id)
  REFERENCES tala_finance_v2.journals(id,order_id,restaurant_id)
);
CREATE FUNCTION tala_finance_v2.verify_merchant_cash_remittance()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
 j tala_finance_v2.journals%ROWTYPE;
 expected jsonb;
BEGIN
 SELECT * INTO j FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF NOT FOUND OR j.order_id<>NEW.order_id OR j.restaurant_id<>NEW.restaurant_id
   OR j.snapshot_hash<>NEW.snapshot_hash OR j.snapshot->>'fulfillment'<>'delivery'
   OR (j.snapshot->>'merchantPayableMinor')::bigint<>NEW.amount_minor
   OR EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals WHERE original_journal_id=j.id)
   OR NOT EXISTS(SELECT 1 FROM tala_finance_v2.driver_held_claims c WHERE c.original_journal_id=j.id
     AND c.driver_id=NEW.driver_id AND c.amount_minor=(j.snapshot->>'driverPayableMinor')::bigint)
 THEN RAISE EXCEPTION 'FINANCE_CASH_REMITTANCE_INVALID' USING ERRCODE='23514'; END IF;
 expected:=jsonb_build_array(
   jsonb_build_object('accountCode','liability.merchant_pending','partyId',j.restaurant_id::text,'side','debit','amountMinor',NEW.amount_minor::text),
   jsonb_build_object('accountCode','asset.external_clearing_pending','side','credit','amountMinor',NEW.amount_minor::text));
 IF NEW.lines IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'FINANCE_CASH_REMITTANCE_INVALID' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_finance_cash_remittance_check BEFORE INSERT ON tala_finance_v2.merchant_cash_remittances
 FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_merchant_cash_remittance();
CREATE TRIGGER trg_finance_cash_remittance_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.merchant_cash_remittances
 FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();

-- Serialize against the same original journal lock even for direct SQL.
CREATE FUNCTION tala_finance_v2.reject_reversal_after_cash_remittance()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 PERFORM 1 FROM tala_finance_v2.journals WHERE id=NEW.original_journal_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM tala_finance_v2.merchant_cash_remittances WHERE original_journal_id=NEW.original_journal_id) THEN
  RAISE EXCEPTION 'FINANCE_CASH_REMITTANCE_ALREADY_POSTED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_finance_reversal_cash_guard BEFORE INSERT ON tala_finance_v2.held_reversals
 FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_reversal_after_cash_remittance();

CREATE VIEW tala_finance_v2.cash_remittance_postings AS
 SELECT r.id AS remittance_id,r.original_journal_id,r.order_id,r.restaurant_id,r.recorded_at,
  p.line->>'accountCode' AS account_code,p.line->>'partyId' AS party_id,p.line->>'side' AS side,
  (p.line->>'amountMinor')::bigint AS amount_minor
 FROM tala_finance_v2.merchant_cash_remittances r CROSS JOIN LATERAL jsonb_array_elements(r.lines) p(line);
CREATE OR REPLACE VIEW tala_finance_v2.merchant_pending_balances AS
 WITH movements AS (
  SELECT party_id::uuid AS restaurant_id,amount_minor::numeric AS minor FROM tala_finance_v2.postings WHERE account_code='liability.merchant_pending'
  UNION ALL SELECT party_id::uuid,-amount_minor::numeric FROM tala_finance_v2.reversal_postings WHERE account_code='liability.merchant_pending'
  UNION ALL SELECT party_id::uuid,-amount_minor::numeric FROM tala_finance_v2.cash_remittance_postings WHERE account_code='liability.merchant_pending'
 ) SELECT restaurant_id,sum(minor)::bigint AS pending_minor,0::bigint AS available_minor FROM movements GROUP BY restaurant_id;
CREATE OR REPLACE VIEW tala_finance_v2.held_liabilities AS
 WITH movements AS (
  SELECT account_code,amount_minor::numeric AS minor FROM tala_finance_v2.postings WHERE side='credit'
  UNION ALL SELECT account_code,-amount_minor::numeric FROM tala_finance_v2.reversal_postings WHERE side='debit'
  UNION ALL SELECT account_code,-amount_minor::numeric FROM tala_finance_v2.cash_remittance_postings WHERE side='debit'
 ) SELECT account_code,sum(minor)::bigint AS held_minor FROM movements GROUP BY account_code;
COMMIT;
