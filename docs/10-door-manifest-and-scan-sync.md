# 10 — The door: offline manifest and scan sync

Status: written with plan steps 7.2 and 7.3 (2 Dec 2026, migration `V7_03`). **Lane B (the door) owns this file.** It builds on [09 — the ticket credential](09-ticket-credential-contract.md) (QR text, hash, serial, statuses) and on 7.1 (devices: `Authorization: Device <credential>`, see the plan). Code: `services/backend/src/main/java/com/beavent/backend/events/` (`Scanning`, `internal/ScanningService`, `internal/ManifestSigner`, `web/DoorDeviceController`, `web/OrgScanController`). OpenAPI is the source for the shapes; this note says what they mean and what a device must do.

## 1. The picture

A scanner device is paired with one event, or one date of it. **Online** it submits each scan (the QR text, or a serial typed by hand) and gets the server's decision at once. **Offline** (a venue with no signal) it holds a **manifest**, a signed list of the credential hashes of its scope, hashes the QR text it reads, looks the hash up, decides locally and shows the staff member a result; later it sends what it did. **The server is always authoritative**: it re-judges every scan it receives against the ticket's current state and the admissions of all devices, and its answer is the record. A device's own decision is kept (`device_result`) but never overrides.

## 2. The manifest (7.2)

`GET /v1/door/manifest?since=<version>&limit=<100..20000>` with the device credential. Only for a device set up for offline use (`offlineEnabled`, default on); `403` otherwise. Never cached.

**What it lists.** Every ticket of the device's event (a device of one date: the tickets of that date and the tickets valid on every date), **all statuses**: `VALID` and taken back (`REFUNDED`, `CANCELLED`, `VOID`). A taken-back ticket is therefore refused offline as `VOID`, not as unknown, and a device never needs to guess. Each entry: `ticketId`, `hash` (SHA-256 hex of the whole QR text, doc 09 §3), `serial` (so the staff member can type it offline), `status`, `occurrenceId` (the one date it admits to; absent = any), `credentialVersion`, `seq`. **Never** a QR text, a name, a phone or an email: a lost phone leaks hashes of 256-bit random values and serials, which admit nobody. The manifest also lists the `occurrences` of the scope (`startsAt`, `endsAt`, `doorsOpenAt`, `allowReentry`, `status`, and `timezone`, the IANA zone of the date's place, for showing times: display only, it is not in the signed digest line) so the device can tell a wrong date and a gate not yet open without the server. Times stay UTC everywhere in the door answers; `timezone` is added beside them (device `event` summary, manifest occurrences, counters `Snapshot` and each date, conflicts, box office sales, sale rows, the drawer and the sale's receipt).

**Versions and incremental updates.** Every ticket carries `manifest_seq`, a number **per event**, given when the ticket is issued and again whenever its status, hash, version or date changes (database trigger, `V7_03`). The numbers of one event are taken from one counter row that the transaction keeps locked until it commits, so they **commit in the order they were given**: a device that has seen number *n* has seen every ticket numbered up to *n*. (A plain database sequence could not promise that.) The answer's `version` is what the device holds after applying it; it asks `since=<version>` next and receives only tickets numbered above it. The device keeps **one entry per `ticketId`**: a later entry replaces the earlier one (a ticket taken back; a ticket given a new QR after a transfer, whose old hash must stop working).

- `since=0`, or a version the server has not reached (a restored database, a wrong cursor): the **whole** manifest, `full: true`. On `full` the device **drops everything it held**.
- `hasMore: true`: the slice was cut at `limit`. Apply it, then ask again with `since=version` before relying on the manifest. `version` of a complete slice is the newest number of the event, so a device that lists one date does not re-read other dates' changes.
- `since`, `version`, `full` and `hasMore` are inside the signature, so a slice cannot be replayed as another.

The server remembers what it last gave a device (`manifest_version`, `last_sync_at` of the device row), for the door manager.

**Staleness is bounded by the sync.** A ticket voided at 20:00 reaches an offline device only when the device next downloads. Staff are told the manifest's age; a device that is online refreshes the manifest and sends scans continuously. This is the accepted trade-off of offline mode (plan Stage 7 done-when: a transferred ticket's old QR is rejected once the device has synced).

