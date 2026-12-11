-- Explicit synthetic placement approval; no commercial billing or automatic promotion.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'tala_integration_v2_test' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF; END $guard$;
CREATE TABLE tala_integration_v2.crece_sponsored_directory_events(
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 operation_id uuid NOT NULL UNIQUE,
 store_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 approved boolean NOT NULL,
 priority smallint NOT NULL CHECK(priority BETWEEN 1 AND 10),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '31 days'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX crece_sponsored_directory_latest ON tala_integration_v2.crece_sponsored_directory_events(store_id,branch_id,sequence DESC);
CREATE TRIGGER crece_sponsored_directory_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.crece_sponsored_directory_events FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.crece_sponsored_directory_events FROM PUBLIC;
COMMIT;
