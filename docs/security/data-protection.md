# Data protection: download, pause and delete your account (B6)

Built on 24 December 2026 (lane `feat/account-privacy`). The owner decided to **build with safe defaults**: every rule that
decides what is kept is a setting or a named policy class, so it can change once legal review is done. **Legal review is
still pending.** Nothing here is legal advice. The Privacy page (`/[lang]/privacy`) says the same thing in plain words
and is marked as a draft.

Code (paths under `services/backend/src/main/java/com/beavent/backend/`):

- `privacy/internal/PrivacyService.java`: requests, the background work, the overview.
- `privacy/internal/RetentionPolicy.java`: what a deletion does to each kind of data (§4 below is the same table).
- `privacy/internal/Erasure.java`: the erasure steps. Each step names its policy class.
- `privacy/internal/OpenObligations.java`: what stops a deletion (§3).
- `privacy/internal/PersonalDataExport.java` and `ExportSummary.java`: the download.
- `identity/AccountControl.closeForErasure`: closes the account row, frees the phone number and email, ends sessions.
- `admin/internal/PrivacyRequestDesk.java`: the staff view.
- Migration `db/migration/V9_30__privacy_requests.sql`.

The person's screens are on the website (`/[lang]/account/data`), in the consumer app (Account › Sign-in and security ›
Your data) and, as a link to the website, in the business app (More › Your data). The pure state model the website and
the app share is `packages/venue/src/privacy.ts`.

## 1. Download a copy

- `POST /v1/me/data-exports` needs a **fresh code** (step-up token, `403 STEP_UP_REQUIRED` otherwise). It queues an
  `ACCESS` row in `platform.data_subject_requests`. Only one can be in progress at a time. There is a limit of
  `exports-per-window` per `export-window` (default **2 per day**, `429 RATE_LIMITED` with `Retry-After`).
- A background worker (`PrivacyWorker`, every `worker-interval-ms`) builds a ZIP with `beavent-data.json` (for other
  software) and `beavent-data.html` (a page the person can read, in Amharic or English). It stores the ZIP as a
  private, `SENSITIVE` file owned by the person, kept `export-retention` (default **7 days**). The person is told by SMS
  or email (`DATA_EXPORT_READY`).
- `POST /v1/me/data-exports/{id}/link` also needs a fresh code. It returns a signed link that works for
  `export-link-ttl` (default **5 minutes**, never more than 15). A file of someone else answers `404`. Each link is
  audited (`privacy.export_downloaded`).
- What is in it: profile, addresses, sign-in methods, earlier phone numbers and emails, accepted terms, notification
  and message preferences, sessions and devices, bookings, orders and their lines, tickets held, ticket transfers
  (direction only), payments and refunds (amounts, dates, references), refund requests, gift cards, account credit,
  reviews, follows, saved items, the inbox (message type and time), waiting lists, vendor quote requests, quotes and
  bookings, team memberships, businesses' client cards of the person, support cases and privacy requests.
- What is never in it: tokens or hashes of any kind (sessions, push, sign-in codes, ticket credentials), the payment
  provider's raw answers and redirect data, saved payment method tokens, device installation ids, other people's
  contact details (a ticket transfer shows only the direction), staff notes. Every column is listed by name, so a new
  column never leaks in by default. `PrivacyApiTests.theDownloadHoldsThePersonsOwnDataAndNoSecrets` checks this.

## 2. Pause

`PUT /v1/me/pause` and `DELETE /v1/me/pause` set `iam.users.paused_at`. While an account is paused:

