-- Crece: isolated, revocable catalog destination. No public HTTP or payment route.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'tala_integration_v2_test' THEN RAISE EXCEPTION 'M11_CRECE_LAB_ONLY'; END IF; END $guard$;
CREATE TABLE tala_integration_v2.crece_catalog_publications(
 publication_id uuid PRIMARY KEY,
 application_id uuid NOT NULL REFERENCES tala_integration_v2.crece_founder_interest(application_id),
 store_id uuid NOT NULL,
 owner_id uuid NOT NULL,
 profile_version integer NOT NULL CHECK(profile_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX crece_catalog_publications_store ON tala_integration_v2.crece_catalog_publications(store_id);
CREATE TABLE tala_integration_v2.crece_catalog_revocations(
 publication_id uuid PRIMARY KEY REFERENCES tala_integration_v2.crece_catalog_publications(publication_id),
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER crece_catalog_publications_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.crece_catalog_publications FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER crece_catalog_revocations_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.crece_catalog_revocations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.crece_catalog_publications,tala_integration_v2.crece_catalog_revocations FROM PUBLIC;
COMMIT;
