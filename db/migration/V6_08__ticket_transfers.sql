-- 6.5 slice 2: transfers of a ticket to another person, delivery of tickets, and the link a guest opens them with.
--
-- events.ticket_transfers (V1_10) already holds the offer: the ticket, who sends it, whom it is for (a phone number, an
-- email address or an account), when it runs out and what became of it. What is added:
--   * the hash of the code in the link the recipient gets (an offer is accepted by the account the offer names, or by
--     any signed-in person who holds the link);
--   * the sender's and the recipient's given names (the wallet says "Transferred to Hana"), the language of the message
--     and a time of the last change;
--   * the rules the table could not say: an offer that is not pending has an end time, an accepted one has a recipient
--     and the version of the QR it made.
-- A guest order's tickets are sent from the guest's browser with the order's key, so the sender has no account: the
-- table already allows that (from_user_id is nullable).

ALTER TABLE events.ticket_transfers
  -- SHA-256 (hex) of the random code in the recipient's link. The code itself is only in the message and the link.
  ADD COLUMN code_hash          text CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN from_name          text,
  ADD COLUMN to_name            text,
  ADD COLUMN language           text CHECK (language IN ('am','en','om')),
  -- The QR the ticket got when the offer was accepted (the old one stopped working in the same transaction).
  ADD COLUMN credential_version smallint,
  ADD COLUMN updated_at         timestamptz NOT NULL DEFAULT now();

ALTER TABLE events.ticket_transfers
  ADD CONSTRAINT ticket_transfers_end_matches_status CHECK ((status = 'PENDING') = (completed_at IS NULL)),
  ADD CONSTRAINT ticket_transfers_accepted_has_recipient CHECK (
    status <> 'ACCEPTED' OR (to_user_id IS NOT NULL AND credential_version IS NOT NULL)),
  ADD CONSTRAINT ticket_transfers_has_code CHECK (initiated_by <> 'HOLDER' OR code_hash IS NOT NULL) NOT VALID;

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.ticket_transfers
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

-- Who has offers waiting: the wallet and the sweep that lets them run out.
CREATE INDEX ticket_transfers_ticket_idx ON events.ticket_transfers (ticket_id, created_at DESC);
CREATE INDEX ticket_transfers_pending_expiry_idx ON events.ticket_transfers (expires_at) WHERE status = 'PENDING';
CREATE INDEX ticket_transfers_to_phone_idx ON events.ticket_transfers (to_phone_e164) WHERE status = 'PENDING';
CREATE INDEX ticket_transfers_to_email_idx ON events.ticket_transfers (to_email) WHERE status = 'PENDING';
CREATE INDEX ticket_transfers_to_user_idx ON events.ticket_transfers (to_user_id) WHERE status = 'PENDING';
CREATE INDEX ticket_transfers_from_user_idx ON events.ticket_transfers (from_user_id, created_at DESC);

COMMENT ON COLUMN events.ticket_transfers.code_hash IS
  'SHA-256 (hex) of the code in the recipient''s link; the code is never stored.';
COMMENT ON COLUMN events.ticket_transfers.credential_version IS
  'The credential version the ticket got when this offer was accepted (the QR was replaced then).';

-- A message to someone who has no account: the address itself, not a person. At least one way to reach someone is
-- still needed.
ALTER TABLE comms.notifications
  ADD COLUMN recipient_phone_e164 text CHECK (recipient_phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  ADD COLUMN recipient_email      citext;
ALTER TABLE comms.notifications DROP CONSTRAINT notifications_check;
ALTER TABLE comms.notifications ADD CONSTRAINT notifications_has_recipient CHECK (
  recipient_user_id IS NOT NULL OR recipient_customer_id IS NOT NULL
  OR recipient_phone_e164 IS NOT NULL OR recipient_email IS NOT NULL);

-- A second key to a guest order, sent with the tickets (the first, access_hash, is only in the buyer's browser and
-- cannot be recovered from its hash). Same power as the first, same end: both stop working when the order is claimed.
ALTER TABLE events.guest_orders
  ADD COLUMN link_hash text CHECK (link_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT guest_orders_link_cleared_when_claimed CHECK (claimed_at IS NULL OR link_hash IS NULL);
CREATE UNIQUE INDEX guest_orders_link_uniq ON events.guest_orders (link_hash) WHERE link_hash IS NOT NULL;
