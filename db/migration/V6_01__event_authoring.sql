-- =============================================================================
-- 6.1: event authoring
--      who sent an event for review and what staff decided, so the organizer sees the reason of a send-back.
-- =============================================================================

ALTER TABLE events.events
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN reviewed_at  timestamptz,
  ADD COLUMN reviewed_by  uuid REFERENCES iam.users(id),
  ADD COLUMN review_note  text;

COMMENT ON COLUMN events.events.review_note IS
  'Why staff sent the event back to the organizer (shown to the organizer); null after an approval.';

CREATE INDEX events_org_idx ON events.events (org_id, created_at DESC, id DESC);
CREATE INDEX events_review_idx ON events.events (submitted_at) WHERE status = 'PENDING_REVIEW';
CREATE INDEX events_scheduled_idx ON events.events (publish_at) WHERE status = 'SCHEDULED';
