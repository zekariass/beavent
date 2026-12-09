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
| **F1** | Payment notifications are processed at most **20 per 2-second tick (about 10 a second)**, each with its own provider lookup; a backlog delays every payment confirmation behind it                                       | High     | **Fixed** for the worker (section 6); the confirmation transaction itself is the next limit |
| **F2** | A buyer's first two simultaneous orders for one organizer raced to create their client record; one answered **409** "conflicts with existing data"                                                                       | Medium   | **Fixed** (commit `18b1acc`, test) |
| **F3** | Per-address rate limits key on the **left-most `X-Forwarded-For`**, which a client can choose: behind any proxy that appends to the header every limit can be bypassed                                                   | High     | Partly fixed (size cap); rate limit open |
| **F4** | `POST /v1/hooks/arifpay` is unauthenticated, has **no rate limit** (a body-size cap of 128 KB was added by the security review, SEC-04, after this run), and stores every distinct body                                                                                                  | Medium   | **Fixed** (section 6): unknown payments are not stored, limits and a waiting cap added; the address limit still trusts `X-Forwarded-For` (F3, SEC-07) |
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

## 6. After the fixes for F1 and F4 (3 Dec 2026, branch `perf/payment-worker`)

Same machine, same harness (`node tools/loadtest/run.mjs webhooks --orders 120`: 120 paid orders for one on-sale, 20 virtual users,
exact duplicates, an early hint, a forged success, 12 unknown sessions, 6 payments with no notification). Each pair was run back to
back, each run on a freshly created database with a freshly started API (the old jar and the new jar, `-Xmx1g`, one instance), the
stub provider on its own port. **The host was shared with other work (load average 13 to 73 during these runs), so the absolute
numbers move by a factor of three or more from run to run; read each pair, not the columns.** Two earlier single runs of the old jar
on a quieter host gave a median lag of 8.7 s and a confirmation p95 of 10.9 s (and 50.9 s and 36.5 s with 300 junk notifications),
which is why the "before" column is the same-condition run and not a single best number.

| Condition (pair run back to back)           | Jar    | Lag receive to processed, median / p95 / max | Confirmed after the notification, p50 / p95 (k6) | Notifications stored |
| ------------------------------------------- | ------ | -------------------------------------------- | ------------------------------------------------ | -------------------- |
| Stub answers at once (about 10 ms)          | before | 56.0 s / 81.3 s / 94.8 s                     | 17.4 s / 55.9 s                                  | 276                  |
|                                             | after  | 9.8 s / 26.8 s / 28.8 s                      | 7.4 s / 22.1 s                                   | 189                  |
| Provider lookup takes 300 ms (delay proxy)  | before | 79.5 s / 106.3 s / 110.6 s                   | 23.4 s / 57.2 s                                  | 276                  |
|                                             | after  | 9.0 s / 14.4 s / 15.8 s                      | 7.9 s / 13.1 s                                   | 174                  |
| 300 junk notifications sent first (F4)      | before | 55.3 s / 116.8 s / 123.7 s                   | 20.5 s / 50.3 s                                  | 576 (312 junk)       |
|                                             | after  | 6.3 s / 12.2 s / 14.9 s                      | 5.9 s / 12.6 s                                   | 181 (0 junk)         |

Every invariant held in all six runs (duplicates stored once; none failed or dead; our payments agree with the stub's session by
session, the forged success never confirmed an order; no payment twice; balanced ledger). The 5 s confirmation target was
**still missed** on this host, for the reason below.

**What limited the old worker, by measurement.**

- The provider call itself was cheap at the stub: 471 lookups took 1.1 s in total (2.4 ms each, `beavent_payment_provider_call_seconds`).
  The limit was the pacing: 20 rows, one at a time, then a fixed 2-second wait, so about 10 a second at best (3 to 6 a second measured:
  ticks of 20 rows 3 to 7 s apart on the loaded host), whatever the provider's speed, and with a real provider's 300 ms a tick of 20 took 6 s of lookups
  (79.5 s median lag above, because the pacing also made every junk or duplicate row cost a lookup). Each row was handled in a
  transaction that held a database connection (the system pool has 5) and a row lock while the provider was being called.
