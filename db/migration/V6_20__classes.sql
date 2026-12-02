-- 6.7: classes. A class series is an event of kind CLASS_SERIES held at the organization's own location. Its default
-- instructor (a team member) and room (a resource) are kept here; what actually holds every date is the shared
-- reservation ledger: scheduling.occurrence_assignments (who teaches, which room, per date) and the rows of
-- scheduling.schedule_reservations they own, which the exclusion constraints of V1_09 keep from ever overlapping an
-- appointment, a block, time off or another class for the same person or room.

-- How many people a room holds. A class never sells more places per date than the room has.
ALTER TABLE catalog.resources
  ADD COLUMN capacity smallint CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 5000);
COMMENT ON COLUMN catalog.resources.capacity IS
  'How many people the room holds (classes and events); null = not stated. units is about parallel appointments.';

-- The default instructor and room of a class series, and where it is held.
CREATE TABLE events.class_series (
  event_id            uuid PRIMARY KEY,
  org_id              uuid NOT NULL,
  location_id         uuid NOT NULL,
  instructor_staff_id uuid NOT NULL,
  room_resource_id    uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, event_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events.events (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, location_id) REFERENCES tenant.locations (org_id, id),
  FOREIGN KEY (org_id, instructor_staff_id) REFERENCES team.staff (org_id, id),
  FOREIGN KEY (org_id, room_resource_id) REFERENCES catalog.resources (org_id, id)
);
COMMENT ON TABLE events.class_series IS
  'The default instructor and room of a CLASS_SERIES event (plan 6.7); each date''s own holders are in scheduling.occurrence_assignments.';

CREATE TRIGGER touch_updated_at BEFORE UPDATE ON events.class_series
  FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

SELECT platform.apply_tenant_rls('events.class_series'::regclass);
GRANT SELECT, INSERT, UPDATE, DELETE ON events.class_series TO beavent_app;
GRANT ALL ON events.class_series TO beavent_system;

-- A substitute instructor or a room changed for one date is marked, so the page and the attendees can say so.
ALTER TABLE scheduling.occurrence_assignments
  ADD COLUMN is_substitute boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN scheduling.occurrence_assignments.is_substitute IS
  'True when this date''s instructor or room differs from the class series'' default (plan 6.7).';

-- One instructor and one assignment per room unit for a date.
CREATE UNIQUE INDEX occurrence_assignments_instructor_uq
  ON scheduling.occurrence_assignments (occurrence_id) WHERE role = 'INSTRUCTOR';
CREATE UNIQUE INDEX occurrence_assignments_room_uq
  ON scheduling.occurrence_assignments (occurrence_id, resource_id, resource_unit) WHERE role = 'ROOM';
CREATE INDEX occurrence_assignments_staff_idx
  ON scheduling.occurrence_assignments (staff_id) WHERE staff_id IS NOT NULL;
CREATE INDEX schedule_reservations_assignment_idx
  ON scheduling.schedule_reservations (occurrence_assignment_id) WHERE occurrence_assignment_id IS NOT NULL;
