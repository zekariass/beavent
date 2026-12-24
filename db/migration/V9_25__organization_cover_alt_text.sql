-- 9.25: the alternative text of a business's cover picture, per language (`OrganizationUpdate.coverAltText`), read
-- back on the organization and next to the cover on the public venue and vendor pages (owner decision: cover alt text
-- yes). Like an event's cover (V9_17): an object of language code to text, empty when there is none.
ALTER TABLE tenant.organizations
  ADD COLUMN cover_alt_text_i18n jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(cover_alt_text_i18n) = 'object');
