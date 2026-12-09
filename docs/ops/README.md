# Operating Beavent

How to see what the platform is doing, how alerts reach a person, and what that person does. Plan step 9.3. Hosting is not chosen yet (D5/D6), so nothing here depends on a vendor: the API exposes standard Prometheus metrics, the dashboards are Grafana JSON, the alerts are Prometheus rules, and the routing is Alertmanager. Any stack that can read those works.

| Read | For |
|---|---|
| [on-call.md](on-call.md) | Severities, who is paged, quiet hours, the rota, the incident log |
| [runbooks/](runbooks/) | What to do for each alert, in short sentences |
| [`ops/`](../../ops/README.md) | The dashboards, alert rules and routing as code, and how to run them locally |
| [migration-rollback.md](migration-rollback.md) | Plan 9.4: forward-only migrations, expand and contract, fix forward, checklist before a production migration |
| [../release.md](../release.md) | Plan 9.6: store submission and production deployment checklists |
| [configuration.md](configuration.md) | Every tunable property with its default and environment variable (sign-in codes, refunds, payments hooks, marketing, support) |
| [load-test-report.md](load-test-report.md) | Plan 9.1: results of the first local run of the load-test kit (`tools/loadtest/`), findings, what a staging run needs |

## Runbooks

| Runbook | Alerts |
|---|---|
| [payment-provider-outage](runbooks/payment-provider-outage.md) | Provider calls failing, success rate low, provider slow |
| [refund-reversed](runbooks/refund-reversed.md) | A refund failed or waits, cancellation refunds slow |
| [refund-float-low](runbooks/refund-float-low.md) | Refund float low or empty, pre-funding of a cancelled event, what sellers owe |
| [duplicate-payment](runbooks/duplicate-payment.md) | A customer paid twice; a payment that did not match |
| [webhook-lag](runbooks/webhook-lag.md) | Notification backlog, lag, storm, rejected signatures, dead notifications, late payment lookups |
| [reconciliation-exceptions](runbooks/reconciliation-exceptions.md) | Unexplained statement lines and balance differences |
| [sms-provider-failure](runbooks/sms-provider-failure.md) | SMS, email and push delivery |
| [scanner-offline-at-the-door](runbooks/scanner-offline-at-the-door.md) | Scanners silent, old ticket lists, late scans, double admissions |
| [background-jobs-stuck](runbooks/background-jobs-stuck.md) | Stalled jobs, holds and unpaid orders not released, the outbox |
| [api-down](runbooks/api-down.md) | API down, erroring or slow |
| [backup-restore](runbooks/backup-restore.md) | Restoring the database or the files; the restore drill, RPO and RTO, point-in-time recovery |

## The numbers

The API publishes them at `GET /actuator/prometheus`, guarded by a bearer token (`METRICS_TOKEN`; without it the endpoint answers 404). **The edge proxy must not route `/actuator/*` to the internet**; only `/actuator/health` is public, and Prometheus reaches the API on the private network.

Two kinds:

- **Read from the database every 15 to 60 seconds** by `GaugeRefresher`, on its own thread. A scrape never touches the database. The reads are plain indexed `SELECT`s with a 5-second limit: no locks, no writes. With several API instances every instance publishes the same number, so alerts read them with `max()`. `beavent_metrics_refresh_age_seconds{source}` says how old each source's last good read is.
- **Counted as it happens**: provider API calls (time and outcome), provider notifications received and their lag, plus what Spring and the JVM report (HTTP requests, scheduled jobs, connection pools).

Tags are always low-cardinality words (provider, status, channel, currency, age bucket, event kind). Never a person, a business, a phone number, an email address, a token or an id. A test fails if a label name suggests otherwise.

