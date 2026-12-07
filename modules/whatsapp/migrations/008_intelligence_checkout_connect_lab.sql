BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M13_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.ai_cart_proposals (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 proof_hash text NOT NULL CHECK(proof_hash ~ '^[a-f0-9]{64}$'),
 draft_hash text NOT NULL CHECK(draft_hash ~ '^[a-f0-9]{64}$'),
 line_ref text NOT NULL CHECK(line_ref ~ '^[a-f0-9]{8}$'),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
-- Synthetic fixtures only. Never references actual M8 payment or M1 order rows.
CREATE TABLE tala_whatsapp_v2.sim_checkout (
 fixture_id uuid PRIMARY KEY, order_id uuid NOT NULL UNIQUE, payment_id uuid NOT NULL UNIQUE,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 method text NOT NULL CHECK(method IN ('checkout','standalone')),
 session_id text UNIQUE CHECK(session_id ~ '^cs_test_[a-zA-Z0-9_]{8,256}$'),
 total_minor bigint NOT NULL CHECK(total_minor BETWEEN 1 AND 99999999),
 state text NOT NULL CHECK(state IN ('open','paid_simulated','expired','review')),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((method='checkout')=(session_id IS NOT NULL))
);
CREATE TABLE tala_whatsapp_v2.sim_checkout_events (
 event_id text PRIMARY KEY CHECK(event_id ~ '^evt_[a-zA-Z0-9_]{8,128}$'),
 fixture_id uuid NOT NULL REFERENCES tala_whatsapp_v2.sim_checkout(fixture_id),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 outcome text NOT NULL CHECK(outcome IN ('paid_simulated','expired','review','ignored')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_whatsapp_v2.sim_connect_release (
 fixture_id uuid NOT NULL REFERENCES tala_whatsapp_v2.sim_checkout(fixture_id),
 role text NOT NULL CHECK(role IN ('merchant','driver')),
 destination text NOT NULL CHECK(destination ~ '^acct_[a-zA-Z0-9]{4,128}$'),
 amount_minor bigint NOT NULL CHECK(amount_minor>=0),
 proof_hash text NOT NULL CHECK(proof_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(fixture_id,role)
);
REVOKE ALL ON ALL TABLES IN SCHEMA tala_whatsapp_v2 FROM PUBLIC;
COMMIT;
