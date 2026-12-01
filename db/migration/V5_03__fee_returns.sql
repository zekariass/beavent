-- Plan Stage 5, slice 5.4: which of the platform's fees go back when money goes back, per market, and following the line
-- that is refunded.

-- A fee is charged on a line; refunding the line gives its fee back, refunding a product that carried none gives nothing.
-- Both are cumulative so that, at a rate of 100 %, a fully refunded line returns its whole fee to the coin.
ALTER TABLE billing.fee_assessments
  ADD COLUMN base_line_id         uuid,
  ADD COLUMN basis_refunded_minor bigint NOT NULL DEFAULT 0 CHECK (basis_refunded_minor >= 0),
  ADD COLUMN returned_minor       bigint NOT NULL DEFAULT 0 CHECK (returned_minor >= 0),
  ADD CONSTRAINT fee_assessments_basis_within_base CHECK (basis_refunded_minor <= base_minor),
  ADD CONSTRAINT fee_assessments_returned_within_fee CHECK (returned_minor <= amount_minor + vat_minor),
  ADD CONSTRAINT fee_assessments_base_line_fk FOREIGN KEY (org_id, base_line_id) REFERENCES commerce.order_lines (org_id, id);
COMMENT ON COLUMN billing.fee_assessments.base_line_id IS 'The order line the fee was computed on (a buyer fee''s own line is order_line_id).';
COMMENT ON COLUMN billing.fee_assessments.basis_refunded_minor IS 'How much of the base has been refunded so far (plan 5.4).';
COMMENT ON COLUMN billing.fee_assessments.returned_minor IS 'Fee and VAT given back so far, after the market''s policy (plan 5.4).';
UPDATE billing.fee_assessments SET base_line_id = order_line_id WHERE payer = 'SELLER' AND order_line_id IS NOT NULL;

-- What a market gives back of the platform's fee (and the VAT on it) for each kind of refund, in basis points.
CREATE TABLE billing.fee_refund_policies (
  market_id     uuid NOT NULL REFERENCES ref.markets(id),
  cause         text NOT NULL CHECK (cause IN
                  ('BUSINESS_CANCELLED','CUSTOMER_CANCELLED','SERVICE_PROBLEM','CUSTOMER_REQUEST','GOODWILL','CORRECTION')),
  returned_bps  integer NOT NULL CHECK (returned_bps BETWEEN 0 AND 10000),
  updated_by    uuid REFERENCES iam.users(id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market_id, cause)
);
COMMENT ON TABLE billing.fee_refund_policies IS
  'Share of the platform''s fee given back per kind of refund, per market (plan 5.4, docs/04 §8). No row: all of it.';
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON billing.fee_refund_policies
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
-- Everything goes back, except when the customer simply asked for their money back for a sale that stands (Ethiopia).
INSERT INTO billing.fee_refund_policies (market_id, cause, returned_bps)
SELECT m.id, c.cause, CASE WHEN m.code = 'ET' AND c.cause = 'CUSTOMER_REQUEST' THEN 0 ELSE 10000 END
  FROM ref.markets m
 CROSS JOIN (VALUES ('BUSINESS_CANCELLED'),('CUSTOMER_CANCELLED'),('SERVICE_PROBLEM'),('CUSTOMER_REQUEST'),
                    ('GOODWILL'),('CORRECTION')) AS c(cause);
GRANT SELECT ON billing.fee_refund_policies TO beavent_app, beavent_readonly;
GRANT ALL ON billing.fee_refund_policies TO beavent_system;

-- What each refund gave back of the fees, and why: the audit of the above.
CREATE TABLE billing.fee_returns (
  id            uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id        uuid NOT NULL REFERENCES tenant.organizations(id),
  order_id      uuid NOT NULL,
  refund_id     uuid NOT NULL UNIQUE REFERENCES payments.refunds(id),
  cause         text NOT NULL,
  rate_bps      integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  fee_minor     bigint NOT NULL CHECK (fee_minor >= 0),
  vat_minor     bigint NOT NULL CHECK (vat_minor >= 0),
  currency_code char(3) NOT NULL REFERENCES ref.currencies(code),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id)
);
COMMENT ON TABLE billing.fee_returns IS 'The platform''s fee given back by one refund, with the rate that applied (plan 5.4).';
CREATE INDEX fee_returns_order_idx ON billing.fee_returns (order_id);
SELECT platform.apply_tenant_rls('billing.fee_returns'::regclass);
GRANT SELECT ON billing.fee_returns TO beavent_app, beavent_readonly;
GRANT ALL ON billing.fee_returns TO beavent_system;
