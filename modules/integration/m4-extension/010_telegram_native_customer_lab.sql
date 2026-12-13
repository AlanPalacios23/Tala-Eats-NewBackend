-- Additive M4 extension. A Telegram-only identity is not email-verified.
-- The .invalid marker is internal legacy compatibility, never a mailbox.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_users_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'USERS_TELEGRAM_TARGET_DENIED';
 END IF;
END $guard$;
ALTER TABLE tala_users_v2.accounts ADD COLUMN telegram_registration_id uuid UNIQUE;
ALTER TABLE tala_users_v2.accounts ADD CONSTRAINT ck_m4_telegram_identity CHECK(
 telegram_registration_id IS NULL OR (telegram_registration_id=id AND email_verified_at IS NULL
 AND (status='deleted' OR email_normalized='tg.'||id::text||'@users.invalid'))
);
ALTER TABLE tala_users_v2.sessions ADD COLUMN auth_source text NOT NULL DEFAULT 'password'
 CHECK(auth_source IN ('password','telegram'));
ALTER TABLE tala_users_v2.account_audit
  DROP CONSTRAINT account_audit_action_check;
ALTER TABLE tala_users_v2.account_audit
  ADD CONSTRAINT account_audit_action_check CHECK(action IN(
    'register_pending','email_verified','suspend','reinstate',
    'request_deletion','finalize_deletion','profile_updated',
    'password_changed','password_reset','telegram_native_registered'
  ));
CREATE OR REPLACE FUNCTION tala_users_v2.enforce_account_lifecycle()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.id<>OLD.id OR NEW.created_at<>OLD.created_at OR
     NEW.telegram_registration_id IS DISTINCT FROM OLD.telegram_registration_id OR
     NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at OR
     OLD.status='deleted' THEN
    RAISE EXCEPTION 'USERS_ACCOUNT_MUTATION_DENIED' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>OLD.status THEN
    IF NOT (
      (OLD.status='pending_verification' AND
       NEW.status IN ('active','deletion_requested')) OR
      (OLD.status='active' AND
       NEW.status IN ('suspended','deletion_requested')) OR
      (OLD.status='suspended' AND
       NEW.status IN ('active','deletion_requested')) OR
      (OLD.status='deletion_requested' AND NEW.status='deleted')
    ) THEN
      RAISE EXCEPTION 'USERS_STATE_TRANSITION_DENIED' USING ERRCODE='23514';
    END IF;
    IF NEW.status<>'deleted' AND NEW.display_name<>OLD.display_name THEN
      RAISE EXCEPTION 'USERS_PROFILE_TRANSITION_CONFLICT' USING ERRCODE='23514';
    END IF;
  ELSIF OLD.status<>'active' THEN
    RAISE EXCEPTION 'USERS_PROFILE_STATE_DENIED' USING ERRCODE='23514';
  END IF;
  IF NEW.status='deleted' THEN
    IF NEW.email_normalized<>('deleted.'||NEW.id::text||'@users.invalid') OR
       NEW.display_name<>'Cuenta eliminada' OR NEW.deleted_at IS NULL THEN
      RAISE EXCEPTION 'USERS_ERASURE_CONTRACT_INVALID' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.email_normalized<>OLD.email_normalized OR
        NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'USERS_EMAIL_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW.status='active' AND NEW.email_verified_at IS NULL AND NEW.telegram_registration_id IS NULL THEN
    RAISE EXCEPTION 'USERS_ACTIVE_NEEDS_VERIFICATION' USING ERRCODE='23514';
  END IF;
  IF NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at AND
     NOT (OLD.status='pending_verification' AND NEW.status='active'
      AND OLD.email_verified_at IS NULL AND NEW.email_verified_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'USERS_VERIFICATION_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE OR REPLACE FUNCTION tala_users_v2.verify_session_eligible()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  allowed boolean;
  assigned text;
BEGIN
  SELECT a.status='active' AND ((a.telegram_registration_id IS NULL AND a.email_verified_at IS NOT NULL AND NEW.auth_source='password') OR
    (a.telegram_registration_id=a.id AND a.email_verified_at IS NULL AND NEW.auth_source='telegram' AND r.role='customer' AND NOT NEW.mfa_verified AND NOT EXISTS(SELECT 1 FROM tala_users_v2.user_totp t WHERE t.account_id=a.id AND t.enabled_at IS NOT NULL))),r.role
    INTO allowed,assigned
  FROM tala_users_v2.accounts a
  JOIN tala_users_v2.account_roles r ON r.account_id=a.id
  WHERE a.id=NEW.account_id FOR UPDATE OF a;
  IF allowed IS DISTINCT FROM true OR
     (assigned IN ('staff','owner') AND NOT NEW.mfa_verified) THEN
    RAISE EXCEPTION 'USERS_SESSION_ACCOUNT_NOT_ELIGIBLE'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE FUNCTION tala_users_v2.prevent_telegram_role_elevation() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF NEW.role<>'customer' AND EXISTS(SELECT 1 FROM tala_users_v2.accounts WHERE id=NEW.account_id AND telegram_registration_id IS NOT NULL) THEN
  RAISE EXCEPTION 'USERS_TELEGRAM_CUSTOMER_ONLY' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_m4_telegram_customer_only BEFORE INSERT OR UPDATE ON tala_users_v2.account_roles
 FOR EACH ROW EXECUTE FUNCTION tala_users_v2.prevent_telegram_role_elevation();
COMMIT;
