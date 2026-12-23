-- =============================================================================
-- 9.20: event vendors (docs/11-event-vendors.md).
--
-- A vendor is an organization with the VENDOR capability and one or more vendor categories (flowers, catering, photo
-- and video, music and DJ, decor, cakes). A customer asks up to N vendors of one category for a quote; each vendor
-- answers with a quote; the customer accepts one and pays its deposit online (the existing order and payment flow);
-- the other vendors are told. A vendor takes a set number of events per day and can close days.
--
-- New schema `vendors`. Reused: organizations, capabilities, locations and service areas, categories, gallery,
-- marketplace status, orders and payment schedules, payments, fee rules, reviews.
-- =============================================================================

-- --- reference values ---------------------------------------------------------------------------------------------

ALTER TABLE ref.categories DROP CONSTRAINT categories_kind_check;
ALTER TABLE ref.categories ADD CONSTRAINT categories_kind_check
  CHECK (kind IN ('BUSINESS','SERVICE','EVENT','PRODUCT','VENDOR'));

INSERT INTO ref.categories (kind, vertical, code, name_i18n, sort_order) VALUES
  ('BUSINESS','EVENTS','EVENT_VENDOR','{"en":"Event services","am":"የዝግጅት አገልግሎቶች"}',15),
  ('VENDOR','EVENTS','FLOWERS','{"en":"Flowers","am":"አበባ"}',1),
  ('VENDOR','EVENTS','CATERING','{"en":"Catering","am":"የምግብ አቅርቦት"}',2),
  ('VENDOR','EVENTS','PHOTO_VIDEO','{"en":"Photo and video","am":"ፎቶ እና ቪዲዮ"}',3),
  ('VENDOR','EVENTS','MUSIC_DJ','{"en":"Music and DJ","am":"ሙዚቃ እና ዲጄ"}',4),
  ('VENDOR','EVENTS','DECOR','{"en":"Decor","am":"ማስዋቢያ"}',5),
  ('VENDOR','EVENTS','CAKES','{"en":"Cakes","am":"ኬክ"}',6);

ALTER TABLE tenant.organization_capabilities DROP CONSTRAINT organization_capabilities_capability_check;
ALTER TABLE tenant.organization_capabilities ADD CONSTRAINT organization_capabilities_capability_check
  CHECK (capability IN (
    'APPOINTMENTS','CLASSES','EVENTS','RESERVED_SEATING','RETAIL','ONLINE_STORE',
    'AT_HOME_SERVICES','GIFT_CARDS','MEMBERSHIPS','PACKAGES','LOYALTY','MARKETING',
    'TEAM_PAY','AI_CONCIERGE','BOX_OFFICE','PUBLIC_API','VENDOR'));

-- What an accepted quote sells: one line, the agreed price per guest (or the fixed price) times the quantity.
ALTER TABLE commerce.order_lines DROP CONSTRAINT order_lines_line_type_check;
ALTER TABLE commerce.order_lines ADD CONSTRAINT order_lines_line_type_check CHECK (line_type IN (
  'SERVICE','ADDON','TICKET','PRODUCT','GIFT_CARD','MEMBERSHIP','PACKAGE',
  'DONATION','TIP','BUYER_FEE','DELIVERY_FEE','TRAVEL_FEE',
  'CANCELLATION_FEE','NO_SHOW_FEE','CUSTOM','EXTRA','VENDOR_SERVICE'));

-- Beavent's fee on vendor bookings: seller-paid, per market (organizations may have their own rule, as for every fee).
ALTER TABLE billing.fee_rules DROP CONSTRAINT fee_rules_fee_code_check;
ALTER TABLE billing.fee_rules ADD CONSTRAINT fee_rules_fee_code_check CHECK (fee_code IN (
  'MARKETPLACE_NEW_CLIENT','TICKET_SERVICE_FEE','BOOKING_FEE','PAYMENT_PROCESSING',
  'PAYOUT_FEE','INSTANT_PAYOUT_FEE',
  'SMS','WHATSAPP','MARKETING_EMAIL','AI_MINUTE','AI_MESSAGE','FEATURED_PLACEMENT',
  'VENDOR_COMMISSION'));

