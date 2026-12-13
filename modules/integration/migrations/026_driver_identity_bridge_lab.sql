BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
 IF to_regclass('tala_integration_v2.merchant_identity_links') IS NULL THEN RAISE EXCEPTION 'M11_MIGRATION_020_REQUIRED'; END IF;
END $guard$;
CREATE TABLE tala_integration_v2.driver_identity_links(
 m4_user_id uuid PRIMARY KEY,
 m1_driver_id uuid NOT NULL UNIQUE,
 proof_method text NOT NULL DEFAULT 'dual_active_sessions_lab' CHECK(proof_method='dual_active_sessions_lab'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.driver_identity_revocations(
 m4_user_id uuid PRIMARY KEY REFERENCES tala_integration_v2.driver_identity_links(m4_user_id),
 operation_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_m11_driver_links_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.driver_identity_links
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_m11_driver_revocations_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.driver_identity_revocations
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
