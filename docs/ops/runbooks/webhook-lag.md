# Webhook lag, storm and dead notifications

**Alerts:** `WebhookBacklogOld` (Sev-2), `WebhookProcessingSlow` (Sev-2), `WebhookStorm` (Sev-2), `WebhookSignaturesRejected` (Sev-2), `WebhookGivenUp` (Sev-3), `PaymentLookupsLate` (Sev-2), `PaymentPollingBacklog` (Sev-3)
**Dashboards:** Provider notifications (`beavent-webhooks`), Payments (`beavent-payments`)

How it works: a notification from the provider is stored first (`payments.webhook_events`, status `RECEIVED`) and answered at once; storing it wakes the worker. The worker claims up to 50 stored notifications in one statement (`FOR UPDATE SKIP LOCKED`, with a lease so a crashed instance's rows come back), groups them by payment, asks the provider about each payment once with our own key (4 lookups at a time), and confirms it. It keeps going while batches are full and rests at most one second when idle. The same worker also looks up every open payment on a schedule (5, 10, 15, 30, then every 60 seconds), in a loop of its own. So a missing or slow notification only delays a confirmation by seconds. A notification alone is never proof.

What the endpoint does not store: an ArifPay notification (unsigned) that names none of our payments (the answer is the same 200, so a sender learns nothing), a second one for a payment that already has one waiting, anything above the request limits (429), and anything while more than 10,000 notifications wait (503; a provider that retries comes back, and polling covers the payment meanwhile). Counts of each are in the "Notifications per second" panel by outcome.

## Symptoms

- Panels "Waiting to be dealt with" and "Oldest waiting" grow; "Receive-to-processed time" rises.
- "Longest wait for a lookup" on the Payments dashboard is above 2 minutes.
- Customers have paid but still see "waiting for payment".

## Impact

Paid customers are confirmed late. Nothing is lost while the provider can be asked. Holds and unpaid orders may run out before the payment is seen; a payment that arrives after is handled as a late payment (confirmed again if the time or tickets are free, refunded if not).

## First checks

1. Is the worker running? Jobs dashboard, panel "Runs per minute": the `PaymentWorker` line. Flat at zero: [background-jobs-stuck](background-jobs-stuck.md).
2. Is the provider answering? Payments dashboard, "Failed calls" and "Call time" ([payment-provider-outage](payment-provider-outage.md)). The worker looks up each payment at the provider (4 at a time), so a slow provider slows the backlog: the ceiling is 4 divided by the call time (about 13 a second at 300 ms). Raise `PAYMENT_WORKER_PARALLELISM` only if the provider allows it (and the database pool, `beavent.db.system.maximum-pool-size`, has connections to spare).
3. Is it a storm? Panel "Notifications per second", by outcome. Above 5 for 5 minutes is a storm (a provider replay, an on-sale, or an attack). `UNKNOWN_PAYMENT` high is junk (not stored, costs almost nothing). `RATE_LIMITED` or `BACKLOG_FULL` means the limits below are protecting the API: look at who sends before raising them.
4. Does one payment take long to confirm? Confirming a payment is a database transaction that also issues the tickets (events) or records the booking. Rows shared by many payments are locked only at its end, always in this order: the on-sale's stock rows, the ledger's balance rows (the provider's clearing account and the platform's revenue are shared by every payment), then, at commit, the event's door-manifest counter (load-test report §7). So payments of one on-sale overlap for most of their work, and what is left in a queue is a few statements and the commit per payment. Look at "Longest wait for a lookup" and the database's lock waits (`pg_stat_activity`, `wait_event_type = 'Lock'`, and which statement waits: `inventory_movements` is the stock, `ledger.entries` the balances, `COMMIT` the manifest counter) before adding workers. A `deadlock detected` error on this path is a bug in that order, not load: report it.
5. Failures: panel "Processing failures", and SQL:
   `SELECT status, count(*), min(received_at), max(attempts) FROM payments.webhook_events WHERE status IN ('RECEIVED','FAILED','DEAD') GROUP BY status;`
   `SELECT id, event_type, attempts, last_error, received_at FROM payments.webhook_events WHERE status IN ('FAILED','DEAD') ORDER BY received_at DESC LIMIT 20;`
   (this table is not readable by the read-only analytics role; use the system role through the database break-glass access).

## Storm

- Exact replays are stored once (the body's hash is the key), and an ArifPay payment keeps only one waiting notification (the lookup that deals with it sees what a later one would say), so a replay of the same notifications costs almost nothing. Look at the panel: `DUPLICATE` high, `STORED` low means a replay and the backlog stays small.
- Junk: an unsigned ArifPay body that names no payment of ours is answered 200 and not stored (`UNKNOWN_PAYMENT`), so it cannot build a backlog. Someone who knows a real payment's id can still add one notification per payment at a time; that costs one lookup of that payment.
- `STORED` high means many different notifications (a real busy time, such as a ticket on-sale). Add API instances: workers on several instances share the work safely (rows are claimed with `FOR UPDATE SKIP LOCKED` and a lease; an instance that did not receive the notification finds it on its next heartbeat, within a second).
- Limits (all `beavent.payments.hooks.*`, environment `HOOKS_PER_ADDRESS_PER_MINUTE` default 12,000, `HOOKS_GLOBAL_PER_MINUTE` 30,000, `HOOKS_MAX_WAITING` 10,000): over them the endpoint answers 429 or 503 with `Retry-After: 30` and stores nothing. The address limit uses the address the API sees, which behind a proxy is the left-most `X-Forwarded-For` unless the edge overwrites it (SEC-07, [asvs review](../../security/asvs-l2-review.md)); so it stops an honest mistake, not a determined sender. The global limit and the waiting limit do not depend on the address.
- If the source is an attacker, block it at the edge by address (`x-forwarded-for` is kept in the stored headers). Unsigned ArifPay notifications are only hints and cannot confirm anything by themselves; Chapa's must carry a valid signature.

## Rejected signatures

A Chapa notification with a wrong signature is refused with an error and counted as `REJECTED`. Causes: the webhook secret was changed at Chapa (`CHAPA_WEBHOOK_SECRET` no longer matches), or someone is sending forged notifications. Compare the secret with Chapa's dashboard. If it matches, treat it as an attack: note the source address and tell the engineering lead.

## Dead notifications

A notification whose lookup fails is tried again after 2 seconds, then 4, 8 and so on up to 5 minutes (its `locked_until` is the retry time); after 8 failures it becomes `DEAD`. Its payment is still found by polling, so look at the attempt, not the notification. Read `last_error`. If the cause was a bug that is now fixed, tell the engineering lead; do not edit the rows by hand.

## Escalate

Backlog older than 15 minutes with the worker running: engineering lead. Suspected attack: engineering lead and, for forged notifications, the finance lead.

## Afterwards

Record the peak rate, the longest wait, how many payments were confirmed late, and whether any payment arrived after its hold had run out.