-- Ethiopia: 5 % of the quote, plus the platform's VAT on its fee (owner to confirm, docs/11 §9).
INSERT INTO billing.fee_rules (market_id, fee_code, payer, applies_to, percent_bps, currency_code, vat_applies, valid_during)
SELECT m.id, 'VENDOR_COMMISSION', 'SELLER', ARRAY['VENDOR_SERVICE'], 500, 'ETB', true, tstzrange('2026-01-01', NULL)
  FROM ref.markets m WHERE m.code = 'ET';

-- A deposit given back because a vendor booking was cancelled (by the customer or the vendor).
ALTER TABLE payments.refunds DROP CONSTRAINT refunds_reason_check;
ALTER TABLE payments.refunds ADD CONSTRAINT refunds_reason_check CHECK (reason IN (
  'CUSTOMER_REQUEST','EVENT_CANCELLED','EVENT_POSTPONED','APPOINTMENT_CANCELLED','DUPLICATE_PAYMENT','FRAUD',
  'GOODWILL','DISPUTE_LOST','ORDER_ADJUSTMENT','VENDOR_BOOKING_CANCELLED'));

INSERT INTO iam.permissions (code, scope, module, description, is_sensitive) VALUES
  ('vendor.manage', 'ORGANIZATION', 'vendors', 'Event services: profile, packages, closed days and capacity', false),
  ('vendor.quotes', 'ORGANIZATION', 'vendors', 'Answer quote requests, send quotes and record the rest paid directly', false);

INSERT INTO tenant.role_permissions (role_id, permission_code)
SELECT r.id, v.code FROM tenant.roles r CROSS JOIN (VALUES ('vendor.manage'), ('vendor.quotes')) v(code)
 WHERE r.org_id IS NULL AND r.code IN ('OWNER', 'ADMIN', 'MANAGER');
INSERT INTO tenant.role_permissions (role_id, permission_code)
SELECT r.id, 'vendor.quotes' FROM tenant.roles r WHERE r.org_id IS NULL AND r.code = 'RECEPTIONIST';

-- --- the vendor ----------------------------------------------------------------------------------------------------

CREATE SCHEMA vendors;  -- event vendors: profiles, packages, quote requests, quotes, bookings, closed days

CREATE TABLE vendors.profiles (
  org_id            uuid PRIMARY KEY REFERENCES tenant.organizations(id),
  location_id       uuid NOT NULL,             -- where the vendor works from: time zone, currency, area, seller
  events_per_day    smallint NOT NULL DEFAULT 1 CHECK (events_per_day BETWEEN 1 AND 20),
  min_guests        integer CHECK (min_guests IS NULL OR min_guests > 0),
  max_guests        integer CHECK (max_guests IS NULL OR max_guests > 0),
  deposit_percent   smallint NOT NULL DEFAULT 30 CHECK (deposit_percent BETWEEN 1 AND 100),
  free_cancel_days  smallint NOT NULL DEFAULT 14 CHECK (free_cancel_days BETWEEN 0 AND 90),
  balance_due_days  smallint NOT NULL DEFAULT 1 CHECK (balance_due_days BETWEEN 0 AND 60),
  status            text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, location_id) REFERENCES tenant.locations (org_id, id),
  CHECK (max_guests IS NULL OR min_guests IS NULL OR max_guests >= min_guests)
);
COMMENT ON TABLE vendors.profiles IS
  'An organization that offers event services (capability VENDOR). The row is locked by every booking of the vendor, '
  'so the capacity of a day is checked one booking at a time.';

CREATE TABLE vendors.profile_categories (
  org_id      uuid NOT NULL REFERENCES vendors.profiles(org_id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES ref.categories(id),
  PRIMARY KEY (org_id, category_id)
);
CREATE INDEX profile_categories_category_idx ON vendors.profile_categories (category_id);

CREATE TABLE vendors.packages (
  id                uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id            uuid NOT NULL REFERENCES vendors.profiles(org_id),
  category_id       uuid NOT NULL REFERENCES ref.categories(id),
  name_i18n         jsonb NOT NULL,
  description_i18n  jsonb NOT NULL DEFAULT '{}'::jsonb,
  pricing           text NOT NULL CHECK (pricing IN ('PER_GUEST','FIXED')),
  price_minor       bigint NOT NULL CHECK (price_minor > 0),  -- all in (tax inside where the market says so)
  currency_code     char(3) NOT NULL REFERENCES ref.currencies(code),
  min_guests        integer CHECK (min_guests IS NULL OR min_guests > 0),
  max_guests        integer CHECK (max_guests IS NULL OR max_guests > 0),
  hours             smallint CHECK (hours IS NULL OR hours BETWEEN 1 AND 48),
  status            text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  sort_order        smallint NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK (max_guests IS NULL OR min_guests IS NULL OR max_guests >= min_guests)
);
CREATE INDEX packages_org_idx ON vendors.packages (org_id, sort_order) WHERE status = 'ACTIVE';

CREATE TABLE vendors.closed_days (
  org_id      uuid NOT NULL REFERENCES vendors.profiles(org_id),
  day         date NOT NULL,
  note        text CHECK (note IS NULL OR char_length(note) <= 200),
  created_by  uuid REFERENCES iam.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, day)
);

