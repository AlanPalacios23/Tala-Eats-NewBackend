-- TEST-only immutable payout observation; not bank settlement or a journal movement.
BEGIN;
DO $guard$ BEGIN
 IF current_database() NOT IN ('tala_finance_v2_test','tala_finance_v2_lab') THEN RAISE EXCEPTION 'FINANCE_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_finance_v2.stripe_test_payout_evidence(
 payout_id text PRIMARY KEY CHECK(payout_id ~ '^po_[A-Za-z0-9]{4,128}$'),
 payout_balance_transaction_id text NOT NULL UNIQUE CHECK(payout_balance_transaction_id ~ '^txn_[A-Za-z0-9]{4,128}$'),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000),
 arrival_date bigint NOT NULL CHECK(arrival_date BETWEEN 1 AND 4102444800),
 item_count integer NOT NULL CHECK(item_count BETWEEN 1 AND 10),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_finance_v2.stripe_test_payout_members(
 posting_id uuid PRIMARY KEY REFERENCES tala_finance_v2.stripe_test_charge_postings(id),
 payout_id text NOT NULL REFERENCES tala_finance_v2.stripe_test_payout_evidence(payout_id),
 charge_id text NOT NULL UNIQUE CHECK(charge_id ~ '^ch_[A-Za-z0-9]{4,128}$')
);
CREATE INDEX stripe_test_payout_members_payout_idx ON tala_finance_v2.stripe_test_payout_members(payout_id);
CREATE FUNCTION tala_finance_v2.verify_stripe_test_payout_cohort()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE h tala_finance_v2.stripe_test_payout_evidence%ROWTYPE; n bigint; net numeric; collision boolean;
BEGIN
 SELECT * INTO STRICT h FROM tala_finance_v2.stripe_test_payout_evidence WHERE payout_id=NEW.payout_id FOR UPDATE;
 SELECT count(*),coalesce(sum(s.net_minor),0),coalesce(bool_or(s.balance_transaction_id=h.payout_balance_transaction_id),false)
 INTO n,net,collision
 FROM tala_finance_v2.stripe_test_payout_members m JOIN tala_finance_v2.stripe_test_charge_postings s ON s.id=m.posting_id
 WHERE m.payout_id=h.payout_id;
 IF n<>h.item_count OR net<>h.amount_minor OR collision THEN
  RAISE EXCEPTION 'FINANCE_STRIPE_PAYOUT_COHORT_INVALID' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $fn$;
CREATE CONSTRAINT TRIGGER trg_stripe_payout_total AFTER INSERT ON tala_finance_v2.stripe_test_payout_evidence
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_stripe_test_payout_cohort();
CREATE CONSTRAINT TRIGGER trg_stripe_payout_members_total AFTER INSERT ON tala_finance_v2.stripe_test_payout_members
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.verify_stripe_test_payout_cohort();
CREATE TRIGGER trg_stripe_payout_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.stripe_test_payout_evidence
 FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();
CREATE TRIGGER trg_stripe_payout_member_immutable BEFORE UPDATE OR DELETE ON tala_finance_v2.stripe_test_payout_members
 FOR EACH ROW EXECUTE FUNCTION tala_finance_v2.reject_journal_mutation();
COMMIT;
