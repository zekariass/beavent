package com.beavent.backend.events.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.admin.internal.VenueMerge;
import com.beavent.backend.events.Events;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Merging a duplicate shared venue (docs/07 6.1): dates and search move to the kept venue, tickets already issued keep
 * the address they were sold with, the duplicate is frozen as MERGED; step-up, refusals, a repeat, and two at once.
 */
class VenueMergeTests extends EventSalesTestSupport {

    @Autowired
    Events events;

    /** A staff member signed in to the admin console, in one market (or every market with {@code null}). */
    Person staffMember(String roleCode, String marketCode) throws Exception {
        Person person = newPerson();
        UUID userId = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId)
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(
                        USER_STAFF_ROLES.MARKET_ID,
                        marketCode == null
                                ? null
                                : system.select(MARKETS.ID)
                                        .from(MARKETS)
                                        .where(MARKETS.CODE.eq(marketCode))
                                        .fetchSingle(MARKETS.ID))
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    String venue(String token, String market, String name, double lat, double lng) throws Exception {
        Map<String, Object> in = new HashMap<>();
        in.put("marketCode", market);
        in.put("name", Map.of("en", name, "am", "አዳራሽ " + name));
        in.put("landmark", Map.of("en", "Near the square of " + name));
        in.put("city", "Addis Ababa");
        in.put("latitude", lat);
        in.put("longitude", lng);
        Call created = call(post("/v1/admin/venues"), in, token);
        assertThat(created.status()).as(String.valueOf(created.body())).isEqualTo(201);
        return created.text("id");
    }

    /** Holds every date of the event at the venue (what the organizer's venue step does before publishing). */
    void holdAt(Live live, String venueId) {
        system.execute(
                "UPDATE events.occurrences SET place_id = ?::uuid WHERE event_id = ?::uuid", venueId, live.eventId());
        system.execute("UPDATE events.events SET location_id = NULL WHERE id = ?::uuid", live.eventId());
    }

    Call merge(String venueId, String intoId, String token) throws Exception {
        return call(
                post("/v1/admin/venues/" + venueId + "/merge"),
                Map.of("intoVenueId", intoId, "reason", "Same hall entered twice"),
                token);
    }

    String placeOf(Live live) {
        return system.resultQuery(
                        "SELECT place_id::text FROM events.occurrences WHERE event_id = ?::uuid", live.eventId())
                .fetchOne(0, String.class);
    }

