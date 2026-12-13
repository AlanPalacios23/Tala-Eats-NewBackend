-- Preserve each consumed contribution separately for explicit safe restoration.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_GROUP_RESTORE_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_group_consumed_lines (
 review_id uuid NOT NULL REFERENCES tala_integration_v2.dine_in_group_checkout_claims(review_id),
 session_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 original_version integer NOT NULL CHECK(original_version BETWEEN 1 AND 2147483645),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 50),
 PRIMARY KEY(review_id,customer_id),
 FOREIGN KEY(session_id,customer_id) REFERENCES tala_integration_v2.dine_in_group_cart_contributions(session_id,customer_id)
);
CREATE TABLE tala_integration_v2.dine_in_group_restorations (
 review_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 restored_version integer NOT NULL CHECK(restored_version BETWEEN 3 AND 2147483646),
 restored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(review_id,customer_id),
 FOREIGN KEY(review_id,customer_id) REFERENCES tala_integration_v2.dine_in_group_consumed_lines(review_id,customer_id)
);
CREATE TRIGGER trg_dine_in_group_consumed_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_group_consumed_lines FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_dine_in_group_restoration_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_group_restorations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_group_consumed_lines,tala_integration_v2.dine_in_group_restorations FROM PUBLIC;
COMMIT;
