# Demo data

`seed-demo.mjs` fills a **local** stack with data you can look at: three businesses (Habesha Braids, Meskel Barbers, Zen
Spa Addis, all listed on the marketplace), three events (Addis Jazz Night with paid tickets, Free Community Meetup, Last
Seats Comedy Show with three tickets), a customer and a staff member. It goes through the real API like `tools/e2e` and
`tools/loadtest` do (the load-test kit's helpers), so read the safety rules in [`../loadtest/README.md`](../loadtest/README.md):
**never run it against production**; the API cannot delete what it creates, so use a throwaway database.

| Who                          | Phone                            | Use                                                            |
| ---------------------------- | -------------------------------- | -------------------------------------------------------------- |
| Business and organizer owner | `+251911000101`                  | Habesha Braids and its events (business app, business console) |
| Owner                        | `+251911000102`, `+251911000103` | Meskel Barbers, Zen Spa Addis                                  |
| Customer                     | `+251911000201`                  | consumer app and web                                           |
| Staff (SUPER_ADMIN)          | `+251911000301`                  | admin console at `/ops`                                        |

## Photos

Every business, event and the event vendor has pictures, so tiles show photos instead of letter fallbacks: a cover and a
gallery for each business and for Lalibela Catering, a cover for each event (events take one cover; the API has no event
gallery). The files are in [`photos/`](photos/) and are uploaded by the seed through the real files API (create upload,
PUT to the pre-signed URL, complete, wait until processed), then attached through the organization cover, the gallery and
the event cover endpoints (`../loadtest/lib/photos.mjs`, reusable by e2e and load tests). Every picture has alt text in
English and Amharic (the business cover has none: the organization profile has no alt field; the venue page shows the
gallery pictures' alt text). The seed needs the object storage of `docker compose` (`seaweedfs`, port 8333), and the
pictures are attached before a business is listed, so the marketplace listing carries the cover.

The photos are **demo only**: not for production, marketing or app-store material. Authors and licences (CC0, public
domain, CC BY, CC BY-SA; the CC BY-SA ones are shared under the same licence) are in
[`photos/CREDITS.md`](photos/CREDITS.md). Do not add a photo to the folder without adding its credit.

## Waitlist

`waitlist.mjs` (called after the customer signs in) puts two people on Habesha Braids' waitlist for box braids: Selam
(`+251911000201`) with Hana on the next two Sunday mornings, and Meron (`+251911000221`) with anyone on the next Sunday
afternoon and evening. Hana does not work on Sundays, so the waitlist's own sweep never finds them a time: they stay
waiting, and the front desk can offer them a time by hand (console Calendar → Waitlist, business app More → Waitlist).
To add them to a stack that is already seeded: `API_URL=... API_LOG=... PGDATABASE=... node tools/demo/waitlist.mjs`.

## Event reviews

`event-reviews.mjs` (called at the end of the seed) adds a past event, "Old City Photo Walk", for Habesha Braids with five
reviews written by attendees who bought a free ticket and were admitted at a paired door device (the real API; psql moves
the date into the past): two answered by the organizer, one reported (it attacks a person), one with no words that staff took
down, and one in Amharic with a reply. To add them to a stack that is already seeded, run
`API_URL=... API_LOG=... PGDATABASE=... node tools/demo/event-reviews.mjs`. The attendees use `+251911000211` to `+251911000215`.

Sign-in codes are not sent: the local API logs them. `grep "<phone>" api.log | tail -1`. Wait 30 seconds between code
requests for one number.

## Run it

```bash
docker compose up -d
docker exec beavent-postgres-1 psql -U beavent -d postgres -c "CREATE DATABASE beavent_demo"
docker exec beavent-rabbitmq-1 rabbitmqctl add_vhost demo
docker exec beavent-rabbitmq-1 rabbitmqctl set_permissions -p demo beavent ".*" ".*" ".*"

(cd services/backend && ./gradlew bootJar -x test)
PORT=8791 PUBLIC_URL=http://localhost:8791 node tools/arifpay-stub/src/server.ts &     # a payment stub of your own

# the API: own port, database, Redis number and vhost; the log is where the sign-in codes appear.
# Add the ports of your web and Expo dev servers to the allowed origins, or browser versions of the apps cannot call it.
java -Xmx1g -jar services/backend/build/libs/beavent-api.jar --spring.profiles.active=local --server.port=8780 \
  --spring.datasource.url=jdbc:postgresql://localhost:5433/beavent_demo \
  --spring.rabbitmq.virtual-host=demo --spring.data.redis.database=8 \
  --beavent.payments.notify-base-url=http://localhost:8780 --beavent.payments.arifpay.base-url=http://localhost:8791 \
  --beavent.auth.access-token-ttl=8h \
  "--beavent.web.allowed-origins=http://localhost:3780,http://localhost:19680,http://localhost:19681" > /tmp/demo-api.log 2>&1 &

API_URL=http://localhost:8780 API_LOG=/tmp/demo-api.log PGDATABASE=beavent_demo \
  ARIFPAY_STUB_URL=http://localhost:8791 node tools/demo/seed-demo.mjs
```

Then start the web platform and an app against it:

```bash
(cd apps/web && BEAVENT_API_URL=http://localhost:8780 NEXT_PUBLIC_API_URL=http://localhost:8780 ADMIN_PATH=ops npx next dev -p 3780)
(cd apps/public-mobile && CI=1 EXPO_PUBLIC_API_URL=http://localhost:8780 EXPO_PUBLIC_WEB_URL=http://localhost:3780 npx expo start --web --port 19680)
```

For a simulator, see section 4 of [`../../docs/HANDOFF.md`](../../docs/HANDOFF.md): Expo Go cannot run these apps, and a
dedicated simulator and a dev build are needed.

## Clean up

Stop the processes you started (by process id, not by a broad `pkill`), then
`DROP DATABASE beavent_demo WITH (FORCE)`, `rabbitmqctl delete_vhost demo` and `redis-cli -n 8 flushdb`.

## Status

Re-run as one script on a fresh database on 24 Dec 2026 (with photos). A saved staff token in `tools/loadtest/.data/staff.json`
belongs to one database: delete it when you recreate the database. Earlier it was assembled from three pieces run by hand. The first event of a verified
organizer publishes without staff review (the helper tolerates the 409 on the approval call).