-- --- asking, quoting, booking --------------------------------------------------------------------------------------

-- The customer's request: one event, one category, sent to up to N vendors (one lead each). Owned by the customer.
CREATE TABLE vendors.quote_requests (
  id             uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  user_id        uuid NOT NULL REFERENCES iam.users(id),
  market_id      uuid NOT NULL REFERENCES ref.markets(id),
  category_id    uuid NOT NULL REFERENCES ref.categories(id),
  event_type     text NOT NULL CHECK (event_type IN ('WEDDING','GRADUATION','BIRTHDAY','COMPANY','OTHER')),
  event_on       date NOT NULL,                -- local date in `timezone`
  timezone       text NOT NULL,
  guests         integer NOT NULL CHECK (guests BETWEEN 1 AND 100000),
  place          text NOT NULL CHECK (char_length(place) BETWEEN 1 AND 200),  -- landmark first
  admin_area_id  uuid REFERENCES ref.administrative_areas(id),
  budget_minor   bigint CHECK (budget_minor IS NULL OR budget_minor > 0),
  currency_code  char(3) NOT NULL REFERENCES ref.currencies(code),
  notes          text CHECK (notes IS NULL OR char_length(notes) <= 1000),
  status         text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACCEPTING','BOOKED','WITHDRAWN','EXPIRED')),
  withdrawn_at   timestamptz,
  booked_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quote_requests_user_idx ON vendors.quote_requests (user_id, created_at DESC);
CREATE INDEX quote_requests_open_idx ON vendors.quote_requests (event_on) WHERE status IN ('OPEN','ACCEPTING');

-- The request as one vendor sees it.
CREATE TABLE vendors.leads (
  id                uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id            uuid NOT NULL REFERENCES vendors.profiles(org_id),
  request_id        uuid NOT NULL REFERENCES vendors.quote_requests(id),
  customer_user_id  uuid NOT NULL REFERENCES iam.users(id),
  status            text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','QUOTED','WON','LOST','DECLINED')),
  lost_reason       text CHECK (lost_reason IN ('CHOSE_OTHER','WITHDRAWN','EXPIRED')),
  decline_reason    text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 500),
  seen_at           timestamptz,
  quoted_at         timestamptz,
  decided_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (request_id, org_id),
  CHECK ((status = 'LOST') = (lost_reason IS NOT NULL))
);
CREATE INDEX leads_inbox_idx ON vendors.leads (org_id, status, created_at DESC);
CREATE INDEX leads_customer_idx ON vendors.leads (customer_user_id);

CREATE TABLE vendors.quotes (
  id                uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id            uuid NOT NULL,
  lead_id           uuid NOT NULL,
  request_id        uuid NOT NULL REFERENCES vendors.quote_requests(id),
  customer_user_id  uuid NOT NULL REFERENCES iam.users(id),
  package_id        uuid,                      -- null for a custom offer
  description       text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),  -- what is offered (snapshot)
  pricing           text NOT NULL CHECK (pricing IN ('PER_GUEST','FIXED')),
  unit_price_minor  bigint NOT NULL CHECK (unit_price_minor > 0),
  quantity          integer NOT NULL CHECK (quantity > 0),
  total_minor       bigint NOT NULL CHECK (total_minor > 0),
  deposit_percent   smallint NOT NULL CHECK (deposit_percent BETWEEN 1 AND 100),
  deposit_minor     bigint NOT NULL CHECK (deposit_minor > 0),
  balance_minor     bigint NOT NULL CHECK (balance_minor >= 0),
  fee_minor         bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),  -- Beavent's fee with VAT when it was sent
  currency_code     char(3) NOT NULL REFERENCES ref.currencies(code),
  balance_due_on    date NOT NULL,             -- the rest is due by the end of this local day
  free_cancel_on    date NOT NULL,             -- cancelling until the end of this local day gives the deposit back
  valid_until       timestamptz NOT NULL,
  note              text CHECK (note IS NULL OR char_length(note) <= 1000),
  status            text NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT','SUPERSEDED','WITHDRAWN','ACCEPTED','CLOSED','EXPIRED')),
  sent_by           uuid REFERENCES iam.users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, lead_id) REFERENCES vendors.leads (org_id, id),
  FOREIGN KEY (org_id, package_id) REFERENCES vendors.packages (org_id, id),
  CHECK (total_minor >= unit_price_minor * quantity),     -- all in: equal where prices include tax
  CHECK (deposit_minor + balance_minor = total_minor),
  CHECK (pricing = 'PER_GUEST' OR quantity = 1)
);
-- One quote of a vendor stands for a request at a time; a new one supersedes it.
CREATE UNIQUE INDEX quotes_one_live_per_lead ON vendors.quotes (lead_id) WHERE status IN ('SENT','ACCEPTED');
CREATE INDEX quotes_request_idx ON vendors.quotes (request_id);

