-- 6.4: merchandise add-ons ("extras") for pickup at the event.
--
-- An organizer defines extras (a T-shirt, a drinks voucher): a name and description in each language, a price, an
-- optional stock for each date, the most one order may take and a note on where to pick them up. A buyer adds them to
-- the order with the tickets. An extra becomes an order line of its own (line type EXTRA, taxed by the extra's tax
-- category), and its stock moves through the same inventory buckets and movements as tickets, so it cannot be
-- oversold. No shipping and no variants: the buyer collects it at the event.

CREATE TABLE events.extras (
  id               uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id           uuid NOT NULL,
  event_id         uuid NOT NULL,
  name_i18n        jsonb NOT NULL CHECK (jsonb_typeof(name_i18n) = 'object' AND name_i18n <> '{}'::jsonb),
  description_i18n jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(description_i18n) = 'object'),
  pickup_note_i18n jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(pickup_note_i18n) = 'object'),
  price_minor      bigint NOT NULL CHECK (price_minor >= 0),
  currency_code    char(3) NOT NULL REFERENCES ref.currencies(code),
  tax_category_code text NOT NULL DEFAULT 'GOODS' REFERENCES ref.tax_categories(code),
  -- Stock for each date; null = no limit of its own.
  quantity         integer CHECK (quantity IS NULL OR quantity >= 0),
  max_per_order    integer NOT NULL DEFAULT 10 CHECK (max_per_order BETWEEN 1 AND 100),
  sort_order       integer NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','ARCHIVED')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id)
);
COMMENT ON TABLE events.extras IS
  'A merchandise add-on bought with tickets and collected at the event (plan 6.4).';
COMMENT ON COLUMN events.extras.quantity IS
  'Per occurrence. The EXTRA bucket of every occurrence has this capacity; null = no bucket (no limit).';
CREATE INDEX extras_event_idx ON events.extras (event_id, sort_order, created_at);
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.extras
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
SELECT platform.apply_tenant_rls('events.extras'::regclass);
GRANT SELECT, INSERT, UPDATE, DELETE ON events.extras TO beavent_app;
GRANT ALL ON events.extras TO beavent_system;

-- Stock of an extra on a date: one more kind of bucket.
ALTER TABLE events.inventory_buckets ADD COLUMN extra_id uuid;
ALTER TABLE events.inventory_buckets
  ADD FOREIGN KEY (org_id, extra_id) REFERENCES events.extras (org_id, id);
ALTER TABLE events.inventory_buckets DROP CONSTRAINT inventory_buckets_scope_check;
ALTER TABLE events.inventory_buckets ADD CONSTRAINT inventory_buckets_scope_check
  CHECK (scope IN ('OCCURRENCE','TICKET_TYPE','POOL','SESSION','EXTRA'));
ALTER TABLE events.inventory_buckets ADD CONSTRAINT inventory_buckets_extra_matches_scope
  CHECK ((scope = 'EXTRA') = (extra_id IS NOT NULL));
CREATE UNIQUE INDEX inventory_buckets_extra_uniq ON events.inventory_buckets (occurrence_id, extra_id) WHERE scope = 'EXTRA';

-- An order line can be an extra.
ALTER TABLE commerce.order_lines ADD COLUMN extra_id uuid;
ALTER TABLE commerce.order_lines
  ADD FOREIGN KEY (org_id, extra_id) REFERENCES events.extras (org_id, id);
ALTER TABLE commerce.order_lines DROP CONSTRAINT order_lines_line_type_check;
ALTER TABLE commerce.order_lines ADD CONSTRAINT order_lines_line_type_check CHECK (line_type IN (
  'SERVICE','ADDON','TICKET','PRODUCT','GIFT_CARD','MEMBERSHIP','PACKAGE',
  'DONATION','TIP','BUYER_FEE','DELIVERY_FEE','TRAVEL_FEE',
  'CANCELLATION_FEE','NO_SHOW_FEE','CUSTOM','EXTRA'));
ALTER TABLE commerce.order_lines DROP CONSTRAINT order_lines_check3;
ALTER TABLE commerce.order_lines ADD CONSTRAINT order_lines_check3 CHECK (
  num_nonnulls(service_variant_id, addon_id, ticket_type_id, product_variant_id,
               gift_card_program_id, membership_plan_id, package_plan_id, extra_id) <= 1);
ALTER TABLE commerce.order_lines DROP CONSTRAINT order_lines_check4;
ALTER TABLE commerce.order_lines ADD CONSTRAINT order_lines_check4 CHECK (CASE line_type
  WHEN 'SERVICE'    THEN service_variant_id IS NOT NULL
  WHEN 'ADDON'      THEN addon_id IS NOT NULL AND parent_line_id IS NOT NULL
  WHEN 'TICKET'     THEN ticket_type_id IS NOT NULL
  WHEN 'PRODUCT'    THEN product_variant_id IS NOT NULL
  WHEN 'GIFT_CARD'  THEN gift_card_program_id IS NOT NULL
  WHEN 'MEMBERSHIP' THEN membership_plan_id IS NOT NULL
  WHEN 'PACKAGE'    THEN package_plan_id IS NOT NULL
  WHEN 'EXTRA'      THEN extra_id IS NOT NULL
  ELSE true END);
CREATE INDEX order_lines_extra_idx ON commerce.order_lines (extra_id) WHERE extra_id IS NOT NULL;
