-- Payment notification worker (plan 9.1 finding F1) and the notification endpoint (F4).
--
-- locked_until: the worker claims a batch of stored notifications with one UPDATE ... FOR UPDATE SKIP LOCKED that sets
--   this lease, then looks the payments up without holding a transaction or a connection. A crashed instance's rows
--   become claimable again when the lease ends; after a failure the same column holds the retry time (back-off).
-- attempt_id: the payment attempt a notification names, resolved when it is stored (null when it names none, as for
--   a signed notification of a payment that is not ours). Lets intake keep one waiting notification per attempt.
ALTER TABLE payments.webhook_events
  ADD COLUMN locked_until timestamptz,
  ADD COLUMN attempt_id   uuid;

CREATE INDEX webhook_events_attempt_pending_idx ON payments.webhook_events (attempt_id)
  WHERE attempt_id IS NOT NULL AND status IN ('RECEIVED','FAILED');

-- The worker finds an attempt by the provider's session id when a notification carries no nonce. The unique key starts
-- with provider_account_id, so a lookup by the reference alone scanned the table (215 ms with 300,000 attempts).
CREATE INDEX payment_attempts_provider_reference_idx ON payments.payment_attempts (provider_reference)
  WHERE provider_reference IS NOT NULL;

-- The polling query also lists CREATED attempts, which the old partial index did not cover: it fell back to a scan of the
-- whole table on every tick (220 ms with 300,000 attempts, 3,000 of them open). Same key, the full status list.
DROP INDEX payments.payment_attempts_poll_idx;
CREATE INDEX payment_attempts_poll_idx ON payments.payment_attempts (next_poll_at)
  WHERE status IN ('CREATED','AWAITING_CUSTOMER','PROCESSING','UNKNOWN');
