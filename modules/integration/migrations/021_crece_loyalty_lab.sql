-- Synthetic loyalty rehearsal only; no monetary reward or customer PII.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_CRECE_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_marketing_lab_funds') IS NULL THEN
  RAISE EXCEPTION 'M11_CRECE_015_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_loyalty_lab_accounts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL, customer_ref uuid NOT NULL,
 draft_id uuid NOT NULL, revision integer NOT NULL,
 rate integer NOT NULL CHECK(rate BETWEEN 1 AND 100),
 max_points integer NOT NULL CHECK(max_points BETWEEN 100 AND 100000),
 expires_days integer NOT NULL CHECK(expires_days BETWEEN 30 AND 365),
 UNIQUE(store_id,customer_ref),
 FOREIGN KEY(draft_id,revision) REFERENCES tala_integration_v2.crece_feature_draft_versions(draft_id,revision)
);
CREATE TABLE tala_integration_v2.crece_loyalty_lab_consents(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES tala_integration_v2.crece_loyalty_lab_accounts(id),
 operation_id uuid NOT NULL UNIQUE,
 opted_in boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.crece_loyalty_lab_credits(
 id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES tala_integration_v2.crece_loyalty_lab_accounts(id),
 order_ref uuid NOT NULL UNIQUE,
 paid_products_minor bigint NOT NULL CHECK(paid_products_minor BETWEEN 1 AND 100000000),
 points integer NOT NULL CHECK(points BETWEEN 0 AND 100000),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 UNIQUE(id,account_id)
);
CREATE TABLE tala_integration_v2.crece_loyalty_lab_consumptions(
 id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES tala_integration_v2.crece_loyalty_lab_accounts(id),
 points integer NOT NULL CHECK(points BETWEEN 1 AND 100000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(id,account_id)
);
CREATE TABLE tala_integration_v2.crece_loyalty_lab_allocations(
 consumption_id uuid NOT NULL, credit_id uuid NOT NULL, account_id uuid NOT NULL,
 points integer NOT NULL CHECK(points BETWEEN 1 AND 100000),
 PRIMARY KEY(consumption_id,credit_id),
 FOREIGN KEY(consumption_id,account_id) REFERENCES tala_integration_v2.crece_loyalty_lab_consumptions(id,account_id),
 FOREIGN KEY(credit_id,account_id) REFERENCES tala_integration_v2.crece_loyalty_lab_credits(id,account_id)
);
CREATE INDEX crece_loyalty_lab_credit_expiry ON tala_integration_v2.crece_loyalty_lab_credits(account_id,expires_at,id);
CREATE INDEX crece_loyalty_lab_alloc_credit ON tala_integration_v2.crece_loyalty_lab_allocations(credit_id);
CREATE INDEX crece_loyalty_lab_consent_latest ON tala_integration_v2.crece_loyalty_lab_consents(account_id,seq DESC);
DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crece_loyalty_lab_accounts','crece_loyalty_lab_consents','crece_loyalty_lab_credits','crece_loyalty_lab_consumptions','crece_loyalty_lab_allocations'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON tala_integration_v2.%I FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change()',t);
 END LOOP;
END $triggers$;
COMMIT;
