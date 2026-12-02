# Scanner offline at the door

**Alerts:** `DoorScannersSilent` (Sev-2), `DoorManifestOld` (Sev-3), `DoorScansArriveLate` (Sev-3), `DoorDoubleAdmissions` (Sev-3), `DoorRejectingMany` (Sev-2)
**Dashboard:** The door (`beavent-door`)
**Design:** [docs/10 — the door: offline manifest and scan sync](../../10-door-manifest-and-scan-sync.md)

A scanner is a phone running the Check-in tab of the business app, paired to one event or one date. It works **offline**: it holds a signed list of ticket hashes (the manifest) and decides from it. Offline is normal and safe. What matters is how old the list is, and that scans are sent when the phone is back online.

## Symptoms

- `DoorScannersSilent`: a scanner at a live door (from one hour before the doors open until the date ends) has not contacted the server for 15 minutes. Panel "Silent for 15 minutes".
- `DoorManifestOld`: its ticket list is over 30 minutes old.
- Staff say "the scanner says Offline" or "list older than an hour" in the app.
- `DoorRejectingMany`: over 30 percent of scans find no such ticket.

## Impact

- A silent scanner still admits people from its list. Entry is not stopped.
- With an old list, a ticket voided, refunded or transferred after the list was downloaded is still accepted at that scanner. The server finds out later and shows a conflict if two scanners admitted the same ticket.
- If **all** scanners are silent and the venue has no signal, the door runs on what each phone holds. Nothing is lost: each scan is saved on the phone and sent later.

## First checks (do this by phone with the door manager)

1. Ask the door manager what the scanner shows: "Online · everything is sent" or "Offline · N scans to send", and "Ready offline · N tickets · updated N minutes ago".
2. Is the venue's network down, or only this phone? Other phones online means it is this phone (battery, airplane mode, switched off).
3. Which device and event? SQL (read-only):
   `SELECT name, status, offline_enabled, last_seen_at, last_sync_at, manifest_version FROM events.checkin_devices WHERE event_id = '<event id>' ORDER BY name;`
   `status` is `ACTIVE`, `PENDING`, `REVOKED`. A `REVOKED` device or an expired credential gets `401` on every call and goes back to the pairing screen.
4. Panel "Share of scans that found no such ticket" high: the phone may be paired to the wrong event or date. Ask what event the phone shows at the top.

## Mitigation

- **Phone offline, venue has signal elsewhere:** ask staff to move to where there is signal, or switch the phone's data on, and press "Sync now". The queue is sent in order, up to 500 scans a time, and the list is refreshed.
- **Phone dead or lost:** register a spare in the console or by API (`POST /v1/orgs/{orgId}/events/{eventId}/devices`, needs `events.manage` for the event), then pair it with the 8-character code on the phone. The code works once and lasts 15 minutes. Revoke the lost phone: `POST …/devices/{deviceId}/revoke`.
- **Device says "taken out of use" or "access has expired":** issue a new code (`POST …/devices/{deviceId}/pairing-code`) and pair again. The scans it had not sent stay on the phone and go out after the pairing to the same event.
- **No working scanner at all:** use "Find a ticket": by name, the end of the phone number or the serial. It needs a connection and the staff member's own sign-in. If there is no connection at all, use the attendee list printed from the console (event page, attendees; the spreadsheet needs a fresh code) and tick people off. Record who was admitted by hand.
- **A voided or refunded ticket may have got in** (old list): do not turn people away at the door because of a doubt. Note the ticket serial; the conflict is visible afterwards.

## Old list

`DoorManifestOld` means a phone has not downloaded the ticket list for over 30 minutes while it is at a live door. Online phones refresh it every minute, so this is a phone with no connection (see above). The risk is small and bounded: only tickets voided, refunded or transferred in that time. Ask for "Sync now" when the phone has signal. Nothing else is needed.

## Many rejections

`DoorRejectingMany`: over 30 percent of the scans of the last 15 minutes found no such ticket. Ask the door manager: is the phone's header showing the right event and date? Are people holding tickets of another event, screenshots of the wrong thing, or paper copies without a code? If the phone is on the wrong event, pair a new device to the right one. If the event is right and the tickets are real, tell the engineering lead at once (the list may be missing tickets).

## Conflicts

Two scanners that both admitted one ticket while offline give a `CONFLICT` and a row in `events.scan_conflicts`. The person stays admitted once. The door manager sees the list at `GET /v1/orgs/{orgId}/events/{eventId}/door/conflicts`. It is read-only; the organizer decides what to do about a second person with the same QR (a shared or copied ticket).

## Escalate

- All scanners of an event silent for 30 minutes during the entry window: engineering lead (we may have a server problem, check [api-down](api-down.md)).
- Many `NOT_FOUND` results and nobody on site can explain: engineering lead (a wrong manifest or a signing key problem; the manifest key changes when `DOOR_MANIFEST_SIGNING_SEED` changes and devices must fetch the new key).

## Afterwards

Record the event, the devices, how long they were silent, the number of scans sent late (panel "Longest wait for an offline scan to arrive"), conflicts, and whether anyone was admitted by hand. If the cause was a revoked credential, check that revoking was intended.
