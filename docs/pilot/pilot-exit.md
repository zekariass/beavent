# Pilot exit

From plan Stage 10. The market moves to `LIVE` when all of these hold and the owner approves. Nothing in the software decides this; the Markets page only shows the status.

## Criteria and how each is measured today

| Criterion (plan) | Measured today by | What is missing |
| --- | --- | --- |
| Four consecutive weekly reconciliations with zero unexplained differences | Admin **Reconciliation** (import, matching, exceptions). Alerts `ReconciliationExceptionsOpen`, `ReconciliationExceptionOld`, `ReconciliationBalanceDifference`, `StatementNotImported`. Dashboard **Money**. Finance records each week in the weekly note ([support-playbook.md](support-playbook.md) section 6) | A real provider statement (D1, D2). No counter of consecutive clean weeks; count by hand. A gauge for confirmed payments missing from a statement is listed as left in plan 9.3 (the console lists them) |
| Payment success rate at or above the agreed target | Dashboard **Payments**, panel for payment attempts by outcome (`beavent_payment_attempts_recent`: succeeded, failed on the customer's side, failed on ours). Alert `PaymentSuccessRateLow` fires when over 25 percent fail on our or the provider's side for 15 minutes, with at least 10 attempts | **The target is not agreed.** Proposal, owner to confirm: set it on customer-side and platform-side failures separately. The alert counts the last hour only; there is no weekly rate panel (not verified). Needs real provider traffic |
| No unresolved Sev-1 incidents | Incident log in the tracker (on-call.md). Alerts at Sev-1: `ApiDown`, `ApiErrorRateHigh`, `PaymentProviderCallsFailing`, `RefundFloatExhausted` | Tracker not chosen. Alerting needs hosting and a paging tool (D5, D6) |
| Partner feedback collected | The feedback log below; count one entry per partner at least | Nobody owns the log yet: proposal, owner to confirm: support lead |
| The market moves to `LIVE` | `ref.markets.status = 'LIVE'`, `launched_at`, flags in `ref.market_features` (doc 06 §4 gate 15). Markets change through migrations; the console page is read-only | No admin flow to flip status; plan says "a reviewed admin flow" later. All activation gates ([activation-gates.md](activation-gates.md)) must be done too |

Also watch (not criteria, but they end a pilot early): refund float, receivables age, door double admissions, SMS delivery, hold-expiry lag. All are on the dashboards listed in plan 9.3.

## Proposals for the owner

Each is a proposal, owner to confirm.

| Item | Proposal |
| --- | --- |
| Payment success target | Not proposed here: needs the first real numbers; set after two weeks of real traffic |
| Partners per week | `beavent.support.pilot-pace.businesses-per-week` = 2 businesses and `organizers-per-week` = 1 organizer per week (defaults; change in `application.properties` or by environment variable), so the 10 to 20 businesses are in over 5 to 10 weeks; stop adding when a Sev-1 is open |
| Pilot length | `beavent.support.pilot-pace.pilot-min-weeks` = at least four weeks (default) after the last partner joins (four consecutive weekly reconciliations) |

## Feedback log template

One row per piece of feedback. Keep it in the tracker or a shared sheet, not in the repo. Feed the "Backlog" rows into the after-pilot backlog (plan 10.3). Anything that blocks a partner goes to engineering now; the plan says new requests go to Stage 11 unless a pilot partner is blocked.

| Field | Fill with |
| --- | --- |
| Date | |
| Partner and type | business or organizer; name |
| Source | call, visit, message, support ticket id |
| Area | booking, payment, refund, payout, door, team, language, other |
| What they said | Their words |
| What happened | Our reading, with ids |
| Effect | Blocks them / slows them / annoys / idea |
| Language problem? | Amharic wording, wrong date or time, money format |
| Decision | Fix now / backlog (Stage 11) / no change / explain |
| Owner and date | |
| Told the partner? | yes / no, date |

Weekly count for the exit: partners with feedback ____ of ____ onboarded.