| Metric (Prometheus name) | Means | Dashboard |
|---|---|---|
| `beavent_payment_attempts_recent{provider,outcome}` | Payment attempts that ended in the last hour: `SUCCEEDED`, `DUPLICATE`, `FAILED_PLATFORM`, `FAILED_CUSTOMER`, `EXPIRED`, `CANCELLED` | Payments |
| `beavent_payment_provider_call_seconds_*{provider,operation,outcome}` | Calls to the provider's API: count, time, `ok` or `error` | Payments |
| `beavent_payment_poll_open`, `_due`, `_overdue_age_seconds` | Payments waiting for the provider, those due for a lookup, how long the longest has waited | Payments |
| `beavent_payment_attempts_needs_review` | Payments a person must look at | Payments |
| `beavent_webhook_received_total{provider,outcome}` | Notifications received: `STORED`, `DUPLICATE`, `REJECTED`, `NOT_JSON`, `UNKNOWN_PROVIDER` | Notifications |
| `beavent_webhook_processing_lag_seconds_*{provider,status}` | From received to dealt with | Notifications |
| `beavent_webhook_pending{status}`, `_pending_oldest_age_seconds`, `_dead_recent`, `beavent_webhook_failures_total` | Waiting, oldest, given up on | Notifications |
| `beavent_refund_float_available`, `_minimum`, `_low`, `_checked_age_seconds` `{provider,market,currency}` | Refund float (Chapa mode) | Money |
| `beavent_refunds_open`, `_open_amount`, `_open_oldest_age_seconds` `{status,method,currency}` | Refunds not yet paid | Money |
| `beavent_event_cancellations_open`, `_shortfall`, `_oldest_age_seconds` `{state,currency}` | Cancelled events whose refunds are unfinished; `AWAITING_PREFUND` waits for the organizer's advance | Money |
| `beavent_receivables_amount`, `_sellers` `{kind,currency,age}` | What sellers owe Beavent, by time since the balance last moved | Money |
| `beavent_reconciliation_exceptions`, `_oldest_age_seconds` `{type}`, `beavent_reconciliation_statement_age_seconds{provider}` | Unexplained statement lines; time since the last import | Money |
| `beavent_expiry_overdue`, `_overdue_oldest_age_seconds` `{kind}`, `beavent_holds_active` | Holds and unpaid orders past their time and not released; the hold and reservation expiry lag | Jobs |
| `tasks_scheduled_execution_seconds_*{code_namespace}` | Every scheduled job's runs and run time (from Spring) | Jobs |
| `beavent_outbox_backlog`, `_failing`, `_oldest_age_seconds` | Domain events not yet published | Jobs |
| `beavent_stream_connections` | Open server-sent-event streams (live calendars). The API has no WebSocket | Overview, Jobs |
| `beavent_deliveries_recent{channel,status}`, `_queued{channel}`, `_queue_age_seconds{channel}` | SMS, email and push deliveries | Messages |
| `beavent_door_devices{state}`, `beavent_door_scans_recent{result,mode}`, `_scan_sync_lag_seconds`, `_conflicts_recent` | Scanners at live doors, what scans decided, late offline scans, double admissions | The door |
| `beavent_metrics_refresh_age_seconds{source}`, `_failures_total` | How fresh the database-read numbers are | Overview, Jobs |

## Not covered yet

- **Sign-in codes** (OTP) are sent straight to the SMS provider, not through the delivery queue, so a provider failure for codes has no metric. It shows only as failed sign-ins.
- **Door manifest downloads** are not counted on their own; the age of each scanner's list and the lag of offline scans stand for the sync (`beavent_door_devices`, `beavent_door_scan_sync_lag_seconds`).
- **A confirmed payment missing from a statement** is found by the console's exceptions list, not by a gauge (it needs a join per statement).
- **RabbitMQ and PostgreSQL** health come from their own exporters or the hosting provider's monitoring once hosting is chosen.
- **Traces and logs**: OpenTelemetry export is switched off until a collector exists (`OTLP_TRACING_ENABLED`, `OTLP_METRICS_ENABLED`); trace and request ids already appear in every log line. Metrics can also be pushed over OTLP instead of scraped; the Prometheus names above would then be the OTLP names with dots.
