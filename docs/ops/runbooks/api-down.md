# The API is down, erroring or slow

**Alerts:** `ApiDown` (Sev-1), `ApiErrorRateHigh` (Sev-1), `ApiSlow` (Sev-2), `DatabasePoolWaiting` (Sev-2), `HeapAlmostFull` (Sev-2)
**Dashboard:** Overview (`beavent-overview`)

## Symptoms

- `ApiDown`: Prometheus cannot scrape an instance. Either it is down, or the scrape token is wrong.
- `ApiErrorRateHigh`: more than 5 in 100 requests end with 5xx.
- Apps and the website show errors or spin.

## Impact

Everything: booking, payments, tickets, the door (scanners keep working offline), the consoles.

## First checks

1. `GET /actuator/health` on the instance (public, no token). `UP` with the scrape failing means the token is wrong: `METRICS_TOKEN` and Prometheus's credentials must be equal. The scrape returns 401 for a wrong token and 404 when the token is not set.
2. Overview dashboard: since when, which instances, request rate by status, the slowest endpoints.
3. Logs of the instance. Every request has an id (`X-Request-Id`, also in the problem answers and in the log line). Search the logs for that id or the trace id to follow one failing request.
4. Dependencies: PostgreSQL, Redis, RabbitMQ, object storage. The health endpoint answers only `UP` or `DOWN`, so the logs name the component that failed.
5. A deploy just before? The last release is the first suspect: roll back if the errors began with it.

## Errors

- 5xx on every endpoint: the database or the application itself. On a database that is down, nothing works; get the database up first (the hosting runbooks, D5/D6).
- 5xx on a few endpoints: look at the logs of those; often an external call (provider, storage).
- 401 on everything from one app: the signing key or the token audience. 429: a rate limit, look at the address.

## Slow

- Panel "Database connections": `pending` above zero means requests wait for a connection. A long query or a lock holds them: [background-jobs-stuck](background-jobs-stuck.md#first-checks), step 4.
- Heap near its limit and growing: restart the instance and file a defect.
- One slow endpoint: the "Slowest endpoints" panel names it.

## Mitigation

1. Restart an instance that is unhealthy (the others keep serving).
2. Roll back the last deploy if the problem started with it.
3. If the database is the problem, protect it: stop non-essential work (marketing campaigns, imports) and call the database owner.

## Escalate

Sev-1 not mitigated in 15 minutes: engineering lead; at 30 minutes the product owner. Tell the businesses if events are on sale or doors are open.

## Afterwards

Record the start, the end, the cause, the deploy if any, and what customers saw. Check the other runbooks' panels after a long outage: late confirmations, backlog in the outbox, refunds waiting.