- its name is hidden on reviews of businesses and of event vendors (shown like an anonymous review);
- marketing messages (`MARKETING_CAMPAIGN`) and review requests are not sent (the delivery is marked "paused by the
  person");
- messages about existing bookings and tickets, and security notices, are still sent; the person can still book.

Asking for a deletion pauses the account too, unless it was already paused. Cancelling the deletion undoes that pause.
If the person resumes during the grace period, cancelling leaves the account as it is.

## 3. Delete

`POST /v1/me/deletion` needs a fresh code. If nothing is open, it schedules the deletion `deletion-grace-period` ahead
(default **14 days**), pauses the account and sends `DELETION_SCHEDULED`. The person keeps the account by signing in and
choosing **Keep my account** (`POST /v1/me/deletion/cancel`, `DELETION_CANCELLED`). That works until the deletion has
started.

It is **refused** (`409 CONFLICT`, `reason: OPEN_OBLIGATIONS`, `blockers: [...]`) while any of these is open. The
screens explain each one in the person's language:

| Blocker | What is open |
| --- | --- |
| `UPCOMING_BOOKING` | An appointment booked by or for the person that has not ended and is not cancelled |
| `UPCOMING_TICKET` | A valid ticket held or bought for an occurrence that has not happened (or was postponed) |
| `UNSETTLED_REFUND` | A refund requested, approved or being paid, or a refund request waiting for the business |
| `OPEN_VENDOR_BOOKING` | A vendor booking held or confirmed |
| `GIFT_CARD_BALANCE` | A gift card held with money left |
| `ACCOUNT_CREDIT` | Credit left with a business |
| `SOLE_OWNER` | The only owner of a business (the names are listed) |
| `STAFF_ROLE` | A Beavent staff role (staff accounts are closed by a staff administrator) |

The kinds are an extensible enum: clients show a general sentence for one they do not know.

On the due day, the worker checks again. If something opened during the grace period, the deletion is **postponed**
(`POSTPONED`, `DELETION_POSTPONED` once) and checked again every `postpone-recheck` (default 1 day). It still can be
cancelled. Otherwise it runs:

1. `AccountControl.closeForErasure` (identity module, one transaction): the `iam.users` row becomes `CLOSED` with no
   phone, email or sign-in links, every session is revoked with the Redis signal (SEC-11), the audit says
   `user.closed_for_erasure`, and the old phone or email gets `ACCOUNT_DELETED`. The phone number and email can be used
   for a new account at once.
2. `Erasure.run` (system role, one transaction, every step idempotent): the steps of §4. Then `COMPLETED`, audit
   `privacy.account_erased` with the counts per step (no personal data).

A failed run is retried with a doubling back-off (`retry-backoff`, `max-attempts`, default 5 minutes and 5 tries). After
that it is `FAILED` and shows in the admin console. `last_error` holds only the error class, the API problem code and
the SQL state, never personal data.

## 4. What a deletion erases and what it keeps

`RetentionPolicy` is the single place to change this. The **tombstone** is the closed `iam.users` row: it has no name,
phone or email, so financial rows keep a valid link without pointing at a person.

| Policy class | Treatment | What |
| --- | --- | --- |
| `IDENTITY` | erase | Name, date of birth, gender, avatar, addresses, sign-in phone and email, Google/Apple links |
| `SIGN_IN_AND_DEVICES` | erase | Sessions (IP and user agent cleared), devices and push tokens, sign-in codes, earlier contacts |
| `PREFERENCES` | erase | Reminder and quiet-hour choices, message preferences, feature trials |
| `MARKETING_CONSENTS` | withdraw | A "no" is recorded on the person's client cards at every business |
| `LEGAL_ACCEPTANCES` | keep anonymised | Which terms were accepted and when, without the IP address |
| `FOLLOWS_AND_SAVED` | erase | Follows, saved places and events, collections, searches |
| `INBOX` | erase | Inbox emptied and hidden; messages not yet sent are suppressed |
| `FREE_TEXT` | erase | Booking and order notes, refund request messages, quote request notes, support messages, report details |
| `REVIEWS` | setting | `reviews-on-erasure`: `ANONYMISE` (default) keeps rating and text without a name; `REMOVE` deletes them |
| `FINANCIAL_RECORDS` | keep anonymised | Bookings, orders, tickets, payments, refunds, gift card and credit entries, vendor bookings, invoices, ledger; names and contacts copied onto orders, tickets and transfers are cleared |
| `TAX_RECORDS` | keep | Fiscal receipts and tax documents |
| `BUSINESS_CLIENT_RECORDS` | detach | The business's client card stays with the business; only the link to the account is removed |
| `MEMBERSHIPS` | erase | Team memberships ended (the business's staff profile stays) |
| `PAYMENT_METHODS` | erase | Saved methods revoked and their label cleared |
| `FILES` | erase | Files the person owns, earlier downloads included |
| `WAITLIST` | erase | Waiting places not yet offered are cancelled and their contacts cleared |
| `SECURITY_AND_LEGAL_RECORDS` | keep | Audit trail, fraud and moderation records, the privacy request itself |

**Reviews: why "keep without a name" is the default.** A business's rating should not change because a customer left
Beavent. Readers expect a review to stay, and the person's name is what identifies them. So the default keeps the rating
and text and drops the name, as when the account is paused. If counsel prefers removal, set
`beavent.privacy.reviews-on-erasure=REMOVE`.

**Business client cards: the business is the controller.** A salon's client list (`crm.customers`, with `org_id`)
belongs to the salon. It may include visits made without Beavent. A Beavent account deletion removes the card's link to
the account and withdraws marketing agreements, but it does not delete the card. The person asks the business to erase
it, and the business does that from its console (the card's status `ERASED`, docs/03 §5). The Privacy page and the
deletion screen say this.

## 5. Staff view

The admin console's **Privacy requests** (under People; needs `admin.users.manage` or `admin.support`, limited to the
staff member's markets) lists downloads and deletions with masked phone and email, status, due date, tries and the last
error. Each request shown is audited (`privacy_request.viewed`). A `FAILED` request can be tried again with a reason
(`admin.users.manage`, audited as `privacy_request.retried`): `POST /v1/admin/privacy-requests/{id}/retry`.

## 6. Settings

All settings live under `beavent.privacy.*` (`privacy/internal/PrivacyProperties.java`). They are separate from the
`beavent.limits.*` rate limits.

| Setting | Default | Meaning |
| --- | --- | --- |
| `deletion-grace-period` (`PRIVACY_DELETION_GRACE_PERIOD`) | `14d` | Wait before a deletion runs |
| `postpone-recheck` | `1d` | How often a postponed deletion is checked again |
| `export-retention` | `7d` | How long a ready download is kept |
| `export-link-ttl` | `5m` | How long a download link works (at most 15 minutes) |
| `exports-per-window`, `export-window` | `2`, `1d` | Download limit |
| `response-deadline` | `30d` | Due date recorded on each request (Ethiopia PDPP 1321/2024, to be confirmed by counsel) |
| `max-attempts`, `retry-backoff` | `5`, `5m` | Background retries before `FAILED` |
| `reviews-on-erasure` | `ANONYMISE` | Or `REMOVE` |
| `worker-interval-ms` | `60000` | How often the worker runs |

The Privacy page says "14 days". Change its wording (`page.privacy.5.p`, both languages) together with the setting.

## 7. Known gaps (for legal and product review)

- An open **vendor quote request** does not stop a deletion and is not withdrawn: only its notes are erased, and the
  vendor is not told.
- A waiting-list place already **offered** is left to expire on its own.
- **Guest orders** (`commerce.guest_orders`, bought without an account) are not linked to an account and are not
  covered. They are the business's sale record.
- A revoked saved payment method's token at the payment provider is not deleted at the provider.
- The open-items check and the account closure run in separate transactions. Something booked in the moment between
  them is kept as a financial record of the closed account.
- The privacy notices have no inbox target yet: they go by SMS or email only.
- Hiding a paused person's name on reviews is not covered by its own test (the queries are). The pause test covers the
  message rules.
