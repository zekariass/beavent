-- 9.23: an invited person can decline an invitation from its page (`POST /v1/invitations/decline`). The link stops
-- working, like an accepted one, and the business sees the answer in its list of invitations.
ALTER TABLE tenant.invitations DROP CONSTRAINT invitations_status_check;
ALTER TABLE tenant.invitations
  ADD CONSTRAINT invitations_status_check CHECK (status IN ('PENDING','ACCEPTED','DECLINED','REVOKED','EXPIRED')),
  ADD COLUMN declined_at timestamptz,
  ADD CONSTRAINT invitations_declined_check CHECK ((status = 'DECLINED') = (declined_at IS NOT NULL));

COMMENT ON COLUMN tenant.invitations.declined_at IS 'When the invited person declined; set only on a DECLINED invitation.';
