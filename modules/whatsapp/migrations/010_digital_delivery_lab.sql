BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M14_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.sim_delivery (
 fixture_id uuid PRIMARY KEY REFERENCES tala_whatsapp_v2.sim_checkout(fixture_id),
 buyer_id uuid NOT NULL, merchant_id uuid NOT NULL,
 status text NOT NULL CHECK(status IN ('received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 driver_id uuid, offered_driver uuid, offer_until timestamptz,
 pin_hash text CHECK(pin_hash ~ '^[a-f0-9]{64}$'), pin_until timestamptz,
 pin_failures integer NOT NULL DEFAULT 0 CHECK(pin_failures BETWEEN 0 AND 5),
 pin_issued boolean NOT NULL DEFAULT false,
 CHECK((offered_driver IS NULL)=(offer_until IS NULL)),
 CHECK((pin_hash IS NULL)=(pin_until IS NULL)),
 CHECK((status IN ('assigned','picked_up','on_the_way','delivered'))=(driver_id IS NOT NULL))
);
CREATE UNIQUE INDEX sim_driver_active ON tala_whatsapp_v2.sim_delivery(driver_id) WHERE status IN ('assigned','picked_up','on_the_way');
CREATE TABLE tala_whatsapp_v2.sim_delivery_events (
 fixture_id uuid NOT NULL REFERENCES tala_whatsapp_v2.sim_delivery(fixture_id),
 version integer NOT NULL, status text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(fixture_id,version)
);
REVOKE ALL ON ALL TABLES IN SCHEMA tala_whatsapp_v2 FROM PUBLIC;
COMMIT;
