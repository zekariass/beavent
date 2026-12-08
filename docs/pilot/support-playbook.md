# Support playbook for the pilot

Short rules for daily support. It builds on [on-call.md](../ops/on-call.md) and the [runbooks](../ops/runbooks/); it does not replace them. Times marked "proposal, owner to confirm" are not decisions.

**Not decided yet (blocks this playbook):** the paging tool, the chat channel, the ticket tracker, the contact sheet and the rota (on-call.md, "What is not decided yet"). Until they exist, use any shared inbox and a shared sheet and keep the same fields.

## 1. Severity levels

The repo already defines Sev-1 to Sev-3 for alerts (on-call.md). This playbook uses the same levels for reports from people, so one scale covers both.

| Level | Means | Alert examples (real) | Report examples | Runbook |
| --- | --- | --- | --- | --- |
| Sev-1 | Customers cannot pay, enter or use the platform now, or money is at risk | `ApiDown`, `ApiErrorRateHigh`, `PaymentProviderCallsFailing`, `RefundFloatExhausted` | Nobody can book or pay; the door cannot admit anyone at a live event | [api-down](../ops/runbooks/api-down.md), [payment-provider-outage](../ops/runbooks/payment-provider-outage.md), [refund-float-low](../ops/runbooks/refund-float-low.md) |
| Sev-2 | Degrading, or will lose money if left; a person looks today | `PaymentSuccessRateLow`, `PaymentNeedsReview`, `WebhookBacklogOld`, `DoorScannersSilent`, `DoorRejectingMany`, `RefundWaitingOverThreeDays`, `SmsDeliveriesFailing`, `CancellationAwaitingPrefundTooLong` | A customer paid and has no booking or ticket; a scanner is silent at a live door | [webhook-lag](../ops/runbooks/webhook-lag.md), [scanner-offline-at-the-door](../ops/runbooks/scanner-offline-at-the-door.md), [sms-provider-failure](../ops/runbooks/sms-provider-failure.md) |
| Sev-3 | A ticket; do it by the end of the next working day | `DuplicatePaymentReceived`, `ReconciliationExceptionsOpen`, `CancellationAwaitingPrefund`, `ReceivablesNotMoving`, `DoorManifestOld` | Refund question; how-to question; one customer cannot sign in | [duplicate-payment](../ops/runbooks/duplicate-payment.md), [reconciliation-exceptions](../ops/runbooks/reconciliation-exceptions.md) |

Rule: if a report is worse than the level it first looks like, treat it as the higher level (on-call.md step 3). A partner's event day raises a Sev-3 door question to Sev-2.

## 2. Who is on point

| Role | Does | Source |
| --- | --- | --- |
| Support lead (daily) | Reads the inbox, sets the level, answers Sev-3, hands Sev-1 and Sev-2 to on-call | Role not named in the repo: proposal, owner to confirm |
| On-call engineer | Sev-1 and Sev-2, per on-call.md. Primary and secondary, one week each, handover Monday | on-call.md |
| Finance lead | Refunds, float, reconciliation, organizer shortfalls | on-call.md |
| Product owner | Tells partners and customers when an outage passes 30 minutes | on-call.md |
| Door manager | On site at an event; the on-call engineer talks to them | on-call.md |

## 3. Recording a report

One ticket per report, in the tracker (any tool, see above). Fields:

| Field | Note |
| --- | --- |
| Id, received at (Addis time and UTC), channel | phone, message, email |
| Who | partner or customer name, business or event, phone |
| What they said, in their words | |
| Level | Sev-1 to Sev-3 |
| Order, booking, ticket or refund id | From the admin console **Organizations** page or the receipt |
| Runbook used, and what was done | |
| Money affected | Amount in ETB, minor units in notes |
| Owner and next step | |
| Closed at, and whether it goes to the feedback log | See [pilot-exit.md](pilot-exit.md) |

A Sev-1 or Sev-2 that needed action also gets an incident log entry (on-call.md, "The incident log"). Do not put names or phone numbers in the repo.

## 4. First-response targets

