-- 7.3 (left): resolving a scan conflict. A conflict (V7_03) is a ticket that two devices both let in; the person stays
-- inside once and the pair is listed for the door manager. The manager records which admission stands and why. The
-- decision is a record only: it never changes a ticket, an admission or a counter (taking the ticket back is the
-- existing void in 6.6). One decision per conflict, never changed or deleted, so the history of who decided what stays
-- whole (deciding again the same way is answered with the first decision; the other way is refused).

ALTER TABLE events.scan_conflicts ADD CONSTRAINT scan_conflicts_org_id_id_key UNIQUE (org_id, id);

CREATE TABLE events.scan_conflict_resolutions (
  id           uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  org_id       uuid NOT NULL,
  event_id     uuid NOT NULL,
  conflict_id  uuid NOT NULL UNIQUE,
  decision     text NOT NULL CHECK (decision IN ('FIRST_STANDS', 'SECOND_STANDS')),
  note         text NOT NULL CHECK (char_length(note) BETWEEN 3 AND 500),
  resolved_by  uuid NOT NULL REFERENCES iam.users(id),
  resolved_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id),
  FOREIGN KEY (org_id, conflict_id) REFERENCES events.scan_conflicts (org_id, id)
);
CREATE INDEX scan_conflict_resolutions_event_idx ON events.scan_conflict_resolutions (org_id, event_id, resolved_at DESC);
COMMENT ON TABLE events.scan_conflict_resolutions IS
  'Who decided which of two admissions of one ticket stands, and why (plan 7.3). Append-only; changes nothing else.';

SELECT platform.apply_tenant_rls('events.scan_conflict_resolutions'::regclass);
CREATE TRIGGER scan_conflict_resolutions_immutable BEFORE UPDATE OR DELETE ON events.scan_conflict_resolutions
  FOR EACH ROW EXECUTE FUNCTION platform.reject_mutation();

GRANT SELECT ON events.scan_conflict_resolutions TO beavent_app;
GRANT ALL ON events.scan_conflict_resolutions TO beavent_system;
