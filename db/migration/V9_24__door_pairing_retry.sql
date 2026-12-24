-- 9.24: a door phone whose pairing answer was lost (the network dropped after the server paired it) can try again with
-- the same code. Pairing clears the one-time code but keeps its hash here for a short while
-- (`beavent.events.device-pairing-retry-window`, 10 minutes by default). The same installation sending the same code
-- again within that time gets a fresh credential, and the first one stops working (credentials are kept only as
-- hashes, so the first cannot be sent again). Any other installation is refused like a wrong code. Revoking the device
-- clears it.
ALTER TABLE events.checkin_devices
  ADD COLUMN retry_code_hash text CHECK (retry_code_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN retry_until     timestamptz,
  ADD CONSTRAINT checkin_devices_retry_check CHECK (
    (retry_code_hash IS NULL) = (retry_until IS NULL) AND (retry_code_hash IS NULL OR status = 'ACTIVE'));

CREATE INDEX checkin_devices_retry_idx ON events.checkin_devices (retry_code_hash) WHERE retry_code_hash IS NOT NULL;

COMMENT ON COLUMN events.checkin_devices.retry_code_hash IS
  'SHA-256 of the pairing code this device redeemed, kept until retry_until so the same installation can pair again after a lost answer.';
