# Background jobs stuck: sweeps, holds, unpaid orders, outbox

**Alerts:** `BackgroundJobStalled` (Sev-2), `ExpiryLagging` (Sev-2), `OutboxBacklogOld` (Sev-2), `OutboxPublishFailing` (Sev-2), `MetricsSourceStale` (Sev-3), `RefundFloatNotChecked` (Sev-3)
**Dashboard:** Jobs (`beavent-jobs`)

The API runs its time-based work as scheduled jobs on **one scheduler thread**: booking sweeps and ticket-order sweeps (every 30 s), the payment worker (every 2 s), the message dispatcher (every 5 s), the cancellation refund sweep (every 30 s), the outbox relay (every 0.5 s) and the payout worker (every 5 minutes). Every job claims its rows with `FOR UPDATE SKIP LOCKED`, so running several API instances is safe. One job that never returns blocks all the others.

## Symptoms

- `BackgroundJobStalled`: a job has not run for 10 minutes. Panel "Runs per minute" has a flat line.
- `ExpiryLagging`: a hold or an unpaid order is more than 3 minutes past its time and still not released.
- `OutboxBacklogOld`: a domain event has waited over 5 minutes.
- `MetricsSourceStale`: the numbers of a source (`outbox`, `payments`, `finance`, `scheduling`, `comms`, `events`) have not been read from the database for 5 minutes.

## Impact

- **Holds and unpaid orders** keep time slots and tickets away from other customers. Availability itself ignores expired holds, so booking is not blocked, but ticket orders hold stock until released.
- **Payments** are confirmed late if the payment worker stopped ([webhook-lag](webhook-lag.md)).
- **Messages** are late if the dispatcher stopped ([sms-provider-failure](sms-provider-failure.md)).
- **The outbox** carries events to RabbitMQ. While it is behind: tickets are issued late, booking and calendar updates are late, messages are not queued.

## First checks

1. Is the API alive and are there errors? [api-down](api-down.md).
2. Which job? The alert names it (`code_namespace`). On the Jobs dashboard, "Longest run": a job that takes minutes holds up the thread.
3. Logs of the job's class. Messages: "Booking sweep failed; it runs again shortly", "Ticket order sweep failed", "Payment worker failed", "Notification dispatch failed", "Payout worker failed". The exception that follows says why (a lock, a slow query, a provider call that hangs).
4. Database: long-running queries and locks. SQL (read-only, system role):
   `SELECT pid, state, wait_event_type, now() - query_start AS running, left(query, 120) FROM pg_stat_activity WHERE state <> 'idle' ORDER BY running DESC LIMIT 10;`

## Holds and unpaid orders

SQL (read-only):
`SELECT count(*), min(expires_at) FROM scheduling.holds WHERE status = 'ACTIVE' AND expires_at < now();`
`SELECT count(*), min(expires_at) FROM commerce.orders WHERE status = 'PENDING_PAYMENT' AND expires_at < now();`
Both are zero or a few rows younger than 30 seconds when healthy. Mitigation: restarting the API restarts the scheduler thread and the sweeps catch up in one pass (they are idempotent and take 100 rows at a time). Do **not** update the rows by hand: the sweep also releases the reservations, closes the order and stops the payment.

## Outbox

SQL: `SELECT event_type, attempts, left(last_error, 100), occurred_at FROM platform.outbox WHERE published_at IS NULL ORDER BY occurred_at LIMIT 10;`

- Rows with `attempts > 0` and an error such as a connection or confirm timeout: RabbitMQ is down or unreachable. Check the broker (`rabbitmq-diagnostics ping`, the management page). The relay keeps order and retries from the failing row; fix the broker and it drains by itself.
- `attempts = 0` and old: the relay is not running. It can be switched off on an instance with `OUTBOX_RELAY_ENABLED=false`; make sure at least one instance has it on.
- Never delete outbox rows: other modules and the door depend on them.

## Metrics sources

`MetricsSourceStale` for a source means its gauges are old, so other alerts that use them are not to be trusted until it is fixed. Cause: the database role cannot be reached, or a query timed out (they have a 5-second limit). Logs say "Metrics source … could not read". Metric reads never write or lock; they are safe to ignore for a few minutes while the database is busy.

## Mitigation summary

1. Find the job and the cause in the logs.
2. If one query hangs, find it in `pg_stat_activity`; with the engineering lead's say-so, end it (`pg_cancel_backend`).
3. Restart the API instance that has the stuck thread. Jobs resume and catch up.
4. If it comes back within the hour, do not keep restarting: escalate.

## Escalate

Sev-2 for 30 minutes: engineering lead. Outbox behind more than 30 minutes: engineering lead and tell the product owner (tickets and messages are late).

## Afterwards

Record the job, the cause, how long it was stuck, how many holds and orders were late. A job that hung on an external call needs a timeout: write it down as a defect.
