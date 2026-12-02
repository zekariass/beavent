# Load-test report: first local run of the harness (plan 9.1)

Run on 2 Dec 2026 by lane F, branch `chore/load-tests`, with the kit in [`tools/loadtest/`](../../tools/loadtest/README.md).

> **These are not capacity numbers.** The run proves the harness works end to end and that the invariants hold under
> concurrent load. The latencies were measured on a shared development laptop whose load average was **25 to 80 on 8
> cores** the whole time (other work, Docker VMs and builds), with a database image running under emulation. Most latency
> thresholds were missed **because of that**, and only a run on staging hardware says whether the doc 03 §6 targets are
> met. Do not quote any millisecond figure below as the platform's performance.

## 1. What was run

| Item        | Value                                                                                                                                                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Machine     | Apple M1, 8 cores, 16 GB, macOS (Darwin 25.5). Docker Desktop VM with 8 CPUs and 8 GB, shared with the other agents' stacks. The PostGIS image (`postgis/postgis:17-3.5`) is `amd64` and runs **emulated** on this arm64 machine.       |
| Load on it  | Load average 25 to 80 during the runs (recorded in each `result.json`; per scenario below). The API, PostgreSQL, Redis, RabbitMQ, the stub, k6 and everything else shared the same cores.                                                |
| API         | `main` at `9596375` built with `bootJar`, one instance, `-Xmx1g`, profile `local`, own port (8280), own database (`beavent_loadtest`), Redis database 7, RabbitMQ virtual host `loadtest`, access tokens 2 h. (The jar does not contain the F2 fix; see section 5.) |
| Provider    | The ArifPay stub (`tools/arifpay-stub`) on its own port. No real provider, no real money.                                                                                                                                              |
| k6          | `grafana/k6:1.4.2` through Docker.                                                                                                                                                                                                     |
| Defaults    | The `local` profile: 20 virtual users, 30 s (`checkin` 16 users, `pilot` 20 users for 40 s plus the on-sale and the storm), 20 businesses and 3 events, on-sale of 60 tickets for 150 buyers, 60 paid orders for the storm, 300 tickets and 8 devices at the door. |
| Commands    | `node tools/loadtest/run.mjs <scenario>` for `search`, `availability`, `onsale`, `onsale-paid`, `webhooks`, `checkin`, `pilot`; `JUNK_NOTIFICATIONS=300 node tools/loadtest/run.mjs webhooks`; and `--vus 1` runs as an uncontended baseline. |

## 2. Invariants: all held in every run

Checked in the database (and against the stub provider) after each scenario, by `verify.mjs`:

