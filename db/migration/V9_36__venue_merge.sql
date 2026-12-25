-- Merging a duplicate shared venue into the one that is kept (admin console, docs/07 6.1 "Venue merge").
--
-- The dates of every event held at the duplicate move to the kept venue (live event pages, search and the picker
-- follow it), but a ticket already issued keeps the place it was sold with: the merge stamps the duplicate on the
-- ticket, and ticket readers show COALESCE(sold_at_place_id, the date's place). The duplicate's row stays, as MERGED,
-- pointing at the kept venue, and is never changed again (the admin desk refuses edits of a merged venue).

ALTER TABLE events.tickets ADD COLUMN sold_at_place_id uuid REFERENCES tenant.places(id);
COMMENT ON COLUMN events.tickets.sold_at_place_id IS
  'The place the ticket was sold with, when its date has since moved to another place by a venue merge. Null: the date''s place.';

-- A merged venue names the venue it went into, and only a merged one does.
ALTER TABLE tenant.places
  ADD CONSTRAINT places_merged_into CHECK ((status = 'MERGED') = (merged_into_id IS NOT NULL) AND merged_into_id IS DISTINCT FROM id);

-- The merge moves every date held at a venue; the admin desk counts them.
CREATE INDEX occurrences_place_idx ON events.occurrences (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX seat_maps_place_idx ON events.seat_maps (place_id);