**Pairing again after a lost answer (24 Dec 2026, migration `V9_24`).** A pairing code works once, but the phone may
never see the answer (the network drops after the server paired it). For 10 minutes after the code was used
(`beavent.events.device-pairing-retry-window`) the same installation (`installationId`) may send the same code again:
it gets a fresh credential and the first stops working (credentials are kept only as hashes, so the first cannot be sent
again). Any other installation, or the same one after the window, gets the same `404` as a wrong code, and the try is
audited (`door.device_pairing_refused`); a repeat is audited as `door.device_pairing_repeated`. Revoking the device ends
the window. The app retries a pairing that failed for lack of a connection a few times with the same code (short
backoff) before it tells the person to check the connection and try again with the same code.

### 2.1 Signature

`GET /v1/door/manifest/key` (device credential) returns `{ keyId, algorithm: "Ed25519", publicKey }` (the 32 raw bytes, base64). The device fetches and **keeps the key when it pairs** and checks every manifest with it; a manifest whose `keyId` is not the one it holds is refused until the device fetches the key again over the authenticated channel.

A manifest is verified in two steps. Let `L` be the text made of one line (ending in `\n`) for each occurrence in the order sent, then one for each entry in the order sent:

```
O|<id>|<startsAt>|<endsAt>|<doorsOpenAt or *>|<allowReentry>|<status>
T|<ticketId>|<hash>|<serial>|<status>|<occurrenceId or *>|<credentialVersion>|<seq>
```

(times exactly as the JSON strings were sent, booleans `true`/`false`). Then `digest` must equal the lowercase hex SHA-256 of `L` (UTF-8). The signature is Ed25519 over this text (UTF-8, lines joined with `\n`, no trailing newline), which binds the slice to the device, event and date it was made for:

```
BVM1
key=<keyId>
device=<deviceId>
event=<eventId>
occurrence=<occurrenceId or *>
since=<since>
version=<version>
full=<true|false>
more=<true|false>
generated=<generatedAt as sent>
digest=<digest>
```

A device that fails either check discards the slice, keeps what it had and reports it. The test `DoorScanningTests` runs this exact verification with an independent Ed25519 implementation.

### 2.2 Key management

