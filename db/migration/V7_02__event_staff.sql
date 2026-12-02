-- 7.1: staff who work one event (or one date of it) without access to the rest of the organization.
--
-- events.staff_assignments (V1_07) names the person (an active member of the organization), the event, optionally one
-- date, a door role and optionally the time the assignment holds. The door roles are CHECK_IN (scan), BOX_OFFICE
-- (scan and sell) and EVENT_MANAGER (run the door of this event: register devices, see who is staffing); what each
-- allows is in the application (tenancy.EventRole), granted on top of the person's organization role.

-- A person who works only the door joins the organization with a role of no organization-wide permission, and is
-- given the event with an assignment.
INSERT INTO tenant.roles (org_id, code, name, description, is_system) VALUES
  (NULL, 'EVENT_STAFF', 'Event staff', 'No access of its own: works only the events they are assigned to', true);

ALTER TABLE events.staff_assignments
  ADD COLUMN granted_by uuid REFERENCES iam.users(id);

-- The date must be one of the event.
ALTER TABLE events.staff_assignments
  ADD CONSTRAINT staff_assignments_occurrence_of_event_fk
    FOREIGN KEY (org_id, event_id, occurrence_id) REFERENCES events.occurrences (org_id, event_id, id) ON DELETE CASCADE;

CREATE INDEX staff_assignments_member_idx ON events.staff_assignments (org_id, member_id);
CREATE INDEX staff_assignments_event_idx ON events.staff_assignments (org_id, event_id);
