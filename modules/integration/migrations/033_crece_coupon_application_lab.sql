-- Immutable application of a held coupon to one M11 TEST checkout intent.
-- Not payment confirmation or posted financial journal.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'tala_integration_v2_test' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_coupon_lab_applications(
 hold_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_coupon_lab_holds(id),
 evidence_id uuid NOT NULL UNIQUE REFERENCES tala_integration_v2.telegram_custom_checkout_reviews(id),
 intent_id uuid NOT NULL UNIQUE REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 rule_id uuid NOT NULL REFERENCES tala_integration_v2.crece_coupon_lab_rules(id),
 actor_id uuid NOT NULL,
 original_total_minor bigint NOT NULL CHECK(original_total_minor>0),
 discount_minor bigint NOT NULL CHECK(discount_minor>0),
 customer_total_minor bigint NOT NULL CHECK(customer_total_minor>0),
 platform_net_minor bigint NOT NULL CHECK(platform_net_minor>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(original_total_minor=discount_minor+customer_total_minor)
);
CREATE TRIGGER trg_crece_coupon_application_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_coupon_lab_applications FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.crece_coupon_lab_applications FROM PUBLIC;
COMMIT;
