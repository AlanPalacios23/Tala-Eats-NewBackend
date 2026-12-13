-- Durable native-contact request and evidence. No raw contact or credentials.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'TELEGRAM_CONTACT_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.telegram_contact_requests (
 bot_id bigint NOT NULL CHECK(bot_id>0),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 request_id uuid NOT NULL UNIQUE,
 consent_revision bigint NOT NULL CHECK(consent_revision>0),
 consent_digest text NOT NULL CHECK(consent_digest ~ '^[a-f0-9]{64}$'),
 issued_at_ms bigint NOT NULL CHECK(issued_at_ms>0),
 expires_at_ms bigint NOT NULL CHECK(expires_at_ms=issued_at_ms+300000),
 PRIMARY KEY(bot_id,subject_hash)
);
CREATE TABLE tala_integration_v2.telegram_contact_bindings (
 bot_id bigint NOT NULL CHECK(bot_id>0),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[a-f0-9]{64}$'),
 registration_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 UNIQUE(bot_id,phone_hash)
);
CREATE TABLE tala_integration_v2.telegram_contact_receipts (
 bot_id bigint NOT NULL,
 update_id bigint NOT NULL CHECK(update_id>=0),
 subject_hash text NOT NULL,
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[a-f0-9]{64}$'),
 request_id uuid NOT NULL UNIQUE,
 consent_revision bigint NOT NULL CHECK(consent_revision>0),
 registration_id uuid NOT NULL REFERENCES tala_integration_v2.telegram_contact_bindings(registration_id),
 issued_at_ms bigint NOT NULL CHECK(issued_at_ms>0),
 observed_at_ms bigint NOT NULL CHECK(observed_at_ms>0),
 consent_digest text NOT NULL CHECK(consent_digest ~ '^[a-f0-9]{64}
 PRIMARY KEY(bot_id,update_id),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_contact_bindings(bot_id,subject_hash)
);
CREATE TABLE tala_integration_v2.telegram_contact_revocations (
 bot_id bigint NOT NULL,
 subject_hash text NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_contact_bindings(bot_id,subject_hash)
);
CREATE TRIGGER trg_telegram_contact_binding_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_bindings FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_telegram_contact_receipt_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_receipts FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_telegram_contact_revocation_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_revocations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.telegram_contact_requests,tala_integration_v2.telegram_contact_bindings,tala_integration_v2.telegram_contact_receipts,tala_integration_v2.telegram_contact_revocations FROM PUBLIC;
COMMIT;
),
 PRIMARY KEY(bot_id,update_id),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_contact_bindings(bot_id,subject_hash)
);
CREATE TABLE tala_integration_v2.telegram_contact_revocations (
 bot_id bigint NOT NULL,
 subject_hash text NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_id,subject_hash),
 FOREIGN KEY(bot_id,subject_hash) REFERENCES tala_integration_v2.telegram_contact_bindings(bot_id,subject_hash)
);
CREATE TRIGGER trg_telegram_contact_binding_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_bindings FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_telegram_contact_receipt_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_receipts FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_telegram_contact_revocation_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.telegram_contact_revocations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.telegram_contact_requests,tala_integration_v2.telegram_contact_bindings,tala_integration_v2.telegram_contact_receipts,tala_integration_v2.telegram_contact_revocations FROM PUBLIC;
COMMIT;
