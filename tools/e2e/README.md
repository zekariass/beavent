# End-to-end and visual tests

Playwright suites that drive a **running stack** through its real API and apps:

- `tests/` (`npm run e2e -w @beavent/e2e`): 64 journeys, each seeds its own data through the API (unique phone numbers and
  business names), so they can run in parallel and against a stack that already has other data.
- `visual/` (`npm run visual -w @beavent/e2e`): renders the apps in Amharic and English, light and dark, at phone and
  desktop widths and writes screenshots to `test-results/visual/` for a person to look at (the design standard asks for
  this, `docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md` section 9). It is not a pixel-diff test.

**Never point these at production or a shared environment.** They read sign-in codes from the API log, change rows
directly in the database, create businesses the API cannot delete, and use the payment stub.

## One-time setup

```bash
npm ci
npx playwright install chromium     # downloads the browser build that @playwright/test expects; no project dependency
```

Needs Docker (the compose Postgres and RabbitMQ), `psql` on the path (staff roles are granted with
`db/scripts/grant-staff-role.sh`), Node 26 and Java 21 (the API).

## The stack the suites need

Use a database, RabbitMQ virtual host and Redis number of your own, and your own ports, so nothing of anyone else's is
touched. The names below are an example; the section "Clean up" undoes them.

```bash
docker compose up -d
docker exec beavent-postgres-1 psql -U beavent -d postgres -c "CREATE DATABASE beavent_e2e"
docker exec beavent-rabbitmq-1 rabbitmqctl add_vhost e2e
docker exec beavent-rabbitmq-1 rabbitmqctl set_permissions -p e2e beavent ".*" ".*" ".*"

# the payment stub, on its own port
PORT=8836 PUBLIC_URL=http://localhost:8836 node tools/arifpay-stub/src/server.ts &

# the API. The worker settings are what the payout, vendor, gift card and marketing journeys wait for; the one-time
# code settings let a number ask for a code again after a second. The log is where the sign-in codes appear (API_LOG).
# The rate limits are per client address, and every browser, the web server and the specs come from the same address:
# the guest-order and public-page limits are raised (RELAX below), or the checkout specs fail with 429 after a few runs.
RELAX=(--beavent.events.guest-orders-per-ip-per-hour=2000)
for k in pages.event-per-ip-per-minute pages.venue-per-ip-per-minute pages.brand-per-ip-per-minute \
  pages.availability-per-ip-per-minute pages.searches-per-ip-per-minute pages.suggestions-per-ip-per-minute \
  pages.calendar-per-ip-per-minute reviews.reads-per-ip-per-minute events.quotes-per-ip-per-minute \
  events.guest-order-keys-per-ip-per-minute events.serial-lookups-per-ip-per-minute \
  events.access-codes-per-ip-per-10-minutes; do RELAX+=("--beavent.limits.$k=100000"); done
(cd services/backend && ./gradlew bootJar -x test)
BEAVENT_AUTH_OTP_PER_PHONE_PER_HOUR=200 BEAVENT_AUTH_OTP_PER_PHONE_PER_DAY=2000 \
BEAVENT_AUTH_OTP_PER_IP_PER_HOUR=2000 BEAVENT_AUTH_OTP_PER_IP_PER_DAY=20000 BEAVENT_AUTH_OTP_RESEND_AFTER=1s \
BEAVENT_PAYOUTS_WORKER_INTERVAL_MS=2000 BEAVENT_VENDORS_WORKER_INTERVAL_MS=2000 \
BEAVENT_RETENTION_WORKER_INTERVAL_MS=2000 BEAVENT_MARKETING_WORKER_INTERVAL_MS=2000 \
BEAVENT_MARKETING_QUIET_FROM=03:00 BEAVENT_MARKETING_QUIET_TO=03:01 \
java -Xmx1g -jar services/backend/build/libs/beavent-api.jar --spring.profiles.active=local --server.port=8835 \
  --spring.datasource.url=jdbc:postgresql://localhost:5433/beavent_e2e \
  --spring.rabbitmq.virtual-host=e2e --spring.data.redis.database=9 \
  --beavent.payments.notify-base-url=http://localhost:8835 --beavent.payments.arifpay.base-url=http://localhost:8836 \
  --beavent.auth.access-token-ttl=8h "${RELAX[@]}" \
  --beavent.web.public-url=http://localhost:3835 --beavent.tenancy.partner-portal-url=http://localhost:3835/business \
  "--beavent.web.allowed-origins=http://localhost:3835,http://localhost:8837,http://localhost:8838" > /tmp/e2e-api.log 2>&1 &

# the web platform (public site, business console, admin console at /ops), built once, and the two apps' web builds
(cd apps/web && BEAVENT_API_URL=http://localhost:8835 NEXT_PUBLIC_API_URL=http://localhost:8835 ADMIN_PATH=ops npx next build \
  && BEAVENT_API_URL=http://localhost:8835 NEXT_PUBLIC_API_URL=http://localhost:8835 ADMIN_PATH=ops npx next start --port 3835) &
(cd apps/public-mobile && CI=1 EXPO_PUBLIC_API_URL=http://localhost:8835 EXPO_PUBLIC_WEB_URL=http://localhost:3835 npx expo start --web --port 8837) &
(cd apps/business-mobile && CI=1 EXPO_PUBLIC_API_URL=http://localhost:8835 EXPO_PUBLIC_WEB_URL=http://localhost:3835 npx expo start --web --port 8838) &
```

