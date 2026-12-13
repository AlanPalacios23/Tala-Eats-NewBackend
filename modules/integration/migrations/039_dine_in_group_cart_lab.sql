-- Shared draft contributions only. No order, stock or payment writes.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_GROUP_CART_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_group_cart_contributions (
 session_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 version integer NOT NULL CHECK(version BETWEEN 1 AND 2147483646),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines)<=50),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(session_id,customer_id),
 FOREIGN KEY(session_id,customer_id) REFERENCES tala_integration_v2.dine_in_participants(session_id,customer_id)
);
REVOKE ALL ON tala_integration_v2.dine_in_group_cart_contributions FROM PUBLIC;
COMMIT;
