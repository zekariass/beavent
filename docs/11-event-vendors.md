# 11 — Event vendors (quotes, deposits, availability)

**Status:** built on 23 Dec 2026 (backend only; the screens are another lane). **Design source:** Figma file
`ttcEyPmF5esNsfsCeNl0s0`, page "Proposal · Event vendors", frames V-01 to V-10. **Schema:**
[`V9_20__event_vendors.sql`](../db/migration/V9_20__event_vendors.sql). **Code:** `services/backend/.../vendors/`.
**Contract:** `services/backend/src/main/openapi/vendors/`.

A customer planning a wedding, graduation, birthday or company day asks a few caterers (or florists, photographers…)
for a price, compares the quotes, accepts one and pays a deposit online. Nothing is paid until a quote is accepted.
The vendor answers requests from an inbox, keeps a calendar of booked and closed days, and is paid like any other
seller. This document records the decisions; where it is silent, docs 02–06 apply.

## 1. What a vendor is (reuse first)

| Need | Where it lives | Reused or new |
|---|---|---|
| The vendor | `tenant.organizations` with the new capability **`VENDOR`** (`tenant.organization_capabilities`) | reused |
| Categories (flowers, catering, photo and video, music and DJ, decor, cakes) | `ref.categories` with the new kind **`VENDOR`** (vertical `EVENTS`); a business category `EVENT_VENDOR` ("Event services") for the organization itself | reused table |
| Where it works from, its time zone and currency | its base location (`tenant.locations` + `tenant.places`); the areas it serves are `tenant.service_areas` of that location (none: the whole market) | reused |
| Cover, logo, description | `tenant.organizations.cover_file_id`, `logo_file_id`, `description_i18n` (existing organization update) | reused |
| "Past events" photos | `catalog.gallery_items` of the organization or its base location (existing gallery API) | reused |
| Being on the marketplace | `tenant.organizations.marketplace_status = LISTED` through the existing request/review flow. A vendor-only organization is **not** projected as a venue into service search (`ListingProjector`) | reused |
| Reviews | `discovery.reviews` with the new column `vendor_booking_id` (+ `order_id`), only after the event day, one per booking | reused table |
| Vendor settings | `vendors.profiles`: base location, categories (`vendors.profile_categories`), events per day, guest range, default deposit, free-cancellation days, rest-due days, paused | **new** |
| Packages ("Classic buffet, Br 650 a guest", "Coffee ceremony, Br 9,500") | `vendors.packages` | **new**, see below |
| Requests, quotes, bookings, closed days | `vendors.quote_requests`, `vendors.leads`, `vendors.quotes`, `vendors.bookings`, `vendors.closed_days` | **new** |

**Why packages are not `catalog.services`.** A service variant is something booked into a calendar: it needs a duration,
staff, locations and appears on the venue menu and in the availability engine. A package is priced **per guest** or
**fixed**, has a guest range, is never booked by itself and is only a starting point for a quote. Putting it in the
service catalogue would make every booking screen and the availability engine filter it out again.

## 2. Data model (schema `vendors`)

All tables carry `org_id` of the vendor (RLS `tenant_isolation`), except `quote_requests`, which belongs to the
customer (`user_id`, self-access policy). Leads, quotes and bookings also carry `customer_user_id` so the customer can
read them across vendors (permissive read policy).

```text
quote_requests (customer)            1 ──< leads (one per vendor asked, ≤ N)  1 ──< quotes (revisions)
  category, event type, date (local), guests, where (landmark first), area, budget, notes
                                       leads 1 ──0..1 bookings (the accepted quote) 1 ── 1 commerce.orders
profiles 1 ──< packages; profiles 1 ──< closed_days; profiles 1 ──< profile_categories
```

* **Dates.** The event date is a local `date` in the vendor's (the request's) IANA zone; the clients show it in both
  calendars (`formatDualDate`). A "day" ends at the next local midnight. All instants are UTC `timestamptz`.
* **Money.** Every amount is `*_minor bigint` + `currency_code`. The quote keeps the price per guest, the quantity, the
  total, the deposit and the rest, and a preview of the Beavent fee at the time it was sent.

### 2.1 States

| Object | States |
|---|---|
| Quote request | `OPEN` → `ACCEPTING` (a quote accepted, deposit being paid; back to `OPEN` if it is not paid in time) → `BOOKED`; or `WITHDRAWN` by the customer; or `EXPIRED` (the event date passed) |
| Lead (the request as one vendor sees it) | `NEW` → `QUOTED` → `WON` or `LOST` (`lost_reason`: `CHOSE_OTHER`, `WITHDRAWN`, `EXPIRED`); `DECLINED` by the vendor. The inbox tabs are New / Quoted / Won / Lost (declined is shown under Lost) |
| Quote | `SENT` → `ACCEPTED` (deposit paid); `SUPERSEDED` (the vendor sent a new one), `WITHDRAWN` (the vendor declined), `CLOSED` (another vendor won, or the request was withdrawn), `EXPIRED` (past `valid_until`) |
| Booking | `HELD` (deposit being paid, until `hold_expires_at`) → `CONFIRMED` → `COMPLETED` (the event day ended); `EXPIRED` (not paid in time); `CANCELLED` (by the customer or the vendor) |

