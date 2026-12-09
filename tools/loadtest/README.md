# Load tests (plan step 9.1)

A [k6](https://k6.io) kit for the five journeys of doc 03 §6 and a mixed "pilot day". It prepares its data through the
real API, drives the load with the official `grafana/k6` Docker image (pinned to an exact version, no npm or Gradle
dependency is added), then checks the **invariants in the database** (no oversell, no duplicate tickets, no negative
inventory, orders = payments = tickets, a balanced ledger) and prints PASS or FAIL.

Results of the first local run, the machine, and the problems it found: [`docs/ops/load-test-report.md`](../../docs/ops/load-test-report.md).
**Numbers measured on a development machine are not capacity numbers.**

## Safety rules (read first)

- **Never run this against production.** `run.mjs` and `prepare.mjs` refuse a target whose address contains `prod`,
  `production` or `live`, and refuse any non-local address unless `LOADTEST_TARGET_IS_STAGING=yes`. The guard is a
  seat belt, not a substitute for care: check `API_URL` before every run.
- Run only against **your own local stack** or a **staging environment made for load tests** (own database, own Redis,
  own RabbitMQ, **stub payment provider**). No scenario talks to a real payment provider; money is never involved
  (tickets are free, or paid on the stub, `tools/arifpay-stub`).
- The kit creates organizations, businesses, events, buyers and devices. The API cannot delete them (ledger and audit
  rows are immutable), so use a database you can throw away or restore (see "Clean up").
- Test deployments only: sign-in codes are read from the API log (`SMS_PROVIDER=log`), a few steps use the database,
  and per-address limits are bypassed with `X-Forwarded-For`. None of this exists or may be switched on in production.
- Keep local runs small. They prove the harness runs; they say nothing about capacity.

## What you need

| Need                                                                                  | Why                                                                                           |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Docker                                                                                | runs k6 (`grafana/k6:1.4.2`, override with `K6_IMAGE`)                                        |
| Node 26 and `psql` 17                                                                 | the set-up and verification code (no `npm install` needed for it; it uses `fetch` and `psql`) |
| An API with `SMS_PROVIDER=log` and its log file (`API_LOG`)                           | one-time codes for the buyers, businesses and devices the kit signs in                        |
| A database role that sees every tenant's rows (the system role)                       | invariants; row-level security would hide the rows being checked                              |
| The ArifPay stub (`tools/arifpay-stub`) as the payment provider                       | paid on-sale and webhook storm (`PAYMENT_PROVIDER=ARIFPAY`, `ARIFPAY_BASE_URL=<stub>`)        |
| `METRICS_TOKEN` of the API (optional)                                                 | the API's own server-side times (`/actuator/prometheus`), reported next to k6's               |
| Rate limits relaxed for the test (see below)                                          | one load generator is a handful of addresses; the limits are per address and per person       |
| The API's access tokens last longer than the run (`beavent.auth.access-token-ttl=2h`) | buyers are signed in once, before the run                                                     |

## Quick start (local)

Use a separate database, Redis database and RabbitMQ virtual host so the load never touches other work on the machine
(this is how the report's numbers were taken):

```bash
docker compose up -d                                          # PostGIS, Redis, RabbitMQ ... (reuse what runs)
docker exec beavent-postgres-1 psql -U beavent -d postgres -c "CREATE DATABASE beavent_loadtest"
docker exec beavent-rabbitmq-1 rabbitmqctl add_vhost loadtest
docker exec beavent-rabbitmq-1 rabbitmqctl set_permissions -p loadtest beavent ".*" ".*" ".*"

# a payment stub of your own, on its own port, notifying the API below
PORT=8291 PUBLIC_URL=http://localhost:8291 node tools/arifpay-stub/src/server.ts &

# the API: local profile, own port, own database / Redis db / vhost, tokens that outlive the run, log kept for the codes
(cd services/backend && ./gradlew bootJar -x test)
java -Xmx1g -jar services/backend/build/libs/beavent-api.jar --spring.profiles.active=local --server.port=8280 \
  --spring.datasource.url=jdbc:postgresql://localhost:5433/beavent_loadtest \
  --spring.rabbitmq.virtual-host=loadtest --spring.data.redis.database=7 \
  --beavent.payments.notify-base-url=http://localhost:8280 --beavent.payments.arifpay.base-url=http://localhost:8291 \
  --beavent.auth.access-token-ttl=2h > /tmp/loadtest-api.log 2>&1 &

export API_URL=http://localhost:8280 K6_API_URL=http://host.docker.internal:8280
export ARIFPAY_STUB_URL=http://localhost:8291 K6_ARIFPAY_STUB_URL=http://host.docker.internal:8291
export API_LOG=/tmp/loadtest-api.log METRICS_TOKEN=local-dev-metrics-token   # the local profile's scrape token
export PGDATABASE=beavent_loadtest PGPORT=5433                                # PGHOST, PGUSER, PGPASSWORD as needed

node tools/loadtest/run.mjs search          # or: npm run loadtest -- search
```

The local profile of the API already lifts the per-address limits it can (`holds-per-ip-per-hour`, OTP per address).
Everything else is handled by spreading the virtual users over addresses (next section).

## The scenarios

Each is `node tools/loadtest/run.mjs <name>`; it prepares data (unless `--reuse`), runs k6, then verifies. The exit code
is non-zero when a k6 threshold is missed or an invariant is broken.

| Scenario       | What the virtual users do                                                                                                                                                                                                                                                                                                     | Thresholds (from doc 03 §6 unless noted)                                                                                                           | Invariants checked afterwards                                                                                                                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search`       | A mix: text (Latin and Ge'ez), category + sort, map window, "open now" near a point, events, suggestions, map pins                                                                                                                                                                                                            | search, pins and suggestions p95 < 400 ms; no 5xx                                                                                                  | the API's own count of server errors, server-side time (histogram) when `METRICS_TOKEN` is set                                                                                                                                                                                                                      |
| `availability` | One service of a business, with or without the stylist chosen, one day or seven, over the next 14 days                                                                                                                                                                                                                        | p95 < 300 ms (day and week); no 5xx                                                                                                                | as above                                                                                                                                                                                                                                                                                                            |
| `onsale`       | Buyers (signed-in accounts) all hit one event with limited free tickets: quote, then order 1-4 tickets. Answers allowed: 201, 409 `SOLD_OUT`, 429                                                                                                                                                                             | checkout reserve (place order) p95 < 250 ms, quote p95 < 250 ms; no 5xx; every refusal a clean `SOLD_OUT` / `RATE_LIMITED`                         | tickets <= capacity; buckets sold + reserved + held <= capacity, none negative, `sold` = valid tickets, `reserved` = unpaid orders; no duplicate units, credentials or serials; every confirmed order has exactly its tickets; payments = orders; every 201 the buyers saw exists and nothing else; balanced ledger |
| `onsale-paid`  | The same with a paid event: the order reserves the tickets, the buyer starts a payment on the stub provider and 70 % pay                                                                                                                                                                                                      | as `onsale` (provider time is outside the reserve target)                                                                                          | as `onsale`, after the notifications are dealt with; every session the stub says was paid is a confirmed order                                                                                                                                                                                                      |
| `webhooks`     | `setup()` places a paid order per buyer and starts its payment. The storm settles the sessions on the stub and POSTs to `/v1/hooks/arifpay`: duplicates, an out-of-order "pending" hint, an early hint, a forged SUCCESS for a declined payment, junk, unknown sessions, a payment with no notification at all (polling path) | notification receipt p95 < 250 ms (assumption); **confirmed < 5 s after the notification (p95)**; no order left unconfirmed                        | exact duplicates stored once; none FAILED or DEAD; receive-to-processed lag (p50, p95, max); our payments agree with the provider's session by session (a forged SUCCESS never confirms); no payment recorded twice; reconciliation and ledger as above                                                             |
| `checkin`      | Paired offline-capable devices upload batches of 20-40 scans each believing it admitted the ticket (`offline`, `deviceResult: ADMITTED`) from one shared ticket pool, scan single tickets online, and resend 25 % of batches                                                                                                  | **online scan p95 < 150 ms**; batch sync p95 < 1500 ms for up to 40 scans (assumption, doc 03 gives none); replay always returns the first answers | one row per scan sent, however often a batch was retried; each ticket admitted once; admissions = admitted tickets; a second device that also let a ticket in is flagged `CONFLICT` and recorded for the organizer; no ticket changed                                                                               |
| `pilot`        | All of the above at once: browsing (50 % search, 25 % availability), an on-sale starting after 10 s, a webhook storm after 15 s, and 20 % of the users as door devices                                                                                                                                                        | every threshold above, at the same time                                                                                                            | all of the above                                                                                                                                                                                                                                                                                                    |

Also useful by hand: `JUNK_NOTIFICATIONS=300 node tools/loadtest/run.mjs webhooks` first sends 300 different junk
notifications (an attacker, or a provider replaying old events) and shows how long real confirmations then wait (report,
findings F1 and F4; since F4 was fixed the API answers them 200 and stores none, so the number of notifications stored in
the verification output stays the real ones and the lag does not grow; before it, 300 junk rows added about 45 s); `SPREAD_IPS=0` sends every virtual user from one address so the limits answer 429 (a check that the
limiter works in the environment).

Run steps separately when needed: `node tools/loadtest/prepare.mjs catalog --businesses 50`, then
`node tools/loadtest/run.mjs search --reuse`, then `node tools/loadtest/verify.mjs onsale`. Verifying works alone too
(`SINCE=<iso time>` limits the notification and ledger checks to what came after).

## Parameters

Defaults are small (20 virtual users, 30 s). Any of these can be given to `run.mjs` (`--vus`, `--duration` and the sizes) or,
for k6 behaviour, as environment variables (they are passed through).

| Option / variable          | Meaning                                                                            | `local` default                          | `staging` profile (`--profile staging`)                                      |
| -------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| `--vus`, `--duration`      | virtual users and length (`pilot`: browsing users; the others are fractions of it) | 20 and 30 s (`checkin` 16, `pilot` 40 s) | search/availability/pilot 500 and 5 m; onsale 300; webhooks 200; checkin 100 |
| `--businesses`, `--events` | businesses listed on the marketplace and events (search, availability)             | 20 and 3                                 | 300 and 40                                                                   |
| `--capacity`, `--buyers`   | tickets of the on-sale and people hitting it                                       | 60 and 150                               | 2000 and 5000                                                                |
| `--orders`                 | paid orders waiting for the webhook storm                                          | 60                                       | 1500                                                                         |
| `--tickets`, `--devices`   | tickets issued for the door and paired devices                                     | 300 and 8                                | 5000 and 30                                                                  |
| `--concurrency`            | how many sign-ins and orders the set-up runs at once                               | 8                                        | 16                                                                           |
| `ATTEMPTS`                 | attempts per buyer (a refresh storm after "sold out")                              | 1                                        | 1 (try 3 for a refresh storm)                                                |
| `PAY_RATE`                 | share of paid-on-sale buyers who pay                                               | 0.7                                      | 0.7                                                                          |
| `BATCH`                    | most scans in a device's upload                                                    | 40                                       | 40                                                                           |
| `JUNK_NOTIFICATIONS`       | different junk notifications sent before the storm                                 | 0                                        | 0 (run once with 1000 to measure F1)                                         |
| `SPREAD_IPS`               | `0` = one address for everybody                                                    | spread                                   | spread                                                                       |
| `WARMUP`                   | free orders placed before the on-sale to warm the API up (at most 40)              | 8                                        | 30                                                                           |

### Where the staging numbers come from (assumptions, to confirm with the owner)

Doc 03 §6 gives latency targets and, for the on-sale, "10,000 concurrent queue members, 300 checkouts/s sustained". Neither
doc 03 nor doc 07 states pilot volumes, so these are **assumptions**:

- The pilot (Addis Ababa, a few dozen partner businesses and a handful of events a month) peaks at about **50 people
  browsing at once**; the staging run uses **500, ten times that**, so there is headroom to see where it bends.
- One large event: **2,000 tickets** on sale to **5,000 buyers** (2.5 times oversubscribed), hit at the same moment. 300 virtual
  users reach roughly the "300 checkouts/s" of doc 03 when an order takes under a second; the **10,000-member queue is not
  covered**: the API has no queue (waiting room) yet, only the rate limits.
- Payment confirmation: **1,500 paid orders** confirmed within a few minutes (doc 03: confirmed < 5 s after the webhook).
- The door: **30 devices** at the gates of a 2,000-5,000 person event, each uploading 20-40 offline scans at a time.

Scale up to the full doc 03 target (`--buyers 10000`, `--vus 600`) only after the staging run above is clean.

## Rate limits and how a test deployment relaxes them

The API limits requests per client address and per person with fixed windows in Redis (`RateLimiter`, keys
`ratelimit:<key>:<window>`), keyed on `request.getRemoteAddr()`. `server.forward-headers-strategy=framework` makes that
the left-most `X-Forwarded-For` address. Production defaults are **not changed by this kit**.

**Configurable** (Spring properties; pass as `--beavent...=...` arguments or `SPRING_APPLICATION_JSON` on a test
deployment; as environment variables the dashes are dropped, e.g. `BEAVENT_AUTH_OTP_PERIPPERHOUR`):

| Property                                                    | Production default | Limits                                                             |
| ----------------------------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `beavent.auth.otp.per-ip-per-hour`                          | 30                 | sign-in code requests per address (local profile: 100000)          |
| `beavent.auth.otp.per-phone-per-hour`, `...resend-after`    | 5, 30 s            | per phone (the kit uses new numbers, so these never bind)          |
| `beavent.auth.otp.per-ip-per-day`, `...total-per-day`       | 100, 5000          | daily code ceilings per address and in all (local profile: lifted) |
| `beavent.booking.holds-per-ip-per-hour`                     | 30                 | slot holds per address (local profile: 100000)                     |
| `beavent.events.guest-orders-per-ip-per-hour`               | 20                 | guest orders per address (the kit uses signed-in buyers)           |
| `beavent.events.guest-pending-per-phone`                    | 3                  | unpaid guest orders per phone                                      |
| `beavent.events.device-pair-attempts-per-ip-per-10-minutes` | 20                 | door device pairing per address                                    |
| `beavent.auth.access-token-ttl`                             | 10 m               | not a limit, but buyers are signed in once: use `2h`               |
| `beavent.payments.hooks.per-address-per-minute`             | 12000              | provider notifications per address (the stub notifies from one)    |
| `beavent.payments.hooks.global-per-minute`                  | 30000              | provider notifications overall (answers 429 above it)              |
| `beavent.payments.hooks.max-waiting`                        | 10000              | stored notifications waiting; above it new ones get 503            |

**Not configurable** (constants in the controllers): search and map pins 120 per minute, suggestions 300, availability
120, venue page 240, event page 240, event quote 120, order key lookups 120, ticket serial lookups 30, door person search
60, **place order 30 per hour per person**, claim 10 per hour. They are per address (or per person), so the kit makes each
virtual user look like its own address with `X-Forwarded-For: 10.x.y.z`. That works where the load generator reaches the
API (or an internal load balancer) directly and the API trusts the header. Through a public edge that overwrites
`X-Forwarded-For` all users share the load generator's address: then either run several load generators, allow-list the
generator at the edge, or ask for the limits to be configurable (finding F3 and recommendation in the report). Between
runs on a shared Redis, `redis-cli -n <db> --scan --pattern 'ratelimit:*'` shows the counters; flushing the load-test
database resets them.

To check that the limiter itself works in an environment: `SPREAD_IPS=0 node tools/loadtest/run.mjs search --reuse` must
show 429s (and still no 5xx) after 120 searches in a minute.

## Reading the results

- k6 prints one summary per run (percentiles, counters). `.results/<scenario>.k6.json` has all of it,
  `.results/<scenario>.result.json` the verdict, the machine and the invariants.
- **Client time vs server time.** k6's durations include the load generator and the network. With `METRICS_TOKEN` the
  report adds what the API measured itself (`http_server_requests`, a histogram: "p95 under N ms" is the smallest bucket
  that holds 95 %). Doc 03's "server time" is the second.
- **Warm-up.** The first seconds on a freshly started JVM are slow. The on-sale warms up with free orders for an unrelated
  ticket type; for the others, run once briefly and then run for real.
- The machine matters more than anything: record load average, cores and what else was running (`result.json` does).
- Not covered yet: the 10,000-member queue, real provider sandboxes, SMS/push delivery under load, SSE fan-out (calendar
  and door counters), the box office and ticket transfers.

## Clean up

- Local: stop the API and the stub, then
  `docker exec beavent-postgres-1 psql -U beavent -d postgres -c "DROP DATABASE beavent_loadtest"` and
  `docker exec beavent-rabbitmq-1 rabbitmqctl delete_vhost loadtest`; `node tools/loadtest/teardown.mjs` removes `.data/` and
  `.results/`. `node tools/loadtest/teardown.mjs --list` first lists the tagged organizations.
- Staging: restore the database snapshot taken before the run (preferred), or leave the tagged data (`LT-...`) in place;
  expect each run to add organizations, events and tickets.

## Files

```
run.mjs          one scenario end to end: prepare, k6 in Docker, verify, verdict
prepare.mjs      creates data through the API (catalog, onsale, webhooks, checkin, pilot) into .data/
verify.mjs       invariants from the database, the stub provider and the API's metrics
teardown.mjs     removes local files, lists what was created
profiles.mjs     local and staging sizes per scenario
lib/             env + safety guard, API helpers (sign-in with codes from the log), psql wrapper, seeding, metrics
k6/              common.js and one script per scenario (search, availability, onsale, webhook-storm, checkin-sync, pilot-day)
```

This is not part of `npm test` or the CI workflow; run it by hand or from a staging job.
