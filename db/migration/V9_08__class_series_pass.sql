-- 6.7: the series pass. One purchase admits the holder to every date of a class series that is still to come.
--
-- A pass is a ticket type with validity ALL_OCCURRENCES (the column exists since V1_07). It is sold as ONE order line
-- (priced for the dates it covers) and issues one ticket for each date, so the door, the wallet, transfers and the
-- manifest keep working ticket by ticket, each ticket for its own date. The dates a line covers are listed here; the
-- order reserves a place on every one of them in one transaction (all or nothing), and when the organizer cancels one
-- date, that date's share of the line is refunded once (the row remembers it).

CREATE TABLE events.pass_dates (
  org_id          uuid NOT NULL,
  order_id        uuid NOT NULL,
  order_line_id   uuid NOT NULL,
  occurrence_id   uuid NOT NULL,
  -- 1..n in date order: which share of the line this date is (the remainder of the rounding goes to the last one).
  date_index      smallint NOT NULL CHECK (date_index >= 1),
  -- NONE: the date stands. REFUNDED: its share went back (the date was cancelled, or the holder could not come after
  -- it was postponed). NOTHING_DUE: settled with nothing to give back (paid in cash, free, or already refunded).
  settlement      text NOT NULL DEFAULT 'NONE' CHECK (settlement IN ('NONE','REFUNDED','NOTHING_DUE')),
  settled_reason  text CHECK (settled_reason IN ('EVENT_CANCELLED','EVENT_POSTPONED')),
  refunded_minor  bigint NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  currency_code   char(3) NOT NULL REFERENCES ref.currencies(code),
  settled_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_line_id, occurrence_id),
  UNIQUE (order_line_id, date_index),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, order_line_id) REFERENCES commerce.order_lines (org_id, id),
  FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  CHECK ((settlement = 'NONE') = (settled_at IS NULL)),
  CHECK ((settlement = 'NONE') = (settled_reason IS NULL))
);
COMMENT ON TABLE events.pass_dates IS
  'The dates a series-pass order line admits to, and whether each date''s share was settled (plan 6.7).';
CREATE INDEX pass_dates_occurrence_idx ON events.pass_dates (occurrence_id, settlement);
CREATE INDEX pass_dates_order_idx ON events.pass_dates (order_id);
SELECT platform.apply_tenant_rls('events.pass_dates'::regclass);
GRANT SELECT, INSERT ON events.pass_dates TO beavent_app;
GRANT ALL ON events.pass_dates TO beavent_system;

-- One ticket per unit, admission AND date of a line: a single-date line has only date 1, so it is issued once as
-- before; a pass line has one ticket per date it covers.
ALTER TABLE events.tickets
  ADD COLUMN date_index smallint NOT NULL DEFAULT 1 CHECK (date_index >= 1);
ALTER TABLE events.tickets DROP CONSTRAINT tickets_order_line_id_unit_index_admission_index_key;
ALTER TABLE events.tickets
  ADD CONSTRAINT tickets_line_unit_admission_date_key UNIQUE (order_line_id, unit_index, admission_index, date_index);
COMMENT ON COLUMN events.tickets.date_index IS
  'Which date of a series pass the ticket is for (events.pass_dates.date_index); 1 for a single-date ticket.';
