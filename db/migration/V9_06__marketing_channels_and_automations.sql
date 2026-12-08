-- =============================================================================
-- 8.5 (rest): campaigns by email and push next to SMS, consent per channel, caps, simple automations.
--   * A campaign can carry several channels; every recipient row is one person on one channel (a message of its own,
--     a counted link of its own, a cost). The existing SMS rows become channel 'SMS'.
--   * Automations reuse the recipient rows (automation_id instead of campaign_id) so links, stopping, results and the
--     daily cap work the same way; one message per client per automation per period (period_key).
-- =============================================================================

ALTER TABLE marketing.campaigns
  ADD COLUMN channels text[] NOT NULL DEFAULT '{SMS}',
  ADD COLUMN subjects jsonb  NOT NULL DEFAULT '{}'::jsonb;
UPDATE marketing.campaigns SET channels = ARRAY[channel];
ALTER TABLE marketing.campaigns
  ADD CONSTRAINT campaigns_channels_check CHECK (cardinality(channels) BETWEEN 1 AND 5 AND channels <@ ARRAY['SMS','EMAIL','PUSH','WHATSAPP','TELEGRAM']);

COMMENT ON COLUMN marketing.campaigns.channels IS 'Channels the campaign goes out on (SMS, EMAIL, PUSH); `channel` keeps the first one.';
COMMENT ON COLUMN marketing.campaigns.subjects IS 'Email subject / push title per language: {"am": "...", "en": "..."}; the business name when empty.';

-- One row per person per channel.
ALTER TABLE marketing.campaign_recipients
  ADD COLUMN channel       text NOT NULL DEFAULT 'SMS' CHECK (channel IN ('SMS','EMAIL','PUSH','WHATSAPP','TELEGRAM')),
  ADD COLUMN queued_at     timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN cost_minor    bigint,
  ADD COLUMN cost_currency char(3) REFERENCES ref.currencies(code),
  ADD COLUMN segments      integer,
  ADD COLUMN automation_id uuid,
  ADD COLUMN period_key    text;
ALTER TABLE marketing.campaign_recipients DROP CONSTRAINT campaign_recipients_campaign_id_destination_hash_key;
ALTER TABLE marketing.campaign_recipients ADD CONSTRAINT campaign_recipients_campaign_channel_dest_key
  UNIQUE (campaign_id, channel, destination_hash);
ALTER TABLE marketing.campaign_recipients ALTER COLUMN campaign_id DROP NOT NULL;
ALTER TABLE marketing.campaign_recipients ADD CONSTRAINT campaign_recipients_source_check
  CHECK ((campaign_id IS NOT NULL) <> (automation_id IS NOT NULL));
CREATE INDEX campaign_recipients_org_queued_idx ON marketing.campaign_recipients (org_id, queued_at DESC);
CREATE INDEX campaign_recipients_automation_idx ON marketing.campaign_recipients (automation_id, queued_at DESC)
  WHERE automation_id IS NOT NULL;

-- One message per client per automation per period, whatever the channel.
CREATE UNIQUE INDEX campaign_recipients_automation_once_uq
  ON marketing.campaign_recipients (automation_id, customer_id, period_key) WHERE automation_id IS NOT NULL;

-- Automations: one row per (business, trigger), off until the business turns it on.
ALTER TABLE marketing.automations
  ADD COLUMN channels text[] NOT NULL DEFAULT '{SMS}',
  ADD COLUMN content  jsonb  NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN subjects jsonb  NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN days     integer CHECK (days IS NULL OR days BETWEEN 1 AND 730),
  ADD COLUMN location_id uuid,
  ADD FOREIGN KEY (org_id, location_id) REFERENCES tenant.locations (org_id, id);
CREATE UNIQUE INDEX automations_org_trigger_uq ON marketing.automations (org_id, trigger);
ALTER TABLE marketing.campaign_recipients
  ADD FOREIGN KEY (org_id, automation_id) REFERENCES marketing.automations (org_id, id) ON DELETE CASCADE;

COMMENT ON COLUMN marketing.automations.content IS 'Message text per language: {"am": "...", "en": "..."}; empty = the platform default text.';
COMMENT ON COLUMN marketing.automations.days IS 'REBOOK_DUE: days after the visit. LAPSED_CUSTOMER: days without a visit.';