- EXPLAIN on a copy of the tables with 400,000 notifications (2,000 waiting) and 300,000 attempts (3,000 open): the claim query
  (`webhook_events_pending_idx`) is an index scan of 3 buffers, 1 ms: no index was missing there. Two other queries of the same path
  were: the polling query listed `CREATED` attempts, which the partial index did not cover, so it scanned the whole attempts table
  every tick (**220 ms** at 300,000 attempts), and finding an attempt by the provider's session id alone scanned it too
  (**215 ms**; the unique key starts with the account). Both have indexes now (`V9_01`).
- Once the pacing was gone a second limit showed: the confirmation of a paid ticket order is one database transaction (inventory,
  tickets, ledger, outbox) that took 300 ms to 1 s here, and all 96 confirmations of this run are for **one ticket type**, so they
  queue on that inventory row (`pg_stat_activity` showed the other transactions waiting on `Lock: transactionid` inside
  `INSERT INTO events.inventory_movements`, and the apply times climbed in a staircase: 309, 498, 675, 1,065, 1,558, 2,093 ms
  for six lookups started together). Running four lookups at once therefore overlaps the provider's time but cannot overlap those
  confirmations. That transaction belongs to the events module's fulfilment, not to the worker; shortening what it does while the
  inventory row is locked is the next step if a single on-sale must confirm faster than one payment per 0.3 s on staging hardware.

**What changed (F1).** `PaymentWorker` claims a batch of 50 notifications in one statement (`FOR UPDATE SKIP LOCKED`, a lease in
`locked_until`), no transaction or connection is held while the provider is asked, notifications are grouped by payment and each
payment is looked up once (not at all when it is already paid), four lookups run at a time on the worker's own threads, rounds repeat
while a batch is full, a stored notification wakes the worker at once (a heartbeat every second finds the rest, including those
stored by other instances), failed lookups wait 2 s doubling to 5 min before the next try, and open payments are polled by a loop of
their own with the same claim. The lookup uses our stored session id, never an id taken from the notification (before, a notification
that carried a real nonce and another payment's session id could mark the payment `UNKNOWN`). The system connection pool grew from
5 to 8. Not changed: `PaymentProcessor.apply` (the transition function), what a notification may confirm (nothing by itself).

**What changed (F4).** An unsigned notification is stored only if it names one of our attempts (its `nonce` is an attempt id, or
its session id is on an attempt); anything else is answered `200 {"received": true}` and not stored (counted as `UNKNOWN_PAYMENT`),
so 300 junk bodies cost no rows and no lookups. One hint waits per payment (`DUPLICATE` for a second while the first is unclaimed).
Requests are limited per address (12,000 a minute) and overall (30,000 a minute): `429`; more than 10,000 notifications waiting:
`503`; both with `Retry-After: 30` (properties `beavent.payments.hooks.*`). Chapa's signature check and the ArifPay
"hint only" rule are unchanged. **What this does not stop:** someone who knows a real payment's id (the payer, or anyone the payer
shows it to) can still make the worker look that payment up once; a sender who keeps under the limits; the global limit can be used
to push real notifications out (then polling, which does not depend on notifications, confirms the payments within seconds, so this
is a delay, not a loss); the address limit keys on the left-most `X-Forwarded-For` like every other limit (F3, SEC-07, until the edge
overwrites it), so only the global limit and the waiting cap hold against someone who sets that header.

**Before and after on the same code path, in numbers.** 1 lookup for 5 notifications of a payment (tests); notifications stored for
the same run 276 → 174 to 189 (a second hint for a payment that already has one waiting is not stored); junk 312 stored → 0.


## 7. Confirmations of one on-sale overlap (L10, 8 Dec 2026, branch `perf/payment-confirmation-redesign`)

