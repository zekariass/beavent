-- =============================================================================
-- 6.4: checkout
--      A buyer's order reserves tickets with inventory movements written by the application role; the counters of a
--      bucket are then changed by the trigger and by nothing else (the application role may not update them).
--      The trigger therefore runs with its owner's rights.
-- =============================================================================

ALTER FUNCTION events.apply_inventory_movement() SECURITY DEFINER SET search_path = events, platform, pg_temp;
