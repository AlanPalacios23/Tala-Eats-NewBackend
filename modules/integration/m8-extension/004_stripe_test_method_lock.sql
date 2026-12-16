-- M8 additive laboratory guard, outside pinned source tree.
-- No hosted session executor or provider evidence ingestion enabled here.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_payments_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M8_METHOD_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_payments_v2.stripe_test_methods (
 payment_id uuid PRIMARY KEY REFERENCES tala_payments_v2.payments(id),
 method text NOT NULL CHECK(method IN ('payment_intent','hosted_checkout')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Record any existing PI operations before enabling the mutual exclusion.
INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method)
 SELECT payment_id,'payment_intent' FROM tala_payments_v2.stripe_test_intents;
CREATE TRIGGER trg_m8_test_methods_immutable BEFORE UPDATE OR DELETE
 ON tala_payments_v2.stripe_test_methods FOR EACH ROW
 EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE FUNCTION tala_payments_v2.guard_method_claim() RETURNS trigger
 LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
 SELECT state,provider,provider_ref INTO p FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT FOUND OR p.state<>'pending' OR p.provider_ref IS NOT NULL OR
    (NEW.method='hosted_checkout' AND p.provider<>'simulated_lab') OR
    (NEW.method='payment_intent' AND p.provider<>'stripe_test') THEN
  RAISE EXCEPTION 'M8_METHOD_NOT_ELIGIBLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_m8_method_claim_guard BEFORE INSERT ON tala_payments_v2.stripe_test_methods
 FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_method_claim();
CREATE FUNCTION tala_payments_v2.guard_pi_method() RETURNS trigger
 LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id) THEN
  INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES(NEW.payment_id,'payment_intent');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='payment_intent') THEN
  RAISE EXCEPTION 'M8_METHOD_CONFLICT' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_m8_pi_method_guard BEFORE INSERT ON tala_payments_v2.stripe_test_intents
 FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_pi_method();
-- Until hosted evidence reconciliation is implemented, freeze the M8 payment
-- rather than allowing simulated settlement or a second provider operation.
CREATE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger
 LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN
  RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_m8_hosted_payment_frozen BEFORE UPDATE ON tala_payments_v2.payments
 FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.freeze_hosted_payment();
COMMIT;