**Where the 0.3 to 1 s went, by measurement.** `pg_stat_activity` was sampled every 100 ms during `onsale-paid` (`--capacity 400
--buyers 150 --vus 30`, 30 s, the API on its own database and ports). In the transactions that confirmed a payment, 20 % of the
samples were waits for the stock row's lock (`Lock: transactionid` in `INSERT INTO events.inventory_movements`); the update of the
row itself was 5 of 89 samples. The rest was spread over about 45 statements, mostly `idle in transaction`: the API's round trip
between one statement and the next on a loaded host. So a confirmation is slow because it is many statements, and the stock rows
of the date (its total, the ticket type, its pools) were locked by the **first** write (the `CONFIRM` movement) and held through
all the others: the tickets (a serial lookup, an insert and an announcement per ticket), the order, the ledger (two statements per
line), the payout release and the commit. Two more shared rows sit on the same path: the event's door-manifest counter
(`events.manifest_counters`, locked from the first ticket to the commit, by design: numbers of one event must commit in order) and
the ledger balances (`ledger.balances`: the provider's clearing account, the platform's fee revenue and tax payable are shared by
**every** payment on the platform; the organizer's pending balance by every payment of the organizer).

**What changed.** The work is reordered so the shared rows are the last ones a confirmation locks, and the order of locks is the
same on every path: stock, then ledger balances, then the manifest counter at commit.

- The tickets are issued and the order announced first (`EventFulfilment.onPaid`); the reservation is converted to a sale in
  `takeStock` (a new default method of `PaymentFulfilment`), which the payment calls after its lookups and right before its
  ledger postings (`Captures.confirmed`).
- The door-manifest number is given at commit by a deferred trigger (`V9_07`); until then the row carries a negative stand-in
  that no reader matches. The counter row is still locked from the moment the number is taken until the commit ends, so the
  V7_03 rule (numbers of one event commit in order) holds; a deferred trigger runs after every statement of its transaction, so
  the counter is now the last lock any transaction takes and cannot close a wait cycle.
- The payout release is scheduled before the postings; a posting resolves its accounts in two statements and writes all its
  entries in one; the inventory movements of an order are written in one statement (same row order, so the bucket order that
  prevents deadlocks still holds).

Nothing became eventually consistent: `sold`, `reserved` and `held` change in the same transaction as before, and the
conversion never changes what is available (reserved goes down by what sold goes up).

| Rows held, in round trips to the database (a 2-ticket paid order, fees on) | Before | After           |
| -------------------------------------------------------------------------- | ------ | --------------- |
| The date's stock rows (shared by the on-sale)                              | ~40    | ~10             |
| The event's manifest counter (shared by the event)                         | ~36    | the commit only |
| The ledger's platform-wide balance rows (shared by every payment)          | ~19    | ~6              |

**Measured with the harness (same settings, same host, back to back).** `onsale-paid` places about 40 orders and pays 70 % of them
spread over 30 s, so it never piles up confirmations of the on-sale at the same moment; the two runs are equal within the noise of
the host, and they are reported because they are what was run, not as evidence for the change. The "after" run used the first
step of this change (tickets before the conversion, manifest number at commit, batched ledger entries); `takeStock` came after it.
Every invariant held in both.

| Run (load average during it)  | Payments confirmed | Notification received → processed, p50 / p95 / max | Confirmation transactions: samples waiting for a lock | Place order, mean (server) |
| ----------------------------- | ------------------ | -------------------------------------------------- | ----------------------------------------------------- | -------------------------- |
| Before (12.3 → 11.4)          | 27                 | 0.76 / 1.73 / 1.91 s                               | 21 of 105 (20 %)                                      | 3.5 s                      |
| After, first step (17.7 → 20.4) | 29               | 0.50 / 1.79 / 1.96 s                               | 16 of 118 (14 %)                                      | 3.7 s                      |

What shows that confirmations of one on-sale now overlap is the test `ConcurrentConfirmationTests`: eight payments of one on-sale
confirmed at the same moment (each asked twice at once), and a late payment for a reservation that ran out arriving among them,
with exact tickets, counters equal to the movements, manifest numbers 1..n without a gap, one capture per payment, balanced
postings and balances equal to their entries, and a repeat that changes nothing. **The 5 s target is still to be measured** with
`webhooks` (120 paid orders of one on-sale) on staging hardware.

**Options weighed and not taken.**

- *Convert reservations in batches (a sweep or one set-based statement), so the confirmation does not touch the stock rows.*
  The organizer screens, the add-on stock, class places and the harness's own invariant (`sold` = valid tickets) read `sold` and
  `reserved` separately, so they would lag; a box-office return of a confirmed line before the sweep would push `sold` below
  zero; it needs a queue table and every reader to add what is pending. Once the stock rows are held for about ten statements,
  the platform-wide ledger rows are the limit anyway, so the batch would buy little for that cost.
- *Apply the `CONFIRM` movement to the counters in a deferred trigger at commit.* The ledger balances are locked earlier in the
  same transaction, while a late payment (whose `SELL` must check the capacity at once) locks the stock
  first: two payments of one on-sale could then wait for each other (a deadlock that the database breaks by failing one).
- *Apply ledger entries to the balances at commit.* Several paths read a balance inside the transaction that has just posted
  (recoveries, payouts); they would read a stale balance.
- *Change the per-order lock order.* Not needed: the per-payment rows (attempt, intent, order) are locked first, as before.

**Not changed, and the next limits.** (1) The ledger's platform-wide balance rows: every confirmation on the platform holds them
for its last few statements and its commit, so payments everywhere confirm at most one per that time (fine for the pilot; if it
binds, the options are balance rows split into shards, or balances applied at commit with the in-transaction readers made to
flush first). (2) **New finding:** for an organizer whose first event has not taken place yet, placing a paid order takes a
per-organizer advisory lock for the pre-event sales cap (`PreEventCap`, docs/04 §3) and keeps it to the commit of the checkout,
so that organizer's orders are placed one at a time: 37 % of the checkout samples above were waits for it and "place order"
averaged 3.5 s. It does not apply to an organizer who has held an event; the same remedy (take the lock as late as possible)
would apply. Fixed in section 8.


## 8. A new organizer's orders are placed concurrently (L11, 8 Dec 2026, branch `perf/pre-event-cap-lock`)

**Where the 3.5 s went.** Two things made one organizer's orders queue, and the cap lock hid the second.

1. The pre-event sales cap (`PreEventCap`, docs/04 §3) took its per-organizer advisory lock **before** the pricing and kept it to
   the commit: about 30 statements of the checkout (order, lines, fees, forms, stock, payment plan, announcement) ran one organizer
   at a time. `pg_stat_activity` sampled every 0.2 s during `onsale-paid` (`--capacity 400 --buyers 150 --vus 30`): **39 of 145
   active samples (27 %) were waits for that advisory lock**.
2. Behind it, the legal entity's order counter row (`commerce.document_sequences`, numbers are gapless, so the row is locked from
   `next_document_number` to the commit) was taken as the order's first write. It serialises every organizer's orders, cap or not,
   from the number to the commit. Removing only the cap lock would have moved the queue to this row.

