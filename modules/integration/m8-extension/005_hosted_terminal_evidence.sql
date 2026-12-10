-- Additive M8 extension, only isolated TEST; keep the independent PI lock.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_payments_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M8_METHOD_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_payments_v2.hosted_test_terminal_evidence(
 payment_id uuid PRIMARY KEY REFERENCES tala_payments_v2.stripe_test_methods(payment_id),
 session_id text NOT NULL UNIQUE CHECK(session_id ~ '^cs_test_[A-Za-z0-9_]+
 event_id text NOT NULL UNIQUE CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 event_hash text NOT NULL CHECK(event_hash ~ '^[a-f0-9]{64}$'),
 terminal_state text NOT NULL CHECK(terminal_state IN ('paid','expired')),
 stripe_intent_id text UNIQUE CHECK(stripe_intent_id ~ '^pi_[A-Za-z0-9]{4,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((terminal_state='paid')=(stripe_intent_id IS NOT NULL))
);
CREATE TRIGGER trg_hosted_terminal_immutable BEFORE UPDATE OR DELETE ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE FUNCTION tala_payments_v2.guard_hosted_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout') THEN RAISE EXCEPTION 'M8_HOSTED_TERMINAL_NOT_ELIGIBLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_hosted_terminal_guard BEFORE INSERT ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_hosted_terminal();
CREATE OR REPLACE FUNCTION tala_payments_v2.guard_pi_method() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id) THEN
  INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES(NEW.payment_id,'payment_intent');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='payment_intent') AND NOT EXISTS(
  SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e WHERE e.payment_id=NEW.payment_id AND e.terminal_state='paid' AND e.stripe_intent_id=NEW.stripe_intent_id AND NEW.attached_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'M8_METHOD_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN RETURN NEW; END IF;
 SELECT terminal_state,stripe_intent_id INTO e FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=OLD.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514'; END IF;
 IF e.terminal_state='expired' AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND NEW.provider_ref IS NULL THEN RETURN NEW; END IF;
 IF e.terminal_state='paid' AND OLD.state='pending' AND (
  (OLD.provider='simulated_lab' AND NEW.provider='stripe_test' AND NEW.state='pending' AND NEW.provider_ref IS NULL)
  OR (OLD.provider='stripe_test' AND NEW.provider='stripe_test' AND NEW.provider_ref=e.stripe_intent_id AND NEW.state IN ('pending','succeeded') AND EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents i WHERE i.payment_id=OLD.id AND i.stripe_intent_id=e.stripe_intent_id))
 ) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
END $$;
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 event_id text NOT NULL UNIQUE CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 event_hash text NOT NULL CHECK(event_hash ~ '^[a-f0-9]{64}$'),
 terminal_state text NOT NULL CHECK(terminal_state IN ('paid','expired')),
 stripe_intent_id text UNIQUE CHECK(stripe_intent_id ~ '^pi_[A-Za-z0-9]{4,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((terminal_state='paid')=(stripe_intent_id IS NOT NULL))
);
CREATE TRIGGER trg_hosted_terminal_immutable BEFORE UPDATE OR DELETE ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE FUNCTION tala_payments_v2.guard_hosted_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout') THEN RAISE EXCEPTION 'M8_HOSTED_TERMINAL_NOT_ELIGIBLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_hosted_terminal_guard BEFORE INSERT ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_hosted_terminal();
CREATE OR REPLACE FUNCTION tala_payments_v2.guard_pi_method() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id) THEN
  INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES(NEW.payment_id,'payment_intent');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='payment_intent') AND NOT EXISTS(
  SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e WHERE e.payment_id=NEW.payment_id AND e.terminal_state='paid' AND e.stripe_intent_id=NEW.stripe_intent_id AND NEW.attached_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'M8_METHOD_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN RETURN NEW; END IF;
 SELECT terminal_state,stripe_intent_id INTO e FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=OLD.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514'; END IF;
 IF e.terminal_state='expired' AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND NEW.provider_ref IS NULL THEN RETURN NEW; END IF;
 IF e.terminal_state='paid' AND OLD.state='pending' AND (
  (OLD.provider='simulated_lab' AND NEW.provider='stripe_test' AND NEW.state='pending' AND NEW.provider_ref IS NULL)
  OR (OLD.provider='stripe_test' AND NEW.provider='stripe_test' AND NEW.provider_ref=e.stripe_intent_id AND NEW.state IN ('pending','succeeded') AND EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents i WHERE i.payment_id=OLD.id AND i.stripe_intent_id=e.stripe_intent_id))
 ) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
