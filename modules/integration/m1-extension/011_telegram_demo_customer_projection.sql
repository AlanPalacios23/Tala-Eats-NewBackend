-- M1 additive private lab identity projection, no legacy account takeover.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'tala_core_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'M1_TELEGRAM_PROVISION_LAB_ONLY';
 END IF;
END $$;
CREATE TABLE tala_core_v2.telegram_demo_customer_projections (
 m4_user_id uuid PRIMARY KEY,
 account_id uuid NOT NULL UNIQUE REFERENCES tala_core_v2.accounts(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION tala_core_v2.reject_telegram_projection_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'TELEGRAM_PROJECTION_IMMUTABLE'; END $$;
CREATE TRIGGER trg_telegram_projection_immutable BEFORE UPDATE OR DELETE
 ON tala_core_v2.telegram_demo_customer_projections FOR EACH ROW
 EXECUTE FUNCTION tala_core_v2.reject_telegram_projection_mutation();
COMMIT;