The exposure sum itself is not the cost (one statement; the plan 6.4 definition: orders waiting for payment or confirmed, not box
office, for dates still to come, after refunds). It grows with the organizer's orders, which is why it must not run early under a
lock.

**What changed (no migration; what counts toward the cap is exactly as before).**

- `PreEventCap.check` is the unlocked first look (price check, and the start of the checkout, so that once the cap is reached a
  buyer costs nothing). `PreEventCap.settle` is the guarantee: called as one of the **last** statements of the order's transaction,
  after the order and its reservation are written, it takes the per-organizer advisory lock, sums the organizer's exposure (this
  order included, it is in the same transaction) and refuses with `PRE_EVENT_SALES_CAP` when that is over the cap; the
  transaction rolls back (stock, order, number). Settlers go one at a time and each sees what the ones before it committed, so a
  burst admits at most what fits (`floor(cap / price)` for equal orders) and the rest get `PRE_EVENT_SALES_CAP`. The lock is held
  for one statement plus the commit and it is a leaf of the lock order (nothing is waited for while holding it), so it cannot join
  a deadlock; different organizers never meet.
- The checkout writes the order under a provisional number (`~<order id>`, never visible: it is replaced in the same transaction)
  and takes the order counter (`Orders.assignNumber`) just before the stock, after the forms, access codes, payment plan and
  announcement. The lock order is unchanged where it matters (counter, then stock rows in bucket order). An order that uses a
  promotion is numbered at once, because the promotion's row is locked to the commit too and the two must be taken in the same
  order as in box office (counter, then promotion). Box office and bookings are untouched.
