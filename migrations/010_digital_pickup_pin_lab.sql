-- Private Stripe TEST pickup handoff evidence, distinct from cash custody.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DIGITAL_HANDOFF_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_core_v2.digital_pickup_pins (
 order_id uuid PRIMARY KEY REFERENCES tala_core_v2.orders(id),
 pin_salt text NOT NULL CHECK(pin_salt ~ '^[a-f0-9]{32}$'),
 pin_hash text NOT NULL CHECK(pin_hash ~ '^[a-f0-9]{128}$'),
 expires_at timestamptz NOT NULL,
 failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 generation_count integer NOT NULL DEFAULT 1 CHECK(generation_count BETWEEN 1 AND 6),
 window_started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consumed_at timestamptz
);
CREATE FUNCTION tala_core_v2.prevent_digital_pin_consumed_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'DIGITAL_PIN_IMMUTABLE'; END IF;
 IF OLD.consumed_at IS NOT NULL THEN RAISE EXCEPTION 'DIGITAL_PIN_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_digital_pin_immutable
 BEFORE UPDATE OR DELETE ON tala_core_v2.digital_pickup_pins
 FOR EACH ROW EXECUTE FUNCTION tala_core_v2.prevent_digital_pin_consumed_mutation();
COMMIT;