    JsonNode ticketsOf(String token) throws Exception {
        Call c = call(get("/v1/me/tickets"), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body().get("items");
    }

    long audits(String action, String target) {
        return system.fetchCount(AUDIT_LOG, AUDIT_LOG.ACTION.eq(action).and(AUDIT_LOG.TARGET_ID.eq(target)));
    }

    static String marker() {
        return UUID.randomUUID().toString().substring(0, 8);
    }

    @Test
    void aDuplicateIsMergedItsDatesMoveAndTicketsAlreadyIssuedKeepTheirAddress() throws Exception {
        String m = marker();
        Person manager = staffMember("MARKET_MANAGER", "ET");
        String duplicate = venue(manager.token(), "ET", "Dup" + m, 9.01, 38.76);
        String kept = venue(manager.token(), "ET", "Kept " + m, 9.02, 38.77);
        String older = venue(manager.token(), "ET", "Older " + m, 9.03, 38.78);

        Live atDuplicate = live("Duplicate Night " + m, false, List.of(type("Open door", "FREE", 0, 20)));
        holdAt(atDuplicate, duplicate);
        Live atKept = live("Kept Night " + m, false, List.of(type("Open door", "FREE", 0, 20)));
        holdAt(atKept, kept);
        Person early = newPerson();
        assertThat(place(atDuplicate, typeId(atDuplicate, "Open door"), 1, early.token())
                        .status())
                .isEqualTo(201);
        assertThat(place(atKept, typeId(atKept, "Open door"), 1, early.token()).status())
                .isEqualTo(201);
        assertThat(ticketsOf(early.token()).toString()).contains("Dup" + m).contains("Kept " + m);

        // Usage, for the comparison: one event, one date to come, one ticket.
        Call usage = call(get("/v1/admin/venues/" + duplicate + "/usage"), null, manager.token());
        assertThat(usage.status()).as(String.valueOf(usage.body())).isEqualTo(200);
        assertThat(usage.body().get("events").asInt()).isEqualTo(1);
        assertThat(usage.body().get("upcomingDates").asInt()).isEqualTo(1);
        assertThat(usage.body().get("ticketsIssued").asInt()).isEqualTo(1);
        assertThat(usage.body().get("upcoming").get(0).get("title").asString()).isEqualTo("Duplicate Night " + m);

        // A fresh code is needed.
        Call withoutCode = merge(duplicate, kept, manager.token());
        assertThat(withoutCode.status()).isEqualTo(403);
        assertThat(withoutCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(placeOf(atDuplicate)).isEqualTo(duplicate);
        String confirmed = stepUp(manager);

        // An earlier duplicate went into this one: after the merge it names the kept venue.
        assertThat(merge(older, duplicate, confirmed).status()).isEqualTo(200);

        Call merged = merge(duplicate, kept, confirmed);
        assertThat(merged.status()).as(String.valueOf(merged.body())).isEqualTo(200);
        assertThat(merged.body().get("replayed").asBoolean()).isFalse();
        assertThat(merged.body().get("merged").get("status").asString()).isEqualTo("MERGED");
        assertThat(merged.body().get("merged").get("mergedIntoId").asString()).isEqualTo(kept);
        assertThat(merged.body().get("kept").get("status").asString()).isEqualTo("ACTIVE");
        JsonNode moved = merged.body().get("moved");
        assertThat(moved.get("events").asInt()).isEqualTo(1);
        assertThat(moved.get("dates").asInt()).isEqualTo(1);
        assertThat(moved.get("ticketsKeepingAddress").asInt()).isEqualTo(1);

        // The live event is now held at the kept venue: its date, its public page and search.
        assertThat(placeOf(atDuplicate)).isEqualTo(kept);
        Call page = call(get("/v1/public/events/" + atDuplicate.orgSlug() + "/" + atDuplicate.slug()), null, null);
        assertThat(page.status()).isEqualTo(200);
        assertThat(page.raw()).contains("Kept " + m).doesNotContain("Dup" + m);
        assertThat(system.resultQuery(
                                "SELECT round(ST_Y(geo::geometry)::numeric, 2)::text FROM discovery.listings"
                                        + " WHERE event_id = ?::uuid",
                                atDuplicate.eventId())
                        .fetchOne(0, String.class))
                .as("the search listing is at the kept venue's point")
                .isEqualTo("9.02");

        // The ticket already issued keeps the address it was sold with; a ticket sold now shows the kept venue.
        JsonNode earlyTickets = ticketsOf(early.token());
        assertThat(earlyTickets.toString()).contains("Dup" + m);
        Person later = newPerson();
        assertThat(place(atDuplicate, typeId(atDuplicate, "Open door"), 1, later.token())
                        .status())
                .isEqualTo(201);
        assertThat(ticketsOf(later.token()).toString()).contains("Kept " + m).doesNotContain("Dup" + m);
        assertThat(call(get("/v1/admin/venues/" + kept + "/usage"), null, manager.token())
                        .body()
                        .get("ticketsIssued")
                        .asInt())
                .as("two at the kept venue (one sold there, one sold since); the early one stays with the duplicate")
                .isEqualTo(2);

        // Earlier merges point one step away, at the kept venue.
        assertThat(call(get("/v1/admin/venues/" + older), null, manager.token())
                        .body()
                        .get("mergedIntoId")
                        .asString())
                .isEqualTo(kept);

        // The duplicate is read only and off the picker; the kept venue is found by the duplicate's name in the
        // console.
        Call readBack = call(get("/v1/admin/venues/" + duplicate), null, manager.token());
        assertThat(readBack.text("status")).isEqualTo("MERGED");
        Map<String, Object> change = new HashMap<>();
        change.put("name", Map.of("en", "Renamed " + m));
        change.put("landmark", Map.of("en", "Somewhere"));
        assertThat(call(put("/v1/admin/venues/" + duplicate), change, manager.token())
                        .status())
                .isEqualTo(409);
        assertThat(call(
                                post("/v1/admin/venues/" + duplicate + "/archive"),
                                Map.of("reason", "Tidy up"),
                                manager.token())
                        .status())
                .isEqualTo(409);
        assertThat(events.sharedVenues(m, 10))
                .extracting(Events.SharedVenue::name)
                .containsExactly("Kept " + m);
        assertThat(call(get("/v1/admin/venues?q=Dup" + m), null, manager.token())
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asString())
                .isEqualTo(kept);

        // Audited once with both venues and the reason.
        assertThat(audits("venue.merged", duplicate)).isEqualTo(1);
        var entry = system.selectFrom(AUDIT_LOG)
                .where(AUDIT_LOG.ACTION.eq("venue.merged"), AUDIT_LOG.TARGET_ID.eq(duplicate))
                .fetchSingle();
        assertThat(entry.getReason()).isEqualTo("Same hall entered twice");
        assertThat(entry.getAfterState().data()).contains(kept).contains(duplicate);

        // The same merge again changes nothing; a different one is refused.
        Call again = merge(duplicate, kept, confirmed);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.body().get("replayed").asBoolean()).isTrue();
        assertThat(again.body().get("moved").get("dates").asInt()).isZero();
        assertThat(audits("venue.merged", duplicate)).isEqualTo(1);
        String third = venue(manager.token(), "ET", "Third " + m, 9.04, 38.79);
        assertThat(merge(duplicate, third, confirmed).status())
                .as("already merged into another venue")
                .isEqualTo(409);
        assertThat(merge(third, duplicate, confirmed).status())
                .as("keeping a venue that was itself merged")
                .isEqualTo(409);
    }

    @Test
    void mergesThatCannotBeDoneAreRefused() throws Exception {
        String m = marker();
        Person everywhere = staffMember("MARKET_MANAGER", null);
        String confirmed = stepUp(everywhere);
        String a = venue(everywhere.token(), "ET", "A " + m, 9.01, 38.76);
        String b = venue(everywhere.token(), "ET", "B " + m, 9.02, 38.77);
        String kenyan = venue(everywhere.token(), "KE", "Nairobi " + m, -1.28, 36.82);

        assertThat(merge(a, a, confirmed).status()).as("the same venue").isEqualTo(400);
        assertThat(merge(a, kenyan, confirmed).status()).as("another country").isEqualTo(422);
        assertThat(merge(a, UUID.randomUUID().toString(), confirmed).status()).isEqualTo(404);
        Call noReason = callInvalid(
                post("/v1/admin/venues/" + a + "/merge"), Map.of("intoVenueId", b, "reason", "x"), confirmed);
        assertThat(noReason.status()).isEqualTo(400);

        assertThat(call(post("/v1/admin/venues/" + b + "/archive"), Map.of("reason", "Closed for good"), confirmed)
                        .status())
                .isEqualTo(200);
        Call intoArchived = merge(a, b, confirmed);
        assertThat(intoArchived.status()).as("keeping an archived venue").isEqualTo(409);
        assertThat(intoArchived.text("code")).isEqualTo("CONFLICT");
        assertThat(intoArchived.text("detail")).isEqualTo("Restore the venue you keep before merging into it.");
        String c = venue(everywhere.token(), "ET", "C " + m, 9.03, 38.78);
        archive(c, confirmed);
        assertThat(merge(c, b, confirmed).status())
                .as("an archived venue into an archived one")
                .isEqualTo(409);

        // A staff member of another market does not see these venues; one without the right cannot merge.
        Person kenyaStaff = staffMember("MARKET_MANAGER", "KE");
        assertThat(merge(a, b, stepUp(kenyaStaff)).status()).isEqualTo(404);
        Person moderator = staffMember("MODERATOR", "ET");
        assertThat(merge(a, b, stepUp(moderator)).status()).isEqualTo(403);
        assertThat(audits("venue.merged", a)).isZero();
        assertThat(audits("venue.merged", c)).isZero();
    }

    @Test
    void anArchivedDuplicateIsMergedLikeAnActiveOne() throws Exception {
        String m = marker();
        Person manager = staffMember("MARKET_MANAGER", "ET");
        String duplicate = venue(manager.token(), "ET", "Shut" + m, 9.01, 38.76);
        String kept = venue(manager.token(), "ET", "Kept " + m, 9.02, 38.77);

        Live past = live("Past Night " + m, false, List.of(type("Open door", "FREE", 0, 20)));
        holdAt(past, duplicate);
        Live future = live("Future Night " + m, false, List.of(type("Open door", "FREE", 0, 20)));
        holdAt(future, duplicate);
        Person buyer = newPerson();
        assertThat(place(past, typeId(past, "Open door"), 1, buyer.token()).status())
                .isEqualTo(201);
        assertThat(place(future, typeId(future, "Open door"), 1, buyer.token()).status())
                .isEqualTo(201);
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '3 days',"
                        + " ends_at = now() - interval '2 days' WHERE event_id = ?::uuid",
                past.eventId());
        // Archiving only takes the venue off the picker: the dates stay there.
        archive(duplicate, manager.token());
        assertThat(placeOf(past)).isEqualTo(duplicate);
        assertThat(placeOf(future)).isEqualTo(duplicate);

        String confirmed = stepUp(manager);
        Call merged = merge(duplicate, kept, confirmed);
        assertThat(merged.status()).as(String.valueOf(merged.body())).isEqualTo(200);
        assertThat(merged.body().get("merged").get("status").asString()).isEqualTo("MERGED");
        assertThat(merged.body().get("merged").get("mergedIntoId").asString()).isEqualTo(kept);
        assertThat(merged.body().get("moved").get("events").asInt()).isEqualTo(2);
        assertThat(merged.body().get("moved").get("dates").asInt()).isEqualTo(2);
        assertThat(merged.body().get("moved").get("ticketsKeepingAddress").asInt())
                .isEqualTo(2);
        assertThat(placeOf(past)).isEqualTo(kept);
        assertThat(placeOf(future)).isEqualTo(kept);
        for (VenueMerge.Reference ref : VenueMerge.MOVED) {
            assertThat(system.resultQuery(
                                    "SELECT count(*) FROM " + ref.table() + " WHERE " + ref.column() + " = ?::uuid",
                                    duplicate)
                            .fetchOne(0, Integer.class))
                    .as("nothing is left pointing at the duplicate: " + ref)
                    .isZero();
        }
        // Both tickets keep the address they were sold with.
        assertThat(system.resultQuery("SELECT count(*) FROM events.tickets WHERE sold_at_place_id = ?::uuid", duplicate)
                        .fetchOne(0, Integer.class))
                .isEqualTo(2);
        assertThat(ticketsOf(buyer.token()).toString()).contains("Shut" + m).doesNotContain("Kept " + m);
        var entry = system.selectFrom(AUDIT_LOG)
                .where(AUDIT_LOG.ACTION.eq("venue.merged"), AUDIT_LOG.TARGET_ID.eq(duplicate))
                .fetchSingle();
        assertThat(entry.getBeforeState().data()).contains("ARCHIVED");

        // The same merge again changes nothing.
        Call again = merge(duplicate, kept, confirmed);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.body().get("replayed").asBoolean()).isTrue();
        assertThat(audits("venue.merged", duplicate)).isEqualTo(1);
    }

    @Test
    void namesOfVenuesMergedEarlierStayFindableAfterASecondMerge() throws Exception {
        String m = marker();
        Person manager = staffMember("MARKET_MANAGER", "ET");
        String first = venue(manager.token(), "ET", "Oldest " + m, 9.01, 38.76);
        String middle = venue(manager.token(), "ET", "Middle " + m, 9.02, 38.77);
        String last = venue(manager.token(), "ET", "Last " + m, 9.03, 38.78);
        String confirmed = stepUp(manager);
        assertThat(merge(first, middle, confirmed).status()).isEqualTo(200);
        assertThat(merge(middle, last, confirmed).status()).isEqualTo(200);

        String refs = system.resultQuery(
                        "SELECT external_refs -> 'mergedFrom' FROM tenant.places WHERE id = ?::uuid", last)
                .fetchOne(0, String.class);
        assertThat(refs).contains("Oldest " + m).contains("Middle " + m);
        // The venue merged first now names the last one.
        assertThat(system.resultQuery("SELECT merged_into_id FROM tenant.places WHERE id = ?::uuid", first)
                        .fetchOne(0, UUID.class))
                .isEqualTo(UUID.fromString(last));
    }

    @Test
    void newDatesWaitForAMergeOfTheirVenueAndNeverLandOnTheMergedOne() throws Exception {
        String m = marker();
        Person manager = staffMember("MARKET_MANAGER", "ET");
        String duplicate = venue(manager.token(), "ET", "Busy " + m, 9.01, 38.76);
        String kept = venue(manager.token(), "ET", "Calm " + m, 9.02, 38.77);
        Salon salon = newSalon("Pattern " + m);
        Call made = call(
                post(path(salon, "")),
                Map.of("title", "Weekly " + m, "category", "MUSIC", "kind", "RECURRING", "sourceLanguage", "en"),
                salon.owner().token());
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(201);
        String id = made.text("id");
        java.time.LocalDate first = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Addis_Ababa"))
                .plusDays(10);
        Map<String, Object> weekly = new HashMap<>();
        weekly.put("frequency", "WEEKLY");
        weekly.put("weekdays", List.of("TU"));
        weekly.put("startsOn", first.toString());
        weekly.put("count", 4);
        weekly.put("timezone", "Africa/Addis_Ababa");
        weekly.put("startTime", "19:00");
        weekly.put("durationMinutes", 120);
        Call dated = call(
                put(path(salon, "/" + id + "/pattern")), weekly, salon.owner().token());
        assertThat(dated.status()).as(String.valueOf(dated.body())).isEqualTo(200);
        Call at = call(
                put(path(salon, "/" + id + "/venue")),
                Map.of("placeId", duplicate),
                salon.owner().token());
        assertThat(at.status()).as(String.valueOf(at.body())).isEqualTo(200);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            // A merge holds the duplicate (as VenueMerge does) while the organizer makes the dates again.
            CountDownLatch held = new CountDownLatch(1);
            CountDownLatch release = new CountDownLatch(1);
            Future<?> merging = pool.submit(() -> {
                system.transaction(cfg -> {
                    var tx = org.jooq.impl.DSL.using(cfg);
                    tx.execute("SELECT id FROM tenant.places WHERE id = ?::uuid FOR UPDATE", duplicate);
                    held.countDown();
                    release.await();
                    tx.execute(
                            "UPDATE events.occurrences SET place_id = ?::uuid WHERE place_id = ?::uuid",
                            kept,
                            duplicate);
                    tx.execute(
                            "UPDATE tenant.places SET status = 'MERGED', merged_into_id = ?::uuid WHERE id = ?::uuid",
                            kept,
                            duplicate);
                });
                return null;
            });
            assertThat(held.await(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            weekly.put("count", 6);
            Future<Call> again = pool.submit(() -> call(
                    put(path(salon, "/" + id + "/pattern")),
                    weekly,
                    salon.owner().token()));
            Thread.sleep(700);
            assertThat(again.isDone()).as("the new dates wait for the merge").isFalse();
            // They wait on the venue before taking the event, the order a merge locks them in (taken the other way
            // round, the two deadlock: the new dates hold the event and wait for the venue, the merge the reverse).
            system.transaction(cfg -> org.jooq
                    .impl
                    .DSL
                    .using(cfg)
                    .execute("SELECT id FROM events.events WHERE id = ?::uuid FOR UPDATE NOWAIT", id));
            release.countDown();
            merging.get(10, java.util.concurrent.TimeUnit.SECONDS);
            Call result = again.get(10, java.util.concurrent.TimeUnit.SECONDS);
            // The place moved under it: refused, so the organizer saves again (and the dates are then at the kept
            // venue).
            assertThat(result.status()).as(String.valueOf(result.body())).isEqualTo(409);
        } finally {
            pool.shutdownNow();
        }
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.occurrences WHERE event_id = ?::uuid AND place_id = ?::uuid",
                                id,
                                duplicate)
                        .fetchOne(0, Integer.class))
                .isZero();
        Call retried = call(
                put(path(salon, "/" + id + "/pattern")), weekly, salon.owner().token());
        assertThat(retried.status()).as(String.valueOf(retried.body())).isEqualTo(200);
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.occurrences WHERE event_id = ?::uuid AND place_id = ?::uuid",
                                id,
                                kept)
                        .fetchOne(0, Integer.class))
                .isEqualTo(6);
    }

    void archive(String venueId, String token) throws Exception {
        assertThat(call(post("/v1/admin/venues/" + venueId + "/archive"), Map.of("reason", "Entered twice"), token)
                        .status())
                .isEqualTo(200);
    }

    @Test
    void twoMergesAtOnceLeaveOneResult() throws Exception {
        String m = marker();
        Person manager = staffMember("MARKET_MANAGER", "ET");
        String confirmed = stepUp(manager);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            // Each into the other: exactly one goes through, the other finds its venue to keep merged.
            String a = venue(manager.token(), "ET", "Cross A " + m, 9.01, 38.76);
            String b = venue(manager.token(), "ET", "Cross B " + m, 9.02, 38.77);
            List<Integer> crossed = both(
                    pool,
                    () -> merge(a, b, confirmed).status(),
                    () -> merge(b, a, confirmed).status());
            assertThat(crossed).containsExactlyInAnyOrder(200, 409);
            assertThat(system.resultQuery(
                                    "SELECT count(*) FROM tenant.places WHERE id IN (?::uuid, ?::uuid) AND status = 'MERGED'",
                                    a,
                                    b)
                            .fetchOne(0, Integer.class))
                    .isEqualTo(1);

            // The same merge twice: one does it, the other is a repeat.
            String c = venue(manager.token(), "ET", "Twice C " + m, 9.03, 38.78);
            String d = venue(manager.token(), "ET", "Twice D " + m, 9.04, 38.79);
            List<Call> twice = new ArrayList<>();
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> futures = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                futures.add(pool.submit(() -> {
                    go.await();
                    return merge(c, d, confirmed);
                }));
            }
            go.countDown();
            for (Future<Call> f : futures) twice.add(f.get());
            assertThat(twice).extracting(Call::status).containsOnly(200);
            assertThat(twice)
                    .extracting(x -> x.body().get("replayed").asBoolean())
                    .containsExactlyInAnyOrder(true, false);
            assertThat(audits("venue.merged", c)).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
    }

    static List<Integer> both(ExecutorService pool, Callable<Integer> one, Callable<Integer> other) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        Future<Integer> f1 = pool.submit(() -> {
            go.await();
            return one.call();
        });
        Future<Integer> f2 = pool.submit(() -> {
            go.await();
            return other.call();
        });
        go.countDown();
        return List.of(f1.get(), f2.get());
    }

    /**
     * A new table that names a venue must be added to the merge (moved, or kept as history): every foreign key to
     * {@code tenant.places} and every column named like a place or venue id.
     */
    @Test
    void everyReferenceToAVenueIsHandledByTheMerge() {
        Set<String> inDatabase = new HashSet<>(system.fetch("select n.nspname || '.' || c.relname || '.' || a.attname "
                        + "from pg_constraint k "
                        + "join pg_class c on c.oid = k.conrelid "
                        + "join pg_namespace n on n.oid = c.relnamespace "
                        + "join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey) "
                        + "where k.contype = 'f' and k.confrelid = 'tenant.places'::regclass")
                .getValues(0, String.class));
        inDatabase.addAll(system.fetch("select table_schema || '.' || table_name || '.' || column_name "
                        + "from information_schema.columns c "
                        + "join information_schema.tables t using (table_schema, table_name) "
                        + "where t.table_type = 'BASE TABLE' and c.data_type = 'uuid' "
                        + "and table_schema not in ('pg_catalog', 'information_schema', 'public') "
                        + "and (column_name like '%place\\_id' or column_name like '%venue\\_id')")
                .getValues(0, String.class));
        Set<String> handled = new HashSet<>();
        Stream.of(VenueMerge.MOVED, VenueMerge.HISTORY)
                .flatMap(List::stream)
                .forEach(r -> handled.add(r.table() + "." + r.column()));
        assertThat(handled).isEqualTo(inDatabase);
    }
}
