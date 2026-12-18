-- Temporary capacity holds for scheduled pickup; no stock, payment or order writes.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'tala_integration_v2_test' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF; END $guard$;
CREATE TABLE tala_integration_v2.crece_scheduled_capacity_holds(
 hold_id uuid PRIMARY KEY,
 store_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 customer_ref uuid NOT NULL,
 draft_id uuid NOT NULL REFERENCES tala_integration_v2.crece_feature_drafts(id),
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 100),
 prep_starts_at timestamptz NOT NULL,
 pickup_at timestamptz NOT NULL CHECK(pickup_at>prep_starts_at),
 configured_capacity integer NOT NULL CHECK(configured_capacity BETWEEN 1 AND 100),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes' AND expires_at<=prep_starts_at)
);
CREATE INDEX crece_scheduled_capacity_branch ON tala_integration_v2.crece_scheduled_capacity_holds(store_id,branch_id,prep_starts_at,pickup_at,expires_at);
CREATE TABLE tala_integration_v2.crece_scheduled_capacity_cancellations(
 hold_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_scheduled_capacity_holds(hold_id),
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER crece_scheduled_capacity_holds_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.crece_scheduled_capacity_holds FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER crece_scheduled_capacity_cancellations_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.crece_scheduled_capacity_cancellations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.crece_scheduled_capacity_holds,tala_integration_v2.crece_scheduled_capacity_cancellations FROM PUBLIC;
COMMIT;
