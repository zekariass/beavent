# 09 — The ticket credential: contract for the door and the wallet

Status: written with plan step 6.5, slice 1 (2 Dec 2026, migration `V6_06`); transfers, delivery and the web wallet added in slice 2 (`V6_08`, §10); the consumer app's wallet and pass built on it in slice 3 (3 Dec 2026, §11). This is the join between the events sales lane (A), the door (Stage 7, lane B) and the wallet screens (lane D). **Lane A owns this file**; the door and the apps build on it and ask lane A before they need something else. Code: `services/backend/src/main/java/com/beavent/backend/events/` (`TicketCredentials`, `internal/TicketIssuance`, `internal/TicketTriggers`).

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
- **Rotation** (transfers, §10): a new text and hash are made and `credential_version` is raised in the same statement that changes the holder; the old hash is no longer in `events.tickets`, so the door's online check no longer finds it, and the database trigger of `V7_03` gives the ticket a new `manifest_seq`, so the next incremental manifest lists it again with the new hash and version (a device keeps one entry for each ticket). "A transferred ticket's old QR is rejected" (Stage 7 done-when) rests on this.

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
| `ticket.transfer_offered` | The holder offers a ticket to a phone number or email address | `transferId`, `ticketId`, `orderId`, `eventId`, `occurrenceId`, `expiresAt`, and the offer's code **sealed** (`codeSealed`, SecretBox; comms opens it to build the recipient's link; it is in no other place) |
| `ticket.transferred` | The recipient accepted: the ticket has a new holder and a new QR | `ticketId`, `orderId`, `eventId`, `occurrenceId`, `ticketTypeId`, `serial`, `transferId`, `fromUserId` (absent when a guest order's ticket was given), `toUserId`, `credentialVersion`. **No QR text, no hash.** |

`ticket.issued` is made in the same transaction as the confirmation (free orders in the buyer's request, paid orders in the payment worker's), so the buyer finds the tickets the moment the order shows as confirmed. The handler of `event_order.confirmed` (`TicketTriggers`, queue `beavent.events.tickets`) issues the tickets of any confirmed order that has none, so another way of confirming (the box office, Stage 7) needs only to announce `event_order.confirmed`. Repeating either changes nothing.

## 7. Endpoints (OpenAPI is the source; this is the summary)

| Endpoint | Who | Answer |
|---|---|---|
| `GET /v1/me/tickets?orderId=&validOnly=` | Signed in | `{ items: Ticket[] }`, the tickets the person holds, upcoming first, up to 200. **No `qrSecret`** |
| `GET /v1/me/tickets/{ticketId}` | Signed in, holder | `Ticket` with `qrSecret` (only while `VALID`). `404` for anyone else |
| `GET /v1/public/event-orders/{orderId}/tickets` | Header `X-Order-Key` | `{ items }` of the guest order, **with** `qrSecret`. `404` for a wrong key and for a claimed order |
| `GET /v1/public/tickets/{serial}` | Anyone, rate limited (30 a minute per address) | `{ "valid": boolean }` and nothing else |
| `GET /v1/me/tickets/{ticketId}/online` | Signed in, holder of a `VALID` ticket | `{ provider, available, url?, instructions?, revealAt? }`: the join link of an online or hybrid event, sealed in `events.online_access`, shown only to the holder, only from the organizer's `reveal_at` (before it `available: false` and `revealAt`), only until the date ends. `404` for anyone else, a ticket taken back or given away, a cancelled or finished date, and an event with no online part. `no-store`, 30 a minute per person, never in a list or a log |

`Ticket`: `id`, `serial`, `status`, `orderId`, `orderNumber`, `unitIndex`, `admissionIndex`, `ticketType { id, name{lang} }`, `event { eventId, organizerSlug, eventSlug, title, occurrenceId, startsAt, timezone, slotLabel }`, `holderName`, `issuedAt`, `voidedAt`, `qrSecret`, and for the wallet `used` (an admission exists), `transferBlocked` (why it cannot be given away now, §10), `transfer` (an offer waiting) and `transferredAway` (the person gave it to someone else: no QR, no holder name); and, so the wallet needs no second call, `endsAt`, `doorsOpenAt`, `format` (`IN_PERSON`, `ONLINE` or `HYBRID`, an open list: read an unknown value as in person) and `place` (`name`, `landmark`, `addressLine`, `city`, `area{lang}`, `latitude`, `longitude`; absent for an online-only event; the same shape as the public event page). The join link of an online event is in none of these. Answers with a QR text are `Cache-Control: no-store`.

The public lookup tells nobody anything: an unknown serial, a malformed one, a taken-back ticket and a ticket for a cancelled date give the same answer, and a good ticket's answer names no event, holder or order.

Claiming a guest order moves its tickets to the account (`holder_user_id`); the QR text does not change.

## 8. What the door builds on (Stage 7, lane B)

- **Online scan:** hash the QR text → `events.tickets` by `credential_hash` → check `status = 'VALID'`, `occurrence_id` matches the device's scope, then write `events.scans` and `events.admissions` (the unique `(ticket_id, occurrence_id, session_id)` makes the first admission single).
- **Offline manifest:** for the device's scope, every `VALID` ticket as `(credential_hash, serial, ticket_id, occurrence_id, credential_version)`, signed and updated incrementally from `ticket.issued`, `ticket.voided` and `ticket.transferred` (in practice from the database's own `manifest_seq`, which the transfer's update advances). The manifest holds hashes only, never QR texts.
- **Search by name, phone or serial:** `holder_name`, `holder_phone_e164`, `serial` of the scope's `VALID` tickets (only for authorised door staff, never through the public endpoint).
- **Box office** sells with order channel `BOX_OFFICE` and announces `event_order.confirmed`; the tickets follow.

## 9. Left

Attendee details collected per ticket and the form that sets `holder_name`/`holder_email` per admission; a ticket page that works with no connection at all on the web (it stays usable once open); reserved seating; organizer-started transfers (`initiated_by = 'ORGANIZATION'`); telling the sender when an offer was accepted.

## 10. Transfers and delivery (plan 6.5, slice 2; migration `V6_08`)

**Giving a ticket.** The holder (a signed-in person, or the guest of an order with its key) offers one ticket to a phone number or an email address: `POST /v1/me/tickets/{ticketId}/transfers`, or `POST /v1/public/event-orders/{orderId}/tickets/{ticketId}/transfers` with `X-Order-Key`. The offer is a row of `events.ticket_transfers` (`PENDING`), the person gets a message with a link `…/{lang}/tickets/transfer/{transferId}#c=<code>` (the code is after `#`, so no server or log sees it; only its SHA-256 is stored, `code_hash`). While the offer waits the ticket is still the sender's and its QR still works. Asking again for the same person answers the offer already waiting (`200`); an offer to someone else while one waits is `409`; cancelling is `POST …/cancel` (the sender only, twice is fine, `409` after acceptance).

**Accepting.** `POST /v1/me/ticket-transfers/{transferId}/accept` by an account that the offer names (its `to_user_id`, or a verified phone or email equal to the offer's) or that sends the link's code. In one transaction, with the ticket row locked: a new QR text, `credential_hash` and sealed copy replace the old ones, `credential_version` + 1, `holder_user_id`/`holder_name`/`holder_email`/`holder_phone_e164` become the recipient's, the offer is `ACCEPTED`, `ticket.transferred` is written to the outbox and the audit log gets an entry. Two accepts at once make one transfer (the other gets `409`); the same person accepting again gets the same ticket. The sender never learns the new text: the answer to the accept call is the recipient's, and nothing the sender may read holds it. The sender's `GET /v1/me/tickets/{id}` then answers without `qrSecret` and with `transferredAway`; a guest's list shows the ticket the same way.

**Refused (`422`, with the reason in `transferBlocked` on the ticket beforehand):** the ticket is not `VALID` (`NOT_VALID`), was used to come in (`USED`, an admission exists), its date has started (`STARTED`), the event does not allow transfers (`events.transfers_enabled`, `TRANSFERS_OFF`), the ticket type is not transferable (`TYPE_NOT_TRANSFERABLE`), or it was given on `beavent.events.max-transfers-per-ticket` times already (default 3, `LIMIT`); or the destination is the sender. There are no per-organizer limits beyond the two settings the organizer already has.

**Ending.** An offer runs out after `beavent.events.transfer-offer-hours` (default 72) and never later than the start of the date; the sweep (`beavent.events.transfer-sweep-interval-ms`, 60 s) marks it `EXPIRED` and cancels offers of tickets that were taken back; an offer past its time reads `EXPIRED` and cannot be accepted even before the sweep. The recipient may decline (`POST …/decline`). A guest order that is claimed while an offer waits makes the offer impossible to accept (the sender no longer holds the ticket; it is cancelled).

**Limits.** Offers: 10 an hour for each sender, 5 a day for each destination; answers: 30 per 10 minutes for each person; the guest routes are also limited per address.

**Delivery of tickets.** `ticket.issued` is consumed by comms (queue `beavent.comms.tickets`): one message for each order (dedupe key `EVENT_TICKETS_ISSUED:<orderId>`, however many announcements or replays), a transactional message through the existing dispatcher (SMS to a verified phone, email, push), in the person's language (Amharic or English): the serials (three, then a count) and a link. A signed-in buyer's link is the wallet (`/{lang}/account/tickets`). A guest's carries a **second key to the order** (`events.guest_orders.link_hash`, hash only, made when the message is made, kept sealed in the message until it is sent): `/{lang}/tickets/open#o=<orderId>&k=<key>`. The web page trades the key for the httpOnly order cookie of checkout and removes it from the address; the API accepts either key for the order (`X-Order-Key`) and both stop working when the order is claimed. The offer message to a person with no account is addressed to the phone or email itself (`comms.notifications.recipient_phone_e164`/`recipient_email`, no inbox entry); to a person with an account it goes by their verified channels and into their inbox.

**Endpoints added.** `GET /v1/me/ticket-transfers` (offers waiting for the person), `GET /v1/me/ticket-transfers/{id}` (sender, the named person, or the holder of the code in `X-Transfer-Code`; names the event, the kind of ticket and the sender's given name, never the serial or the QR), `POST …/accept`, `POST …/decline` (body `{ "code": … }`, the code is not needed when the offer names the account), `POST …/cancel`, and for a guest `POST /v1/public/event-orders/{orderId}/ticket-transfers/{transferId}/cancel`.

## 11. The consumer app's wallet (plan 6.5, slice 3)

The app (`apps/public-mobile/src/wallet`) uses only the endpoints above, no new ones: `GET /v1/me/tickets` for the list, `GET /v1/me/tickets/{ticketId}` for each good ticket's QR text (asked again on every refresh, because a ticket that returns to someone through a transfer has a new text), `GET /v1/public/events/{organizerSlug}/{eventSlug}` for the venue (the ticket does not carry one), `GET /v1/me/ticket-transfers` and `…/{id}` for offers waiting, `POST /v1/me/tickets/{ticketId}/transfers`, `…/ticket-transfers/{id}/accept` and `…/decline` (body `{}`) and `…/cancel` (no body). The QR text is kept on the phone after a successful load, in the keystore, so the pass opens with no connection; it is erased with its ticket when a refresh shows the ticket given away, taken back or gone, and on sign-out. What the app would like from the contract is in `docs/design/beavent/EVENTS_MARKETPLACE_DESIGN.md` §10, G19 to G21: the venue and the end of the date on `Ticket.event`, and `route` in the push for ticket messages.

**Update, 8 Dec 2026 (plan 6.5, app follow-ups).** The app no longer reads the public event page: the venue, `format`, `endsAt` and `doorsOpenAt` come with the ticket, and the pass keeps showing the code until `endsAt` (a copy saved before this keeps the old rule: upcoming until 12 hours after the start, code until 14 days after it). New: `GET /v1/me/tickets/{ticketId}/online` (§7) for the Join button, asked only when the person taps it and never saved on the phone. Push for the tickets message carries `route` (`/ticket/{id}` for one ticket, `/bookings` for several) and an offer to a person with an account `route` `/ticket-offer/{transferId}`. Inbox targets for tickets (`TICKET`, `TICKETS`, `TICKET_OFFER`) are not built: they change `InboxTarget.type` and wait for the owner's next one-time contract acknowledgement (the push `route` is not part of the API contract). The pass also offers Add to calendar (Google Calendar web template), Directions (`geo:` / Apple Maps address), and previous / next between the tickets of one order.
