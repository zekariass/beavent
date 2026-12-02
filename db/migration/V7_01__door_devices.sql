-- 7.1: scanner devices for the door.
--
-- events.checkin_devices (V1_10) already scopes a device to an event or an occurrence. A device now gets there in two
-- steps: someone with permission registers it (a row with a one-time pairing code), and the device itself exchanges
-- that code for a credential. Neither the code nor the credential is stored, only their SHA-256 hashes; a credential
-- expires and can be revoked. Every row is still a tenant row (org_id, RLS).

-- A device does not know its installation id until it pairs.
ALTER TABLE events.checkin_devices ALTER COLUMN installation_id DROP NOT NULL;

-- One credential per installation at a time (pairing a phone again replaces its older credential), so uniqueness
-- applies to the devices still in use; a revoked row keeps the installation id as history.
ALTER TABLE events.checkin_devices DROP CONSTRAINT checkin_devices_org_id_installation_id_key;
CREATE UNIQUE INDEX checkin_devices_installation_uniq
  ON events.checkin_devices (org_id, installation_id) WHERE status = 'ACTIVE';

ALTER TABLE events.checkin_devices DROP CONSTRAINT checkin_devices_status_check;
ALTER TABLE events.checkin_devices ALTER COLUMN status SET DEFAULT 'PENDING';
ALTER TABLE events.checkin_devices ADD CONSTRAINT checkin_devices_status_check
  CHECK (status IN ('PENDING','ACTIVE','REVOKED'));

ALTER TABLE events.checkin_devices
  ADD COLUMN platform              text CHECK (platform IN ('IOS','ANDROID','WEB')),
  ADD COLUMN app_version           text CHECK (char_length(app_version) <= 40),
  -- SHA-256 (hex) of the one-time pairing code; cleared once used.
  ADD COLUMN pairing_code_hash     text CHECK (pairing_code_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN pairing_expires_at    timestamptz,
  ADD COLUMN paired_at             timestamptz,
  -- SHA-256 (hex) of the device credential, which is shown to the device once.
  ADD COLUMN credential_hash       text CHECK (credential_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN credential_expires_at timestamptz,
  ADD COLUMN last_seen_at          timestamptz,
  ADD COLUMN revoked_by            uuid REFERENCES iam.users(id),
  ADD COLUMN revoke_reason         text CHECK (char_length(revoke_reason) <= 200),
  ADD COLUMN updated_at            timestamptz NOT NULL DEFAULT now();

-- A device's occurrence must be one of its event, and an occurrence scope needs the event.
ALTER TABLE events.occurrences ADD CONSTRAINT occurrences_org_event_id_key UNIQUE (org_id, event_id, id);
ALTER TABLE events.checkin_devices
  ADD CONSTRAINT checkin_devices_occurrence_of_event_fk
    FOREIGN KEY (org_id, event_id, occurrence_id) REFERENCES events.occurrences (org_id, event_id, id),
  ADD CONSTRAINT checkin_devices_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
  ADD CONSTRAINT checkin_devices_scope_check CHECK (occurrence_id IS NULL OR event_id IS NOT NULL),
  -- Waiting for pairing: a code and no credential. In use: a credential, an installation and an expiry. Revoked: when.
  ADD CONSTRAINT checkin_devices_state_check CHECK (
    CASE status
      WHEN 'PENDING' THEN credential_hash IS NULL AND paired_at IS NULL AND revoked_at IS NULL
                          AND (pairing_code_hash IS NULL) = (pairing_expires_at IS NULL)
      WHEN 'ACTIVE'  THEN credential_hash IS NOT NULL AND credential_expires_at IS NOT NULL AND installation_id IS NOT NULL
                          AND paired_at IS NOT NULL AND pairing_code_hash IS NULL AND revoked_at IS NULL
      ELSE revoked_at IS NOT NULL AND pairing_code_hash IS NULL
    END);

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.checkin_devices
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

CREATE UNIQUE INDEX checkin_devices_pairing_uniq ON events.checkin_devices (pairing_code_hash) WHERE pairing_code_hash IS NOT NULL;
CREATE UNIQUE INDEX checkin_devices_credential_uniq ON events.checkin_devices (credential_hash) WHERE credential_hash IS NOT NULL;
CREATE INDEX checkin_devices_event_idx ON events.checkin_devices (org_id, event_id, created_at DESC);

COMMENT ON COLUMN events.checkin_devices.pairing_code_hash IS
  'SHA-256 of the one-time pairing code; the code itself is shown once, to whoever registered the device (plan 7.1).';
COMMENT ON COLUMN events.checkin_devices.credential_hash IS
  'SHA-256 of the credential the device got by pairing; the credential is shown to the device once and expires.';

-- The application role manages devices but never reads back the hashes (the door module uses the system role to
-- pair a device and to check a credential, which happen before any organization context exists).
REVOKE ALL ON events.checkin_devices FROM beavent_app;
GRANT SELECT (id, org_id, name, installation_id, event_id, occurrence_id, registered_by, offline_enabled, manifest_version,
              last_sync_at, status, revoked_at, created_at, platform, app_version, pairing_expires_at, paired_at,
              credential_expires_at, last_seen_at, revoked_by, revoke_reason, updated_at)
  ON events.checkin_devices TO beavent_app;
GRANT INSERT (org_id, name, event_id, occurrence_id, registered_by, offline_enabled)
  ON events.checkin_devices TO beavent_app;
GRANT UPDATE (name, offline_enabled, manifest_version, last_sync_at, last_seen_at, updated_at)
  ON events.checkin_devices TO beavent_app;
GRANT DELETE ON events.checkin_devices TO beavent_app;

-- Analytics sees devices, not their hashes.
REVOKE SELECT ON events.checkin_devices FROM beavent_readonly;
GRANT SELECT (id, org_id, name, installation_id, event_id, occurrence_id, registered_by, offline_enabled, manifest_version,
              last_sync_at, status, revoked_at, created_at, platform, app_version, pairing_expires_at, paired_at,
              credential_expires_at, last_seen_at, revoked_by, revoke_reason, updated_at)
  ON events.checkin_devices TO beavent_readonly;
