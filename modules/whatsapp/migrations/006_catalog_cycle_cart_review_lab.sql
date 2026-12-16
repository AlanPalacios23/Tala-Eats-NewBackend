BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
ALTER TABLE tala_whatsapp_v2.food_drafts
 ADD COLUMN review_hash text CHECK(review_hash ~ '^[a-f0-9]{64}$'),
 ADD COLUMN review_digest text CHECK(review_digest ~ '^[a-f0-9]{64}$'),
 ADD COLUMN review_until timestamptz,
 ADD COLUMN reviewed_at timestamptz,
 ADD CONSTRAINT wa_cart_review_shape CHECK(
  (review_hash IS NULL AND review_digest IS NULL AND review_until IS NULL AND reviewed_at IS NULL)
  OR (review_hash IS NOT NULL AND review_digest IS NOT NULL AND review_until IS NOT NULL));
CREATE TABLE tala_whatsapp_v2.meta_sync_cycles (
 catalog_id text PRIMARY KEY CHECK(catalog_id ~ '^[0-9]{8,20}$'),
 after_sku text CHECK(after_sku ~ '^te-food-[a-f0-9]{40}$'),
 lease_id uuid,
 lease_until timestamptz,
 next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_pages bigint NOT NULL DEFAULT 0 CHECK(completed_pages>=0),
 CHECK((lease_id IS NULL)=(lease_until IS NULL))
);
REVOKE ALL ON TABLE tala_whatsapp_v2.meta_sync_cycles FROM PUBLIC;
COMMIT;
