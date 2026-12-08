-- 6.4: attendee questions (forms) at checkout.
--
-- An organizer defines questions for an event: free text or a choice, required or not, asked once for the order
-- (scope ORDER) or once for each ticket bought (scope ATTENDEE; asked for the ticket types that need attendee details,
-- ticket_types.requires_attendee_details). The buyer answers when placing the order. Each answer, and the name of the
-- person each ticket is for, is kept with the order; the name becomes the holder of the ticket issued for that unit.

CREATE TABLE events.event_questions (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id      uuid NOT NULL,
  event_id    uuid NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  scope       text NOT NULL CHECK (scope IN ('ORDER','ATTENDEE')),
  kind        text NOT NULL CHECK (kind IN ('TEXT','CHOICE')),
  -- {"en": "...", "am": "..."}; at least one language.
  label_i18n  jsonb NOT NULL CHECK (jsonb_typeof(label_i18n) = 'object' AND label_i18n <> '{}'::jsonb),
  -- [{"key": "m", "label": {"en": "Medium", "am": "…"}}]: two to twenty for a choice, none for a text.
  choices     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(choices) = 'array'),
  required    boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  CHECK ((kind = 'CHOICE') = (jsonb_array_length(choices) BETWEEN 2 AND 20))
);
COMMENT ON TABLE events.event_questions IS
  'A question the organizer asks buyers at checkout, once per order or once per ticket (plan 6.4).';
CREATE INDEX event_questions_event_idx ON events.event_questions (event_id, sort_order, created_at);
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.event_questions
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
SELECT platform.apply_tenant_rls('events.event_questions'::regclass);
GRANT SELECT, INSERT, UPDATE, DELETE ON events.event_questions TO beavent_app;
GRANT ALL ON events.event_questions TO beavent_system;

-- The person a ticket is for, when the ticket type asks for attendee details: one row for each unit bought.
CREATE TABLE events.order_attendees (
  id            uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id        uuid NOT NULL,
  order_id      uuid NOT NULL,
  order_line_id uuid NOT NULL,
  unit_index    integer NOT NULL CHECK (unit_index >= 1),
  holder_name   text NOT NULL CHECK (char_length(holder_name) BETWEEN 1 AND 120),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_line_id, unit_index),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, order_line_id) REFERENCES commerce.order_lines (org_id, id)
);
COMMENT ON TABLE events.order_attendees IS
  'Who each ticket unit of an order is for; the ticket issued for the unit takes this name as its holder (plan 6.4).';
CREATE INDEX order_attendees_order_idx ON events.order_attendees (order_id);
SELECT platform.apply_tenant_rls('events.order_attendees'::regclass);
GRANT SELECT, INSERT ON events.order_attendees TO beavent_app;
GRANT ALL ON events.order_attendees TO beavent_system;

-- What the buyer answered. An order-level answer has no line; a ticket-level one names the line and the unit.
CREATE TABLE events.order_answers (
  id            uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id        uuid NOT NULL,
  order_id      uuid NOT NULL,
  question_id   uuid NOT NULL,
  order_line_id uuid,
  unit_index    integer CHECK (unit_index >= 1),
  answer_text   text CHECK (answer_text IS NULL OR char_length(answer_text) <= 500),
  choice_key    text CHECK (choice_key IS NULL OR char_length(choice_key) <= 40),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, question_id) REFERENCES events.event_questions (org_id, id),
  FOREIGN KEY (org_id, order_line_id) REFERENCES commerce.order_lines (org_id, id),
  CHECK ((order_line_id IS NULL) = (unit_index IS NULL)),
  CHECK (num_nonnulls(answer_text, choice_key) = 1)
);
COMMENT ON TABLE events.order_answers IS
  'A buyer''s answer to an attendee question, for the order or for one ticket unit of it (plan 6.4).';
CREATE UNIQUE INDEX order_answers_once ON events.order_answers
  (order_id, question_id, coalesce(order_line_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(unit_index, 0));
CREATE INDEX order_answers_order_idx ON events.order_answers (order_id);
SELECT platform.apply_tenant_rls('events.order_answers'::regclass);
GRANT SELECT, INSERT ON events.order_answers TO beavent_app;
GRANT ALL ON events.order_answers TO beavent_system;
