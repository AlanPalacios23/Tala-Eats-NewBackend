-- Permanent consumption after verified signed TEST payment and held accounting.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'tala_integration_v2_test' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF; END $guard$;
CREATE TABLE tala_integration_v2.crece_coupon_lab_consumptions(
 hold_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_coupon_lab_applications(hold_id),
 order_id uuid NOT NULL UNIQUE,
 payment_id uuid NOT NULL UNIQUE,
 journal_id uuid NOT NULL UNIQUE,
 event_id text NOT NULL UNIQUE CHECK(length(event_id) BETWEEN 8 AND 256),
 consumed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_crece_coupon_consumption_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_coupon_lab_consumptions FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.crece_coupon_lab_consumptions FROM PUBLIC;
COMMIT;
