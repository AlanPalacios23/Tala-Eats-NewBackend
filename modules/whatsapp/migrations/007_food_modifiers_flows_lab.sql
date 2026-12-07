BEGIN;
DO $$ BEGIN
 IF current_database() <> 'tala_core_v2_test' THEN RAISE EXCEPTION 'M12_LAB_DB_ONLY'; END IF;
END $$;
CREATE TABLE tala_whatsapp_v2.food_modifier_schemas (
 store_id uuid NOT NULL,branch_id uuid NOT NULL,variant_id uuid NOT NULL,
 groups jsonb NOT NULL CHECK(jsonb_typeof(groups)='array' AND jsonb_array_length(groups)<=8),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(store_id,branch_id,variant_id)
);
CREATE TABLE tala_whatsapp_v2.modifier_flow_sessions (
 sender_hash text PRIMARY KEY CHECK(sender_hash ~ '^[a-f0-9]{64}$'),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 line_ref text NOT NULL CHECK(line_ref ~ '^[a-f0-9]{8}$'),
 group_id text NOT NULL CHECK(group_id ~ '^[a-z][a-z0-9_]{0,23}$'),
 cart_digest text NOT NULL CHECK(cart_digest ~ '^[a-f0-9]{64}$'),
 schema_digest text NOT NULL CHECK(schema_digest ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
REVOKE ALL ON ALL TABLES IN SCHEMA tala_whatsapp_v2 FROM PUBLIC;
COMMIT;
