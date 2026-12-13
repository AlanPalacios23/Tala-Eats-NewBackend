-- RC25A: verified merchant identity pairs; no role or membership provisioning.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_assisted_remediations') IS NULL THEN
  RAISE EXCEPTION 'M11_MIGRATION_019_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.merchant_identity_links(
 m4_user_id uuid PRIMARY KEY,
 m1_merchant_id uuid NOT NULL UNIQUE,
 proof_method text NOT NULL DEFAULT 'dual_active_sessions_lab' CHECK(proof_method='dual_active_sessions_lab'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.merchant_identity_revocations(
 m4_user_id uuid PRIMARY KEY REFERENCES tala_integration_v2.merchant_identity_links(m4_user_id),
 operation_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_m11_merchant_links_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.merchant_identity_links FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_m11_merchant_revocations_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.merchant_identity_revocations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
