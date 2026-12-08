BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.meta_catalog_items (
 catalog_id text NOT NULL CHECK(catalog_id ~ '^[0-9]{8,20}$'),
 retailer_id text NOT NULL CHECK(retailer_id ~ '^te-food-[a-f0-9]{40}$'),
 store_id uuid NOT NULL, branch_id uuid NOT NULL, variant_id uuid NOT NULL,
 desired jsonb NOT NULL CHECK(jsonb_typeof(desired)='object' AND desired->>'visibility'='staging' AND desired->>'retailer_id'=retailer_id),
 desired_digest text NOT NULL CHECK(desired_digest ~ '^[a-f0-9]{64}$'),
 simulated_digest text CHECK(simulated_digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('pending','sending','simulated','uncertain')),
 claim_id uuid, claimed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(catalog_id,retailer_id),
 UNIQUE(catalog_id,store_id,branch_id,variant_id),
 CHECK ((state='pending' AND claim_id IS NULL AND claimed_at IS NULL)
 OR (state IN ('sending','simulated','uncertain') AND claim_id IS NOT NULL AND claimed_at IS NOT NULL)),
 CHECK(state<>'simulated' OR simulated_digest IS NOT DISTINCT FROM desired_digest)
);
CREATE INDEX ix_wa_meta_pending ON tala_whatsapp_v2.meta_catalog_items(catalog_id,updated_at,retailer_id) WHERE state='pending';
REVOKE ALL ON TABLE tala_whatsapp_v2.meta_catalog_items FROM PUBLIC;
COMMIT;
