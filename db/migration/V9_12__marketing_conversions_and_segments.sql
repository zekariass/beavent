-- =============================================================================
-- 8.5 (rest): conversions (bookings and ticket orders credited to the campaign or automation message a person
-- clicked) and segments (saved rules over a business's clients that narrow a campaign's or an automation's audience).
--
-- Conversions
--   * Attribution is by person and time, not by cookie: a booking or an order made by a client within N days
--     (beavent.marketing.attribution-window-days, default 7) after they last clicked the link of a message of the
--     business is credited to that message's campaign or automation (last click wins). The same booking is also
--     recorded on a second basis, RECEIVED (the last message that reached the person within the window, clicked or
--     not), so a business can see both numbers. The primary figure is CLICK.
--   * One row per booking and basis (unique), so a repeated announcement adds nothing. Ids and amounts only.
--   * Refunds do not reduce the amount in this slice (the amount is what was booked or ordered).
-- Segments
--   * marketing.segments (V1_17) holds the saved rules in `definition` (kind DYNAMIC). Campaigns have had a
--     `segment_id` since V1_17; automations get one here. A segment can only narrow an audience: the people it
--     selects are always intersected with the agreement recorded per channel.
-- =============================================================================

-- The recipient row remembers the LAST click as well as the first (the last click is the one credited).
ALTER TABLE marketing.campaign_recipients ADD COLUMN last_clicked_at timestamptz;
UPDATE marketing.campaign_recipients SET last_clicked_at = clicked_at WHERE clicked_at IS NOT NULL;
COMMENT ON COLUMN marketing.campaign_recipients.last_clicked_at IS
  'The latest time the person opened the link of this message (clicked_at is the first). Conversions credit the latest click.';

-- Finding a person's latest click / latest message at a business (by client record or by account).
CREATE INDEX campaign_recipients_click_customer_idx
  ON marketing.campaign_recipients (org_id, customer_id, last_clicked_at DESC)
  WHERE last_clicked_at IS NOT NULL AND customer_id IS NOT NULL;
CREATE INDEX campaign_recipients_click_user_idx
  ON marketing.campaign_recipients (org_id, user_id, last_clicked_at DESC)
  WHERE last_clicked_at IS NOT NULL AND user_id IS NOT NULL;
CREATE INDEX campaign_recipients_sent_customer_idx
  ON marketing.campaign_recipients (org_id, customer_id, queued_at DESC)
  WHERE status IN ('SENT','DELIVERED') AND customer_id IS NOT NULL;
CREATE INDEX campaign_recipients_sent_user_idx
  ON marketing.campaign_recipients (org_id, user_id, queued_at DESC)
  WHERE status IN ('SENT','DELIVERED') AND user_id IS NOT NULL;

CREATE TABLE marketing.conversions (
  id             uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id         uuid NOT NULL REFERENCES tenant.organizations(id),
  basis          text NOT NULL CHECK (basis IN ('CLICK','RECEIVED')),
  campaign_id    uuid,
  automation_id  uuid,
  recipient_id   uuid NOT NULL REFERENCES marketing.campaign_recipients(id) ON DELETE CASCADE,
  channel        text NOT NULL CHECK (channel IN ('SMS','EMAIL','PUSH','WHATSAPP','TELEGRAM')),
  appointment_id uuid,
  order_id       uuid,
  customer_id    uuid,
  amount_minor   bigint NOT NULL CHECK (amount_minor >= 0),
  currency_code  char(3) NOT NULL REFERENCES ref.currencies(code),
  touched_at     timestamptz NOT NULL,         -- the click (CLICK) or the message (RECEIVED) that is credited
  attributed_at  timestamptz NOT NULL,         -- when the booking or the order was made
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, campaign_id)    REFERENCES marketing.campaigns (org_id, id)   ON DELETE CASCADE,
  FOREIGN KEY (org_id, automation_id)  REFERENCES marketing.automations (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, appointment_id) REFERENCES scheduling.appointments (org_id, id),
  FOREIGN KEY (org_id, order_id)       REFERENCES commerce.orders (org_id, id),
  FOREIGN KEY (org_id, customer_id)    REFERENCES crm.customers (org_id, id),
  CHECK (num_nonnulls(campaign_id, automation_id) = 1),
  CHECK (num_nonnulls(appointment_id, order_id) = 1)
);
-- One booking (or order) is credited once per basis: a repeated announcement adds nothing.
CREATE UNIQUE INDEX conversions_appointment_uq ON marketing.conversions (appointment_id, basis) WHERE appointment_id IS NOT NULL;
CREATE UNIQUE INDEX conversions_order_uq       ON marketing.conversions (order_id, basis)       WHERE order_id IS NOT NULL;
CREATE INDEX conversions_campaign_idx   ON marketing.conversions (campaign_id, basis)   WHERE campaign_id IS NOT NULL;
CREATE INDEX conversions_automation_idx ON marketing.conversions (automation_id, basis) WHERE automation_id IS NOT NULL;
CREATE INDEX conversions_org_idx        ON marketing.conversions (org_id, attributed_at DESC);

COMMENT ON TABLE marketing.conversions IS
  'Bookings and ticket orders credited to a campaign or automation message (last click wins; RECEIVED is the secondary basis). Ids and amounts only.';

SELECT platform.apply_tenant_rls('marketing.conversions'::regclass);
GRANT SELECT ON marketing.conversions TO beavent_app;
GRANT ALL ON marketing.conversions TO beavent_system;

-- Segments (the table exists since V1_17; this is the rule set and the checks that keep it tidy).
ALTER TABLE marketing.segments ADD COLUMN created_by uuid REFERENCES iam.users(id);
CREATE UNIQUE INDEX segments_org_name_uq ON marketing.segments (org_id, lower(name));
COMMENT ON COLUMN marketing.segments.definition IS
  'Rules, all of which must hold (AND): lastVisitOlderThanDays, lastVisitWithinDays, visitsAtLeast, visitsAtMost, totalSpendAtLeastMinor, hasUpcomingBooking, tagsIn, tagsNotIn, createdAfter, createdBefore, languages, agreedChannels.';
COMMENT ON COLUMN marketing.segments.member_count IS 'The number of clients that matched the rules when it was last previewed (not kept up to date).';

-- Deleting a segment that campaigns once used keeps those campaigns (the application refuses while an unsent
-- campaign or an automation still uses it, so an audience is never widened by a delete).
ALTER TABLE marketing.campaigns DROP CONSTRAINT campaigns_org_id_segment_id_fkey;
ALTER TABLE marketing.campaigns ADD CONSTRAINT campaigns_segment_fk
  FOREIGN KEY (org_id, segment_id) REFERENCES marketing.segments (org_id, id) ON DELETE SET NULL (segment_id);

ALTER TABLE marketing.automations ADD COLUMN segment_id uuid;
ALTER TABLE marketing.automations ADD CONSTRAINT automations_segment_fk
  FOREIGN KEY (org_id, segment_id) REFERENCES marketing.segments (org_id, id) ON DELETE SET NULL (segment_id);
COMMENT ON COLUMN marketing.automations.segment_id IS 'When set, the automation only reaches clients who match this segment (and agreed).';

