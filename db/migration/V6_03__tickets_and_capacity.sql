-- =============================================================================
-- 6.3: tickets and capacity
--      what the organizer sets (a quantity per ticket type, a total for the place, shared pools) is kept on the event
--      and its ticket types; the inventory buckets of every occurrence are made from it and counted by movements.
-- =============================================================================

-- How many of this ticket type are for sale on each date; no value = no limit of its own.
ALTER TABLE events.ticket_types
  ADD COLUMN quantity integer CHECK (quantity IS NULL OR quantity >= 0);

-- The most people one date can hold (the place's limit), and pools several ticket types share:
-- [{"name": "VIP", "quantity": 200, "ticketTypeIds": ["…", "…"]}].
ALTER TABLE events.events
  ADD COLUMN capacity_total integer CHECK (capacity_total IS NULL OR capacity_total >= 1),
  ADD COLUMN capacity_pools jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN events.ticket_types.quantity IS
  'Per occurrence. The TICKET_TYPE bucket of every occurrence has this capacity; null = no bucket (no limit).';
COMMENT ON COLUMN events.events.capacity_total IS
  'Per occurrence. The OCCURRENCE bucket of every occurrence has this capacity; null = no bucket.';