- Idempotent retries are unchanged (they are answered before the order is placed); a refused order leaves nothing behind (numbers
  stay gapless, tested).

**Measured** (the same `onsale-paid` settings, a new organizer each time, API on its own database; the host was loaded by other
work, load average 34 to 67 before and 22 to 48 after, so wall-clock numbers are **not** comparable):

| Run                          | Samples waiting for a lock (of active or idle-in-transaction) | Of them, the cap's advisory lock | Place order p50 / p95 (client) | Quote p50 / p95 (not touched by the change) |
| ---------------------------- | ------------------------------------------------------------- | -------------------------------- | ------------------------------ | ------------------------------------------- |
| Before                       | 40 of 145 (28 %)                                              | 39                               | 5.2 s / 10.6 s                 | 0.6 s / 4.3 s                               |
| After                        | 9 of 162 (6 %)                                                | 0                                | 7.6 s / 12.9 s                 | 2.8 s / 5.6 s                               |

The lock waits fell by four fifths and the cap lock is no longer waited for at all; the remaining waits are the counter row (held
for about 6 statements instead of about 30) and, for the very first orders of a new organizer, the insert of its counter row.
The wall-clock numbers did not improve in this run: the quote, which the change does not touch, was four times slower in the
second run, so the host, not the code, set them (relative to the quote, place order went from 8.4 times to 2.7 times at the median
and stayed at about 2.3 to 2.5 times at p95). One request in the second run failed with a Redis timeout in the rate limiter of
the quote (host overload), which is why that run's harness check on server errors reads FAIL; every data invariant held in both
runs. **The 3.5 s is to be re-measured on quieter hardware**; the test `PreEventCapTests` shows the guarantee, not the speed.

**Options weighed.**

- *An incremental per-organizer exposure counter* (`UPDATE ... SET exposure = exposure + ? WHERE exposure + ? <= cap`). Not taken:
  the definition depends on time (an order stops counting when its date ends, with no event to hook), on refunds of single lines,
  on cancel, expiry, expiry sweeps, bulk cancel, reschedules and box-office returns, so every missed place leaks cap
  permanently, and a nightly repair would be needed anyway. The sum is always right by construction.
- *An index for the sum* (`commerce.orders (org_id) WHERE status IN ('PENDING_PAYMENT','CONFIRMED')`). Not added: the sum now runs
  for one statement under a lock that nothing else waits behind; revisit if one organizer has tens of thousands of orders before
  their first event (expired orders accumulate).
- *Taking only the cap lock late* (leaving the number first). The measured queue just moves to the counter row.
- *Reserving the stock before the number.* Would invert the counter-then-stock order that box office uses: a deadlock.

**Left.** The counter row is still taken per legal entity from just before the stock to the commit, so one organizer's orders
overlap everywhere except in their last statements; if that binds, a deferred number at commit (as for the manifest, V9_07) would
remove it. The per-promotion row (orders with a promotion code) is unchanged.
