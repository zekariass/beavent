-- =============================================================================
-- 8.3 for events: verified reviews of events.
--
-- discovery.reviews already holds a review of an event (event_id + order_id, since V1_19) next to the place reviews
-- (location_id + appointment_id); the same table, moderation, reports and answers serve both. This adds:
--   * the date the person attended (occurrence_id), so a review shows "attended on ..." in the event's time zone;
--   * one review per person and event (a place allows one per visit; an event is one thing to rate, however many
--     dates or tickets the person used);
--   * a rule that a review is of a place OR of an event, never both;
--   * an index for "who follows this organizer and wants to hear about new events" (8.2 follows, 8.4 later).
-- =============================================================================

ALTER TABLE discovery.reviews ADD COLUMN occurrence_id uuid;

ALTER TABLE discovery.reviews
  ADD CONSTRAINT reviews_occurrence_fk FOREIGN KEY (org_id, occurrence_id) REFERENCES events.occurrences (org_id, id),
  ADD CONSTRAINT reviews_occurrence_of_event CHECK (occurrence_id IS NULL OR event_id IS NOT NULL),
  ADD CONSTRAINT reviews_place_or_event CHECK (event_id IS NULL OR location_id IS NULL);

CREATE UNIQUE INDEX reviews_one_per_event ON discovery.reviews (author_user_id, event_id) WHERE event_id IS NOT NULL;

CREATE INDEX follows_notify_idx ON discovery.follows (org_id) WHERE notify;

COMMENT ON COLUMN discovery.reviews.occurrence_id IS
  'Events: the date the author was admitted to (the latest one that had ended when they wrote). Null for place reviews.';
