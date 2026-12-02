# 09 — The ticket credential: contract for the door and the wallet

Status: written with plan step 6.5, slice 1 (2 Dec 2026, migration `V6_06`). This is the join between the events sales lane (A), the door (Stage 7, lane B) and the wallet screens (lane D). **Lane A owns this file**; the door and the apps build on it and ask lane A before they need something else. Code: `services/backend/src/main/java/com/beavent/backend/events/` (`TicketCredentials`, `internal/TicketIssuance`, `internal/TicketTriggers`).

## 1. What a ticket is

One **ticket** is one admission: one person through the door. An order line of `quantity` units of a ticket type that admits `admissions_per_unit` people yields `quantity × admissions_per_unit` tickets (a table for 8, bought twice, is 16). Tickets are made when an order of tickets is confirmed (paid, free, guest, and later box office), and only then: an order waiting for payment has none.

## 2. The table `events.tickets`

Created in the baseline (`V1_10`), completed by `V6_06`. Tenant data: carries `org_id`, row-level security like its neighbours, composite foreign keys on `(org_id, …)`.

| Column | Meaning |
|---|---|
| `id` uuid | The ticket |
| `org_id` | The organizer |
| `order_id`, `order_line_id` | Where it came from (`commerce.orders`, `commerce.order_lines`) |
| `unit_index` (1…line quantity), `admission_index` (1…admissions per unit) | Which unit and which person of a unit. **`UNIQUE (order_line_id, unit_index, admission_index)` is the idempotency key**: a unit can never be issued twice |
| `event_id`, `occurrence_id` | The event and the date it admits to. `occurrence_id` is always set by slice 1 (a pass valid across dates would leave it empty; none is sold yet) |
| `ticket_type_id` | The kind of ticket |
| `occurrence_seat_id` | Reserved seating (not used yet) |
| `serial` | The short code, see §4. Unique across the platform |
| `credential_hash` | Lowercase hex SHA-256 of the QR text, see §3. Unique. **What the door compares** |
| `credential_secret_ref` | The QR text, sealed with `SecretBox` (`box:v1:…`). Only the API that shows the ticket to its holder opens it. The door never needs it |
| `credential_version` | Starts at 1; rises with each rotation (transfers, left) |
| `holder_user_id` | The account that holds the ticket; null for a guest order until it is claimed (the order's guest data is then in `events.guest_orders`) |
| `holder_name`, `holder_email`, `holder_phone_e164` | The buyer's name and phone as given, until attendee details are collected per ticket (left). A door lookup by name or phone reads these |
| `status` | §5 |
| `issued_at`, `voided_at`, `void_reason`, `updated_at` | Times and the reason it was taken back. `status = 'VALID'` exactly when `voided_at` is null (a check) |

Admission (whether the person came in, entered again, left) is **not** a column here. It is `events.admissions` (authoritative, one row per ticket per date and session) and `events.scans` (every scan attempt, append-only), both in `V1_10`. Stage 7 writes them; a ticket never changes status because someone was admitted.

Indexes the door can rely on: `credential_hash`, `serial` (unique); `(occurrence_id, status)`; `(order_id, order_line_id, unit_index, admission_index)`; `(event_id, status)`; `holder_user_id`.

## 3. The QR text, its hash, and what the scanner does

- **QR text** = `BV1.` followed by 43 characters: the base64url (no padding) of 32 random bytes from a `SecureRandom`. For example `BV1.3q2-7wH…` (47 characters). `BV1` is the format version; a scanner that does not know the prefix refuses the code. Nothing in it names the ticket, the event or the holder: **it is opaque**.
- **Hash** = lowercase hex of `SHA-256(UTF-8 bytes of the whole QR text)`, 64 characters. There is no salt or key because the input has 256 bits of randomness. A scanner hashes exactly what the camera read (prefix included) and looks the hash up: online in `events.tickets.credential_hash`, offline in the manifest (§7).
- **Storage.** The database holds the hash and the sealed copy, never the text in the clear. The text is shown to the holder by the API (§6) so the wallet can draw the QR and keep it offline. It is **never logged and never in an announcement**; the hash is not in announcements either.
- **Rotation** (transfers, left): a new text and hash are made and `credential_version` is raised; the old hash stops being found. "A transferred ticket's old QR is rejected" (Stage 7 done-when) rests on this, so the manifest must be rebuilt from `credential_hash` of `VALID` tickets and carry the version.

## 4. The serial

`XXXX-XXXX`: 8 characters of Crockford base32 (`0-9 A-H J K M N P-T V-Z`; no I, L, O or U), 40 bits, chosen at random and checked for a free value across the platform before it is used. Pattern `^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$` (checked in the database).

It is for **SMS and manual lookup, not a credential**: it never admits anyone by itself. The door uses it to find a ticket by hand and then admits through the same path as a scan (an authorised staff member, an audited action). `TicketIssuance.normalizeSerial` accepts any spelling a person types (lower case, spaces, a missing hyphen, `O` for `0`, `I` or `L` for `1`) and gives the canonical form. The public lookup (§6) answers only `{ "valid": true|false }`.

## 5. Statuses

The baseline vocabulary is kept (the door's `scans.result` already uses `VOID`):

| `status` | Meaning | Set by |
|---|---|---|
| `VALID` | Issued and good | issuing |
| `REFUNDED` | The unit it belongs to was refunded (`order_lines.refunded_quantity`; the highest units go first), or the order was refunded for its whole price | taking back |
| `CANCELLED` | The order was cancelled or expired, or the organizer cancelled the event or its date (6.6, `Lifecycle.cancel`: every valid ticket of the dates at once, reason "The event was cancelled" or "The date was cancelled") | taking back, organizer cancellation |
| `VOID` | The organizer took it back by hand (6.6, `POST /v1/orgs/{orgId}/events/{eventId}/tickets/{ticketId}/void`, a reason is required, nothing is refunded) | organizer operations |

Anything but `VALID` is **not admitted**; a scan of it returns `VOID`. There is no `USED` status: whether a ticket was used is `events.admissions`. A ticket is never deleted and never goes back to `VALID`.

Taking back runs from the refund announcements (`refund.approved`, `refund.credited`, `refund.succeeded`) and from a sweep every 30 s over the orders a refund or a cancellation touched in the last 2 hours, so a missed message is only late. It is idempotent.

## 6. Announcements (the outbox, then RabbitMQ exchange `beavent.events`, routing key = event type)

Delivery is at least once; consumers use `ProcessedMessages`. Aggregate type `events.ticket`, aggregate id = the ticket id, version 1, `org_id` set.

| Event | When | Payload |
|---|---|---|
| `event_order.confirmed` | An order of tickets is confirmed (existing, 6.4) | `orderId`, `eventId`, `occurrenceId`, `guest` (free orders) |
| `ticket.issued` | One per ticket made | `ticketId`, `orderId`, `eventId`, `occurrenceId`, `ticketTypeId`, `serial`, `holderUserId` (when an account holds it) |
| `ticket.voided` | One per ticket taken back | the same, plus `status` (`REFUNDED`, `CANCELLED`, `VOID`) |
| `ticket.transferred` | A ticket changes holder with a new QR | **left**: `ticketId`, `fromUserId`, `toUserId`, `credentialVersion` |

`ticket.issued` is made in the same transaction as the confirmation (free orders in the buyer's request, paid orders in the payment worker's), so the buyer finds the tickets the moment the order shows as confirmed. The handler of `event_order.confirmed` (`TicketTriggers`, queue `beavent.events.tickets`) issues the tickets of any confirmed order that has none, so another way of confirming (the box office, Stage 7) needs only to announce `event_order.confirmed`. Repeating either changes nothing.

## 7. Endpoints (OpenAPI is the source; this is the summary)

| Endpoint | Who | Answer |
|---|---|---|
| `GET /v1/me/tickets?orderId=&validOnly=` | Signed in | `{ items: Ticket[] }`, the tickets the person holds, upcoming first, up to 200. **No `qrSecret`** |
| `GET /v1/me/tickets/{ticketId}` | Signed in, holder | `Ticket` with `qrSecret` (only while `VALID`). `404` for anyone else |
| `GET /v1/public/event-orders/{orderId}/tickets` | Header `X-Order-Key` | `{ items }` of the guest order, **with** `qrSecret`. `404` for a wrong key and for a claimed order |
| `GET /v1/public/tickets/{serial}` | Anyone, rate limited (30 a minute per address) | `{ "valid": boolean }` and nothing else |

`Ticket`: `id`, `serial`, `status`, `orderId`, `orderNumber`, `unitIndex`, `admissionIndex`, `ticketType { id, name{lang} }`, `event { eventId, organizerSlug, eventSlug, title, occurrenceId, startsAt, timezone, slotLabel }`, `holderName`, `issuedAt`, `voidedAt`, `qrSecret`. Answers with a QR text are `Cache-Control: no-store`.

The public lookup tells nobody anything: an unknown serial, a malformed one, a taken-back ticket and a ticket for a cancelled date give the same answer, and a good ticket's answer names no event, holder or order.

Claiming a guest order moves its tickets to the account (`holder_user_id`); the QR text does not change.

## 8. What the door builds on (Stage 7, lane B)

- **Online scan:** hash the QR text → `events.tickets` by `credential_hash` → check `status = 'VALID'`, `occurrence_id` matches the device's scope, then write `events.scans` and `events.admissions` (the unique `(ticket_id, occurrence_id, session_id)` makes the first admission single).
- **Offline manifest:** for the device's scope, every `VALID` ticket as `(credential_hash, serial, ticket_id, occurrence_id, credential_version)`, signed and updated incrementally from `ticket.issued` and `ticket.voided` (and `ticket.transferred` when it exists). The manifest holds hashes only, never QR texts.
- **Search by name, phone or serial:** `holder_name`, `holder_phone_e164`, `serial` of the scope's `VALID` tickets (only for authorised door staff, never through the public endpoint).
- **Box office** sells with order channel `BOX_OFFICE` and announces `event_order.confirmed`; the tickets follow.

## 9. Left (not in slice 1)

Transfers with QR rotation and `ticket.transferred`; delivery of tickets by SMS and email (the serial and the link to the order); attendee details collected per ticket and the form that sets `holder_name`/`holder_email` per admission; the offline wallet screens and the pass screen; reserved seating; the online access link revealed to holders.