A request goes to **at most N vendors** (`beavent.vendors.max-vendors-per-request`, default 5), all offering the
request's category; the customer can add vendors while it is open. A vendor may answer with a new quote while the
request is open; the earlier one becomes `SUPERSEDED`.

## 3. Accepting a quote and the money

1. **Accept** (`POST /v1/me/quotes/{quoteId}/accept`). In one transaction: the request row is locked (`FOR UPDATE`), it
   must be `OPEN` (an expired hold of an earlier acceptance is released first), the quote `SENT` and still valid; the
   vendor's day is taken (`HELD` booking, see §5); an order is placed (one `VENDOR_SERVICE` line, `unit × quantity`, all
   in: tax inside the price as the market says, no buyer fee); its payment schedule is written; the request becomes
   `ACCEPTING`. Then the deposit payment is started through the deployment's provider (**ArifPay by default, Chapa
   switchable**) exactly like a booking's deposit. Accepting the same quote again resumes the same payment; accepting
   another quote of the same request while one is being paid is `409`.
2. **Deposit captured** (`PaymentFulfilment.onPaid`, in the payment's transaction): booking `CONFIRMED`, quote
   `ACCEPTED`, lead `WON`, request `BOOKED`; every other lead of the request becomes `LOST` (`CHOSE_OTHER`) and its quotes
   `CLOSED`; the outbox announces it, and the other vendors are told "the customer chose someone else" (V-07).
3. **Not paid in time** (`beavent.vendors.payment-window`, default 30 minutes): the sweep expires the booking and the
   order, stops the payment and reopens the request (the quote is `SENT` again while still valid). A payment that
   still arrives later confirms the booking only if the request was not booked elsewhere in the meantime and the day
   still has room; otherwise it is refunded (the standard late-payment path, docs/04 §5).

**Payment schedule.** `DEPOSIT` (`ONLINE`, now) + `BALANCE` (`AT_VENUE`, `due_at` = end of the rest-due day). A deposit
of 100 % has a single `FULL` row. The deposit is a whole percentage the vendor chooses per quote, at least
`beavent.vendors.min-deposit-percent` (default 10, so it always covers Beavent's fee) and at most 100; the amount is
`round_half_up(total × percent)`, the rest is `total − deposit`.

**The rest (decision).** The rest is paid **either** as a second online payment through the existing payment-link flow
(the customer asks for a link from the booking; it lands in the vendor's earnings like the deposit) **or** directly to
the vendor (cash, bank transfer), which the vendor records (`balance-received`). When the event day ends and the
booking was not cancelled, the booking is `COMPLETED`, the order `COMPLETED`, and a rest that nobody recorded is treated
as settled directly with the vendor. Beavent never chases the rest.

**Where the money goes.** The deposit is an online payment of a seller order, so it follows docs/04 unchanged:
ArifPay mode (`PLATFORM_COLLECTS`) posts it to `SELLER_PENDING`, Chapa mode splits it at source. It is released after
the booking is delivered (`PaymentFulfilment.delivery`: the event day ended) plus the payout delay, and paid out with
the vendor's other sales.

**Beavent fee (decision).** New fee code `VENDOR_COMMISSION`, **seller-paid** (the customer's price is all in), on
`VENDOR_SERVICE` lines, configured per market in `billing.fee_rules` (organization overrides allowed, as for every fee).
Ethiopia is seeded at **5 %** plus the platform's VAT on its fee (owner decision 24 Dec 2026, §10; it can be changed in the fee policies; V-09 shows 5 %). It is
assessed on the whole quote when the order is placed (`billing.fee_assessments`), and collected in step with the money:
each online payment carries its proportional share (existing `PlatformShare`); the share of a rest settled directly is
charged when the booking completes as `SELLER_FEES_RECEIVABLE` and netted from the next payout (existing venue-fee
sweep, docs/04 §10). The quote screen's "Customer pays / Beavent fee / You get" comes from the same pricing code
(`Orders.quote`), so it matches what is charged.

## 4. Cancelling and the deposit

| Who, when | What happens to money paid through Beavent | Fee (market policy, `billing.fee_refund_policies`) |
|---|---|---|
| Customer, on or before the free-cancellation day ("Cancel by Sat 2 Jan to get the deposit back") | Everything back | `CUSTOMER_CANCELLED` rule |
| Customer, after it | The vendor keeps the deposit; any part of the rest paid through Beavent goes back | Beavent keeps the fee share of what the vendor keeps |
| Vendor, any time before the event | Everything back; step-up code when the refund is above `beavent.refunds.step-up-threshold-minor`; audited | `BUSINESS_CANCELLED` rule |

The free-cancellation day is `event date − free_cancel_days` (vendor setting, default 14, 0–90), frozen on the quote
when it is sent, and free until the end of that local day. Refunds go through `Refunds.settleOrder` with the new reason
`VENDOR_BOOKING_CANCELLED`: by API with Chapa, from the finance queue by hand with ArifPay (docs/04 §8). A cancelled
booking frees its day. A dispute about the rest paid directly is a support case (out of scope).

A cancelled booking ends its request (`WITHDRAWN`): the other vendors already lost it, so the customer asks again.
Cancelling a booking that is still being paid (`HELD`) simply lets the hold go, as if it ran out. A vendor cannot
send a new quote, or decline, while the customer is paying the deposit of its current one; other vendors of the same
request may still quote.

## 5. Availability and capacity

* `vendors.profiles.events_per_day` (1–20, default 1): bookings a vendor takes on one day (V-10 "Events you can do on
  one day").
* `vendors.closed_days`: days the vendor does not work (holiday, own reasons).
* Booked days are derived: bookings `HELD` (unexpired), `CONFIRMED` or `COMPLETED` on that date.
* **Enforced in the database:** a trigger on `vendors.bookings` locks the vendor's profile row and refuses a booking
  (`23514`) that would put a day above its capacity or on a closed day. All acceptances of one vendor are therefore
  serialised; a vendor accepts a handful a day, so the lock costs nothing. Lowering capacity below what is booked
  is allowed and only stops new bookings.
* Discovery's date filter shows a vendor only when the day is open and below capacity.

## 6. Notifications

Through the outbox and `comms` (SMS, email, push and the in-app inbox, in Amharic and English), template codes
`VENDOR_*`: new request (to members with `vendor.quotes`), quote received, vendor declined, booking confirmed (customer:
deposit paid, rest and its date), won and "chose someone else" (vendors), request withdrawn, booking cancelled (the
other side). Each notification has a dedupe key; a redelivered event adds nothing.

## 7. Permissions and audit

| Action | Permission | Extra |
|---|---|---|
| Profile, packages, closed days, capacity | `vendor.manage` (new; owner, admin, manager) | audited (`vendor_profile.updated`) |
| Inbox, send a quote, decline, record the rest | `vendor.quotes` (new; owner, admin, manager, receptionist) | quote sent and rest recorded are audited |
| Cancel a confirmed booking | `refunds.create` | step-up above the refund threshold; audited |
| Customer actions | the signed-in customer who made the request | sign-in inline when needed (DD10) |

## 8. Endpoints

| Who | Endpoints |
|---|---|
| Public | `GET /v1/public/vendor-categories`, `GET /v1/public/vendors?category&date&guests&area`, `GET /v1/public/vendors/{vendorId}?date` |
| Vendor (`/v1/orgs/{orgId}`) | `GET`/`PUT /vendor-profile`; `GET`/`POST /vendor-packages`, `PUT`/`DELETE /vendor-packages/{id}`; `GET /vendor-availability?month`, `PUT`/`DELETE /vendor-availability/closed-days/{date}`; `GET /quote-requests?state`, `GET /quote-requests/{leadId}`, `POST …/quote-preview`, `POST …/quote`, `POST …/decline`; `GET /vendor-bookings?when`, `POST /vendor-bookings/{id}/balance-received`, `POST /vendor-bookings/{id}/cancel` |
| Customer (`/v1/me`) | `POST`/`GET /quote-requests`, `GET /quote-requests/{id}`, `POST …/vendors`, `POST …/withdraw`; `POST /quotes/{quoteId}/accept`; `GET /vendor-bookings`, `GET /vendor-bookings/{id}`, `POST …/payment/check`, `POST …/cancel`, `POST …/balance-link`, `POST …/review` |

The sweeps (`VendorSweeps`, every minute): release unpaid holds, complete bookings whose day ended (rest presumed
settled, fee on it charged), close quotes past `valid_until` and requests whose day passed.

## 9. Out of scope (recorded gaps)

Messaging between customer and vendor ("Message the vendor" opens the vendor's phone for now), requests spanning
several categories, instalments beyond deposit + rest, pre-event payouts beyond the existing risk rules, vendor replies
to and moderation of vendor reviews in the console (the reviews are stored in `discovery.reviews` and can be moderated by
SQL until the console lists them), quote attachments (menus, PDFs), travel fees, admin-console screens for vendors,
featured placement, and disputes about the rest paid directly.

## 10. Owner decisions (24 Dec 2026)

The owner accepted the defaults as built. They are settings, not code: the fee is a fee rule (`billing.fee_rules`, code
`VENDOR_COMMISSION`, changeable in the admin console's fee policies) and the rest are `beavent.vendors.*` properties
(`docs/ops/configuration.md`) or per-quote fields.

1. **Fee:** 5 % plus VAT on the fee for Ethiopia, paid by the vendor, on the whole quote, including a rest paid
   directly.
2. **Unrecorded rest:** a rest nobody recorded counts as paid directly when the event day ends, and the fee on it is
   charged.
3. **Defaults:** up to 5 vendors per request, 30 minutes to pay the deposit, a deposit of at least 10 %, free
   cancellation until 14 days before, the rest due 1 day before, and "reply today" within 24 hours.
4. **Late customer cancellation:** the vendor keeps the whole deposit.
