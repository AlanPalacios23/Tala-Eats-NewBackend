-- Native configured delivery: immutable review evidence, not a payment or hold.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $$;
CREATE TABLE tala_integration_v2.native_food_custom_delivery_evidence (
 operation_id uuid PRIMARY KEY,
 m4_customer_id uuid NOT NULL,
 m1_buyer_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 snapshot_digest text NOT NULL CHECK(snapshot_digest ~ '^[a-f0-9]{64}$'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND snapshot->>'operationId'=operation_id::text AND snapshot->>'fulfillment'='delivery'),
 reviewed_until timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(m4_customer_id,fingerprint)
);
CREATE FUNCTION tala_integration_v2.deny_native_custom_delivery_evidence_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'NATIVE_CUSTOM_DELIVERY_EVIDENCE_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_custom_delivery_evidence_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.native_food_custom_delivery_evidence
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.deny_native_custom_delivery_evidence_change();
COMMIT;
