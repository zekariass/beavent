-- Plan Stage 5, slice 5.3: funding and recovery.
-- Split at source (Chapa): the provider pays the seller, so a refund is paid from the platform's balance and the seller
-- owes it back (SELLER_RECEIVABLE). The seller's next online payments carry an extra amount in their split until it is
-- paid, within a cap per payment (payments.org_settings.recovery_cap_bps).

-- What one payment's split carried towards the seller's debts, fixed when the payment is opened (the provider's split
-- cannot change afterwards) and posted when it is captured.
ALTER TABLE payments.payment_attempts
  ADD COLUMN recovery_minor bigint NOT NULL DEFAULT 0 CHECK (recovery_minor >= 0),
  ADD CONSTRAINT payment_attempts_recovery_within_amount CHECK (recovery_minor < amount_minor);
COMMENT ON COLUMN payments.payment_attempts.recovery_minor IS
  'Split at source: the part of this payment the platform keeps towards what the seller owes it (plan 5.3).';

-- The platform's refund float per provider account: what the ledger says it holds at the provider less the refunds it
-- has promised and not yet paid. One row per account; "low" is raised once when it falls below the minimum.
CREATE TABLE payments.refund_float (
  provider_account_id uuid PRIMARY KEY REFERENCES payments.provider_accounts(id),
  currency_code       char(3) NOT NULL REFERENCES ref.currencies(code),
  available_minor     bigint NOT NULL,
  minimum_minor       bigint NOT NULL CHECK (minimum_minor >= 0),
  low                 boolean NOT NULL DEFAULT false,
  low_since           timestamptz,
  checked_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (low = (low_since IS NOT NULL))
);
COMMENT ON TABLE payments.refund_float IS
  'The platform''s refund float at each provider account and whether it is below its minimum (plan 5.3). System only.';
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON payments.refund_float
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
GRANT ALL ON payments.refund_float TO beavent_system;
