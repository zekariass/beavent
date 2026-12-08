-- 6.4: access codes for hidden ticket types.
--
-- A ticket type with visibility HIDDEN is not listed. The organizer makes an access code that unlocks one or more of
-- them: whoever types the code on the event page sees those types and can buy them. A code has an optional limit on
-- how many orders may use it and an optional validity window. An order that bought an unlocked type keeps the code it
-- used (events.order_access_codes), which is also how the uses are counted.

CREATE TABLE events.access_codes (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id      uuid NOT NULL,
  event_id    uuid NOT NULL,
  code        citext NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'),
  label       text CHECK (label IS NULL OR char_length(label) <= 80),
  -- How many orders may use it; null = no limit.
  max_uses    integer CHECK (max_uses IS NULL OR max_uses >= 1),
  valid_from  timestamptz,
  valid_until timestamptz,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  created_by  uuid REFERENCES iam.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (event_id, code),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_until > valid_from)
);
COMMENT ON TABLE events.access_codes IS
  'A code that unlocks hidden ticket types of one event (plan 6.4). Unique per event, case-insensitive.';
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.access_codes
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
SELECT platform.apply_tenant_rls('events.access_codes'::regclass);
GRANT SELECT, INSERT, UPDATE, DELETE ON events.access_codes TO beavent_app;
GRANT ALL ON events.access_codes TO beavent_system;

CREATE TABLE events.access_code_types (
  org_id         uuid NOT NULL,
  access_code_id uuid NOT NULL,
  ticket_type_id uuid NOT NULL,
  PRIMARY KEY (access_code_id, ticket_type_id),
  FOREIGN KEY (org_id, access_code_id) REFERENCES events.access_codes (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, ticket_type_id) REFERENCES events.ticket_types (org_id, id) ON DELETE CASCADE
);
CREATE INDEX access_code_types_type_idx ON events.access_code_types (ticket_type_id);
SELECT platform.apply_tenant_rls('events.access_code_types'::regclass);
GRANT SELECT, INSERT, DELETE ON events.access_code_types TO beavent_app;
GRANT ALL ON events.access_code_types TO beavent_system;

-- The code an order used (one per order). A use counts while the order is waiting for payment or stands.
CREATE TABLE events.order_access_codes (
  order_id       uuid PRIMARY KEY,
  org_id         uuid NOT NULL,
  access_code_id uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, access_code_id) REFERENCES events.access_codes (org_id, id)
);
CREATE INDEX order_access_codes_code_idx ON events.order_access_codes (access_code_id);
SELECT platform.apply_tenant_rls('events.order_access_codes'::regclass);
GRANT SELECT, INSERT ON events.order_access_codes TO beavent_app;
GRANT ALL ON events.order_access_codes TO beavent_system;
