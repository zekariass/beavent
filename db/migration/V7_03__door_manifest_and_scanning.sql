-- 7.2 and 7.3: the offline manifest and scanning.
--
-- 7.2. A device that works offline downloads the credential hashes of its event and then asks only "what changed since
-- version N". A ticket therefore needs a version that rises when the ticket is issued or taken back. A single global
-- sequence is not enough: two transactions can take numbers 5 and 6 and commit in the other order, and a device that saw
-- 6 would never ask for 5. So the numbers are per event and come from one counter row, which the transaction that took
-- the number keeps locked until it commits: numbers of one event commit in the order they were given, and "everything up
-- to the highest number I saw" is complete.
--
-- 7.3. Every scan attempt is already a row of events.scans and the authoritative admission state is events.admissions
-- (V1_10). What is added: what the device itself answered (to notice two offline devices that both let the same ticket
-- in), a detail for results that the fixed vocabulary cannot explain, which scan made the first admission, and a list
-- of those double admissions for the door manager to look at.

-- ---------------------------------------------------------------------------------------------------------------
-- 7.2 per-event manifest sequence
-- ---------------------------------------------------------------------------------------------------------------

-- Internal counter, written only by the trigger below (a definer function). No org_id and no grant to the application
-- role: nothing a request can reach, so no row-level policy is needed.
CREATE TABLE events.manifest_counters (
  event_id uuid PRIMARY KEY REFERENCES events.events(id) ON DELETE CASCADE,
  seq      bigint NOT NULL CHECK (seq >= 0)
);
COMMENT ON TABLE events.manifest_counters IS
  'The last manifest number given to a ticket of the event (plan 7.2). Taken under a row lock so numbers commit in order.';

ALTER TABLE events.tickets ADD COLUMN manifest_seq bigint;

-- Tickets that exist already get numbers in the order they were issued.
WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY event_id ORDER BY issued_at, id) AS n FROM events.tickets)
UPDATE events.tickets t SET manifest_seq = numbered.n FROM numbered WHERE numbered.id = t.id;
INSERT INTO events.manifest_counters (event_id, seq)
  SELECT event_id, max(manifest_seq) FROM events.tickets GROUP BY event_id;

ALTER TABLE events.tickets ALTER COLUMN manifest_seq SET NOT NULL;
CREATE UNIQUE INDEX tickets_manifest_seq_uniq ON events.tickets (event_id, manifest_seq);

CREATE FUNCTION events.stamp_ticket_manifest_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = events, platform, pg_temp AS $$
BEGIN
  INSERT INTO events.manifest_counters (event_id, seq) VALUES (NEW.event_id, 1)
  ON CONFLICT (event_id) DO UPDATE SET seq = events.manifest_counters.seq + 1
  RETURNING seq INTO NEW.manifest_seq;
  RETURN NEW;
END $$;

-- A new ticket, and a ticket whose standing changes (voided, refunded, a new QR after a transfer).
CREATE TRIGGER tickets_manifest_seq_insert BEFORE INSERT ON events.tickets
  FOR EACH ROW EXECUTE FUNCTION events.stamp_ticket_manifest_seq();
CREATE TRIGGER tickets_manifest_seq_update BEFORE UPDATE ON events.tickets
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
                  OR OLD.credential_hash IS DISTINCT FROM NEW.credential_hash
                  OR OLD.credential_version IS DISTINCT FROM NEW.credential_version
                  OR OLD.occurrence_id IS DISTINCT FROM NEW.occurrence_id)
  EXECUTE FUNCTION events.stamp_ticket_manifest_seq();

GRANT ALL ON events.manifest_counters TO beavent_system;

-- Door staff look tickets up by name in a crowd: a substring of the holder's name.
CREATE INDEX tickets_holder_name_trgm ON events.tickets USING gin (lower(holder_name) gin_trgm_ops);

-- ---------------------------------------------------------------------------------------------------------------
-- 7.3 scanning
-- ---------------------------------------------------------------------------------------------------------------

-- A scan is referred to together with its organization (composite foreign keys, like the rest of the tenant data).
ALTER TABLE events.scans ADD CONSTRAINT scans_org_id_key UNIQUE (org_id, id);

ALTER TABLE events.scans
  -- What the device itself decided when it was offline (it has no admission state of other devices).
  ADD COLUMN device_result text CHECK (device_result IN
    ('ADMITTED','READMITTED','EXITED','ALREADY_INSIDE','NOT_FOUND','WRONG_OCCURRENCE','VOID','NOT_YET_OPEN')),
  -- Why the result is what it is when the result alone is not enough (REENTRY_NOT_ALLOWED, DATE_OVER,
  -- OFFLINE_DOUBLE_ADMISSION, EXIT_WITHOUT_ENTRY, ...).
  ADD COLUMN detail text CHECK (char_length(detail) <= 60),
  -- How the ticket was named: the hash of the QR text, or the serial typed by hand.
  ADD COLUMN lookup text NOT NULL DEFAULT 'HASH' CHECK (lookup IN ('HASH','SERIAL'));
CREATE INDEX scans_device_idx ON events.scans (device_id, received_at DESC);

ALTER TABLE events.admissions ADD COLUMN first_scan_id uuid REFERENCES events.scans(id);
ALTER TABLE events.admissions ADD COLUMN exited_at timestamptz;

-- Two devices that both let the same ticket in (each offline, or one of them offline): the second scan is recorded with
-- the result CONFLICT, the person stays inside, and the pair is listed here for the door manager.
CREATE TABLE events.scan_conflicts (
  id               uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id           uuid NOT NULL,
  event_id         uuid NOT NULL,
  occurrence_id    uuid NOT NULL,
  ticket_id        uuid NOT NULL,
  first_scan_id    uuid NOT NULL,
  second_scan_id   uuid NOT NULL UNIQUE,
  detected_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  FOREIGN KEY (org_id, ticket_id) REFERENCES events.tickets (org_id, id),
  FOREIGN KEY (org_id, first_scan_id) REFERENCES events.scans (org_id, id),
  FOREIGN KEY (org_id, second_scan_id) REFERENCES events.scans (org_id, id),
  CHECK (first_scan_id <> second_scan_id)
);
CREATE INDEX scan_conflicts_event_idx ON events.scan_conflicts (org_id, event_id, detected_at DESC);
COMMENT ON TABLE events.scan_conflicts IS
  'A ticket admitted by two devices that could not know about each other (plan 7.3). Append-only; the person stays inside.';

SELECT platform.apply_tenant_rls('events.scan_conflicts'::regclass);
CREATE TRIGGER scan_conflicts_immutable BEFORE UPDATE OR DELETE ON events.scan_conflicts
  FOR EACH ROW EXECUTE FUNCTION platform.reject_mutation();

GRANT SELECT ON events.scan_conflicts TO beavent_app;
GRANT ALL ON events.scan_conflicts TO beavent_system;
