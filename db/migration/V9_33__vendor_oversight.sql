-- =============================================================================
-- 9.33: platform staff oversee event vendors (docs/11 §9).
--
-- Staff may suspend a vendor's listing (with a reason, shown to the vendor): a suspended vendor is not found, cannot
-- be asked, cannot quote and cannot take a deposit until staff lift it. This is separate from the vendor's own pause
-- (`status = 'PAUSED'`), so the vendor cannot lift it by changing their settings.
--
-- Staff may also cancel a confirmed vendor booking on behalf of one side; the money then follows that side's existing
-- cancellation terms (docs/11 §4). The booking records who on the staff did it.
-- =============================================================================

ALTER TABLE vendors.profiles
  ADD COLUMN suspended_at      timestamptz,
  ADD COLUMN suspended_by      uuid REFERENCES iam.users(id),
  ADD COLUMN suspension_reason text CHECK (suspension_reason IS NULL OR char_length(suspension_reason) BETWEEN 5 AND 500),
  ADD CONSTRAINT profiles_suspension_whole
    CHECK ((suspended_at IS NULL) = (suspension_reason IS NULL) AND (suspended_at IS NULL) = (suspended_by IS NULL));

COMMENT ON COLUMN vendors.profiles.suspended_at IS
  'Set by platform staff: the vendor is off the marketplace for vendors (not found, not asked, no quotes, no deposits) '
  'until staff lift it. The reason is shown to the vendor.';

ALTER TABLE vendors.bookings
  ADD COLUMN cancelled_by_staff uuid REFERENCES iam.users(id),
  ADD CONSTRAINT bookings_staff_cancel_is_cancel CHECK (cancelled_by_staff IS NULL OR status = 'CANCELLED');

COMMENT ON COLUMN vendors.bookings.cancelled_by_staff IS
  'The platform staff member who cancelled the booking; `cancelled_by` then says on whose behalf (whose cancellation '
  'terms the refund followed).';

-- The admin console lists vendors by state; a handful are suspended at any time.
CREATE INDEX profiles_suspended_idx ON vendors.profiles (suspended_at) WHERE suspended_at IS NOT NULL;
