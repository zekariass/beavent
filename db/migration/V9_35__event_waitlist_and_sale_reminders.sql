-- B7: the waitlist of a sold-out ticket type and "remind me when sales open" (docs/07, events waitlist).
--
-- 1. An event entry in commerce.waitlist_entries (one table for both waitlists since V1_08) is one person waiting for
--    some tickets of one ticket type on one date: user_id, occurrence_id, ticket_type_id, quantity. The person agreed to
--    be told when tickets come back (consented_at). closed_reason says why an entry that is no longer waiting ended.
--    A person has at most one active entry per date and ticket type.
-- 2. An event offer in commerce.waitlist_offers holds `quantity` tickets for the person until expires_at: an inventory
--    HOLD movement with waitlist_offer_id against every bucket the tickets count against (V1_10 made room for it), so
--    the bucket CHECK (sold + reserved + held <= capacity) is still the guard against overselling. Buying turns the
--    hold into the order's reservation (UNHOLD + RESERVE in one transaction); an unused offer is UNHOLD and moves on.
--    An entry has at most one OPEN offer, so making an offer twice is refused by the database.
-- 3. events.sale_reminders: a person asked to be told once when tickets of an event go on sale. One active reminder per
--    person and event; sent_at is set once, when the message is planned (the message has its own dedupe key too).

ALTER TABLE commerce.waitlist_entries
  ADD COLUMN consented_at timestamptz,
  ADD COLUMN closed_reason text CHECK (closed_reason IN (
    'LEFT', 'BOUGHT', 'OFFER_EXPIRED', 'WAITLIST_CLOSED', 'SALES_ENDED', 'ACCOUNT_CLOSED')),
  ADD CONSTRAINT waitlist_entries_event_type CHECK (occurrence_id IS NULL OR ticket_type_id IS NOT NULL);

CREATE UNIQUE INDEX waitlist_entries_event_active_uniq ON commerce.waitlist_entries (user_id, occurrence_id, ticket_type_id)
  WHERE status IN ('WAITING', 'OFFERED') AND occurrence_id IS NOT NULL;
CREATE INDEX waitlist_entries_type_idx ON commerce.waitlist_entries (occurrence_id, ticket_type_id, created_at)
  WHERE status IN ('WAITING', 'OFFERED') AND occurrence_id IS NOT NULL;

ALTER TABLE commerce.waitlist_offers
  ADD COLUMN quantity smallint CHECK (quantity > 0),
  -- An event offer holds a number of tickets; an appointment offer holds a time.
  ADD CONSTRAINT waitlist_offers_event_or_time CHECK (quantity IS NULL OR (hold_id IS NULL AND offered_slot IS NULL));

CREATE UNIQUE INDEX waitlist_offers_one_open ON commerce.waitlist_offers (entry_id) WHERE status = 'OPEN';

COMMENT ON COLUMN commerce.waitlist_offers.quantity IS
  'Events: how many tickets the offer holds (an inventory HOLD movement with this offer''s id). Null for appointments.';

CREATE TABLE events.sale_reminders (
  id           uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id       uuid NOT NULL,
  event_id     uuid NOT NULL,
  user_id      uuid NOT NULL REFERENCES iam.users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  cancelled_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  CHECK (sent_at IS NULL OR cancelled_at IS NULL)
);
COMMENT ON TABLE events.sale_reminders IS
  'A person asked to be told once when tickets of an event go on sale ("Remind me").';
CREATE UNIQUE INDEX sale_reminders_active_uniq ON events.sale_reminders (event_id, user_id)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX sale_reminders_user_idx ON events.sale_reminders (user_id);
SELECT platform.apply_tenant_rls('events.sale_reminders'::regclass);
GRANT SELECT, INSERT, UPDATE ON events.sale_reminders TO beavent_app;
GRANT ALL ON events.sale_reminders TO beavent_system;
GRANT SELECT ON events.sale_reminders TO beavent_readonly;
-- A person sees their own reminders across organizers.
CREATE POLICY consumer_own_sale_reminders ON events.sale_reminders FOR SELECT
  USING (user_id = (SELECT platform.current_user_id()));
