BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'M11_LAB_ONLY'; END IF;
END $guard$;
CREATE TABLE tala_integration_v2.covered_delivery_place_refs(
 intent_id uuid PRIMARY KEY REFERENCES tala_integration_v2.stripe_test_checkout_intents(intent_id),
 place_id uuid NOT NULL, place_version integer NOT NULL CHECK(place_version>0)
);
CREATE TRIGGER trg_m11_covered_delivery_place_refs_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.covered_delivery_place_refs FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
COMMIT;
