-- =============================================================================
-- 8.3 for events: a person who reads a review can report it.
--
-- Reports go into the same trust.content_reports queue that organizer reports use, so staff see them the same way
-- (GET /v1/admin/reviews). This adds:
--   * three reasons readers choose from (SPAM, OFFENSIVE, NOT_ABOUT_EVENT) next to the existing ones;
--   * at most one OPEN report per person and review, so a double tap or a second device cannot file twice (the
--     service also refuses a second report by the same person after staff closed the first).
-- =============================================================================

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'trust.content_reports'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%MISLEADING_PRICE%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE trust.content_reports DROP CONSTRAINT %I', c);
  END IF;
END $$;

ALTER TABLE trust.content_reports ADD CONSTRAINT content_reports_reason_check CHECK (reason IN
  ('SCAM','FAKE_EVENT','INAPPROPRIATE','HARASSMENT','IP_INFRINGEMENT','UNSAFE','MISLEADING_PRICE','OTHER',
   'SPAM','OFFENSIVE','NOT_ABOUT_EVENT'));

CREATE UNIQUE INDEX content_reports_one_open_per_reporter ON trust.content_reports (reporter_user_id, review_id)
  WHERE review_id IS NOT NULL AND reporter_user_id IS NOT NULL AND status IN ('OPEN','IN_REVIEW');