- **Why asymmetric.** The phone must verify without being able to forge. A shared secret (HMAC) on the phone would let anyone who extracts it from a stolen device sign a manifest that admits any hash. With Ed25519 the phone holds only the public key.
- **Where the private key comes from.** Never the code or the repository. It is **per environment**, from the environment's own secret handling: `beavent.events.manifest-signing-seed` (env `DOOR_MANIFEST_SIGNING_SEED`, base64, 32 bytes, `openssl rand -base64 32`; a secret manager in production) names the Ed25519 seed directly. **When it is not set** the seed is derived with HMAC-SHA256 from `beavent.secrets.key` (`SECRETS_KEY`, the existing per-environment secret that already seals payout accounts) and the fixed label `beavent/door-manifest/ed25519/v1`. Every environment (local, staging, production) therefore has its own, stable key with no new secret to provision, and the derived key reveals nothing about the sealing key (HMAC output). Production should still set the dedicated seed so the manifest key can be rotated without re-sealing stored secrets.
- **Rotation.** Change the seed. The `keyId` changes; devices refuse manifests of a key they do not hold, fetch `GET /v1/door/manifest/key`, and download a whole manifest (`since=0`). Manifests are short-lived by nature (a device's credential ends a day after the date), so no revocation list is needed.

### 2.3 On the phone, at rest (security review SEC-13)

What the business app keeps (`apps/business-mobile/src/door/storage.ts`, `engine.ts`):

| What | Where | Holds | Removed |
|---|---|---|---|
| Device credential, device and event details, the manifest key, the installation id | Keystore (`expo-secure-store`), iOS "when unlocked, this device only" (never restored onto another phone), Android Keystore | the credential (secret), ids, the event title | credential and details on revoke, expiry and unpair |
| Manifest | one file, the app's private document folder | ticket ids, QR hashes, serials, statuses, the dates | on revoke, expiry (a day after the last date) and unpair; a manifest found without a pairing when the app starts |
| Scan records (the outbox) | one file per scan, same folder | hash or typed serial, times, gate, the phone's and the server's results; **never the QR text, never the holder's name** (shown once on screen, not written) | 36 hours after the server answered; queued ones when sent |

The manifest and the scan files are **sealed with AES-GCM on the phone** (owner decision, 9 Dec 2026), on top of the
phone's own storage encryption and the app sandbox. Android backup is off for the business app
(`android.allowBackup: false`). The web build (visual QA only) is not sealed.

**What was checked.** Expo SDK 58 (`expo` 58.0.26) offers AES-GCM in **`expo-crypto`** (`~58.0.9` installed; exports
`AESEncryptionKey`, `AESSealedData`, `aesEncryptAsync`, `aesDecryptAsync`, read from its type definitions). No other
installed module has an AES API. `expo-crypto` is a new dependency **approved by the owner on 9 Dec 2026**; it is a
native module, so **it needs a new development build** (and a store build) before it works on a device. No cryptography
is written in the app.

**How** (`src/door/sealed-storage.ts` frames, `src/door/expo-cipher.ts` is the only code that touches `expo-crypto`,
`src/door/storage.ts` wires them behind the `DoorStorage` blob seam, so `engine.ts` did not change):

- A random 256-bit key per install, kept in the keystore (`beavent.door.blobkey`, same `WHEN_UNLOCKED_THIS_DEVICE_ONLY`
  options as the credential); never in a file. It stays when the device is unpaired (a later pairing reuses it).
- A sealed file is base64 of `version byte 0x01 | IV (12 bytes, random per write) | ciphertext | tag (16)`. The file's
  name is bound in as additional authenticated data, so a scan file cannot be swapped for the manifest.
- **Migration:** a file that is still plain JSON (written before this) is read as it is and sealed on that read; if the
  rewrite fails it stays plain and is retried on the next read.
- **Never lose a scan:** a file that cannot be opened (key lost, damaged, unknown version, swapped) is not deleted. It is
  kept as `bad-<name>` (the scan ledger lists by `scan-`, so it does not interfere), the reader sees "no file", and the
  other files load. A manifest that cannot be opened is simply downloaded again (`since=0`). Left: a screen that tells
  the door manager that a `bad-scan-…` file exists, and recovering those (they cannot be opened without the lost key).
- If the keystore cannot give or make the key, a write fails (never falls back to plain text).
- Tests: `test/sealed-storage.test.ts` (Node's AES-GCM as a fake cipher: format, IV per write, migration, damage, swap,
  lost key). **Not checked: the real module on a device** (needs the new development build).

Still for the owner to approve: excluding the folder from iCloud backup and from Android 12+ device-to-device transfer
(a config plugin).

A serial is not a secret (staff may type one to admit an unused ticket), so a leaked manifest is a list of the event's
serials; the server judges every scan, a second use of a ticket is refused or recorded as a conflict (§3.3).

## 3. Scans (7.3)

`POST /v1/door/scans` with the device credential: `{ "scans": [ … up to 500 … ] }`. Never cached. The answer lists one result per scan **in the order sent**; the server judges them **in the order they happened** (`scannedAt`), so a device that was offline for an hour may send its batch in any order.

A scan: `clientScanId` (uuid made on the device), exactly one of `credentialHash` (what an offline device keeps), `qr` (the QR text, from an online device; hashed on arrival and never stored or logged) and `serial` (typed in any spelling: manual lookup), `scannedAt` (device clock; not more than a day ahead), `direction` `IN` (default) or `OUT`, `occurrenceId` (see §3.2), `gate`, `offline`, `deviceResult`. The scan is stored with the gate it was made at: the `gate` the device sent, else the device's gate name (set when the device is registered, or by the phone when it pairs with `gateName`), else the device's name; the live counters (plan 7.4) group by it.

### 3.1 Results (the existing `events.scans.result` values)

| Result | Meaning |
|---|---|
| `ADMITTED` | First entry; `events.admissions` row created, state `INSIDE` |
| `READMITTED` | Entered again after leaving, on a date that allows re-entry (`allow_reentry`); `entry_count` rises |
| `EXITED` | Left (an `OUT` scan of someone inside; `detail: ALREADY_OUTSIDE` when they had already left) |
| `ALREADY_INSIDE` | A **duplicate**: the ticket's entry was used. `detail: REENTRY_NOT_ALLOWED` when the person left and the date does not allow coming back |
| `NOT_FOUND` | **Unknown**: no such hash or serial in this event (a ticket of another event or organization is the same answer) |
| `WRONG_OCCURRENCE` | **Wrong date**: the ticket is for another date than the one being worked; also `detail: DATE_OVER` after the date ended plus the grace |
| `VOID` | The ticket was taken back; `detail` is its status (`REFUNDED`, `CANCELLED`, `VOID`) or `DATE_CANCELLED` |
| `NOT_YET_OPEN` | The date is not open yet (`doors_open_at`, else `starts_at` minus `beavent.events.door-opens-before-start`, default 2 h) |
| `CONFLICT` | Two devices admitted the same ticket (§3.3), or an `OUT` for someone never admitted (`detail: EXIT_WITHOUT_ENTRY`) |

`DEVICE_REVOKED` is not used: a revoked or expired device is refused with `401` before it can submit (its credential outlives the date by a day so that offline scans can still sync, then ends). Order of the rules: unknown, taken back, date cancelled, wrong date, not yet open / over, then the admission state.

A result carries `scanId`, `detail`, `replay`, the `ticket` (id, serial, holder name, ticket type, status) and `entryCount`/`firstAdmittedAt` for the staff screen. A scan that cannot be judged (an `occurrenceId` that is not a date of the event) comes back with `error: OCCURRENCE_UNKNOWN` and is **not recorded**; it is the app's bug, not the person's.

**Who entered, at which gate (9 Dec 2026, migration `V9_18`).** A `ALREADY_INSIDE` or `CONFLICT` answer carries `earlierAdmission`: `at` (UTC), the date's `timezone`, the `gate` (the gate name, else the device's name) and the `staffName` of the scan that admitted the ticket first, read from the admission's first scan. Only `at` is always there. The staff member is a short name the door team already shows (a given name and the initial of the father's name, "Abel T."; never a phone number or an address). A paired phone is not signed in as a person, so the name is kept on the device (`checkin_devices.staff_name`): typed on the phone when it pairs (`staffName`, kept only when registering did not name one), or given when the device is registered (`staffName`, or `forMe: true` for the registering person's own short name, which the business app sends when a manager scans with their own phone), and copied onto each scan (`events.scans.staff_name`, append-only like the scan). A scan from a phone set up before this, or from a phone nobody named, has no name: the screens say when and where, and leave the name out. The same facts are on a conflict's two scans (`gate`, `staffName`), on a door lookup hit (`firstAdmission`) and on an attendee (`firstAdmittedGate`, `firstAdmittedBy`). The manifest and its signed digest line are unchanged (no name ever goes to a phone in the manifest). The phone keeps the answer's staff name out of its scan files, like the holder's name; an admission it made itself offline names its own gate and staff member. Not built: the manager's "let in anyway" override (deferred by the owner).

### 3.2 Which date

The date being worked is, in order: the device's own date (a device paired to one date); the `occurrenceId` of the scan; the event's only date; else the date that is open at the scan's time (nearest to it). An offline scan is judged at `scannedAt`, an online scan at the server's clock.

### 3.3 Idempotent sync, double admission

- **Idempotency.** `UNIQUE (device_id, client_scan_id)` on `events.scans`. A scan received before returns its **first** answer with `replay: true`; nothing changes. The device may resend a whole batch after a dropped connection. Two requests with the same scan at once record it once.
- **One first entry.** A ticket is locked while a scan of it is judged, so two devices scanning at the same moment get one `ADMITTED`.
- **Offline double admission.** Two devices that were offline both let the person in and both said `ADMITTED`. Whichever reaches the server second (and the one that did not know: `offline` and `deviceResult: ADMITTED`, admission already made by another device) is recorded as `CONFLICT`, `detail: OFFLINE_DOUBLE_ADMISSION`, and a row in `events.scan_conflicts` (both scans, the ticket, the date) is written. **The person stays inside**, once (`entry_count` does not rise); nothing is reversed. The door manager lists them with `GET /v1/orgs/{orgId}/events/{eventId}/door/conflicts`. A device that knew (it sends `deviceResult: ALREADY_INSIDE`) gives a plain duplicate, not a conflict.
- **Re-entry** is a property of the date (`events.occurrences.allow_reentry`, default off). An `OUT` scan sets `OUTSIDE`; an `IN` then gives `READMITTED` when allowed, else `ALREADY_INSIDE` with `REENTRY_NOT_ALLOWED`.

### 3.3a Resolving a double entry (7.3, added 8 Dec 2026, migration `V9_02`)

`POST /v1/orgs/{orgId}/events/{eventId}/door/conflicts/{conflictId}/resolve` with `{ decision, note }` records **which of the two admissions stands** and why. The rules are deliberately conservative:

- **A record, nothing more.** The decision never changes a ticket, an admission, a counter or a manifest entry: the person is inside once, both scans stay, the ticket stays `VALID`. What follows from it is a human act at the gate. If the ticket is to be taken back, the door manager uses the existing void (`POST …/tickets/{ticketId}/void`, `events.manage`, fresh code, plan 6.6): a decision to resolve is not a decision to void.
- **Two answers only.** `FIRST_STANDS` (the first entry is the legitimate one: for example the holder was seen at that gate) or `SECOND_STANDS`. Same person scanned at two gates is also answered with whichever entry the manager believes; the note says so. The answer is an extensible string in responses (a client shows an unknown one as is).
- **A reason is required** (3 to 500 characters), kept with the decision and shown to the next manager. It is **not** copied into the audit entry's `after` (which carries only the event and the decision); the audit entry's `reason` field holds it, as for other staff actions.
- **Who may.** `events.manage` for the event, or for the date of the double entry through an assignment (`EVENT_MANAGER`). Scanners (`events.checkin` only) and the box office see the list and get `403` on the decision: deciding is the door manager's. Another organization's event is `404`.
- **Once.** One decision per double entry (`events.scan_conflict_resolutions`, unique on the conflict, append-only like the conflict itself, row-level security by organization). The same decision again returns the first answer and writes nothing; the other decision is `409 CONFLICT`. A manager who decided wrongly says so in the notes of the follow-up action (the void, a message to the attendee), not by rewriting the record.
- **Audited** as `door.conflict_resolved` (actor, event, decision, reason). `GET …/door/conflicts?state=OPEN|RESOLVED` lists the open or decided ones (all when absent); each carries `resolution` once decided.
- **Left:** reopening a decision; a notification to the other manager; resolving from the paired phone (the phone has no person's token: the business app's conflicts screen uses the manager's own sign-in).

### 3.4 Manual lookup

`GET /v1/orgs/{orgId}/events/{eventId}/door/tickets?q=` with a **person's** token (not a device): needs `events.checkin` or `events.manage` for the organization, for this event or for some of its dates through an assignment (7.1); a person assigned to dates sees those dates' tickets only (and tickets valid on every date). `q` is a part of the holder's name (2 characters or more, any language), the end of the phone number (4 digits or more, local `0911…`, `+251911…` or without), or a serial in any spelling. It answers name, ticket type, serial, status, a **phone hint of the last three digits**, and the admission state. Never the full phone or the email. Limited to 60 searches a minute per person. To admit the ticket found, the app submits its **serial** as a scan from the paired device (`lookup = SERIAL` in the record), so a manual entry takes the same path and leaves the same record as a scan.

## 4. Rights

| Who | May |
|---|---|
| A paired, active, unexpired device | Its own event's manifest and scans; nothing of another event or organization (another organization's ticket is `NOT_FOUND`) |
| A revoked or expired device | Nothing: `401` on every `/v1/door/…` call |
| A person with `events.checkin`/`events.manage` for the event, or its dates | Search and conflicts for that scope |
| Anyone else, including a member with no assignment and another organization's owner | `403`; another organization's event is `404` |

**The organization's door events.** `GET /v1/orgs/{orgId}/door-events?limit=&cursor=` lists, for any member, the events they may run the door for and nothing else: by organization role (`events.manage`, `events.checkin`, `pos.sell` or `pos.cash_drawer`, so `CHECK_IN_STAFF` and `BOX_OFFICE` list every event of the organization that qualifies) or by assignment (to the event, or to some dates: only those dates). Qualifying events are `PUBLISHED` or `SALES_PAUSED` with a date that is not over (a day's grace) or, for a `COMPLETED` event, with a date within a day of now; never drafts, cancelled events or another organization's. Each item carries `scope` (`ORGANIZATION`, `EVENT`, `DATES`), the door `permissions` held, `timezone` and up to 14 `dates` (as `GET /v1/me/door-assignments`). Soonest first, `nextCursor` for the next page; a member with no door right gets an empty list.

A device credential is not a person's token and a person's token is not a device credential (`401` either way).

## 5. Left (not in 7.2/7.3)

Live counters over WebSocket (7.4) and the box office (7.5); announcing `door.ticket_admitted` for others to consume (7.4); sessions inside a date (`events.sessions`; admissions use no session today); a manifest for a device that works several events; compressing very large manifests. (The scanner screen in the business app was built with 7.3; see plan 7.3, "Client".)
