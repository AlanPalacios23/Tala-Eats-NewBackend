-- RC24: append-only remediation of a disputed assisted-service deliverable.
BEGIN;
DO $guard$
BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') THEN
  RAISE EXCEPTION 'M11_CRECE_LAB_ONLY';
 END IF;
 IF to_regclass('tala_integration_v2.crece_assisted_owner_responses') IS NULL THEN
  RAISE EXCEPTION 'M11_CRECE_018_REQUIRED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.crece_assisted_remediations(
 request_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_assisted_owner_responses(request_id),
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 note text NOT NULL CHECK(length(note) BETWEEN 8 AND 500),
 evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tala_integration_v2.crece_assisted_remediation_responses(
 request_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_assisted_remediations(request_id),
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('accepted','disputed')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(decision<>'disputed' OR length(note)>=8)
);
CREATE TRIGGER trg_crece_remediation_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_assisted_remediations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_crece_remediation_response_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.crece_assisted_remediation_responses FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
