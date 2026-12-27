-- The waitlist sweep takes waiting appointment entries in turns, the one looked at longest ago first, so entries that
-- cannot be satisfied never keep newer ones (at any business) from being reached.

ALTER TABLE commerce.waitlist_entries ADD COLUMN last_checked_at timestamptz;
COMMENT ON COLUMN commerce.waitlist_entries.last_checked_at IS
  'When the sweep last took this appointment entry to look for a free time. Null: not yet.';

CREATE INDEX waitlist_entries_sweep_idx ON commerce.waitlist_entries ((COALESCE(last_checked_at, created_at)))
  WHERE status = 'WAITING' AND service_variant_id IS NOT NULL;

-- Being looked at is not a change of the entry: updated_at stays.
DROP TRIGGER touch_updated_at ON commerce.waitlist_entries;
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON commerce.waitlist_entries
  FOR EACH ROW WHEN (OLD.last_checked_at IS NOT DISTINCT FROM NEW.last_checked_at)
  EXECUTE FUNCTION platform.touch_updated_at();
