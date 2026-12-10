-- Immutable evidence of a confirmed synthetic customized checkout review.
-- Not an M1 order, inventory hold, coupon redemption, payment or ledger.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'tala_integration_v2_test' THEN
  RAISE EXCEPTION 'TELEGRAM_CUSTOM_CHECKOUT_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_coupon_lab_rules') IS NULL THEN
  RAISE EXCEPTION 'TELEGRAM_CUSTOM_CHECKOUT_CRECE_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.telegram_custom_checkout_reviews (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 signature_digest text NOT NULL CHECK(signature_digest ~ '^[a-f0-9]{64}$'),
 input_digest text NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND
  snapshot @> '{"reviewConfirmed":true,"testOnly":true,"commercialReady":false,"orderCreated":false,"stockReserved":false,"usageReserved":false,"paymentAuthorized":false,"paymentConfirmed":false}'::jsonb),
 UNIQUE(actor_id,operation_id),
 UNIQUE(actor_id,fingerprint,signature_digest),
 CHECK(recorded_at < expires_at AND expires_at <= recorded_at + interval '5 minutes')
);
CREATE TRIGGER trg_telegram_custom_checkout_review_immutable
 BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_custom_checkout_reviews
 FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.telegram_custom_checkout_reviews FROM PUBLIC;
COMMIT;
