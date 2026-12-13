-- Frozen, non-executable configured plan attached to the existing checkout intent.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_CONFIGURED_INTENT_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_integration_v2.dine_in_group_checkout_claims
 ADD CONSTRAINT dine_in_group_claim_pair_unique UNIQUE(review_id,intent_id);
CREATE TABLE tala_integration_v2.dine_in_configured_intent_plans (
 intent_id uuid PRIMARY KEY,
 review_id uuid NOT NULL UNIQUE,
 plan_digest text NOT NULL CHECK(plan_digest ~ '^[a-f0-9]{64}$'),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object' AND plan->>'checkoutAuthorized'='false'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(review_id,intent_id) REFERENCES tala_integration_v2.dine_in_group_checkout_claims(review_id,intent_id)
);
CREATE TRIGGER trg_dine_in_configured_intent_plan_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_configured_intent_plans
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_configured_intent_plans FROM PUBLIC;
COMMIT;