Wait until `curl localhost:8835/actuator/health` says `UP` and the three front ends answer.

## Run

Every address is an environment variable; the defaults are the ports of the plain `docker compose` stack
(API 8080, web 3000, consumer app 19006, business app 19007, ArifPay stub 8091, database `beavent`).

```bash
export API_LOG=/tmp/e2e-api.log            # the API's log: one-time codes are read from it
export API_URL=http://localhost:8835 WEB_URL=http://localhost:3835
export MOBILE_URL=http://localhost:8837 BUSINESS_MOBILE_URL=http://localhost:8838
export ARIFPAY_STUB_URL=http://localhost:8836
export PGDATABASE=beavent_e2e POSTGRES_DB=beavent_e2e   # the database of the stack (psql, grant-staff-role.sh)
# also read when they differ from the compose defaults: PGHOST PGPORT PGUSER PGPASSWORD POSTGRES_CONTAINER ADMIN_PATH

npm run e2e -w @beavent/e2e                              # everything
npm run e2e -w @beavent/e2e -- tests/refunds.spec.ts     # one file
npm run visual -w @beavent/e2e                           # screenshots in tools/e2e/test-results/visual/
```

Both configs run a short warm-up first (`global-setup.ts`): it asks each Expo dev server for its app bundle, which
Metro builds on first request, and then opens each app once in a browser so the router and its first screens are bundled
too. That takes minutes on a cold machine; without it the first test of each app times out. A second run on the same
dev servers is much faster.

Notes:

- Run with `--workers=3` or fewer on a laptop: every journey also drives a browser and the API, and the journeys that
  wait 31 seconds between sign-in codes (`BEAVENT_AUTH_OTP_RESEND_AFTER` is 30 s by default) are slow, not stuck.
  The 64 journeys take about 14 minutes with 3 workers on a quiet machine; the screenshots take about 2 hours (one worker).
- The ticket wallet journey reads QR codes only if `QR_DECODER` names a program (`qr-decode.swift`, macOS); otherwise it
  skips that check and says so.
- The step-up journeys (`visual/step-up*.spec.ts`) ask one phone for dozens of codes (the default is 10 a day per phone):
  keep the `BEAVENT_AUTH_OTP_*` settings above. `DOOR_LOOK=<language>-<scheme>` limits the door screenshots to one look.
- A failing test keeps a trace: `npx playwright show-trace test-results/<test>/trace.zip`.

Writing and repairing specs:

- Names, titles and search words come from `uniqueTag()` (`tests/support.ts`), never from `Date.now()` alone: specs that
  start in the same millisecond (parallel workers, `--repeat-each`) would otherwise share a title and click each other's data.
- The demo salon is closed on Sundays and closes at 14:00 on Saturdays. Bookings "a week ahead" search a range of days
  (`firstFreeStart(day(7), day(9))`), and a 13:00 booking uses `nextWeekday()`.
- Sign-in: `sendCode(button, phone)` taps "Send code" again when the first tap did not reach the API (a page opened a moment
  ago is not always interactive); `codeFor` waits one minute for the code in the log.
- The admin queues are paged (25 rows): `followPages(page, locator)` follows "Next page" until the row is there.
- Do not click an element that navigation will hide (a Today-row shortcut, a checkbox on the screen you are leaving):
  wait for the new URL or heading first. A click on a hidden element waits for the whole action timeout.
- `--repeat-each` with several workers shares global state: the bank statement batch (payouts) is taken by one copy at a
  time, so repeat those specs with `--workers=1`.
- The database is the stack's Postgres: if it restarts while a suite runs (Docker pressure, a crash and recovery), the
  journeys in flight fail with "no new code" or timeouts. Look at `docker logs` before blaming a spec.

## Clean up

Stop what you started by process id, then
`DROP DATABASE beavent_e2e WITH (FORCE)`, `rabbitmqctl delete_vhost e2e` and `redis-cli -n 9 flushdb`. The API cannot
delete what the suites create, so never reuse the database for anything you care about.