| Scenario              | What the run did                                                                                                                                                                   | Result                                                                                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onsale` (free)       | 150 buyers, 60 tickets, 20 at once: 29 orders placed, 121 refused as `SOLD_OUT`, 0 rate limited, 0 server errors                                                                    | **Exactly 60 valid tickets** (capacity 60); `sold` counter = tickets; `reserved` = 0; no duplicate unit, credential or serial; every confirmed order has exactly its tickets; every order the buyers were told about exists and no other; ledger balanced                       |
| `onsale-paid` (stub)  | The same with a paid event, 70 % of buyers paying on the stub: 23 orders placed, 127 `SOLD_OUT`                                                                                     | 48 valid tickets + 12 reserved by 6 unpaid orders = 60 (capacity); `reserved` counter = what the unpaid orders hold; payments captured = order totals; no order paid twice; every session the stub says was paid is a confirmed order                                           |
| `webhooks` (60 orders) | 132 POSTs by the script (and 60 by the stub): exact duplicates, an out-of-order "pending", an early hint, a forged `SUCCESS` for 12 declined payments, junk, unknown sessions, 6 payments with no notification | Exact duplicates stored once (138 rows); none FAILED or DEAD; **ours agree with the provider's, session by session** (60 sessions, 48 paid; the forged `SUCCESS` never confirmed an order); no payment recorded twice; polling confirmed the payments with no notification |
| `checkin`             | 8 devices, 300 tickets, 3,400 scans from 16 users: batches of offline scans every device believed were first entries, 25 % of batches resent, single online scans                  | **One row per scan sent** (3,400 for 3,400, however often a batch was resent); **300 tickets admitted exactly once**; 2,474 `CONFLICT`, 2,463 of them double admissions each recorded for the organizer (0 unflagged); a replay always returned the first answers (0 mismatches) |
| `pilot`               | All of it at once for 92 s                                                                                                                                                          | Every invariant above held at the same time; 0 server errors anywhere                                                                                                                                                                                                         |

`server_errors` (any 5xx or connection failure) was **0 in every run**; every refusal was a clean `SOLD_OUT` (409) or
`RATE_LIMITED` (429).

## 3. Latency: what was measured (and why it is not a verdict)

k6 times include the load generator and Docker networking; "server" is the API's own histogram
(`http_server_requests`, mean per request and the bucket that holds 95 %). Targets are doc 03 §6.

| Scenario (users)             | Request                    | Target p95 | k6 p50 / p95 / p99 (ms)  | Server mean (ms)     | Load avg | Threshold |
| ---------------------------- | -------------------------- | ---------- | ------------------------ | -------------------- | -------- | --------- |
| `search` (20)                | text, category, map, open  | 400        | 21 / 218 / 398           | 48                   | 35       | met       |
|                              | map pins                   | 400        | 8 / 100 / 243            | 22                   |          | met       |
|                              | suggestions (typeahead)    | 400        | 40 / 455 / 692           | 110                  |          | missed    |
| `search` (1)                 | search / suggestions       | 400        | 28 / 95 / 247; 119 / 138 | 41                   | 41       | met       |
| `availability` (20)          | one day / seven days       | 300        | 171 / 919; 167 / 839     | 281                  | 37       | missed    |
| `availability` (1)           | one day / seven days       | 300        | 64 / 305; 155 / 336      | 106                  | 38       | borderline |
| `onsale` free (20)           | quote                      | 250        | 31 / 745 / 1,165         | 139                  | 31       | missed    |
|                              | place order (reserve)      | 250        | 390 / 2,466 / 2,519      | 873                  |          | missed    |
| `onsale` free (1)            | quote / place order        | 250        | 86 / 372; 311 / 666      | 103; 300             | 40       | missed    |
| `onsale-paid` (20)           | quote / place order        | 250        | 55 / 226; 176 / 610      | 72; 196              | 30       | place missed |
| `webhooks` (20)              | receipt of a notification  | 250 (assumed) | 7 / 43 / 58           | n/a                  | 29       | met       |
|                              | confirmed after the notification | 5,000 | 2,658 / 5,395 / 6,063    | n/a                  |          | missed (just) |
|                              | confirmed with no notification (polling) | none | 3,202 / 5,691 / 5,750 |                    |          |           |
| `webhooks` + 300 junk (20)   | confirmed after the notification | 5,000 | 4,977 / 22,439 / 23,652  | n/a                  | 57       | missed    |
| `checkin` (16)               | online scan                | 150        | 915 / 3,332 / 5,107      | 2,697 (per request)  | 44 to 79 | missed    |
| `checkin` (16)               | batch of 20-40 offline scans | 1,500 (assumed) | 3,028 / 7,234 / 7,726 |                  |          | missed    |
| `checkin` (1)                | online scan / batch        | 150 / 1,500 | 48 / 211 / 362; 592 / 1,280 / 1,762 | 397         | 37       | online missed (p95), batch met |
| `pilot` (20 + groups)        | every threshold            | as above   | search p95 911, availability 1,803, quote 2,939, scan 962, webhook 633, sync batch 7,852, confirmation 18,474 | | 70 to 76 | all missed |

Reading it: with **one user** the search, availability and scan paths are at or near their targets even on this loaded
machine; with 20 users on a machine at load 30 to 80 everything slows by the same factor the machine is oversubscribed
(one earlier run of `availability` at load 25 gave p95 262 ms and `search` p95 69 ms). The slow-statement log of the
database (`log_min_duration_statement` 40 to 150 ms) showed **no application statement above 40 ms** during the on-sale and
door runs, so the time was spent waiting for CPU in the JVM and the emulated database, not in a slow query. The
free-ticket order (about 300 ms with one user) is the heaviest request measured: it prices, takes the stock, issues the
tickets with their credentials and writes the outbox in one transaction.

## 4. Findings

| #      | Finding                                                                                                                                                                                                              | Severity | Status                          |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------- |
| **F1** | Payment notifications are processed at most **20 per 2-second tick (about 10 a second)**, each with its own provider lookup; a backlog delays every payment confirmation behind it                                       | High     | Open, for the owner             |
| **F2** | A buyer's first two simultaneous orders for one organizer raced to create their client record; one answered **409** "conflicts with existing data"                                                                       | Medium   | **Fixed** (commit `18b1acc`, test) |
| **F3** | Per-address rate limits key on the **left-most `X-Forwarded-For`**, which a client can choose: behind any proxy that appends to the header every limit can be bypassed                                                   | High     | Partly fixed (size cap); rate limit open |
| **F4** | `POST /v1/hooks/arifpay` is unauthenticated, has **no rate limit** (a body-size cap of 128 KB was added by the security review, SEC-04, after this run), and stores every distinct body                                                                                                  | Medium   | Open, for the owner (security)  |
| F5     | Event suggestions cost two searches and a category scan per keystroke                                                                                                                                                    | Low      | Open, measure on staging        |
| F6     | Not findings: no 5xx, no oversell, no lost or duplicate payment in any run                                                                                                                                                | n/a      |                                 |

**F1: the notification worker caps payment confirmation.** `PaymentWorker.run` reads 20 stored notifications, looks each
payment up at the provider one after the other, then waits 2 s (`fixedDelay`). The runbook says so too ("at most about 10
a second"). Evidence: 60 paid orders produced 138 stored notifications (exact duplicates cost nothing, but a
different hint for the same payment, such as "pending" before "success", is a new row and a new lookup); they were
processed with **median 7.2 s, p95 10.0 s, max 10.1 s** receive-to-processed lag, and confirmation after the
notification had p95 5.4 s against the 5 s target, on this machine. With 300 junk notifications (F4) queued first, the lag was
**median 44.8 s, p95 62.0 s** and the confirmation p95 22.4 s: the polling path (5, 10, 15 s) is what kept payments
moving, as designed. At doc 03's 300 checkouts a second this cap is the first thing that breaks. A real provider lookup
takes longer than the stub's, so the real ceiling is lower. Suggested for the owner, in order of size: (a) drain the backlog
inside one tick while batches are full (a time budget of about 1 s), (b) skip the lookup when the attempt is already final
and ignore hints for it, (c) a small lookup concurrency, (d) dedupe by provider reference instead of the body's hash.
(a) is five lines but changes how fast the API calls the provider, whose rate limits are unknown (D1/D2); not changed here.

**F2: fixed.** Reproduced by the load test's own set-up (`customers_user_uniq` violated, 409) and by a new test
(`EventCheckoutTests.aBuyersFirstTwoSimultaneousOrdersAreBothPlaced`, six new buyers each placing two orders at once, failed
before the fix). The client-record lookup in `CheckoutService.customer` now takes a transaction-scoped advisory lock per
organization and person (the pattern `RecoveryService` already uses), so the second order waits and finds the first's
record. Retrying always worked, so the impact was a refused first order, not lost money. The booking flow may have the same
shape; not checked.

**F3: the rate limits can be bypassed.** `RedisRateLimiter` is keyed on `request.getRemoteAddr()`, and
`server.forward-headers-strategy=framework` makes that the **left-most** `X-Forwarded-For` value. Measured locally: 130
searches with a different header value each were all answered (limit 120 a minute), 130 with the same value gave 10 `429`s;
with `X-Forwarded-For: 198.51.100.50, <anything>` the key was `198.51.100.50`. A proxy that appends (nginx
`$proxy_add_x_forwarded_for`, most load balancers) keeps a client-chosen value on the left, so sign-in code limits per address,
the guest-order limit, the event quote limit and the rest do not bind against someone who sets the header. The kit relies on
the same behaviour to look like many users from one generator (README, "Rate limits"). Fix is configuration plus a small
change: trust only the proxies in front (`server.forward-headers-strategy=native` with `server.tomcat.remoteip.*` internal
proxies, which takes the right-most untrusted address), and test it behind the real edge. Not changed: deployment policy
and the security-review lane's ground.

**F4: the notification endpoint accepts anything.** In 50 requests with different junk JSON bodies every one answered 200
and stored a row (status `IGNORED`); a 3 MB body was accepted and stored. There is no size cap, no rate limit and no check
that the body looks like a provider notification before it is persisted. With F1 this lets anyone delay real confirmations
(300 junk bodies, 45 s of lag). Suggested: a small body cap (for example 16 KB, `413`), an address-based limit, store
only bodies that name a session or nonce in the provider's format, and delete `IGNORED` rows after a retention period.

**F5: suggestions.** `ListingSearch.suggest` reads all categories and runs two full searches (places and events) for every
request; the endpoint allows 300 a minute per address. At 20 users its p95 was the one search-family threshold missed at
a load average of 35 (455 ms, mean 110 ms server side). Re-measure on staging before changing anything.

Smaller observations: a paid on-sale holds stock for the unpaid orders for the whole payment window (12 of 60 tickets in the
paid run were reserved by 6 abandoned orders), which is the intended behaviour but shows "sold out" to later buyers; the
`SOLD_OUT` answer of the last buyers comes from the `inventory_buckets` check constraint (a clean 409, one INFO log line each),
the pre-check on `left` catches the rest.

## 5. What was not run, and what a real staging run needs

Not run: the 10,000-member queue and 300 checkouts a second of doc 03 (no queue exists in the API; sizes above 150 buyers
were not tried here); real provider sandboxes (D1, D2); SMS and push delivery under load (D4); the live-update channel
(SSE) fan-out; the box office and ticket transfers; a multi-instance API (workers claim rows with `SKIP LOCKED`, so a second
instance is expected to help F1; not measured). The API in these runs did not include the F2 fix (the jar was built first).

For the first staging run (`--profile staging`, sizes in the README):

1. An environment of its own with **the stub payment provider**, the `log` SMS provider and its log readable by the runner
   (`API_LOG`), a database role that bypasses row-level security, and the API's `METRICS_TOKEN`.
2. Relaxed limits in that deployment only (README, "Rate limits"): OTP per address, holds, guest orders, device pairing,
   `access-token-ttl=2h`; the generator must reach the API (or an internal balancer) so `X-Forwarded-For` is honoured, or
   several generators must be used (F3).
3. A database snapshot to restore afterwards (the API cannot delete what the kit creates).
4. Quiet hardware, so numbers can be compared with doc 03 §6; record the instance sizes next to the results.
5. A first pass at the `local` sizes to warm the instances, then the staging sizes; Grafana (`ops/`) open beside it so the
   webhook-lag, outbox and door panels are watched while the scenarios run.
