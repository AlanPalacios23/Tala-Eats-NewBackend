-- Corporate quote workflow, LAB only. Not an order, reservation or charge.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_CRECE_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_loyalty_lab_accounts') IS NULL THEN
  RAISE EXCEPTION 'M11_CRECE_016_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_corporate_lab_requests(
 id uuid PRIMARY KEY,
 customer_id uuid NOT NULL, store_id uuid NOT NULL, branch_id uuid NOT NULL,
 draft_id uuid NOT NULL, revision integer NOT NULL,
 people integer NOT NULL CHECK(people BETWEEN 5 AND 1000),
 pickup_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(draft_id,revision) REFERENCES tala_integration_v2.crece_feature_draft_versions(draft_id,revision)
);
CREATE INDEX crece_corporate_lab_customer ON tala_integration_v2.crece_corporate_lab_requests(customer_id,id);
CREATE INDEX crece_corporate_lab_store ON tala_integration_v2.crece_corporate_lab_requests(store_id,id);
CREATE TABLE tala_integration_v2.crece_corporate_lab_quotes(
 request_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_corporate_lab_requests(id),
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 unit_minor bigint NOT NULL CHECK(unit_minor BETWEEN 100 AND 1000000),
 items_minor bigint NOT NULL CHECK(items_minor BETWEEN 100 AND 100000000),
 commission_minor bigint NOT NULL CHECK(commission_minor>=0),
 merchant_minor bigint NOT NULL CHECK(merchant_minor>=0),
 service_minor bigint NOT NULL CHECK(service_minor>=0),
 total_minor bigint NOT NULL CHECK(total_minor=items_minor+service_minor),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(merchant_minor+commission_minor=items_minor)
);
CREATE TABLE tala_integration_v2.crece_corporate_lab_decisions(
 request_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_corporate_lab_requests(id),
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('accepted','declined','cancelled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crece_corporate_lab_requests','crece_corporate_lab_quotes','crece_corporate_lab_decisions'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON tala_integration_v2.%I FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change()',t);
 END LOOP;
END $triggers$;
COMMIT;
