-- B6: a person can download their data, delete their account and pause it (docs/security/data-protection.md).
--
-- 1. platform.data_subject_requests (V1_20) becomes the record of both requests a person makes from the account area:
--    ACCESS (a download of their data, built in the background) and ERASURE (an account deletion, carried out after a
--    grace period). The statuses it had cover a support desk; the self-service flow needs a few more:
--      ACCESS:  RECEIVED (queued) -> IN_PROGRESS (building) -> COMPLETED (ready, result_file_id) -> EXPIRED
--               (the file is gone after beavent.privacy.export-retention), or FAILED after the last try.
--      ERASURE: SCHEDULED (grace period until scheduled_for; the person can cancel) -> CANCELLED, or
--               POSTPONED (something is still open on the due day: blockers says what; looked at again later) ->
--               IN_PROGRESS -> COMPLETED, or FAILED after the last try (staff retry from the admin console).
-- 2. iam.users.paused_at: the person paused the account (public name hidden on reviews, no marketing or optional
--    messages; messages about existing bookings and tickets still go out). Undone at any time.

ALTER TABLE platform.data_subject_requests DROP CONSTRAINT data_subject_requests_status_check;
ALTER TABLE platform.data_subject_requests ADD CONSTRAINT data_subject_requests_status_check CHECK (status IN (
  'RECEIVED','VERIFYING','IN_PROGRESS','COMPLETED','REJECTED','SCHEDULED','POSTPONED','CANCELLED','FAILED','EXPIRED'));

ALTER TABLE platform.data_subject_requests
  -- The language the person used when asking: the notices and the readable summary of a download are in it.
  ADD COLUMN language          text,
  -- ERASURE: when the grace period ends (or, once postponed, when the open items are looked at again).
  ADD COLUMN scheduled_for     timestamptz,
  -- ACCESS: when the file is deleted and the download is no longer offered.
  ADD COLUMN expires_at        timestamptz,
  ADD COLUMN cancelled_at      timestamptz,
  -- Background tries so far, and what went wrong last (no personal data: an exception class and message).
  ADD COLUMN attempts          integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN next_attempt_at   timestamptz,
  ADD COLUMN last_error        text,
  -- ERASURE: what stopped it on the due day ([{"kind": "UPCOMING_BOOKING", "count": 1}, ...]); null when nothing did.
  ADD COLUMN blockers          jsonb,
  -- ERASURE: the request paused the account (so cancelling it un-pauses, and a pause the person chose stays).
  ADD COLUMN paused_by_request boolean NOT NULL DEFAULT false,
  ADD COLUMN updated_at        timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT data_subject_requests_schedule_check
    CHECK (kind <> 'ERASURE' OR status NOT IN ('SCHEDULED','POSTPONED') OR scheduled_for IS NOT NULL),
  ADD CONSTRAINT data_subject_requests_cancel_check CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL));

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON platform.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

-- A person has at most one deletion under way, and one download being built.
CREATE UNIQUE INDEX data_subject_requests_open_erasure_uq ON platform.data_subject_requests (user_id)
  WHERE kind = 'ERASURE' AND status IN ('SCHEDULED','POSTPONED','IN_PROGRESS');
CREATE UNIQUE INDEX data_subject_requests_open_access_uq ON platform.data_subject_requests (user_id)
  WHERE kind = 'ACCESS' AND status IN ('RECEIVED','IN_PROGRESS');
CREATE INDEX data_subject_requests_user_idx ON platform.data_subject_requests (user_id, created_at DESC);
-- The worker's queue and the staff list.
CREATE INDEX data_subject_requests_due_idx ON platform.data_subject_requests (status, coalesce(next_attempt_at, scheduled_for, created_at))
  WHERE status IN ('RECEIVED','IN_PROGRESS','SCHEDULED','POSTPONED','COMPLETED');
CREATE INDEX data_subject_requests_staff_idx ON platform.data_subject_requests (created_at DESC, id DESC);

COMMENT ON TABLE platform.data_subject_requests IS
  'Privacy requests of a person: ACCESS (download of their data) and ERASURE (account deletion after a grace period). '
  'Kept after the account is erased (they point at the closed account, not at a person): proof the request was handled.';

ALTER TABLE iam.users ADD COLUMN paused_at timestamptz;
COMMENT ON COLUMN iam.users.paused_at IS
  'The person paused the account: their name is hidden on reviews, marketing and optional messages stop; messages '
  'about existing bookings and tickets still go out. Null = not paused.';
