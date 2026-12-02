-- 7.4 live counters and 7.5 box office.
--
-- 7.4. A gate is a device, or a name an organizer gives the device ("North gate"): several phones at one gate count
-- together. The scan keeps the gate it was made at (events.scans.gate, V1_10), so a later rename does not rewrite what
-- happened. The counters read admissions and scans by date; the indexes below keep that cheap during a rush.
--
-- 7.5. Tickets sold at the door are orders of the channel BOX_OFFICE (already allowed on commerce.orders), paid in cash
-- into a drawer that belongs to the date being sold (commerce.cash_drawer_sessions.occurrence_id exists since V1_08;
-- the drawer itself now says which date it is for, because a date has no location of its own). Every sale is kept with
-- the client's idempotency key, so a phone that lost the answer asks again and gets the same tickets.

-- ---------------------------------------------------------------------------------------------------------------
-- 7.4
-- ---------------------------------------------------------------------------------------------------------------

ALTER TABLE events.checkin_devices
  ADD COLUMN gate_name text CHECK (char_length(gate_name) BETWEEN 1 AND 40);
COMMENT ON COLUMN events.checkin_devices.gate_name IS
  'The gate this device works ("North gate"), set when it is registered or when it pairs; devices with the same name count as one gate.';

GRANT SELECT (gate_name), INSERT (gate_name), UPDATE (gate_name) ON events.checkin_devices TO beavent_app;
GRANT SELECT (gate_name) ON events.checkin_devices TO beavent_readonly;

CREATE INDEX admissions_occurrence_idx ON events.admissions (occurrence_id, state);
CREATE INDEX scans_counter_idx ON events.scans (occurrence_id, gate)
  WHERE result IN ('ADMITTED','READMITTED','EXITED');

-- ---------------------------------------------------------------------------------------------------------------
-- 7.5
-- ---------------------------------------------------------------------------------------------------------------

-- The box office drawer of a date: no location, one per date (staff share it), one open session at a time.
ALTER TABLE commerce.cash_drawers ADD COLUMN occurrence_id uuid;
ALTER TABLE commerce.cash_drawers
  ADD CONSTRAINT cash_drawers_occurrence_fk FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  ADD CONSTRAINT cash_drawers_scope_check CHECK (location_id IS NULL OR occurrence_id IS NULL);
CREATE UNIQUE INDEX cash_drawers_occurrence_uniq ON commerce.cash_drawers (org_id, occurrence_id)
  WHERE occurrence_id IS NOT NULL;

CREATE TABLE events.box_office_sales (
  id                  uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id              uuid NOT NULL,
  event_id            uuid NOT NULL,
  occurrence_id       uuid NOT NULL,
  order_id            uuid NOT NULL,
  -- The client's key for this sale and the SHA-256 of the request it came with: the same key with another request is refused.
  idempotency_key     text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 100),
  request_hash        text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  sold_by             uuid NOT NULL REFERENCES iam.users(id),
  drawer_session_id   uuid,
  currency_code       char(3) NOT NULL REFERENCES ref.currencies(code),
  cash_tendered_minor bigint CHECK (cash_tendered_minor IS NULL OR cash_tendered_minor >= 0),
  change_minor        bigint NOT NULL DEFAULT 0 CHECK (change_minor >= 0),
  -- A tickets text message was asked for: SENT, FAILED or NOT_ASKED.
  sms_status          text NOT NULL DEFAULT 'NOT_ASKED' CHECK (sms_status IN ('NOT_ASKED','SENT','FAILED')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, idempotency_key),
  UNIQUE (org_id, order_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, drawer_session_id) REFERENCES commerce.cash_drawer_sessions (org_id, id)
);
COMMENT ON TABLE events.box_office_sales IS
  'A sale of tickets at the door (plan 7.5): the order, the drawer it went into and the key that makes a retry safe.';
CREATE INDEX box_office_sales_occurrence_idx ON events.box_office_sales (org_id, occurrence_id, created_at DESC);

SELECT platform.apply_tenant_rls('events.box_office_sales'::regclass);
GRANT SELECT, INSERT, UPDATE ON events.box_office_sales TO beavent_app;
GRANT ALL ON events.box_office_sales TO beavent_system;
