# Webhook lag, storm and dead notifications

**Alerts:** `WebhookBacklogOld` (Sev-2), `WebhookProcessingSlow` (Sev-2), `WebhookStorm` (Sev-2), `WebhookSignaturesRejected` (Sev-2), `WebhookGivenUp` (Sev-3), `PaymentLookupsLate` (Sev-2), `PaymentPollingBacklog` (Sev-3)
**Dashboards:** Provider notifications (`beavent-webhooks`), Payments (`beavent-payments`)

How it works: a notification from the provider is stored first (`payments.webhook_events`, status `RECEIVED`) and answered at once. A worker takes them in batches of 20 every 2 seconds, looks the payment up at the provider with our own key, and confirms it. The same worker also looks up every open payment on a schedule (5, 10, 15, 30, then every 60 seconds). So a missing or slow notification only delays a confirmation by seconds. A notification alone is never proof.

## Symptoms

- Panels "Waiting to be dealt with" and "Oldest waiting" grow; "Receive-to-processed time" rises.
- "Longest wait for a lookup" on the Payments dashboard is above 2 minutes.
- Customers have paid but still see "waiting for payment".

## Impact

Paid customers are confirmed late. Nothing is lost while the provider can be asked. Holds and unpaid orders may run out before the payment is seen; a payment that arrives after is handled as a late payment (confirmed again if the time or tickets are free, refunded if not).

## First checks

1. Is the worker running? Jobs dashboard, panel "Runs per minute": the `PaymentWorker` line. Flat at zero: [background-jobs-stuck](background-jobs-stuck.md).
2. Is the provider answering? Payments dashboard, "Failed calls" and "Call time" ([payment-provider-outage](payment-provider-outage.md)). The worker looks up each notification at the provider, so a slow provider slows the backlog.
3. Is it a storm? Panel "Notifications per second". The worker does at most about 10 a second. Above 5 for 5 minutes is a storm (a provider replay, or an attack).
4. Failures: panel "Processing failures", and SQL:
   `SELECT status, count(*), min(received_at), max(attempts) FROM payments.webhook_events WHERE status IN ('RECEIVED','FAILED','DEAD') GROUP BY status;`
   `SELECT id, event_type, attempts, last_error, received_at FROM payments.webhook_events WHERE status IN ('FAILED','DEAD') ORDER BY received_at DESC LIMIT 20;`
   (this table is not readable by the read-only analytics role; use the system role through the database break-glass access).

## Storm

- Exact replays are stored once (the body's hash is the key), so a replay of the same notifications costs almost nothing. Look at the panel: `DUPLICATE` high, `STORED` low means a replay and the backlog stays small.
- `STORED` high means many different notifications (a real busy time, such as a ticket on-sale). Add API instances: workers on several instances share the work safely (rows are claimed with `FOR UPDATE SKIP LOCKED`).
- If the source is an attacker, block it at the edge by address (`x-forwarded-for` is kept in the stored headers). Unsigned ArifPay notifications are only hints and cannot confirm anything by themselves; Chapa's must carry a valid signature.

## Rejected signatures

A Chapa notification with a wrong signature is refused with an error and counted as `REJECTED`. Causes: the webhook secret was changed at Chapa (`CHAPA_WEBHOOK_SECRET` no longer matches), or someone is sending forged notifications. Compare the secret with Chapa's dashboard. If it matches, treat it as an attack: note the source address and tell the engineering lead.

## Dead notifications

A notification that fails 8 times becomes `DEAD`. Its payment is still found by polling, so look at the attempt, not the notification. Read `last_error`. If the cause was a bug that is now fixed, tell the engineering lead; do not edit the rows by hand.

## Escalate

Backlog older than 15 minutes with the worker running: engineering lead. Suspected attack: engineering lead and, for forged notifications, the finance lead.

## Afterwards

Record the peak rate, the longest wait, how many payments were confirmed late, and whether any payment arrived after its hold had run out.
