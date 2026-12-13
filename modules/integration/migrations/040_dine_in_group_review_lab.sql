-- Immutable explicit draft reviews; approvals are not payment authorization.
BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'tala_integration_v2_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
  RAISE EXCEPTION 'DINE_IN_GROUP_REVIEW_TARGET_DENIED';
 END IF;
END $guard$;
CREATE TABLE tala_integration_v2.dine_in_group_reviews (
 review_id uuid PRIMARY KEY,
 session_id uuid NOT NULL,
 payer_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN ('individual','group')),
 draft_digest text NOT NULL CHECK(draft_digest ~ '^[a-f0-9]{64}$'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 UNIQUE(review_id,session_id),
 FOREIGN KEY(session_id,payer_id) REFERENCES tala_integration_v2.dine_in_participants(session_id,customer_id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE INDEX dine_in_group_reviews_visit ON tala_integration_v2.dine_in_group_reviews(session_id,expires_at);
CREATE TABLE tala_integration_v2.dine_in_group_review_approvals (
 review_id uuid NOT NULL,
 session_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(review_id,customer_id),
 FOREIGN KEY(review_id,session_id) REFERENCES tala_integration_v2.dine_in_group_reviews(review_id,session_id),
 FOREIGN KEY(session_id,customer_id) REFERENCES tala_integration_v2.dine_in_participants(session_id,customer_id)
);
CREATE TRIGGER trg_dine_in_group_review_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_group_reviews FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
CREATE TRIGGER trg_dine_in_group_approval_immutable BEFORE UPDATE OR DELETE ON tala_integration_v2.dine_in_group_review_approvals FOR EACH ROW EXECUTE FUNCTION tala_integration_v2.no_event_change();
REVOKE ALL ON tala_integration_v2.dine_in_group_reviews,tala_integration_v2.dine_in_group_review_approvals FROM PUBLIC;
COMMIT;
