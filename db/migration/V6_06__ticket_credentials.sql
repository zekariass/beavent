-- 6.5 slice 1: the ticket credential.
--
-- events.tickets (V1_10) already holds one row per admission: serial, credential hash, status, holder, the order line
-- and unit it came from, and the unique key that makes issuing twice impossible. What the plan adds here:
--   * the QR secret itself, sealed (the holder sees it again in their wallet; the database never holds it in clear and
--     the scanner only ever needs the hash);
--   * a lookup of a person's tickets and of an order's tickets;
--   * the shapes of the serial and the hash, so the door (Stage 7) can rely on them.
-- The contract (columns, QR text, hash, serial, statuses, announcements, endpoints) is docs/09-ticket-credential-contract.md.

ALTER TABLE events.tickets
  -- AES-256-GCM seal (platform SecretBox, "box:v1:...") of the whole QR text. Rotated together with credential_hash.
  ADD COLUMN credential_secret_ref text;

-- Credential hash: lowercase hex SHA-256 of the QR text. Serial: 8 characters of Crockford base32 as XXXX-XXXX.
-- NOT VALID: rows written before this migration (there are none outside tests of the baseline) are not checked.
ALTER TABLE events.tickets
  ADD CONSTRAINT tickets_credential_hash_shape CHECK (credential_hash ~ '^[0-9a-f]{64}$') NOT VALID,
  ADD CONSTRAINT tickets_serial_shape CHECK (serial ~ '^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$') NOT VALID,
  -- A ticket that is issued carries a sealed secret (a credential without one could not be shown to its holder).
  ADD CONSTRAINT tickets_secret_present CHECK (credential_secret_ref IS NOT NULL) NOT VALID;

CREATE INDEX tickets_order_idx ON events.tickets (order_id, order_line_id, unit_index, admission_index);
CREATE INDEX tickets_event_idx ON events.tickets (event_id, status);

COMMENT ON COLUMN events.tickets.credential_secret_ref IS
  'The QR text, sealed (SecretBox). Shown to the holder through the API; never logged, never in an announcement.';
COMMENT ON COLUMN events.tickets.serial IS
  'Short code (XXXX-XXXX, Crockford base32) for SMS and manual lookup. Not a credential: it never admits anyone.';
COMMENT ON COLUMN events.tickets.status IS
  'VALID (issued); VOID (taken back by the organizer); REFUNDED (its unit was refunded); CANCELLED (the order or the date was cancelled). Admission is in events.admissions, not here.';