-- An accepted quote: the vendor's day is taken (held while the deposit is paid), and the order it sold.
CREATE TABLE vendors.bookings (
  id                  uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id              uuid NOT NULL,
  quote_id            uuid NOT NULL,
  lead_id             uuid NOT NULL,
  request_id          uuid NOT NULL REFERENCES vendors.quote_requests(id),
  customer_user_id    uuid NOT NULL REFERENCES iam.users(id),
  order_id            uuid NOT NULL,
  event_on            date NOT NULL,
  timezone            text NOT NULL,
  status              text NOT NULL CHECK (status IN ('HELD','CONFIRMED','COMPLETED','CANCELLED','EXPIRED')),
  hold_expires_at     timestamptz,
  confirmed_at        timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  cancelled_by        text CHECK (cancelled_by IN ('CUSTOMER','VENDOR','SYSTEM')),
  cancel_reason       text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  balance_settled     text CHECK (balance_settled IN ('ONLINE','DIRECT','PRESUMED')),
  balance_recorded_by uuid REFERENCES iam.users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (order_id),
  FOREIGN KEY (org_id, quote_id) REFERENCES vendors.quotes (org_id, id),
  FOREIGN KEY (org_id, lead_id) REFERENCES vendors.leads (org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  CHECK (status <> 'HELD' OR hold_expires_at IS NOT NULL),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL))
);
-- At most one live booking per request, whichever vendor it is with: accepting two quotes of one request at once
-- cannot book both.
CREATE UNIQUE INDEX bookings_one_live_per_request ON vendors.bookings (request_id)
  WHERE status IN ('HELD','CONFIRMED','COMPLETED');
-- A quote accepted again after its hold ran out gets a new booking (and order); the expired one stays as history.
CREATE INDEX bookings_quote_idx ON vendors.bookings (quote_id);
CREATE INDEX bookings_day_idx ON vendors.bookings (org_id, event_on) WHERE status IN ('HELD','CONFIRMED','COMPLETED');
CREATE INDEX bookings_customer_idx ON vendors.bookings (customer_user_id, event_on DESC);
CREATE INDEX bookings_held_idx ON vendors.bookings (hold_expires_at) WHERE status = 'HELD';
CREATE INDEX bookings_open_idx ON vendors.bookings (event_on) WHERE status = 'CONFIRMED';

-- A day takes at most events_per_day bookings and none on a closed day. The vendor's profile row is locked first, so
-- two bookings of one vendor are checked one after the other (READ COMMITTED: each statement below sees what the
-- other committed). A hold that is still valid keeps its place when it is confirmed; an expired one is checked again.
CREATE FUNCTION vendors.guard_booking_day() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  capacity smallint;
  taken    integer;
BEGIN
  IF NEW.status NOT IN ('HELD','CONFIRMED') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.event_on = NEW.event_on
     AND (OLD.status = 'CONFIRMED' OR (OLD.status = 'HELD' AND OLD.hold_expires_at > now())) THEN
    RETURN NEW;
  END IF;
  SELECT p.events_per_day INTO capacity FROM vendors.profiles p WHERE p.org_id = NEW.org_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM vendors.closed_days d WHERE d.org_id = NEW.org_id AND d.day = NEW.event_on) THEN
    RAISE EXCEPTION 'The vendor does not work on %', NEW.event_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_day_closed';
  END IF;
  SELECT count(*) INTO taken FROM vendors.bookings b
   WHERE b.org_id = NEW.org_id AND b.event_on = NEW.event_on AND b.id <> NEW.id
     AND (b.status IN ('CONFIRMED','COMPLETED') OR (b.status = 'HELD' AND b.hold_expires_at > now()));
  IF taken >= capacity THEN
    RAISE EXCEPTION 'The vendor is fully booked on %', NEW.event_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_day_full';
  END IF;
  RETURN NEW;