END $$;
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 event_id text NOT NULL UNIQUE CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 event_hash text NOT NULL CHECK(event_hash ~ '^[a-f0-9]{64}$'),
 terminal_state text NOT NULL CHECK(terminal_state IN ('paid','expired')),
 stripe_intent_id text UNIQUE CHECK(stripe_intent_id ~ '^pi_[A-Za-z0-9]{4,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((terminal_state='paid')=(stripe_intent_id IS NOT NULL))
);
CREATE TRIGGER trg_hosted_terminal_immutable BEFORE UPDATE OR DELETE ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE FUNCTION tala_payments_v2.guard_hosted_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout') THEN RAISE EXCEPTION 'M8_HOSTED_TERMINAL_NOT_ELIGIBLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_hosted_terminal_guard BEFORE INSERT ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_hosted_terminal();
CREATE OR REPLACE FUNCTION tala_payments_v2.guard_pi_method() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id) THEN
  INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES(NEW.payment_id,'payment_intent');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='payment_intent') AND NOT EXISTS(
  SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e WHERE e.payment_id=NEW.payment_id AND e.terminal_state='paid' AND e.stripe_intent_id=NEW.stripe_intent_id AND NEW.attached_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'M8_METHOD_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN RETURN NEW; END IF;
 SELECT terminal_state,stripe_intent_id INTO e FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=OLD.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514'; END IF;
 IF e.terminal_state='expired' AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND NEW.provider_ref IS NULL THEN RETURN NEW; END IF;
 IF e.terminal_state='paid' AND OLD.state='pending' AND (
  (OLD.provider='simulated_lab' AND NEW.provider='stripe_test' AND NEW.state='pending' AND NEW.provider_ref IS NULL)
  OR (OLD.provider='stripe_test' AND NEW.provider='stripe_test' AND NEW.provider_ref=e.stripe_intent_id AND NEW.state IN ('pending','succeeded') AND EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents i WHERE i.payment_id=OLD.id AND i.stripe_intent_id=e.stripe_intent_id))
 ) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
END $$;
COMMIT;
 AND length(session_id) BETWEEN 16 AND 264),
 event_id text NOT NULL UNIQUE CHECK(event_id ~ '^evt_[A-Za-z0-9]{4,128}$'),
 event_hash text NOT NULL CHECK(event_hash ~ '^[a-f0-9]{64}$'),
 terminal_state text NOT NULL CHECK(terminal_state IN ('paid','expired')),
 stripe_intent_id text UNIQUE CHECK(stripe_intent_id ~ '^pi_[A-Za-z0-9]{4,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((terminal_state='paid')=(stripe_intent_id IS NOT NULL))
);
CREATE TRIGGER trg_hosted_terminal_immutable BEFORE UPDATE OR DELETE ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.reject_immutable_change();
CREATE FUNCTION tala_payments_v2.guard_hosted_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id AND state='pending' AND provider='simulated_lab' AND provider_ref IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='hosted_checkout') THEN RAISE EXCEPTION 'M8_HOSTED_TERMINAL_NOT_ELIGIBLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_hosted_terminal_guard BEFORE INSERT ON tala_payments_v2.hosted_test_terminal_evidence FOR EACH ROW EXECUTE FUNCTION tala_payments_v2.guard_hosted_terminal();
CREATE OR REPLACE FUNCTION tala_payments_v2.guard_pi_method() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tala_payments_v2.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id) THEN
  INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES(NEW.payment_id,'payment_intent');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=NEW.payment_id AND method='payment_intent') AND NOT EXISTS(
  SELECT 1 FROM tala_payments_v2.hosted_test_terminal_evidence e WHERE e.payment_id=NEW.payment_id AND e.terminal_state='paid' AND e.stripe_intent_id=NEW.stripe_intent_id AND NEW.attached_at IS NOT NULL
 ) THEN RAISE EXCEPTION 'M8_METHOD_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tala_payments_v2.freeze_hosted_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=OLD.id AND method='hosted_checkout') THEN RETURN NEW; END IF;
 SELECT terminal_state,stripe_intent_id INTO e FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=OLD.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514'; END IF;
 IF e.terminal_state='expired' AND OLD.provider='simulated_lab' AND NEW.provider='simulated_lab' AND OLD.state='pending' AND NEW.state='canceled' AND NEW.provider_ref IS NULL THEN RETURN NEW; END IF;
 IF e.terminal_state='paid' AND OLD.state='pending' AND (
  (OLD.provider='simulated_lab' AND NEW.provider='stripe_test' AND NEW.state='pending' AND NEW.provider_ref IS NULL)
  OR (OLD.provider='stripe_test' AND NEW.provider='stripe_test' AND NEW.provider_ref=e.stripe_intent_id AND NEW.state IN ('pending','succeeded') AND EXISTS(SELECT 1 FROM tala_payments_v2.stripe_test_intents i WHERE i.payment_id=OLD.id AND i.stripe_intent_id=e.stripe_intent_id))
 ) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'M8_HOSTED_RECONCILIATION_DISABLED' USING ERRCODE='23514';
END $$;
COMMIT;
