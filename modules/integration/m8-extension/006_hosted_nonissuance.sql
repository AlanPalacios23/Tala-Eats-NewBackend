-- Separate local non-issuance proof; NEVER synthesize a Stripe event or session.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_payments_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M8_METHOD_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_payments_v2.hosted_test_nonissuance(
 payment_id uuid PRIMARY KEY REFERENCES tala_payments_v2.stripe_test_methods(payment_id),
 intent_id uuid NOT NULL UNIQUE,
 order_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION tala_payments_v2.guard_hosted_nonissuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND order_ref::text=NEW.order_id::text AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout')
 OR EXISTS(SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM tala_payments_v2.verified_facts WHERE payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=NEW.payment_id)
 THEN RAISE EXCEPTION 'M8_HOSTED_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_hosted_nonissuance_guard BEFORE INSERT ON tala_payments_v2.hosted_test_nonissuance FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_hosted_nonissuance();
CREATE TRIGGER trg_hosted_nonissuance_immutable BEFORE UPDATE OR DELETE ON tala_payments_v2.hosted_test_nonissuance FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE OR REPLACE FUNCTION tala_payments_v2.guard_hosted_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout') OR EXISTS(SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=NEW.payment_id) THEN RAISE EXCEPTION 'M8_HOSTED_TERMINAL_NOT_ELIGIBLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN RETURN NEW; END IF;
 SELECT terminal_state,stripe_intent_id INTO e FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=OLD.id;
 IF NOT FOUND AND EXISTS(SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=OLD.id) AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND OLD.provider_ref IS NULL AND NEW.provider_ref IS NULL
 AND NEW.order_ref=OLD.order_ref AND NEW.customer_ref=OLD.customer_ref AND NEW.amount_cents=OLD.amount_cents AND NEW.currency=OLD.currency THEN RETURN NEW; END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514'; END IF;
 IF e.terminal_state='expired' AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND NEW.provider_ref IS NULL THEN RETURN NEW; END IF;
 IF e.terminal_state='paid' AND OLD.state='pending' AND (
  (OLD.provider='simulated_lab' AND NEW.provider='stripe_test' AND NEW.state='pending' AND NEW.provider_ref IS NULL)
  OR (OLD.provider='stripe_test' AND NEW.provider='stripe_test' AND NEW.provider_ref=e.stripe_intent_id AND NEW.state IN ('pending','succeeded') AND EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents i WHERE i.payment_id=OLD.id AND i.stripe_intent_id=e.stripe_intent_id))
 ) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
END $$;

REVOKE ALL ON tala_payments_v2.hosted_test_nonissuance FROM PUBLIC;
COMMIT;
