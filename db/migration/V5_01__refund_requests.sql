-- Plan Stage 5, slice 5.2: a customer asks for money back for a sale they paid for online; the business answers.
-- (The refund itself is made, and its ledger entries posted, by the same code as a refund the business starts: 5.1.)
CREATE TABLE commerce.refund_requests (
  id                   uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id               uuid NOT NULL,
  order_id             uuid NOT NULL,
  appointment_id       uuid,
  requested_by_user_id uuid NOT NULL REFERENCES iam.users(id),
  reason               text NOT NULL CHECK (reason IN ('SERVICE_PROBLEM','CHANGED_PLANS','OTHER')),
  message              text NOT NULL CHECK (char_length(message) BETWEEN 3 AND 500),
  requested_minor      bigint NOT NULL CHECK (requested_minor > 0),
  approved_minor       bigint CHECK (approved_minor IS NULL OR approved_minor > 0),
  currency_code        char(3) NOT NULL REFERENCES ref.currencies(code),
  status               text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','DECLINED','WITHDRAWN')),
  decided_by           uuid REFERENCES iam.users(id),
  decided_at           timestamptz,
  decision_note        text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  CHECK ((status IN ('APPROVED','DECLINED')) = (decided_at IS NOT NULL)),
  CHECK (status <> 'APPROVED' OR approved_minor IS NOT NULL)
);
COMMENT ON TABLE commerce.refund_requests IS
  'A customer''s request for a refund on a paid order, answered by the business (plan 5.2).';

-- One request waits at a time for an order.
CREATE UNIQUE INDEX refund_requests_one_pending ON commerce.refund_requests (order_id) WHERE status = 'PENDING';
CREATE INDEX refund_requests_org_status_idx ON commerce.refund_requests (org_id, status, created_at DESC);

SELECT platform.apply_tenant_rls('commerce.refund_requests'::regclass);
CREATE POLICY consumer_own_refund_requests ON commerce.refund_requests FOR SELECT
  USING (requested_by_user_id = (SELECT platform.current_user_id()));
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON commerce.refund_requests
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

GRANT SELECT, INSERT, UPDATE ON commerce.refund_requests TO beavent_app;
GRANT ALL ON commerce.refund_requests TO beavent_system;
GRANT SELECT ON commerce.refund_requests TO beavent_readonly;
