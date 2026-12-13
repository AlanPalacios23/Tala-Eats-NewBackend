-- Extend the existing participant draft, not a second cart. These selections
-- are non-executable until the full customized checkout contract is certified.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_CUSTOM_DRAFT_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_integration_v2.dine_in_group_cart_contributions
 ADD COLUMN custom_lines jsonb NOT NULL DEFAULT '[]'::jsonb
 CHECK(jsonb_typeof(custom_lines)='array' AND jsonb_array_length(custom_lines)<=50);
ALTER TABLE tala_integration_v2.dine_in_group_cart_contributions
 ADD CONSTRAINT ck_dine_in_combined_draft_size CHECK(jsonb_array_length(lines)+jsonb_array_length(custom_lines)<=50);
COMMIT;
