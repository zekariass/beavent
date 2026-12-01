-- =============================================================================
-- 6.2: recurring and timed-entry events
--      one pattern per event; every date (for timed entry, every slot of every date) is an occurrence made when the
--      pattern is saved, so a series always ends and is bounded (200 dates, 2,000 slots).
-- =============================================================================

-- Timed entry: the day opens at start_time, closes at closes_at and is cut into slots of slot_minutes (duration_minutes
-- is then the slot length). Both set, or neither.
ALTER TABLE events.recurrence_rules
  ADD COLUMN closes_at    time,
  ADD COLUMN slot_minutes integer CHECK (slot_minutes IS NULL OR slot_minutes BETWEEN 5 AND 240),
  ADD COLUMN doors_before_minutes integer CHECK (doors_before_minutes IS NULL OR doors_before_minutes BETWEEN 0 AND 600),
  ADD CONSTRAINT recurrence_rules_slots_chk CHECK ((closes_at IS NULL) = (slot_minutes IS NULL));

CREATE UNIQUE INDEX recurrence_rules_event_uq ON events.recurrence_rules (event_id);

COMMENT ON COLUMN events.recurrence_rules.rrule IS
  'RFC 5545 RRULE of the pattern (FREQ, INTERVAL, BYDAY, BYMONTHDAY, UNTIL or COUNT), for the record; occurrences are made from it when it is saved.';
