-- Durable mutually exclusive decision: claim provider session OR cancel locally.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_integration_v2.dine_in_hosted_nonissuance(
 intent_id uuid PRIMARY KEY REFERENCES tala_integration_v2.dine_in_checkout_bindings(intent_id),
 order_id uuid NOT NULL UNIQUE,
 payment_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION tala_integration_v2.guard_dine_in_nonissuance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Same row lock for both decisions, including callers outside the TS port.
 PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
  SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.dine_in_checkout_bindings b USING(intent_id)
  WHERE i.intent_id=NEW.intent_id AND i.state='payment_created' AND i.m1_order_id=NEW.order_id AND i.m8_payment_id=NEW.payment_id AND b.review_expires_at<=clock_timestamp()
 ) OR EXISTS(SELECT 1 FROM tala_integration_v2.hosted_checkout_claims WHERE intent_id=NEW.intent_id)
 THEN RAISE EXCEPTION 'DINE_IN_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_dine_in_nonissuance_guard BEFORE INSERT ON tala_integration_v2.dine_in_hosted_nonissuance FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.guard_dine_in_nonissuance();
CREATE TRIGGER trg_dine_in_nonissuance_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_hosted_nonissuance FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE FUNCTION tala_integration_v2.guard_dine_in_hosted_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=NEW.intent_id) THEN
  PERFORM 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance WHERE intent_id=NEW.intent_id)
   OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=NEW.intent_id AND state='payment_created')
  THEN RAISE EXCEPTION 'DINE_IN_NONISSUANCE_CONFLICT' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_dine_in_hosted_claim_guard BEFORE INSERT ON tala_integration_v2.hosted_checkout_claims FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.guard_dine_in_hosted_claim();
REVOKE ALL ON tala_integration_v2.dine_in_hosted_nonissuance FROM PUBLIC;
COMMIT;
