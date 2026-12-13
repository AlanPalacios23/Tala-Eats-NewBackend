-- Atomic claim of one frozen review by the canonical M11 checkout intent.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_GROUP_CONSUMPTION_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_group_checkout_claims (
 review_id uuid PRIMARY KEY REFERENCES tala_integration_v2.dine_in_group_reviews(review_id),
 intent_id uuid NOT NULL UNIQUE REFERENCES tala_integration_v2.dine_in_checkout_bindings(intent_id),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER trg_dine_in_group_checkout_claim_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_group_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_group_checkout_claims FROM PUBLIC;
COMMIT;
