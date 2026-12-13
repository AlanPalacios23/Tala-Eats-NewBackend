-- Crece coupon reservation rehearsal, isolated database only.
-- No actual checkout/customer mapping, no payments, no commercial redemption.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_CRECE_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_feature_draft_versions') IS NULL THEN
  RAISE EXCEPTION 'M11_CRECE_013_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_coupon_lab_rules(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL,
 draft_id uuid NOT NULL UNIQUE,
 revision integer NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z0-9_-]{4,16}$'),
 percent_bps integer NOT NULL CHECK(percent_bps BETWEEN 100 AND 5000),
 max_uses integer NOT NULL CHECK(max_uses BETWEEN 1 AND 10000),
 expires_on date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(draft_id,revision) REFERENCES
  tala_integration_v2.crece_feature_draft_versions(draft_id,revision),
 UNIQUE(store_id,code)
);
CREATE TABLE tala_integration_v2.crece_coupon_lab_holds(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 rule_id uuid NOT NULL REFERENCES tala_integration_v2.crece_coupon_lab_rules(id),
 checkout_ref uuid NOT NULL,
 operation_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '15 minutes'),
 UNIQUE(rule_id,checkout_ref)
);
CREATE INDEX crece_coupon_lab_holds_expiry ON
 tala_integration_v2.crece_coupon_lab_holds(rule_id,expires_at);
CREATE TABLE tala_integration_v2.crece_coupon_lab_releases(
 hold_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_coupon_lab_holds(id),
 operation_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_crece_coupon_lab_rules_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_coupon_lab_rules FOR EACH ROW
 EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_crece_coupon_lab_holds_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_coupon_lab_holds FOR EACH ROW
 EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_crece_coupon_lab_releases_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_coupon_lab_releases FOR EACH ROW
 EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
