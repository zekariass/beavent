# Writing deterministic backend tests

The backend integration tests share one Spring context, one PostGIS database, one Redis and background workers for the
whole run, in whatever order JUnit picks. A test that is right only on a quiet machine, at a lucky time of day or in a
lucky order fails in CI at random and costs everybody a re-run. Every flaky failure so far had one of the causes below.

## Rules

1. **No dependence on the time of day.** Build dates from a fixed local time, not "now plus N" (which keeps the time of
   day of the machine): `TestTimes.addisMorning(days)` is 10:00 in Addis Ababa, `TestTimes.addis(days, hour)` another
   hour. An event that runs past local midnight counts as two days; a window like quiet hours or opening hours depends on
   the hour. Where the code under test reads the clock, read the same clock in the test (the database's `now()` for what
   the database decides).
   A fixed calendar date in a test ("2026-12-24") is fine while the code only does arithmetic on it; it is a time bomb when
   the code compares it with the real clock (a window that is open "now", a date that must be in the future).
2. **One clock for one decision.** If production code compares against the database's `now()` (access checks, `valid_during`
   ranges), anything a test or the code stores as "now" must come from the database too. A JVM clock can be a few
   milliseconds ahead of the container's (seen: a 403 right after a staff assignment).
3. **Assert the state, not how many rows your own call touched.** Background workers (booking sweeps every 500 ms, the
   payment worker every 300 ms, the message dispatcher every 300 ms, transfer, checkout, ticket and publish sweeps every 30
   to 60 s) may do the work first, and a sweep counts every due row in the database, including other tests' rows. Call
   the method to trigger the work, then assert the order is `EXPIRED`, the card `ACTIVE`, the message sent. Never
   `assertThat(sweep()).isEqualTo(1)` or `isZero()`.
4. **Poll bounded for background work**, never a bare `Thread.sleep` followed by an assertion (`waitFor(what, condition)`;
   60 seconds is the limit used in the suite). A sleep is acceptable only to give something that must *not* happen a
   chance to happen (then it can only pass falsely, never fail falsely).
5. **Read lists to the end.** Admin and staff queues are paged, oldest first, in a database that holds the rows of every
   earlier test: `allItems(path, token)` in `ApiTestSupport` follows `page.nextCursor`. Searches filter on a unique marker
   (`marker()` in the discovery tests). Never `get("items").get(0)` on a list that is not yours alone.
6. **Unique values per test.** Client addresses from `TestAddresses.next()` (per-address, per-minute and per-hour limits
   are counted in Redis for the whole run), phone numbers from `newPhone()` / `TestPhones.next()`, names and slugs with
   a random suffix. Never a random pick out of a small range: 249 addresses and 100 million phones both collided.
7. **Clean up shared tables in `finally`.** A row in a market-wide or global table (fee rules, public holidays, provider
   accounts and capabilities, feature flags, settings) is seen by every later test. Prefer rows scoped to the test's own
   organization; if it must be global, retire or delete it in `finally`.
8. **No global counts.** No `count(*)` of a whole table, no hard-coded number of migrations or tables (a floor at most,
   see `BackendApplicationTests`). Count the rows of your own organization or event.
9. **Races have more than one honest answer.** Two concurrent requests for the last seat get one 201 and one 409 whose
   code may be `SLOT_TAKEN` or the database's `CONCURRENT_UPDATE`: assert one winner, one refusal and the state.
10. **Performance budgets are relative.** Compare the fastest of several warm runs, and scale the budget with a baseline
    measured on the same machine in the same test (see `AvailabilityApiTests`), or move the strict budget to the load-test
    kit (`docs/ops/load-test-report.md`) and keep a loose sanity bound. A median against a fixed number fails on a loaded
    machine.
11. **Truncate instants to microseconds** before comparing with values read back from PostgreSQL.
12. **No `@DirtiesContext`** unless the test cannot share the context (it starts another set of containers). Stand-ins
    (`SwitchableIdTokenVerifier`) are installed and removed in the test, not through a new context.

## Checklist for review

Search the diff for these; each is either wrong or needs a sentence of explanation next to it.

