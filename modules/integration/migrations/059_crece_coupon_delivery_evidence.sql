-- Reuse one coupon application / consumption ledger across pickup and delivery.
-- Retain a real foreign key for each evidence source; historical pickup rows
-- remain valid without rewriting their immutable evidence or applications.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF;
END $guard$;
ALTER TABLE tala_integration_v2.crece_coupon_lab_applications
 ADD COLUMN delivery_evidence_id uuid UNIQUE REFERENCES tala_integration_v2.native_food_custom_delivery_evidence(operation_id),
 ADD COLUMN pickup_evidence_id uuid GENERATED ALWAYS AS (CASE WHEN delivery_evidence_id IS NULL THEN evidence_id ELSE NULL END) STORED REFERENCES tala_integration_v2.telegram_custom_checkout_reviews(id),
 ADD CONSTRAINT crece_coupon_application_evidence_match CHECK(delivery_evidence_id IS NULL OR delivery_evidence_id=evidence_id);
-- Only remove the old pickup-only FK after its replacement has validated
-- existing rows. The original evidence_id uniqueness remains unchanged.
ALTER TABLE tala_integration_v2.crece_coupon_lab_applications
 DROP CONSTRAINT crece_coupon_lab_applications_evidence_id_fkey;
COMMIT;