END $fn$;

CREATE TRIGGER bookings_guard_day BEFORE INSERT OR UPDATE OF status, event_on ON vendors.bookings
  FOR EACH ROW EXECUTE FUNCTION vendors.guard_booking_day();

-- --- reviews of a vendor booking -----------------------------------------------------------------------------------

ALTER TABLE discovery.reviews ADD COLUMN vendor_booking_id uuid;
ALTER TABLE discovery.reviews
  ADD CONSTRAINT reviews_vendor_booking_fk FOREIGN KEY (org_id, vendor_booking_id) REFERENCES vendors.bookings (org_id, id);
DO $$
DECLARE
  c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'discovery.reviews'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) = 'CHECK (((order_id IS NULL) OR (event_id IS NOT NULL)))';
  EXECUTE format('ALTER TABLE discovery.reviews DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE discovery.reviews
  ADD CONSTRAINT reviews_order_is_event_or_vendor CHECK (order_id IS NULL OR event_id IS NOT NULL OR vendor_booking_id IS NOT NULL),
  ADD CONSTRAINT reviews_vendor_booking_alone CHECK (vendor_booking_id IS NULL
    OR (order_id IS NOT NULL AND event_id IS NULL AND location_id IS NULL AND appointment_id IS NULL));
CREATE UNIQUE INDEX reviews_one_per_vendor_booking ON discovery.reviews (vendor_booking_id) WHERE vendor_booking_id IS NOT NULL;
CREATE INDEX reviews_vendor_idx ON discovery.reviews (org_id, created_at DESC)
  WHERE vendor_booking_id IS NOT NULL AND status = 'PUBLISHED';

-- --- housekeeping, row-level security and grants -------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','packages','quote_requests','leads','quotes','bookings'] LOOP
    EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON vendors.%I FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['profiles','profile_categories','packages','closed_days','leads','quotes','bookings'] LOOP
    PERFORM platform.apply_tenant_rls(format('vendors.%I', t)::regclass);
  END LOOP;
END $$;

-- The customer reads their own leads, quotes and bookings at every vendor.
CREATE POLICY customer_own_leads ON vendors.leads FOR SELECT
  USING (customer_user_id = (SELECT platform.current_user_id()));
CREATE POLICY customer_own_quotes ON vendors.quotes FOR SELECT
  USING (customer_user_id = (SELECT platform.current_user_id()));
CREATE POLICY customer_own_bookings ON vendors.bookings FOR SELECT
  USING (customer_user_id = (SELECT platform.current_user_id()));

-- A request belongs to the customer; a vendor it was sent to may read it.
ALTER TABLE vendors.quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors.quote_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY quote_requests_own ON vendors.quote_requests
  USING (user_id = (SELECT platform.current_user_id()))
  WITH CHECK (user_id = (SELECT platform.current_user_id()));
CREATE POLICY quote_requests_vendor_read ON vendors.quote_requests FOR SELECT
  USING (EXISTS (SELECT 1 FROM vendors.leads l
                  WHERE l.request_id = quote_requests.id AND l.org_id = (SELECT platform.current_org_id())));

GRANT USAGE ON SCHEMA vendors TO beavent_app, beavent_system, beavent_readonly;
GRANT ALL ON ALL TABLES IN SCHEMA vendors TO beavent_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON vendors.profiles, vendors.profile_categories, vendors.packages,
  vendors.closed_days TO beavent_app;
GRANT SELECT, INSERT, UPDATE ON vendors.quote_requests, vendors.leads, vendors.quotes, vendors.bookings TO beavent_app;
-- Analytics: no customer free text (the request's place and notes).
GRANT SELECT ON vendors.profiles, vendors.profile_categories, vendors.packages, vendors.closed_days, vendors.leads,
  vendors.quotes, vendors.bookings TO beavent_readonly;
REVOKE EXECUTE ON FUNCTION vendors.guard_booking_day() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendors.guard_booking_day() TO beavent_app, beavent_system;
