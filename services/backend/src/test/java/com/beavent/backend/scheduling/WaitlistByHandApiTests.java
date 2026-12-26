package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.scheduling.internal.Waitlist;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * The front desk offers a time by hand from the waitlist: the same hold, expiry, message and answer as the sweep's
 * offers; races with a normal booking and with the sweep; permissions; every refusal.
 */
class WaitlistByHandApiTests extends SchedulingTestSupport {

    @Autowired
    Waitlist waitlist;

    /**
     * Abebe's day is full: blocked except 10:00–11:10, which a first customer books. The background sweep finds nothing
     * for a morning entry on that day, so the entry waits until the desk acts.
     */
    String fullDay(Shop shop) throws Exception {
        blockStaff(shop, shop.abebe(), day(), "09:00", "10:00");
        blockStaff(shop, shop.abebe(), day(), "11:10", "18:00");
        Call hold = call(
                post("/v1/public/locations/" + shop.salon().location1() + "/holds"),
                Map.of(
                        "items",
                        List.of(item(shop.variant(), shop.abebe())),
                        "start",
                        at(day(), "10:00").toInstant().toString()),
                null);
        assertThat(hold.status()).as(String.valueOf(hold.body())).isEqualTo(201);
        Call booked = call(
                post("/v1/me/appointments"),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "holdId", hold.text("holdId"),
                        "holderKey", hold.text("holderKey")),
                newPerson().token());
        assertThat(booked.status()).isEqualTo(201);
        return booked.text("id");
    }

    /** A morning entry for Abebe on the full day. */
    String waiting(Shop shop, Person person) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("locationId", shop.salon().location1().toString());
        body.put("variantId", shop.variant());
        body.put("staffId", shop.abebe());
        body.put("days", List.of(day().toString()));
        body.put("parts", List.of("MORNING"));
        Call joined = call(post("/v1/me/waitlist"), body, person.token());
        assertThat(joined.status()).as(String.valueOf(joined.body())).isEqualTo(201);
        return joined.text("id");
    }

    Call offer(Shop shop, String entryId, LocalDate date, String time, String staffId, Person by) throws Exception {
        return call(
                post(shop.salon().path("/waitlist/" + entryId + "/offer")),
                Map.of("start", at(date, time).toInstant().toString(), "staffId", staffId),
                by.token());
    }

    Call times(Shop shop, String entryId, String query, Person by) throws Exception {
        return call(get(shop.salon().path("/waitlist/" + entryId + "/times" + query)), null, by.token());
    }

    JsonNode entry(Person person, String entryId) throws Exception {
        Call got = call(get("/v1/me/waitlist/" + entryId), null, person.token());
        assertThat(got.status()).as(String.valueOf(got.body())).isEqualTo(200);
        return got.body();
    }

    long count(String sql, Object... bindings) {
        return ((Number) system.fetchValue(sql, bindings)).longValue();
    }

    long openOffers(String entryId) {
        return count(
                "select count(*) from commerce.waitlist_offers where entry_id = ?::uuid and status = 'OPEN'",
                UUID.fromString(entryId));
    }

    @Test
    void theDeskOffersAFreeTimeOutsideTheWishesAndThePersonBooksIt() throws Exception {
        Shop shop = shop();
        fullDay(shop);
        Person person = newPerson();
        String entryId = waiting(shop, person);
        LocalDate next = day().plusDays(1);

        // The free times: Abebe's (the person asked for him), the next day included although it is outside the wishes.
        Call free = times(shop, entryId, "?from=" + next, shop.salon().owner());
        assertThat(free.status()).as(String.valueOf(free.body())).isEqualTo(200);
        assertThat(free.text("timezone")).isEqualTo("Africa/Addis_Ababa");
        List<String> starts = new ArrayList<>();
        free.body().get("items").forEach(t -> {
            assertThat(t.get("staffId").asString()).isEqualTo(shop.abebe());
            assertThat(t.get("staffName").asString()).isEqualTo("Abebe");
            starts.add(t.get("start").asString());
        });
        assertThat(starts).contains(at(next, "14:00").toInstant().toString());
        // The full day has nothing for Abebe.
        Call none = times(
                shop, entryId, "?from=" + day() + "&to=" + day(), shop.salon().owner());
        assertThat(none.body().get("items").size()).isZero();

        Instant before = Instant.now();
        Call offered =
                offer(shop, entryId, next, "14:00", shop.abebe(), shop.salon().owner());
        assertThat(offered.status()).as(String.valueOf(offered.body())).isEqualTo(201);
        assertThat(offered.text("status")).isEqualTo("OFFERED");
        JsonNode o = offered.body().get("offer");
        assertThat(Instant.parse(o.get("start").asString()))
                .isEqualTo(at(next, "14:00").toInstant());
        assertThat(Instant.parse(o.get("end").asString()))
                .isEqualTo(at(next, "15:00").toInstant());
        // The same expiry as the sweep's offers (15 minutes).
        Instant expires = Instant.parse(o.get("expiresAt").asString());
        assertThat(expires).isAfterOrEqualTo(before.plusSeconds(15 * 60 - 1));
        assertThat(expires).isBefore(Instant.now().plusSeconds(15 * 60 + 1));
        assertThat(o.get("staffName").asString()).isEqualTo("Abebe");

        // The person sees the offer and gets the same message with the link.
        assertThat(entry(person, entryId).get("status").asString()).isEqualTo("OFFERED");
        BookingMessagesTests.waitFor(
                "the offer message",
                () -> sms.messagesTo(person.phone()).stream()
                        .anyMatch(m -> m.contains("/account/waitlist/" + entryId)));
        // Held: nobody else can book it meanwhile.
        assertThat(starts(search(shop, next, item(shop.variant(), shop.abebe()))))
                .doesNotContain("14:00");
        // Audited, with who offered.
        String owner = claims(json, shop.salon().owner().token()).get("sub").asString();
        assertThat(count(
                        "select count(*) from platform.audit_log where action = 'waitlist.offered_by_hand' "
                                + "and target_id = ? and actor_user_id = ?::uuid",
                        entryId,
                        UUID.fromString(owner)))
                .isEqualTo(1L);

        // A second offer while this one is open is refused.
        Call again =
                offer(shop, entryId, next, "16:00", shop.abebe(), shop.salon().owner());
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.text("code")).isEqualTo("CONFLICT");
        assertThat(again.text("reason")).isEqualTo("WAITLIST_OFFER_OPEN");

        // The person books it: an appointment from the waitlist.
        Call accepted = call(post("/v1/me/waitlist/" + entryId + "/accept"), null, person.token());
        assertThat(accepted.status()).as(String.valueOf(accepted.body())).isEqualTo(201);
        assertThat(system.fetchValue(
                        "select source from scheduling.appointments where id = ?::uuid",
                        UUID.fromString(accepted.text("appointmentId"))))
                .isEqualTo("WAITLIST");

        // Booked: not waiting any more.
        Call converted =
                offer(shop, entryId, next, "16:00", shop.abebe(), shop.salon().owner());
        assertThat(converted.status()).isEqualTo(409);
        assertThat(converted.text("reason")).isEqualTo("WAITLIST_NOT_WAITING");
        assertThat(times(shop, entryId, "", shop.salon().owner()).status()).isEqualTo(404);
    }

    @Test
    void timesThatAreNotFreeOrHaveStartedAreRefused() throws Exception {
        Shop shop = shop();
        fullDay(shop);
        Person person = newPerson();
        String entryId = waiting(shop, person);
        LocalDate next = day().plusDays(1);
        Person owner = shop.salon().owner();

        // Booked (the first customer's 10:00), blocked, before opening, after closing: not free.
        for (String[] t : List.of(
                new String[] {day().toString(), "10:00"},
                new String[] {day().toString(), "13:00"},
                new String[] {next.toString(), "08:00"},
                new String[] {next.toString(), "17:30"})) {
            Call refused = offer(shop, entryId, LocalDate.parse(t[0]), t[1], shop.abebe(), owner);
            assertThat(refused.status()).as(t[0] + " " + t[1]).isEqualTo(409);
            assertThat(refused.text("code")).isEqualTo("SLOT_TAKEN");
            // Busy or blocked times have no reason; before opening and after closing say so.
            boolean outside = t[1].equals("08:00") || t[1].equals("17:30");
            assertThat(refused.body().has("reason")).as(t[0] + " " + t[1]).isEqualTo(outside);
            if (outside) assertThat(refused.text("reason")).isEqualTo("OUTSIDE_WORKING_HOURS");
        }
        // Outside the person's working time while the place is open.
        system.execute(
                "update team.working_patterns set ends_at = '12:00' where staff_id = ?::uuid",
                UUID.fromString(shop.sara()));
        Call afterHours = offer(shop, entryId, next, "14:00", shop.sara(), owner);
        assertThat(afterHours.text("code")).isEqualTo("SLOT_TAKEN");
        assertThat(afterHours.text("reason")).isEqualTo("OUTSIDE_WORKING_HOURS");
        // A time that has started.
        Call past = offer(shop, entryId, LocalDate.now(ADDIS).minusDays(1), "10:00", shop.abebe(), owner);
        assertThat(past.status()).isEqualTo(400);
        assertThat(past.text("code")).isEqualTo("VALIDATION_FAILED");
        // Nothing was offered or held by the refusals.
        assertThat(openOffers(entryId)).isZero();
        assertThat(entry(person, entryId).get("status").asString()).isEqualTo("WAITING");

        // An entry of another business is not found.
        Shop other = shop();
        assertThat(offer(
                                other,
                                entryId,
                                next,
                                "14:00",
                                other.abebe(),
                                other.salon().owner())
                        .status())
                .isEqualTo(404);
        assertThat(times(other, entryId, "", other.salon().owner()).status()).isEqualTo(404);

        // An offer that ran out before the sweep saw it does not stand in the way.
        assertThat(offer(shop, entryId, next, "14:00", shop.abebe(), owner).status())
                .isEqualTo(201);
        system.execute(
                "update commerce.waitlist_offers set expires_at = now() - interval '1 minute', "
                        + "offered_at = now() - interval '20 minutes' where entry_id = ?::uuid and status = 'OPEN'",
                UUID.fromString(entryId));
        system.execute(
                "update scheduling.holds set expires_at = now() - interval '1 minute' where id in "
                        + "(select hold_id from commerce.waitlist_offers where entry_id = ?::uuid)",
                UUID.fromString(entryId));
        system.execute(
                "update scheduling.schedule_reservations set hold_expires_at = now() - interval '1 minute' "
                        + "where hold_id in (select hold_id from commerce.waitlist_offers where entry_id = ?::uuid)",
                UUID.fromString(entryId));
        Call fresh = offer(shop, entryId, next, "16:00", shop.abebe(), owner);
        assertThat(fresh.status()).as(String.valueOf(fresh.body())).isEqualTo(201);
        assertThat(Instant.parse(fresh.body().get("offer").get("start").asString()))
                .isEqualTo(at(next, "16:00").toInstant());
        assertThat(openOffers(entryId)).isEqualTo(1L);
        // The ran-out offer's time is free again.
        assertThat(starts(search(shop, next, item(shop.variant(), shop.abebe()))))
                .contains("14:00")
                .doesNotContain("16:00");

        // The person left: not waiting.
        assertThat(call(
                                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                                        "/v1/me/waitlist/" + entryId),
                                null,
                                person.token())
                        .status())
                .isEqualTo(204);
        Call left = offer(shop, entryId, next, "15:00", shop.abebe(), owner);
        assertThat(left.status()).isEqualTo(409);
        assertThat(left.text("reason")).isEqualTo("WAITLIST_NOT_WAITING");
    }

    @Test
    void onlyThoseWhoBookAtTheDeskMayOffer() throws Exception {
        Shop shop = shop();
        fullDay(shop);
        String entryId = waiting(shop, newPerson());
        LocalDate next = day().plusDays(1);

        // A viewer sees the calendar but books nothing.
        Person viewer = newMember(shop.salon(), "VIEWER");
        assertThat(times(shop, entryId, "", viewer).status()).isEqualTo(200);
        assertThat(offer(shop, entryId, next, "14:00", shop.abebe(), viewer).status())
                .isEqualTo(403);
        // A professional offers only their own time (and does not see the whole calendar's free times).
        Person sara = newMember(shop.salon(), "PROFESSIONAL");
        system.execute(
                "update team.staff set member_id = (select id from tenant.members where org_id = ? and "
                        + "role_id in (select id from tenant.roles where code = 'PROFESSIONAL') limit 1) where id = ?",
                shop.salon().id(),
                UUID.fromString(shop.sara()));
        assertThat(times(shop, entryId, "", sara).status()).isEqualTo(403);
        assertThat(offer(shop, entryId, next, "14:00", shop.abebe(), sara).status())
                .isEqualTo(403);
        Call own = offer(shop, entryId, next, "14:00", shop.sara(), sara);
        assertThat(own.status()).as(String.valueOf(own.body())).isEqualTo(201);
        assertThat(own.body().get("offer").get("staffName").asString()).isEqualTo("Sara");
        // The front desk may.
        Person desk = newMember(shop.salon(), "RECEPTIONIST");
        Call open = offer(shop, entryId, next, "15:00", shop.abebe(), desk);
        assertThat(open.status()).isEqualTo(409);
        assertThat(open.text("reason")).isEqualTo("WAITLIST_OFFER_OPEN");
        // Without a token: no.
        assertThat(call(
                                post(shop.salon().path("/waitlist/" + entryId + "/offer")),
                                Map.of(
                                        "start", at(next, "15:00").toInstant().toString(),
                                        "staffId", shop.abebe()),
                                null)
                        .status())
                .isEqualTo(401);
    }

    @Test
    void aNormalBookingAndAnOfferByHandForTheSameTimeCannotBothWin() throws Exception {
        Shop shop = shop();
        fullDay(shop);
        LocalDate next = day().plusDays(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (String time : List.of("09:00", "12:00", "15:00")) {
                String entryId = waiting(shop, newPerson());
                CountDownLatch go = new CountDownLatch(1);
                Callable<Call> byHand = () -> {
                    go.await();
                    return offer(
                            shop,
                            entryId,
                            next,
                            time,
                            shop.abebe(),
                            shop.salon().owner());
                };
                Callable<Call> booking = () -> {
                    go.await();
                    return call(
                            post("/v1/public/locations/" + shop.salon().location1() + "/holds"),
                            Map.of(
                                    "items",
                                    List.of(item(shop.variant(), shop.abebe())),
                                    "start",
                                    at(next, time).toInstant().toString()),
                            null);
                };
                Future<Call> a = pool.submit(byHand);
                Future<Call> b = pool.submit(booking);
                go.countDown();
                Call offered = a.get();
                Call held = b.get();
                assertThat(List.of(offered.status(), held.status()))
                        .as(time + ": " + offered.body() + " / " + held.body())
                        .containsExactlyInAnyOrder(201, 409);
                Call lost = offered.status() == 409 ? offered : held;
                assertThat(lost.text("code")).isEqualTo("SLOT_TAKEN");
                assertThat(openOffers(entryId)).isEqualTo(offered.status() == 201 ? 1L : 0L);
                // One reservation holds Abebe at that time, never two.
                assertThat(count(
                                "select count(*) from scheduling.schedule_reservations where staff_id = ?::uuid and "
                                        + "status in ('HELD', 'CONFIRMED') and during && tstzrange(?::timestamptz, "
                                        + "?::timestamptz)",
                                UUID.fromString(shop.abebe()),
                                at(next, time),
                                at(next, time).plusMinutes(60)))
                        .isEqualTo(1L);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void theSweepAndAnOfferByHandForTheSameEntryCannotBothOffer() throws Exception {
        Shop shop = shop();
        String appointment = fullDay(shop);
        Person person = newPerson();
        String entryId = waiting(shop, person);
        LocalDate next = day().plusDays(1);
        // The full day's 10:00 frees up, so the sweep has a time inside the wishes to offer; the desk offers another.
        assertThat(call(
                                post(shop.salon().path("/appointments/" + appointment + "/cancel")),
                                Map.of(),
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(200);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch go = new CountDownLatch(1);
            Future<Call> byHand = pool.submit(() -> {
                go.await();
                return offer(
                        shop, entryId, next, "14:00", shop.abebe(), shop.salon().owner());
            });
            Future<Integer> swept = pool.submit(() -> {
                go.await();
                return waitlist.sweep(Instant.now());
            });
            go.countDown();
            Call offered = byHand.get();
            swept.get();
            // Whoever won, the entry has exactly one open offer and one held time.
            if (offered.status() != 201) {
                assertThat(offered.status()).as(String.valueOf(offered.body())).isEqualTo(409);
                assertThat(offered.text("reason")).isEqualTo("WAITLIST_OFFER_OPEN");
            }
            assertThat(openOffers(entryId)).isEqualTo(1L);
            assertThat(entry(person, entryId).get("status").asString()).isEqualTo("OFFERED");
            assertThat(count(
                            "select count(*) from scheduling.holds h join commerce.waitlist_offers o on o.hold_id = h.id "
                                    + "where o.entry_id = ?::uuid and h.status = 'ACTIVE'",
                            UUID.fromString(entryId)))
                    .isEqualTo(1L);
        } finally {
            pool.shutdownNow();
        }
    }
}
