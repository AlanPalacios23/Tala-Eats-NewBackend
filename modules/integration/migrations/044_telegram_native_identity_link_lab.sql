-- Distinct provenance for new Telegram-only projections. Old dual-session
-- links still require verified_email_match=true; no legacy link is converted.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'TELEGRAM_NATIVE_LINK_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_integration_v2.customer_identity_links
 DROP CONSTRAINT customer_identity_links_proof_method_check,
 DROP CONSTRAINT customer_identity_links_verified_email_match_check;
ALTER TABLE tala_integration_v2.customer_identity_links
 ADD COLUMN telegram_registration_id uuid UNIQUE REFERENCES tala_integration_v2.telegram_contact_bindings(registration_id),
 ADD CONSTRAINT ck_m11_customer_link_provenance CHECK(
 (proof_method='dual_active_sessions_lab' AND verified_email_match=true AND telegram_registration_id IS NULL)
 OR (proof_method='native_telegram_projection_lab' AND verified_email_match=false AND telegram_registration_id IS NOT NULL AND telegram_registration_id=m4_user_id)
 );
COMMIT;
