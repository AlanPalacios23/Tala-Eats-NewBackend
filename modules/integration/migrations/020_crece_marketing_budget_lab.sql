-- Isolated marketing budget rehearsal, never a cash balance or journal.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_CRECE_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_coupon_lab_rules') IS NULL THEN
  RAISE EXCEPTION 'M11_CRECE_014_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_marketing_lab_funds(
 id uuid PRIMARY KEY,
 budget_minor bigint NOT NULL CHECK(budget_minor BETWEEN 1 AND 10000000000),
 store_cap_minor bigint NOT NULL CHECK(store_cap_minor BETWEEN 1 AND budget_minor),
 customer_cap_minor bigint NOT NULL CHECK(customer_cap_minor BETWEEN 1 AND budget_minor),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.crece_marketing_lab_campaigns(
 id uuid PRIMARY KEY,
 fund_id uuid NOT NULL REFERENCES tala_integration_v2.crece_marketing_lab_funds(id),
 store_id uuid NOT NULL,
 draft_id uuid NOT NULL UNIQUE,
 revision integer NOT NULL,
 budget_minor bigint NOT NULL CHECK(budget_minor BETWEEN 1 AND 100000000),
 starts_on date NOT NULL,
 ends_on date NOT NULL CHECK(ends_on>=starts_on),
 FOREIGN KEY(draft_id,revision) REFERENCES tala_integration_v2.crece_feature_draft_versions(draft_id,revision)
);
CREATE TABLE tala_integration_v2.crece_marketing_lab_holds(
 id uuid PRIMARY KEY,
 campaign_id uuid NOT NULL REFERENCES tala_integration_v2.crece_marketing_lab_campaigns(id),
 fund_id uuid NOT NULL REFERENCES tala_integration_v2.crece_marketing_lab_funds(id),
 customer_ref uuid NOT NULL,
 checkout_ref uuid NOT NULL,
 subsidy_minor bigint NOT NULL CHECK(subsidy_minor BETWEEN 1 AND 100000000),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+interval '15 minutes'),
 UNIQUE(fund_id,checkout_ref)
);
CREATE INDEX crece_marketing_lab_fund_holds ON tala_integration_v2.crece_marketing_lab_holds(fund_id,expires_at);
CREATE TABLE tala_integration_v2.crece_marketing_lab_outcomes(
 hold_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_marketing_lab_holds(id),
 operation_id uuid NOT NULL UNIQUE,
 outcome text NOT NULL CHECK(outcome IN ('released','simulated_spent')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crece_marketing_lab_funds','crece_marketing_lab_campaigns','crece_marketing_lab_holds','crece_marketing_lab_outcomes'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON tala_integration_v2.%I FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change()',t);
 END LOOP;
END $triggers$;
COMMIT;