| Level | Targets in the repo | Targets for reports from people (default; change in `application.properties` or by environment variable) |
| --- | --- | --- |
| Sev-1 | Acknowledge in 5 minutes, working in 15 (on-call.md, alerts) | First response `beavent.support.first-response.sev1` = PT5M, once a person can be reached at any hour |
| Sev-2 | Acknowledge in 30 minutes within paging hours (07:00 to 22:00 Addis) | `beavent.support.first-response.sev2` = PT30M; on an event day `sev2-event-day` = PT15M while doors are open |
| Sev-3 | By the end of the next working day | `beavent.support.first-response.sev3` = PT18H counted from the close of normal hours (18:00 plus 18 hours = 12:00 the next working day); fix within 3 working days (not a property) |

Support hours for partners and customers (default; change in `application.properties` or by environment variable): `beavent.support.hours.event-day` = 08:00-20:00 every day while an event is on sale or running; otherwise `beavent.support.hours.normal` = 08:00-18:00 on `beavent.support.days.normal` = MON-SAT, in `beavent.support.timezone` = Africa/Addis_Ababa. A market's own `hours` in its support contacts wins over `hours.normal` in the readiness gate. Staff can read the effective values at `GET /v1/admin/support-settings`. All settings are listed in [configuration](../ops/configuration.md).

## 5. Common issues

