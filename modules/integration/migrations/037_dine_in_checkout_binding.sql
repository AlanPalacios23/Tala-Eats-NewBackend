-- Bind the existing Stripe checkout intent to an authorized table visit.
-- No second order, payment, or checkout state machine.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_BINDING_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_integration_v2.stripe_test_checkout_intents
 ADD CONSTRAINT stripe_intent_dine_in_scope_unique UNIQUE(intent_id,m4_customer_id,store_id,branch_id);
CREATE TABLE tala_integration_v2.dine_in_checkout_bindings (
 intent_id uuid PRIMARY KEY,
 session_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 store_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 review_digest text NOT NULL CHECK(review_digest ~ '^[a-f0-9]{64}$'),
 expected_total_minor bigint NOT NULL CHECK(expected_total_minor BETWEEN 1 AND 100000000),
 review_expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(intent_id,customer_id,store_id,branch_id)
  REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id,m4_customer_id,store_id,branch_id),
 FOREIGN KEY(store_id,branch_id,session_id)
  REFERENCES tala_integration_v2.dine_in_sessions(store_id,branch_id,id),
 FOREIGN KEY(session_id,customer_id)
  REFERENCES tala_integration_v2.dine_in_participants(session_id,customer_id)
);
CREATE INDEX dine_in_checkout_session_idx ON tala_integration_v2.dine_in_checkout_bindings(session_id,intent_id);
CREATE TRIGGER trg_dine_in_checkout_binding_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.dine_in_checkout_bindings FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_checkout_bindings FROM PUBLIC;
COMMIT;
