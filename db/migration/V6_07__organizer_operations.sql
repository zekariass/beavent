-- 6.6: organizer operations. Pausing and resuming sales, postponing, cancelling an event or one date (with refunds for
-- everyone who paid), and taking one ticket back by hand are recorded here, so a repeated request finds what the first
-- one did, and the refunds of a cancellation can be carried on by a sweep until every payer has their money back.

CREATE TABLE events.lifecycle_actions (
  id                    uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id                uuid NOT NULL,
  event_id              uuid NOT NULL,
  occurrence_id         uuid,                          -- the date; null = the whole event
  ticket_id             uuid,                          -- VOID_TICKET only
  kind                  text NOT NULL CHECK (kind IN ('PAUSE','RESUME','POSTPONE','CANCEL','VOID_TICKET')),
  reason                text CHECK (reason IS NULL OR char_length(reason) <= 500),
  actor_user_id         uuid REFERENCES iam.users(id),
  -- Postponing: the date before and after, and until when holders who cannot come may ask for their money back.
  old_starts_at         timestamptz,
  old_ends_at           timestamptz,
  new_starts_at         timestamptz,
  new_ends_at           timestamptz,
  new_doors_open_at     timestamptz,
  refund_window_ends_at timestamptz,
  -- Cancelling: where the refunds stand. AWAITING_PREFUND = Beavent would have to front money it does not hold for the
  -- organizer; the refunds start once the organizer has paid the shortfall in advance.
  state                 text NOT NULL DEFAULT 'DONE' CHECK (state IN ('DONE','REFUNDING','AWAITING_PREFUND')),
  currency_code         char(3) REFERENCES ref.currencies(code),
  tickets_voided        integer NOT NULL DEFAULT 0 CHECK (tickets_voided >= 0),
  orders_to_refund      integer NOT NULL DEFAULT 0 CHECK (orders_to_refund >= 0),
  refund_needed_minor   bigint NOT NULL DEFAULT 0 CHECK (refund_needed_minor >= 0),
  shortfall_minor       bigint NOT NULL DEFAULT 0 CHECK (shortfall_minor >= 0),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  FOREIGN KEY (org_id, ticket_id) REFERENCES events.tickets (org_id, id),
  CHECK (kind <> 'POSTPONE' OR (new_starts_at IS NOT NULL AND new_ends_at IS NOT NULL AND occurrence_id IS NOT NULL)),
  CHECK (kind <> 'VOID_TICKET' OR ticket_id IS NOT NULL),
  CHECK ((state = 'DONE') = (completed_at IS NOT NULL))
);
COMMENT ON TABLE events.lifecycle_actions IS
  'What an organizer did to a published event: pause, resume, postpone, cancel (event or date), void a ticket (plan 6.6).';

-- Cancelling the same event, or the same date, twice is one cancellation.
CREATE UNIQUE INDEX lifecycle_one_cancel ON events.lifecycle_actions
  (event_id, coalesce(occurrence_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE kind = 'CANCEL';
CREATE INDEX lifecycle_event_idx ON events.lifecycle_actions (event_id, created_at DESC);
CREATE INDEX lifecycle_open_idx ON events.lifecycle_actions (updated_at) WHERE kind = 'CANCEL' AND state <> 'DONE';

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.lifecycle_actions
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

SELECT platform.apply_tenant_rls('events.lifecycle_actions'::regclass);
GRANT SELECT, INSERT, UPDATE ON events.lifecycle_actions TO beavent_app;
GRANT ALL ON events.lifecycle_actions TO beavent_system;

-- A holder who cannot come to a postponed date asks for their money back inside the window; one claim per order.
CREATE TABLE events.postponement_refund_claims (
  order_id           uuid PRIMARY KEY,
  org_id             uuid NOT NULL,
  action_id          uuid NOT NULL,
  claimed_by_user_id uuid REFERENCES iam.users(id),   -- null: a guest, with the key of the order
  created_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, action_id) REFERENCES events.lifecycle_actions (org_id, id)
);
COMMENT ON TABLE events.postponement_refund_claims IS
  'An order whose holder asked for the money back because the date was postponed (plan 6.6).';

SELECT platform.apply_tenant_rls('events.postponement_refund_claims'::regclass);
GRANT SELECT, INSERT ON events.postponement_refund_claims TO beavent_app;
GRANT ALL ON events.postponement_refund_claims TO beavent_system;

-- The attendee list reads tickets by event and by date, newest first; the manifest and the door have their own indexes.
CREATE INDEX tickets_event_issued_idx ON events.tickets (event_id, id);