| Issue | Steps | Where |
| --- | --- | --- |
| A customer asks for a refund | 1. Find the order (receipt or **Organizations**). 2. Appointment or ticket: the business decides in **Refund requests** (customer's own request needs no code). 3. If Beavent must pay: admin **Refunds**, queue **To approve** then **To pay**. 4. ArifPay mode: finance pays by hand, then "Mark as paid" (needs a fresh code). Chapa mode: through the API from the float. 5. Tell the customer it takes manual time | [refund-reversed](../ops/runbooks/refund-reversed.md), alerts `RefundWaitingOverADay` (Sev-3), `RefundWaitingOverThreeDays` (Sev-2) |
| A business or organizer is asked for a step-up code and none arrives | Codes are SMS. With no SMS provider (D4) none are sent. After D4: check **SMS delivery** panels; sign-in codes do not go through the delivery queue and have no metric | [sms-provider-failure](../ops/runbooks/sms-provider-failure.md) |
| A refund above Br 5,000 or an event cancel is blocked with "step-up required" | Expected (SEC-06). The console or app asks for the code and retries. Threshold `beavent.refunds.step-up-threshold-minor` | plan 9.2 |
| Duplicate payment | Customer approved a second prompt. A full refund is queued as requested. Admin **Refunds**, "Approve the refund" (fresh code), pay by hand, "Mark as paid", tell the customer | [duplicate-payment](../ops/runbooks/duplicate-payment.md) |
| Customer paid, no booking or ticket | Alert `PaymentNeedsReview` or lookup lag. Check Payments dashboard panel "Payments needing a person" and the webhook backlog. Engineer finds the attempt; never edit the ledger by hand | [duplicate-payment](../ops/runbooks/duplicate-payment.md) (did not match), [webhook-lag](../ops/runbooks/webhook-lag.md) |
| Scanner offline at the door | Call the door manager. Scans queue on the phone and send later. Check panels "scanner devices at a live door", list age, offline scan lag. Do not stop admitting: the old list still works for tickets on it | [scanner-offline-at-the-door](../ops/runbooks/scanner-offline-at-the-door.md) |
| Customer cannot sign in (SEC-14 caps) | Caps (defaults; `beavent.auth.otp.*`): 5 codes per phone per hour, 30 per address per hour, 10 per phone per day, 100 per address per day; a code dies after 5 wrong tries. Tell them to wait an hour, or use email, Google or Apple (Google and Apple buttons: no client has them yet). Many refusals on one number is someone locking them out; many on one address may be a shared address (SEC-07). Never switch the ceilings off | [sms-provider-failure](../ops/runbooks/sms-provider-failure.md), "Sign-in code volume"; alerts `SignInCodeVolumeHigh`, `SignInCodeCeilingReached` |
| Someone says their account or phone was taken, or they lost the phone | 1. Find them: `GET /v1/admin/users?q=` (end of the phone number, start of the email, a name or the id; 4 characters at least; the answer is masked: ask the caller for the last four digits and the name, never read a number out to them). 2. Operations admin (support agents look but cannot act; owner to confirm): **end their sessions** (`POST /v1/admin/users/{userId}/sessions/revoke`, fresh code, a reason). The person is signed out of every device at once and told by text. 3. If the account is being abused or the caller cannot be trusted, **suspend** it (`POST .../suspension`); **restore** (`DELETE .../suspension`) only after the checks the owner defines. 4. Staff accounts and your own cannot be acted on; ask a staff administrator. 5. Write the ticket id in the reason (never a phone number) | [access-token-revocation.md](../security/access-token-revocation.md) section 9; no console page yet (API only) |
| A person changed their phone number and says it was not them | The old number and the account email were texted at the time. Find the person (the lookup shows "phone changed" and when). End their sessions, suspend the account, and restore it only to the real owner. The old number is kept (`iam.identifier_changes`, readable by engineers); a number swap by a thief means the real owner may have lost the number: do not restore to whoever holds the new one without the checks. Sensitive actions (payout account, refunds above Br 5,000, exports) are refused for 24 hours after any change | [access-token-revocation.md](../security/access-token-revocation.md) section 9 |
| A person says their email address was changed and it was not them | Same as the phone case: the OLD email (if it was verified) and the phone were told at the time. The lookup shows "phone changed" with the date of the last change of the number OR the email; the old address is kept in `iam.identifier_changes` (kind EMAIL, engineers). End their sessions, suspend if abused, restore only to the real owner after the owner's checks. Sensitive actions are refused for 24 hours after either change | [access-token-revocation.md](../security/access-token-revocation.md) section 9 |
| A person wants to change their own number | They do it in the app (needs a fresh code on the current number, then a code to the new one; email works the same way, and an address with a `+` in it is refused: ask for the plain address). If they no longer have the old number they cannot: that is an account recovery, a decision for the owner (not defined yet). A number already on another account is refused: the two accounts are merged by an engineer after checks (no tool yet) | plan 9.2 |
| Cancelled event, refunds waiting for pre-funding | State `AWAITING_PREFUND`. The organizer sees the shortfall on the event page. Finance agrees the transfer, then records it (`POST /v1/admin/orgs/{orgId}/prefunds`; no console page; fresh code). Refunds start within 30 seconds. If the organizer will not pay, finance lead and product owner decide together | [refund-float-low](../ops/runbooks/refund-float-low.md), alerts `CancellationAwaitingPrefund` (Sev-3), `CancellationAwaitingPrefundTooLong` (Sev-2) |
| Reconciliation exception | Admin **Reconciliation**: open exceptions, match or explain each one. Money in `SUSPENSE` stays until explained. Never edit by hand | [reconciliation-exceptions](../ops/runbooks/reconciliation-exceptions.md) |
| Partner cannot take online payment | **Get paid** says "Online payments are off": business not verified or no approved payout account. Check admin **Verification queue** and **Payout accounts** | [partner-onboarding.md](partner-onboarding.md) |
| Partner asks when the payout comes | **Earnings** shows balances, the schedule and each payout. A changed account waits 72 hours. Do not state days: not decided | [partner-onboarding.md](partner-onboarding.md) section 5 |
| Provider outage | Status banner, pay-at-venue fallback for appointments, product owner informs partners | [payment-provider-outage](../ops/runbooks/payment-provider-outage.md) |

## 6. Weekly rhythm (Stage 10.2)

One weekday (`beavent.support.weekly-review-day`, default MONDAY, after the on-call handover). Attendees: finance lead, support lead, on-call engineer. Keep a dated note in the tracker.

**Reconciliation review (finance)**
- [ ] Statement imported for the week (`StatementNotImported` quiet)
- [ ] Every statement line matched or explained; list any unexplained difference
- [ ] Money in `SUSPENSE` explained
- [ ] Count this week toward "four consecutive weeks with zero unexplained differences" ([pilot-exit.md](pilot-exit.md))

**Refund float and receivables review (finance)**
- [ ] Dashboard **Money**: refund float against its minimum (Chapa mode only)
- [ ] Refunds not yet paid: oldest age; none over three days
- [ ] Cancellations in `AWAITING_PREFUND`: each has a next step
- [ ] Admin **Money owed to Beavent**: sellers by age; any near 90 days (`ReceivablesNotMoving`) has a decision

**Operations (on-call and support)**
- [ ] Alerts that fired and needed no action: fix or remove them (on-call.md)
- [ ] Open Sev-1 and Sev-2 incidents and their follow-ups
- [ ] Payment success rate for the week (see [pilot-exit.md](pilot-exit.md))
- [ ] Partner feedback added to the log
- [ ] After the first month: review all alert thresholds (set for pilot volumes)
- [ ] Monthly: test page from the secondary (on-call.md)
