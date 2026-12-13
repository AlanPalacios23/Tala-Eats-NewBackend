-- Menú Inteligente: permanent channel-neutral table/session registry.
-- Apply only via controlled migrations; no fixtures, no payment or order writes.
BEGIN;
-- Release gate while M11 remains isolated; production promotion requires its own reviewed migration plan.
DO $guard$ BEGIN
 IF current_database() NOT IN ('tala_integration_v2_test','tala_integration_v2_lab') OR to_regclass('tala_integration_v2.branch_catalog_links') IS NULL THEN
  RAISE EXCEPTION 'DINE_IN_MIGRATION_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_tables (
 id uuid PRIMARY KEY,
 store_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80 AND label=btrim(label)),
 capacity smallint NOT NULL CHECK (capacity BETWEEN 1 AND 200),
 qr_digest text NOT NULL UNIQUE CHECK (qr_digest ~ '^[a-f0-9]{64}$'),
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (store_id,branch_id,id)
);
CREATE UNIQUE INDEX dine_in_table_label_unique
 ON tala_integration_v2.dine_in_tables(store_id,branch_id,lower(label));
CREATE TABLE tala_integration_v2.dine_in_sessions (
 id uuid PRIMARY KEY,
 store_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 table_id uuid NOT NULL,
 capacity smallint NOT NULL CHECK (capacity BETWEEN 1 AND 200),
 opened_by uuid NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_at timestamptz,
 closed_by uuid,
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 FOREIGN KEY (store_id,branch_id,table_id) REFERENCES tala_integration_v2.dine_in_tables(store_id,branch_id,id),
 UNIQUE (store_id,branch_id,id),
 CHECK ((closed_at IS NULL)=(closed_by IS NULL)),
 CHECK (closed_at IS NULL OR closed_at>=opened_at)
);
CREATE UNIQUE INDEX dine_in_single_active_session ON tala_integration_v2.dine_in_sessions(table_id) WHERE closed_at IS NULL;
CREATE TABLE tala_integration_v2.dine_in_participants (
 session_id uuid NOT NULL REFERENCES tala_integration_v2.dine_in_sessions(id),
 customer_id uuid NOT NULL,
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(session_id,customer_id)
);
-- The registry does not duplicate M1 orders or payments.
-- Operation receipts bind idempotency to immutable request fingerprints.
CREATE TABLE tala_integration_v2.dine_in_operations (
 actor_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
 result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor_id,operation_id)
);
CREATE TRIGGER trg_dine_in_operations_immutable BEFORE UPDATE OR DELETE ON
 tala_integration_v2.dine_in_operations FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_tables,tala_integration_v2.dine_in_sessions,
 tala_integration_v2.dine_in_participants,tala_integration_v2.dine_in_operations FROM PUBLIC;
COMMIT;