| Pattern | Why it flakes | Instead |
| --- | --- | --- |
| `Instant.now().plus(N, DAYS)` building a start or a window | keeps the time of day; crosses Addis midnight | `TestTimes.addisMorning(N)` |
| `LocalDate.now()` / `LocalTime.now()` without a zone | depends on the JVM zone | `LocalDate.now(ZoneId.of("Africa/Addis_Ababa"))` |
| `assertThat(x.sweep(...)).isEqualTo(n)` / `isZero()` | a background sweep or another test's rows change the count | call it, assert the state |
| `Thread.sleep(n)` then assert | too short on a loaded machine | `waitFor` |
| `get("items").get(0)` / `contains` on an admin or global list | first page of a shared, growing queue | `allItems(...)` |
| `ThreadLocalRandom` for phones, addresses, codes that must differ | collisions (birthday problem) | `TestPhones.next()`, `TestAddresses.next()` |
| `insert into billing.fee_rules`, `ref.public_holidays`, provider tables | leaks into every later test | scope to the org, or `finally` |
| `count(*) from` a whole table | other tests' rows | filter by your org / event |
| `isEqualTo(409)` on a concurrent race | the other honest code | one winner, one refusal, state |
| a time budget `isLessThan(300)` on one measurement | load | fastest of N, relative to a baseline |
| inserting a row a background worker picks up (notification, due order) and then its companion row in a second statement | the worker (300 ms) runs in between: duplicate key or a real send | one statement (a `WITH ... INSERT` chain) or one transaction |
| `@DirtiesContext` | a second set of containers and a minutes-long start | share the context |
| a counter keyed by the minute or hour in Redis | boundary falls inside the test | set it for this and the next window (`GuestCheckoutTests.setMinuteCounter`) |

## Flaky tests fixed (9 Dec 2026)

Four tests each failed once on unrelated pull requests. The causes, so the next test avoids them:

| Test | Root cause | Fix |
| --- | --- | --- |
| `AccessCodeTests.triesAtCodesAreLimited` (11 refused instead of 10) and `PaymentNotificationTests.requestsOverTheAddressOrTheGlobalLimit...` (a `RATE_LIMITED` that should not be) | `TestAddresses.next()` mapped a last number of 0 to 1, so every 256th call returned the same address as the call after it: two tests (or `mine` and `yours` in one test) shared one per-address counter, one try or request already counted | `next()` now runs the last number 1 to 254 and never repeats an address in the JVM (`TestAddressesTest`) |
| `PayoutDeskApiTests.theSellerSeesWhat...Statement` (`PAYMENT_CAPTURED` where `FEES_ASSESSED` was expected) | the statement is ordered by ledger transaction id, a UUIDv7 that is time-ordered only to the millisecond; the payment and its fees are posted in the same millisecond, so their order is random | the test asserts the contract (ids descending, the same three kinds, paging gives the same sequence), not which of two same-millisecond lines is first |
| `MarketReadinessApiTests.staffSeeAndConfirm...Audited` (`1L` expected, `2L` found) | `platform.audit_log` is append-only and the scratch market's code is one of 52 random ones, so a later test can draw the code of an earlier one and count its audit rows | count the entries since the test began (`occurred_at >= clock_timestamp()` taken at the start) |

The patterns: an address, code or key generator that can repeat; an order that two rows with the same timestamp (or the
same millisecond UUIDv7) can have either way round; a count over an append-only or never-cleaned table keyed by a value
a later test can reuse. Unique value per test, a time window on counts, and assert the order the API promises.

## Running the suite in another time zone

`./gradlew test -Pbeavent.test.tz=<zone>` sets `user.timezone` of the test JVM (the database session follows it). Run the
packages that handle dates under zones far from UTC and from Addis Ababa (UTC+3):

```sh
cd services/backend
./gradlew test -Pbeavent.test.tz=Pacific/Kiritimati --tests 'com.beavent.backend.events.*'   # UTC+14
./gradlew test -Pbeavent.test.tz=Pacific/Pago_Pago   --tests 'com.beavent.backend.scheduling.*' # UTC-11
./gradlew test -Pbeavent.test.tz=Africa/Addis_Ababa  --tests 'com.beavent.backend.commerce.*'
```

Run one Gradle test at a time on a shared machine: every run starts its own PostGIS, Redis, RabbitMQ and SeaweedFS
containers, and a full run takes a quarter of an hour or more. A failure that disappears when the same class is run again
is a flake: find which of the rules above it breaks rather than re-running CI.

Production code that reads the zone of the machine (`LocalDate.now()` without a zone in `team/internal/Hours` and
`TeamProfiles`) is not fixed by this: the service runs in UTC, and a test that needs "today" asks for the zone of the place.
