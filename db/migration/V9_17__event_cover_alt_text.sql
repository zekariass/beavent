-- =============================================================================
-- 6.1: the alternative text of an event's cover picture, per language ({"en": "...", "am": "..."}), the same shape as
-- the gallery items' alt_text_i18n. Optional (empty object = none); shown as the image's alt text on the public event
-- page and the organizer's console. Cleared together with the cover.
-- =============================================================================
ALTER TABLE events.events
  ADD COLUMN cover_alt_text_i18n jsonb NOT NULL DEFAULT '{}'::jsonb;
