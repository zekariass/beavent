-- "Who let this person in, at which gate" (owner decision, 9 Dec 2026). A scan already keeps its device and the gate it was
-- made at (V1_10, V7_04) but not the staff member: events.scans.scanned_by was never written, because a paired phone is not
-- signed in as a person. The name is therefore kept as the door team already shows it, a given name and an initial
-- ("Abel T."), never a phone number or an address:
--   * the device carries it (set when the person registers the phone for themselves, or typed on the phone when it pairs),
--   * every scan keeps a copy of it, so a later change of the phone's user does not rewrite who let someone in (events.scans
--     is append-only).
-- Both are optional: a scan synced from a phone that was set up before this has no name, and the screens say so.
ALTER TABLE events.checkin_devices
  ADD COLUMN staff_name text CHECK (char_length(staff_name) BETWEEN 1 AND 60);
ALTER TABLE events.scans
  ADD COLUMN staff_name text CHECK (char_length(staff_name) BETWEEN 1 AND 60);
COMMENT ON COLUMN events.checkin_devices.staff_name IS
  'Who works this phone, as the door team shows a name (given name and initial); never contact details.';
COMMENT ON COLUMN events.scans.staff_name IS
  'The staff member of the device at the time of the scan (copy of checkin_devices.staff_name); null when not known.';

GRANT SELECT (staff_name), INSERT (staff_name), UPDATE (staff_name) ON events.checkin_devices TO beavent_app;
