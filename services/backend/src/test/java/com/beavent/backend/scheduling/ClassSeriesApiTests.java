package com.beavent.backend.scheduling;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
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
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;

/**
 * Classes (plan step 6.7): a recurring class holds its instructor and room in the reservation ledger the appointment
 * engine reads, so a class and an appointment can never take the same person or room. Dates are relative to the day the
 * test runs on, never to the time of day.
 */
class ClassSeriesApiTests extends SchedulingTestSupport {

    record Room(String id, String name) {}

    // --- set-up -------------------------------------------------------------------------------------------------

    String path(Salon salon, String rest) {
        return salon.path("/events" + rest);
    }

    Room room(Shop shop, String name, int units, Integer capacity) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("locationId", shop.salon().location1());
        body.put("name", name);
        body.put("kind", "ROOM");
        body.put("units", units);
        if (capacity != null) body.put("capacity", capacity);
        Call c = call(
                post(shop.salon().path("/resources")),
                body,
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        return new Room(c.text("id"), name);
    }

    String classEvent(Salon salon, String title) throws Exception {
        Call c = call(
                post(path(salon, "")),
                Map.of("title", title, "category", "SPORTS", "kind", "CLASS_SERIES", "sourceLanguage", "en"),
                salon.owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        assertThat(c.text("kind")).isEqualTo("CLASS_SERIES");
        return c.text("id");
    }

    Call pattern(Salon salon, String id, Map<String, Object> pattern) throws Exception {
        Map<String, Object> body = new HashMap<>(pattern);
        body.putIfAbsent("timezone", "Africa/Addis_Ababa");
        return call(put(path(salon, "/" + id + "/pattern")), body, salon.owner().token());
    }

    /** One date a day for {@code count} days from {@code from}, at {@code time} for {@code minutes}. */
    Call daily(Salon salon, String id, LocalDate from, int count, String time, int minutes) throws Exception {
        return pattern(
                salon,
                id,
                Map.of(
                        "frequency", "DAILY",
                        "startsOn", from.toString(),
                        "count", count,
                        "startTime", time,
                        "durationMinutes", minutes));
    }

    Call saveClass(Shop shop, String id, String instructor, Room room, Integer capacity) throws Exception {
        return saveClass(shop.salon(), shop.salon().owner().token(), id, instructor, room, capacity);
    }

    Call saveClass(Salon salon, String token, String id, String instructor, Room room, Integer capacity)
            throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("locationId", salon.location1());
        body.put("instructorStaffId", instructor);
        body.put("roomResourceId", room.id());
        if (capacity != null) body.put("capacity", capacity);
        return call(put(path(salon, "/" + id + "/class")), body, token);
    }

    /** A class of {@code count} daily dates from {@code from}, held by this instructor in this room. */
    String heldClass(
            Shop shop, String title, String instructor, Room room, LocalDate from, int count, String time, int minutes)
            throws Exception {
        String id = classEvent(shop.salon(), title);
        assertThat(daily(shop.salon(), id, from, count, time, minutes).status()).isEqualTo(200);
        Call saved = saveClass(shop, id, instructor, room, null);
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        return id;
    }

    /** A class that is tried; the answer is returned whatever it is. */
    Call tryClass(
            Shop shop, String title, String instructor, Room room, LocalDate from, int count, String time, int minutes)
            throws Exception {
        String id = classEvent(shop.salon(), title);
        assertThat(daily(shop.salon(), id, from, count, time, minutes).status()).isEqualTo(200);
        return saveClass(shop, id, instructor, room, null);
    }

    JsonNode classOf(Shop shop, String id) throws Exception {
        Call c = call(
                get(path(shop.salon(), "/" + id + "/class")),
                null,
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    int held(String eventId, String kind) {
        return system.resultQuery("""
                        SELECT count(*) FROM scheduling.schedule_reservations r
                          JOIN scheduling.occurrence_assignments a ON a.id = r.occurrence_assignment_id
                          JOIN events.occurrences o ON o.id = a.occurrence_id
                         WHERE o.event_id = ?::uuid AND r.kind = ? AND r.status = 'CONFIRMED'
                        """, eventId, kind).fetchOne(0, Integer.class);
    }

    int reservationsOf(String staffId) {
        return system.resultQuery(
                        "SELECT count(*) FROM scheduling.schedule_reservations WHERE staff_id = ?::uuid", staffId)
                .fetchOne(0, Integer.class);
    }

    String moderator() throws Exception {
        Person person = newPerson();
        UUID user = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, user)
                .set(USER_STAFF_ROLES.ROLE_CODE, "MODERATOR")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        return signInWithOtp(person.phone(), "ADMIN_CONSOLE").text("accessToken");
    }

    /** Writes the page, adds a free drop-in ticket and gets the class approved: it is on sale. */
    void publish(Shop shop, String id) throws Exception {
        Salon salon = shop.salon();
        String token = salon.owner().token();
        assertThat(call(
                                put(path(salon, "/" + id + "/translations/en")),
                                Map.of("title", "Morning yoga", "summary", "Wake up slowly.", "description", "Mats."),
                                token)
                        .status())
                .isEqualTo(200);
        Call type = call(
                post(path(salon, "/" + id + "/ticket-types")),
                Map.of("name", Map.of("en", "Drop-in"), "pricing", "FREE", "priceMinor", 0, "maxPerOrder", 5),
                token);
        assertThat(type.status()).as(String.valueOf(type.body())).isEqualTo(201);
        Call submitted = call(post(path(salon, "/" + id + "/submit")), Map.of(), token);
        assertThat(submitted.status()).as(String.valueOf(submitted.body())).isEqualTo(200);
        if (submitted.text("status").equals("PENDING_REVIEW")) {
            assertThat(call(
                                    post("/v1/admin/events/" + id + "/decision"),
                                    Map.of("decision", "APPROVE", "reason", "Clear and complete."),
                                    moderator())
                            .status())
                    .isEqualTo(200);
        }
        Call event = call(get(path(salon, "/" + id)), null, token);
        assertThat(event.text("status")).isEqualTo("PUBLISHED");
    }

    /** Books an appointment with this person at that time (the haircut of the shop) and returns its reference. */
    String appointment(Shop shop, String staffId, LocalDate date, String time) throws Exception {
        Call held = call(
                post("/v1/public/locations/" + shop.salon().location1() + "/holds"),
                Map.of(
                        "items",
                        List.of(item(shop.variant(), staffId)),
                        "start",
                        at(date, time).toInstant().toString()),
                null);
        assertThat(held.status()).as(String.valueOf(held.body())).isEqualTo(201);
        Call booked = call(
                post("/v1/me/appointments"),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "holdId", held.text("holdId"),
                        "holderKey", held.text("holderKey")),
                newPerson().token());
        assertThat(booked.status()).as(String.valueOf(booked.body())).isEqualTo(201);
        return booked.text("reference");
    }

    JsonNode clash(Call refused, String subject, String kind) {
        assertThat(refused.status()).as(String.valueOf(refused.body())).isEqualTo(409);
        assertThat(refused.text("code")).isEqualTo("SLOT_TAKEN");
        for (JsonNode c : refused.body().get("clashes")) {
            if (c.get("subject").asString().equals(subject)
                    && c.get("kind").asString().equals(kind)) return c;
        }
        throw new AssertionError("no " + subject + " " + kind + " clash in " + refused.raw());
    }

    // --- creating a class ---------------------------------------------------------------------------------------

    @Test
    void aWeeklyClassHoldsItsInstructorAndRoomOnEveryDate() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 2, 12);
        String id = classEvent(shop.salon(), "Evening yoga");

        // Nothing to hold before the dates exist.
        assertThat(saveClass(shop, id, shop.abebe(), studio, null).status()).isEqualTo(422);

        // Tuesdays and Thursdays at 18:00 for eight weeks: sixteen dates.
        LocalDate tuesday = LocalDate.now(ADDIS).plusDays(10).with(TemporalAdjusters.nextOrSame(DayOfWeek.TUESDAY));
        Call dated = pattern(
                shop.salon(),
                id,
                Map.of(
                        "frequency",
                        "WEEKLY",
                        "weekdays",
                        List.of("TU", "TH"),
                        "startsOn",
                        tuesday.toString(),
                        "count",
                        16,
                        "startTime",
                        "18:00",
                        "durationMinutes",
                        60));
        assertThat(dated.status()).as(String.valueOf(dated.body())).isEqualTo(200);
        assertThat(dated.body().get("occurrenceCount").asInt()).isEqualTo(16);
        JsonNode before = classOf(shop, id);
        assertThat(before.get("dates")).hasSize(16);
        assertThat(before.path("instructor").isObject()).isFalse();
        assertThat(readiness(shop, id, "CLASS")).isFalse();

        // The room's size limits the places; a class needs a limit.
        assertThat(saveClass(shop, id, shop.abebe(), studio, 15).status()).isEqualTo(422);
        Call saved = saveClass(shop, id, shop.abebe(), studio, null);
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        assertThat(saved.body().get("capacity").asInt()).isEqualTo(12);
        assertThat(saved.body().get("instructor").get("name").asString()).isEqualTo("Abebe");
        assertThat(saved.body().get("room").get("name").asString()).isEqualTo("Studio");
        assertThat(saved.body().get("room").get("capacity").asInt()).isEqualTo(12);
        assertThat(saved.body().get("locationId").asString())
                .isEqualTo(shop.salon().location1().toString());
        assertThat(saved.body().get("dates")).hasSize(16);
        for (JsonNode date : saved.body().get("dates")) {
            assertThat(date.get("instructor").get("name").asString()).isEqualTo("Abebe");
            assertThat(date.get("room").get("name").asString()).isEqualTo("Studio");
            assertThat(date.get("substitute").asBoolean()).isFalse();
            assertThat(date.get("spotsLeft").asInt()).isEqualTo(12);
        }
        assertThat(readiness(shop, id, "CLASS")).isTrue();
        assertThat(readiness(shop, id, "VENUE")).isTrue();

        // The instructor is held once per date and the room whole (both of its units) once per date.
        assertThat(held(id, "STAFF")).isEqualTo(16);
        assertThat(held(id, "RESOURCE")).isEqualTo(32);

        // The class sells the places of the room, no more.
        Call capacity = call(
                put(path(shop.salon(), "/" + id + "/capacity")),
                Map.of("total", 20, "pools", List.of()),
                shop.salon().owner().token());
        assertThat(capacity.status()).isEqualTo(400);
        assertThat(call(
                                put(path(shop.salon(), "/" + id + "/capacity")),
                                Map.of("pools", List.of()),
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(shop.salon(), "/" + id + "/capacity")),
                                Map.of("total", 8, "pools", List.of()),
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(200);
        assertThat(classOf(shop, id).get("dates").get(0).get("spotsLeft").asInt())
                .isEqualTo(8);

        // A class has no single date and no place of its own to pick: the class step gives both.
        assertThat(call(
                                put(path(shop.salon(), "/" + id + "/schedule")),
                                Map.of(
                                        "startsAt",
                                                Instant.now()
                                                        .plusSeconds(86_400 * 20)
                                                        .toString(),
                                        "endsAt",
                                                Instant.now()
                                                        .plusSeconds(86_400 * 20 + 3600)
                                                        .toString(),
                                        "timezone", "Africa/Addis_Ababa"),
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(shop.salon(), "/" + id + "/venue")),
                                Map.of("locationId", shop.salon().location2().toString()),
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(400);

        // Dating it again replaces the dates and holds the instructor and room again, with no leftovers.
        assertThat(daily(shop.salon(), id, tuesday, 4, "18:00", 60).status()).isEqualTo(200);
        assertThat(held(id, "STAFF")).isEqualTo(4);
        assertThat(held(id, "RESOURCE")).isEqualTo(8);
        assertThat(reservationsOf(shop.abebe())).isEqualTo(4);

        // A draft that is deleted lets everything go.
        assertThat(call(
                                delete(path(shop.salon(), "/" + id)),
                                null,
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(204);
        assertThat(reservationsOf(shop.abebe())).isZero();
    }

    boolean readiness(Shop shop, String id, String code) throws Exception {
        Call e = call(
                get(path(shop.salon(), "/" + id)), null, shop.salon().owner().token());
        for (JsonNode c : e.body().get("readiness")) {
            if (c.get("code").asString().equals(code)) return c.get("met").asBoolean();
        }
        throw new AssertionError("no readiness item " + code);
    }

    // --- what clashes -------------------------------------------------------------------------------------------

    @Test
    void aClassIsNotMadeOverAnAppointmentABlockTimeOffAClosureOrAnotherClass() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        Room loft = room(shop, "Loft", 1, 10);
        LocalDate day = day();

        // An appointment of the instructor, even when the class only overlaps its end.
        String reference = appointment(shop, shop.abebe(), day, "10:00");
        Call overAppointment = tryClass(shop, "Early class", shop.abebe(), studio, day, 1, "10:30", 60);
        JsonNode appointmentClash = clash(overAppointment, "INSTRUCTOR", "APPOINTMENT");
        assertThat(appointmentClash.get("label").asString()).isEqualTo(reference);
        assertThat(overAppointment.text("detail")).contains("The instructor has an appointment");

        // Looking first says the same, and saves nothing.
        String probe = classEvent(shop.salon(), "Probe");
        assertThat(daily(shop.salon(), probe, day, 1, "10:30", 60).status()).isEqualTo(200);
        Call check = call(
                post(path(shop.salon(), "/" + probe + "/class/check")),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "instructorStaffId", shop.abebe(),
                        "roomResourceId", studio.id()),
                shop.salon().owner().token());
        assertThat(check.status()).as(String.valueOf(check.body())).isEqualTo(200);
        assertThat(check.body().get("ok").asBoolean()).isFalse();
        assertThat(check.body().get("clashes").get(0).get("kind").asString()).isEqualTo("APPOINTMENT");
        assertThat(held(probe, "STAFF")).isZero();
        Call free = call(
                post(path(shop.salon(), "/" + probe + "/class/check")),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "instructorStaffId", shop.sara(),
                        "roomResourceId", studio.id()),
                shop.salon().owner().token());
        assertThat(free.body().get("ok").asBoolean()).isTrue();

        // A block in the calendar (a break, a meeting).
        blockStaff(shop, shop.sara(), day, "13:00", "14:00");
        clash(tryClass(shop, "Lunch class", shop.sara(), studio, day, 1, "13:30", 60), "INSTRUCTOR", "BLOCK");

        // Approved time off, over two days.
        UUID sara = UUID.fromString(shop.sara());
        system.execute(
                "insert into team.time_off (org_id, staff_id, during, kind, status)"
                        + " values (?, ?, tstzrange(?::timestamptz, ?::timestamptz), 'ANNUAL', 'APPROVED')",
                shop.salon().id(),
                sara,
                at(day.plusDays(1), "00:00"),
                at(day.plusDays(3), "00:00"));
        clash(
                tryClass(shop, "Leave class", shop.sara(), studio, day.plusDays(2), 1, "15:00", 60),
                "INSTRUCTOR",
                "TIME_OFF");

        // The place is closed.
        system.execute(
                "insert into tenant.location_closures (org_id, location_id, closed_during, reason)"
                        + " values (?, ?, tstzrange(?::timestamptz, ?::timestamptz), 'Holiday')",
                shop.salon().id(),
                shop.salon().location1(),
                at(day.plusDays(4), "00:00"),
                at(day.plusDays(5), "00:00"));
        JsonNode closed = clash(
                tryClass(shop, "Closed class", shop.abebe(), studio, day.plusDays(4), 1, "12:00", 60),
                "PLACE",
                "CLOSED");
        assertThat(closed.get("label").asString()).isEqualTo("Holiday");

        // The room is blocked (maintenance of one unit still takes the room).
        blockResource(shop, studio.id(), 1, day.plusDays(6), "09:00", "12:00");
        clash(tryClass(shop, "Mat class", shop.abebe(), studio, day.plusDays(6), 1, "10:00", 60), "ROOM", "BLOCK");

        // Another class: the same instructor in another room, the same room with another instructor.
        String first = heldClass(shop, "Vinyasa", shop.abebe(), studio, day.plusDays(7), 1, "15:00", 60);
        JsonNode sameInstructor = clash(
                tryClass(shop, "Pilates", shop.abebe(), loft, day.plusDays(7), 1, "15:30", 60), "INSTRUCTOR", "CLASS");
        assertThat(sameInstructor.get("label").asString()).isEqualTo("Vinyasa");
        assertThat(sameInstructor.get("otherEventId").asString()).isEqualTo(first);
        clash(tryClass(shop, "Stretch", shop.sara(), studio, day.plusDays(7), 1, "14:30", 60), "ROOM", "CLASS");
        // Back to back is fine: it ends when the other starts.
        assertThat(tryClass(shop, "After Vinyasa", shop.abebe(), studio, day.plusDays(7), 1, "16:00", 60)
                        .status())
                .isEqualTo(200);

        // A refused class leaves nothing held.
        assertThat(held(first, "STAFF")).isEqualTo(1);
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM scheduling.schedule_reservations WHERE staff_id = ?::uuid"
                                        + " AND occurrence_assignment_id IS NOT NULL",
                                shop.abebe())
                        .fetchOne(0, Integer.class))
                .as("only the two classes that were made hold Abebe, never one that was refused")
                .isEqualTo(2);
    }

    // --- the booking engine -------------------------------------------------------------------------------------

    @Test
    void theAvailabilityEngineSeesAClassAsBusyTimeUntilItIsCancelled() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        Call mat = service(
                shop.salon(),
                "Mat session",
                List.of(variant(60, 0, null, List.of(Map.of("resourceId", studio.id(), "units", 1)))),
                null);
        String matVariant = mat.body().get("variants").get(0).get("id").asString();
        staff(shop.salon(), "Dawit", List.of(mat.text("id")), 3);

        LocalDate day = day();
        assertThat(starts(search(shop, day, item(shop.variant(), shop.abebe()))))
                .contains("10:00");
        assertThat(starts(search(shop, day, item(matVariant, null)))).contains("10:00");

        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day, 3, "10:00", 60);

        // The instructor is busy while the class runs; the person who is free is offered instead.
        List<String> abebe = starts(search(shop, day, item(shop.variant(), shop.abebe())));
        assertThat(abebe).doesNotContain("09:30", "10:00", "10:30").contains("11:00");
        assertThat(staffOf(search(shop, day, item(shop.variant(), null)), "10:00", 0))
                .isEqualTo(shop.sara());
        // The room is busy too: a service that needs it is not offered then, though its staff member is free.
        assertThat(starts(search(shop, day, item(matVariant, null)))).doesNotContain("10:00", "10:30");

        // Nobody can hold the time for an appointment.
        Call held = call(
                post("/v1/public/locations/" + shop.salon().location1() + "/holds"),
                Map.of(
                        "items",
                        List.of(item(shop.variant(), shop.abebe())),
                        "start",
                        at(day, "10:00").toInstant().toString()),
                null);
        assertThat(held.status()).isEqualTo(409);
        assertThat(held.text("code")).isEqualTo("SLOT_TAKEN");

        // The class is on sale; a person takes a place on its first date.
        publish(shop, id);
        JsonNode dates = classOf(shop, id).get("dates");
        String firstDate = dates.get(0).get("occurrenceId").asString();
        String secondDate = dates.get(1).get("occurrenceId").asString();
        Person holder = newPerson();
        String slug = slug(shop, id);
        Call order = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug",
                        organizerSlug(shop),
                        "eventSlug",
                        slug,
                        "occurrenceId",
                        firstDate,
                        "items",
                        List.of(Map.of("ticketTypeId", dropIn(shop, id), "quantity", 1))),
                holder.token());
        assertThat(order.status()).as(String.valueOf(order.body())).isEqualTo(201);

        // Cancelling one date lets go of its instructor and room, and only of that date's.
        Call cancelled = call(
                post(path(shop.salon(), "/" + id + "/cancel")),
                Map.of("occurrenceId", firstDate, "reason", "The studio is being painted."),
                stepUp(shop.salon().owner()));
        assertThat(cancelled.status()).as(String.valueOf(cancelled.body())).isEqualTo(200);
        assertThat(cancelled.text("kind")).isEqualTo("CANCEL");
        assertThat(held(id, "STAFF")).isEqualTo(2);
        assertThat(held(id, "RESOURCE")).isEqualTo(2);
        assertThat(starts(search(shop, day, item(shop.variant(), shop.abebe()))))
                .contains("10:00", "10:30");
        assertThat(starts(search(shop, day, item(matVariant, null)))).contains("10:00");
        assertThat(starts(search(shop, day.plusDays(1), item(shop.variant(), shop.abebe()))))
                .doesNotContain("10:00");
        // The person's place on that date is taken back (a free ticket has nothing to refund).
        assertThat(system.resultQuery("SELECT status FROM events.tickets WHERE order_id = ?::uuid", order.text("id"))
                        .fetchOne(0, String.class))
                .isEqualTo("CANCELLED");
        JsonNode after = classOf(shop, id).get("dates");
        assertThat(after.get(0).get("status").asString()).isEqualTo("CANCELLED");
        assertThat(after.get(1).get("occurrenceId").asString()).isEqualTo(secondDate);
        assertThat(after.get(1).get("status").asString()).isNotEqualTo("CANCELLED");

        // A cancelled date cannot be given a substitute.
        Call changed = call(
                put(path(shop.salon(), "/" + id + "/class/dates/" + firstDate)),
                Map.of("instructorStaffId", shop.sara()),
                shop.salon().owner().token());
        assertThat(changed.status()).isEqualTo(409);

        // Cancelling the whole class lets go of every date that is left.
        assertThat(call(
                                post(path(shop.salon(), "/" + id + "/cancel")),
                                Map.of(),
                                stepUp(shop.salon().owner()))
                        .status())
                .isEqualTo(200);
        assertThat(held(id, "STAFF")).isZero();
        assertThat(starts(search(shop, day.plusDays(1), item(shop.variant(), shop.abebe()))))
                .contains("10:00");
    }

    String organizerSlug(Shop shop) {
        return system.resultQuery(
                        "SELECT slug::text FROM tenant.organizations WHERE id = ?",
                        shop.salon().id())
                .fetchOne(0, String.class);
    }

    String slug(Shop shop, String id) {
        return system.resultQuery("SELECT slug::text FROM events.events WHERE id = ?::uuid", id)
                .fetchOne(0, String.class);
    }

    String dropIn(Shop shop, String id) {
        return system.resultQuery("SELECT id::text FROM events.ticket_types WHERE event_id = ?::uuid LIMIT 1", id)
                .fetchOne(0, String.class);
    }

    // --- the database is the last word --------------------------------------------------------------------------

    @Test
    void theLedgerRefusesADoubleBookingEvenWhenTwoClassesRaceForTheSameInstructor() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        Room loft = room(shop, "Loft", 1, 10);
        LocalDate day = day();

        // The exclusion constraint itself: a block cannot overlap a class's reservation, whatever the code above says.
        heldClass(shop, "Morning yoga", shop.abebe(), studio, day, 1, "10:00", 60);
        assertThatThrownBy(() -> blockStaff(shop, shop.abebe(), day, "10:30", "11:30"))
                .hasStackTraceContaining("exclusion constraint");
        assertThatThrownBy(() -> blockResource(shop, studio.id(), 1, day, "09:30", "10:30"))
                .hasStackTraceContaining("exclusion constraint");

        // Two classes made at the same moment for the same instructor: one is held, the other is refused.
        String a = classEvent(shop.salon(), "Class A");
        String b = classEvent(shop.salon(), "Class B");
        for (String id : List.of(a, b)) {
            assertThat(daily(shop.salon(), id, day.plusDays(2), 3, "15:00", 60).status())
                    .isEqualTo(200);
        }
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> answers = new ArrayList<>();
            List<Room> rooms = List.of(studio, loft);
            List<String> ids = List.of(a, b);
            for (int i = 0; i < 2; i++) {
                int n = i;
                Callable<Call> save = () -> {
                    go.await();
                    return saveClass(shop, ids.get(n), shop.sara(), rooms.get(n), null);
                };
                answers.add(pool.submit(save));
            }
            go.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (Future<Call> f : answers) {
                Call c = f.get();
                statuses.add(c.status());
                // The loser of a real race is refused cleanly: the clash check names it SLOT_TAKEN, or the database
                // settles
                // it first with a deadlock/serialization failure (CONCURRENT_UPDATE, "please retry"); which comes first
                // is
                // the database's timing, so both are accepted. What must hold is one winner, one 409 and one holder.
                if (c.status() == 409) assertThat(c.text("code")).isIn("SLOT_TAKEN", "CONCURRENT_UPDATE");
            }
            assertThat(statuses).containsExactlyInAnyOrder(200, 409);
        } finally {
            pool.shutdownNow();
        }
        assertThat(reservationsOf(shop.sara()))
                .as("one class holds Sara, three dates")
                .isEqualTo(3);
    }

    // --- one date: a substitute, a new time ---------------------------------------------------------------------

    @Test
    void aSubstituteInstructorOrRoomTakesOneDateAndTheSeriesStaysAsItWas() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        Room small = room(shop, "Small room", 1, 4);
        Room loft = room(shop, "Loft", 1, 12);
        LocalDate day = day();
        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day, 3, "10:00", 60);
        JsonNode dates = classOf(shop, id).get("dates");
        String second = dates.get(1).get("occurrenceId").asString();
        Salon salon = shop.salon();
        String owner = salon.owner().token();
        String url = path(salon, "/" + id + "/class/dates/" + second);

        // Sara teaches the second date; the series' instructor is free then, and she is busy.
        Call sub = call(put(url), Map.of("instructorStaffId", shop.sara()), owner);
        assertThat(sub.status()).as(String.valueOf(sub.body())).isEqualTo(200);
        JsonNode view = sub.body().get("dates");
        assertThat(view.get(0).get("instructor").get("name").asString()).isEqualTo("Abebe");
        assertThat(view.get(0).get("substitute").asBoolean()).isFalse();
        assertThat(view.get(1).get("instructor").get("name").asString()).isEqualTo("Sara");
        assertThat(view.get(1).get("substitute").asBoolean()).isTrue();
        assertThat(view.get(2).get("instructor").get("name").asString()).isEqualTo("Abebe");
        assertThat(sub.body().get("instructor").get("name").asString())
                .as("the series keeps its own instructor")
                .isEqualTo("Abebe");
        assertThat(starts(search(shop, day.plusDays(1), item(shop.variant(), shop.abebe()))))
                .contains("10:00");
        assertThat(starts(search(shop, day.plusDays(1), item(shop.variant(), shop.sara()))))
                .doesNotContain("10:00");
        assertThat(held(id, "STAFF")).isEqualTo(3);

        // A substitute who is busy then is refused with what clashes, and the date keeps its teacher.
        appointment(shop, shop.abebe(), day.plusDays(1), "10:00");
        Call busy = call(put(url), Map.of("instructorStaffId", shop.abebe()), owner);
        clash(busy, "INSTRUCTOR", "APPOINTMENT");
        assertThat(classOf(shop, id)
                        .get("dates")
                        .get(1)
                        .get("instructor")
                        .get("name")
                        .asString())
                .isEqualTo("Sara");

        // Putting Abebe back is refused for the same reason; with Sara kept it is a no-change request for the room.
        Call roomChange = call(put(url), Map.of("roomResourceId", loft.id()), owner);
        assertThat(roomChange.status()).as(String.valueOf(roomChange.body())).isEqualTo(200);
        assertThat(roomChange.body().get("dates").get(1).get("room").get("name").asString())
                .isEqualTo("Loft");
        assertThat(roomChange.body().get("dates").get(1).get("substitute").asBoolean())
                .isTrue();
        // A room that holds fewer people than the class sells is refused.
        assertThat(call(put(url), Map.of("roomResourceId", small.id()), owner).status())
                .isEqualTo(422);
        // The series' own room again: the date's room is back, Sara still teaches it.
        Call back = call(put(url), Map.of("roomResourceId", studio.id()), owner);
        assertThat(back.status()).isEqualTo(200);
        assertThat(back.body().get("dates").get(1).get("room").get("name").asString())
                .isEqualTo("Studio");
        assertThat(back.body().get("dates").get(1).get("substitute").asBoolean())
                .isTrue();

        // Someone from another organization is not an instructor here, and an empty change is no change.
        Shop other = shop();
        assertThat(call(put(url), Map.of("instructorStaffId", other.abebe()), owner)
                        .status())
                .isEqualTo(422);
        assertThat(call(put(url), Map.of(), owner).status()).isEqualTo(400);
        assertThat(call(
                                put(path(salon, "/" + id + "/class/dates/" + UUID.randomUUID())),
                                Map.of("instructorStaffId", shop.sara()),
                                owner)
                        .status())
                .isEqualTo(404);
    }

    @Test
    void postponingADateMovesItsInstructorAndRoomOrIsRefusedWithWhatClashes() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        LocalDate day = day();
        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day, 3, "10:00", 60);
        publish(shop, id);
        String third = classOf(shop, id).get("dates").get(2).get("occurrenceId").asString();
        Salon salon = shop.salon();
        String owner = salon.owner().token();
        LocalDate date = day.plusDays(2);

        // Over an appointment of the instructor: refused, and the date stays where it was.
        appointment(shop, shop.abebe(), date, "14:00");
        Call refused = call(
                post(path(salon, "/" + id + "/postpone")),
                Map.of(
                        "occurrenceId", third,
                        "startsAt", at(date, "14:00").toInstant().toString(),
                        "endsAt", at(date, "15:00").toInstant().toString()),
                stepUp(salon.owner()));
        clash(refused, "INSTRUCTOR", "APPOINTMENT");
        assertThat(system.resultQuery("SELECT starts_at FROM events.occurrences WHERE id = ?::uuid", third)
                        .fetchOne(0, java.time.OffsetDateTime.class)
                        .toInstant())
                .isEqualTo(at(date, "10:00").toInstant());

        // To a free time: the instructor and room are held at the new time and free at the old one.
        Call moved = call(
                post(path(salon, "/" + id + "/postpone")),
                Map.of(
                        "occurrenceId", third,
                        "startsAt", at(date, "16:00").toInstant().toString(),
                        "endsAt", at(date, "17:00").toInstant().toString()),
                stepUp(salon.owner()));
        assertThat(moved.status()).as(String.valueOf(moved.body())).isEqualTo(200);
        assertThat(starts(search(shop, date, item(shop.variant(), shop.abebe()))))
                .contains("10:00");
        assertThat(starts(search(shop, date, item(shop.variant(), shop.abebe()))))
                .doesNotContain("16:00", "16:30");
        assertThat(held(id, "STAFF")).isEqualTo(3);
        assertThat(held(id, "RESOURCE")).isEqualTo(3);
    }

    // --- places per date ----------------------------------------------------------------------------------------

    @Test
    void everyDateSellsItsOwnPlacesAndNeverMoreThanTheRoomHolds() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 3);
        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day(), 3, "10:00", 60);
        publish(shop, id);
        JsonNode dates = classOf(shop, id).get("dates");
        String first = dates.get(0).get("occurrenceId").asString();
        String second = dates.get(1).get("occurrenceId").asString();
        String ticket = dropIn(shop, id);
        String slug = slug(shop, id);
        String organizer = organizerSlug(shop);

        List<Person> buyers = new ArrayList<>();
        for (int i = 0; i < 7; i++) buyers.add(newPerson());
        ExecutorService pool = Executors.newFixedThreadPool(7);
        List<Integer> statuses = new ArrayList<>();
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> answers = new ArrayList<>();
            for (Person buyer : buyers) {
                answers.add(pool.submit(() -> {
                    go.await();
                    return call(
                            post("/v1/me/event-orders"),
                            Map.of(
                                    "organizerSlug", organizer,
                                    "eventSlug", slug,
                                    "occurrenceId", first,
                                    "items", List.of(Map.of("ticketTypeId", ticket, "quantity", 1))),
                            buyer.token());
                }));
            }
            go.countDown();
            for (Future<Call> f : answers) {
                Call c = f.get();
                statuses.add(c.status());
                if (c.status() != 201) assertThat(c.text("code")).isEqualTo("SOLD_OUT");
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(statuses.stream().filter(s -> s == 201).count()).isEqualTo(3);
        assertThat(statuses.stream().filter(s -> s == 409).count()).isEqualTo(4);

        // The first date is full and the second has all its places: the limit is per date.
        JsonNode view = classOf(shop, id).get("dates");
        assertThat(view.get(0).get("spotsLeft").asInt()).isZero();
        assertThat(view.get(1).get("spotsLeft").asInt()).isEqualTo(3);
        assertThat(system.resultQuery(
                                "SELECT sold FROM events.inventory_buckets WHERE occurrence_id = ?::uuid AND scope = 'OCCURRENCE'",
                                first)
                        .fetchOne(0, Integer.class))
                .isEqualTo(3);
        Call other = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug", organizer,
                        "eventSlug", slug,
                        "occurrenceId", second,
                        "items", List.of(Map.of("ticketTypeId", ticket, "quantity", 3))),
                newPerson().token());
        assertThat(other.status()).as(String.valueOf(other.body())).isEqualTo(201);

        // The page says who teaches, where, and the places left on each date.
        Call page = call(get("/v1/public/events/" + organizer + "/" + slug), null, null);
        assertThat(page.status()).isEqualTo(200);
        JsonNode info = page.body().get("classInfo");
        assertThat(info.get("instructorName").asString()).isEqualTo("Abebe");
        assertThat(info.get("roomName").asString()).isEqualTo("Studio");
        assertThat(info.get("capacity").asInt()).isEqualTo(3);
        assertThat(info.get("dates")).hasSize(3);
        assertThat(info.get("dates").get(0).get("spotsLeft").asInt()).isZero();
        assertThat(info.get("dates").get(1).get("spotsLeft").asInt()).isZero();
        assertThat(info.get("dates").get(2).get("spotsLeft").asInt()).isEqualTo(3);
        assertThat(page.body().get("place").get("landmark").asString()).isEqualTo("Near Edna Mall");
    }

    @Test
    void aClassOutsideTheInstructorsWorkingHoursIsWarnedAboutNotRefused() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        String owner = shop.salon().owner().token();
        // The instructor works 09:00-18:00: ten o'clock is inside, eleven at night is not.
        String inside = classEvent(shop.salon(), "Morning yoga");
        assertThat(daily(shop.salon(), inside, day(), 2, "10:00", 60).status()).isEqualTo(200);
        String late = classEvent(shop.salon(), "Late yoga");
        assertThat(daily(shop.salon(), late, day(), 2, "23:00", 60).status()).isEqualTo(200);
        Map<String, Object> setup = Map.of(
                "locationId", shop.salon().location1(),
                "instructorStaffId", shop.abebe(),
                "roomResourceId", studio.id());

        Call fine = call(post(path(shop.salon(), "/" + inside + "/class/check")), setup, owner);
        assertThat(fine.status()).as(String.valueOf(fine.body())).isEqualTo(200);
        assertThat(fine.body().get("ok").asBoolean()).isTrue();
        assertThat(fine.body().get("outsideHours")).isEmpty();

        Call warned = call(post(path(shop.salon(), "/" + late + "/class/check")), setup, owner);
        assertThat(warned.status()).as(String.valueOf(warned.body())).isEqualTo(200);
        assertThat(warned.body().get("ok").asBoolean())
                .as("a warning, not a clash")
                .isTrue();
        assertThat(warned.body().get("outsideHours")).hasSize(2);
        // And it can still be saved.
        assertThat(saveClass(shop.salon(), owner, late, shop.abebe(), studio, null)
                        .status())
                .isEqualTo(200);
    }

    @Test
    void theBusinessCalendarShowsClassDatesInTheInstructorsColumnAndHearsAboutEveryChange() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        LocalDate day = day();
        String owner = shop.salon().owner().token();
        MvcResult stream = mvc.perform(get(shop.salon()
                                .path("/calendar/stream?locationId="
                                        + shop.salon().location1()))
                        .header("Authorization", "Bearer " + owner))
                .andExpect(request().asyncStarted())
                .andReturn();
        CalendarStreamTests.waitUntil(
                "ready", () -> CalendarStreamTests.content(stream).contains("event:ready"));

        // Holding the dates reaches every screen watching the location.
        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day, 2, "10:00", 60);
        publish(shop, id);
        CalendarStreamTests.waitUntil(
                "the class", () -> CalendarStreamTests.content(stream).contains("calendar.class_changed"));

        // One item for each date, in the instructor's column, with the room: not one for the instructor and one for
        // the room, and no appointment or block made of it.
        Call read = call(
                get(shop.salon().path("/calendar?locationId=" + shop.salon().location1() + "&from=" + day)),
                null,
                owner);
        assertThat(read.status()).as(String.valueOf(read.body())).isEqualTo(200);
        JsonNode classes = read.body().get("classes");
        assertThat(classes).hasSize(1);
        assertThat(classes.get(0).get("kind").asString()).isEqualTo("CLASS");
        assertThat(classes.get(0).get("staffId").asString()).isEqualTo(shop.abebe());
        assertThat(classes.get(0).get("roomName").asString()).isEqualTo("Studio");
        assertThat(classes.get(0).get("eventId").asString()).isEqualTo(id);
        assertThat(classes.get(0).get("title").get("en")).isNotNull();
        assertThat(read.body().get("appointments")).isEmpty();
        assertThat(read.body().get("blocks")).isEmpty();
        // What the business app's block needs: who teaches, the places and how many are taken.
        assertThat(classes.get(0).get("instructorName").asString()).isNotBlank();
        assertThat(classes.get(0).get("capacity").asInt()).isPositive();
        assertThat(classes.get(0).get("attendeeCount").asInt()).isZero();
        assertThat(classes.get(0).get("placesLeft").asInt())
                .isEqualTo(classes.get(0).get("capacity").asInt());
        int capacity = classes.get(0).get("capacity").asInt();
        String firstDate =
                classOf(shop, id).get("dates").get(0).get("occurrenceId").asString();
        Call bought = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug", organizerSlug(shop),
                        "eventSlug", slug(shop, id),
                        "occurrenceId", firstDate,
                        "items", List.of(Map.of("ticketTypeId", dropIn(shop, id), "quantity", 2))),
                newPerson().token());
        assertThat(bought.status()).as(String.valueOf(bought.body())).isEqualTo(201);
        JsonNode taken = call(
                        get(shop.salon()
                                .path("/calendar?locationId=" + shop.salon().location1() + "&from=" + day)),
                        null,
                        owner)
                .body()
                .get("classes")
                .get(0);
        assertThat(taken.get("capacity").asInt()).isEqualTo(capacity);
        assertThat(taken.get("placesLeft").asInt()).isEqualTo(capacity - 2);
        // The next day has the second date; a day with no class has none.
        assertThat(call(
                                get(shop.salon()
                                        .path("/calendar?locationId="
                                                + shop.salon().location1() + "&from=" + day.plusDays(1))),
                                null,
                                owner)
                        .body()
                        .get("classes"))
                .hasSize(1);
        assertThat(call(
                                get(shop.salon()
                                        .path("/calendar?locationId="
                                                + shop.salon().location1() + "&from=" + day.plusDays(2))),
                                null,
                                owner)
                        .body()
                        .get("classes"))
                .isEmpty();

        // A substitute moves the date to the other column, and tells the screens.
        String first = classOf(shop, id).get("dates").get(0).get("occurrenceId").asString();
        int heard = CalendarStreamTests.content(stream).split("calendar.class_changed", -1).length;
        assertThat(call(
                                put(path(shop.salon(), "/" + id + "/class/dates/" + first)),
                                Map.of("instructorStaffId", shop.sara()),
                                owner)
                        .status())
                .isEqualTo(200);
        CalendarStreamTests.waitUntil(
                "the substitute",
                () -> CalendarStreamTests.content(stream).split("calendar.class_changed", -1).length > heard);
        JsonNode after = call(
                        get(shop.salon()
                                .path("/calendar?locationId=" + shop.salon().location1() + "&from=" + day)),
                        null,
                        owner)
                .body()
                .get("classes");
        assertThat(after).hasSize(1);
        assertThat(after.get(0).get("staffId").asString()).isEqualTo(shop.sara());
        assertThat(after.get(0).get("substitute").asBoolean()).isTrue();

        // The date's own state and zone ride along on every item.
        assertThat(after.get(0).get("state").asString()).isEqualTo("SCHEDULED");
        assertThat(after.get(0).get("timezone").asString()).isNotBlank();

        // Cancelling the date keeps it on the calendar as CANCELLED where it was (and tells the screens), while it
        // lets go of its instructor and room.
        int heardAgain = CalendarStreamTests.content(stream).split("calendar.class_changed", -1).length;
        Call cancelled = call(
                post(path(shop.salon(), "/" + id + "/cancel")),
                Map.of("occurrenceId", first, "reason", "The studio is closed."),
                stepUp(shop.salon().owner()));
        assertThat(cancelled.status()).as(String.valueOf(cancelled.body())).isEqualTo(200);
        CalendarStreamTests.waitUntil(
                "the cancellation",
                () -> CalendarStreamTests.content(stream).split("calendar.class_changed", -1).length > heardAgain);
        JsonNode cancelledDate = call(
                        get(shop.salon()
                                .path("/calendar?locationId=" + shop.salon().location1() + "&from=" + day)),
                        null,
                        owner)
                .body()
                .get("classes");
        assertThat(cancelledDate).hasSize(1);
        assertThat(cancelledDate.get(0).get("occurrenceId").asString()).isEqualTo(first);
        assertThat(cancelledDate.get(0).get("state").asString()).isEqualTo("CANCELLED");
        // The next date is unaffected.
        assertThat(call(
                                get(shop.salon()
                                        .path("/calendar?locationId="
                                                + shop.salon().location1() + "&from=" + day.plusDays(1))),
                                null,
                                owner)
                        .body()
                        .get("classes")
                        .get(0)
                        .get("state")
                        .asString())
                .isEqualTo("SCHEDULED");
    }

    @Test
    void theHoldersOfADateAreToldOnceWhenItsInstructorOrRoomChangesAndNotWhenNothingChanged() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        Room loft = room(shop, "Loft", 1, 12);
        String id = heldClass(shop, "Morning yoga", shop.abebe(), studio, day(), 3, "10:00", 60);
        publish(shop, id);
        JsonNode dates = classOf(shop, id).get("dates");
        String first = dates.get(0).get("occurrenceId").asString();
        String second = dates.get(1).get("occurrenceId").asString();
        String ticket = dropIn(shop, id);
        Person holder = newPerson();
        Person other = newPerson();
        // The holder has two orders (three tickets) for the second date; the other person holds the first date.
        for (int quantity : new int[] {2, 1}) {
            Call order = call(
                    post("/v1/me/event-orders"),
                    Map.of(
                            "organizerSlug", organizerSlug(shop),
                            "eventSlug", slug(shop, id),
                            "occurrenceId", second,
                            "items", List.of(Map.of("ticketTypeId", ticket, "quantity", quantity))),
                    holder.token());
            assertThat(order.status()).as(String.valueOf(order.body())).isEqualTo(201);
        }
        assertThat(call(
                                post("/v1/me/event-orders"),
                                Map.of(
                                        "organizerSlug", organizerSlug(shop),
                                        "eventSlug", slug(shop, id),
                                        "occurrenceId", first,
                                        "items", List.of(Map.of("ticketTypeId", ticket, "quantity", 1))),
                                other.token())
                        .status())
                .isEqualTo(201);
        String url = path(shop.salon(), "/" + id + "/class/dates/" + second);
        String owner = shop.salon().owner().token();
        String sql = "SELECT count(*) FROM comms.notifications WHERE template_code = 'EVENT_CLASS_CHANGED'"
                + " AND org_id = ?::uuid AND recipient_user_id = (SELECT id FROM iam.users WHERE phone_e164 = ?)";
        UUID org = shop.salon().id();

        assertThat(call(put(url), Map.of("instructorStaffId", shop.sara()), owner)
                        .status())
                .isEqualTo(200);
        awaitCount(sql, 1, org, holder.phone());
        String text = system.resultQuery(
                        "SELECT data::text FROM comms.notifications WHERE template_code = 'EVENT_CLASS_CHANGED'"
                                + " AND org_id = ?::uuid AND recipient_user_id = (SELECT id FROM iam.users"
                                + " WHERE phone_e164 = ?)",
                        org,
                        holder.phone())
                .fetchOne(0, String.class);
        assertThat(text).contains("Morning yoga").contains("Sara").doesNotContain("roomName");

        // The same change again changes nothing and tells nobody; the person of another date was never told.
        assertThat(call(put(url), Map.of("instructorStaffId", shop.sara()), owner)
                        .status())
                .isEqualTo(200);
        // A different change is told again, once, for the three tickets of two orders.
        assertThat(call(put(url), Map.of("roomResourceId", loft.id()), owner).status())
                .isEqualTo(200);
        awaitCount(sql, 2, org, holder.phone());
        Thread.sleep(500);
        assertThat(count(sql, org, holder.phone())).isEqualTo(2);
        assertThat(count(sql, org, other.phone())).isZero();
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM platform.outbox WHERE event_type = 'event.class_date_changed'"
                                        + " AND payload ->> 'eventId' = ?",
                                id)
                        .fetchOne(0, Integer.class))
                .isEqualTo(2);
    }

    int count(String sql, Object... binds) {
        return system.resultQuery(sql, binds).fetchOne(0, Integer.class);
    }

    /** Waits (bounded) for the messaging worker to have written the rows. */
    void awaitCount(String sql, int expected, Object... binds) throws InterruptedException {
        for (int i = 0; i < 100 && count(sql, binds) < expected; i++) Thread.sleep(100);
        assertThat(count(sql, binds)).isEqualTo(expected);
    }

    // --- who may ------------------------------------------------------------------------------------------------

    @Test
    void onlyThoseWhoManageEventsOfTheOrganizationSetUpClasses() throws Exception {
        Shop shop = shop();
        Room studio = room(shop, "Studio", 1, 10);
        String id = classEvent(shop.salon(), "Evening yoga");
        assertThat(daily(shop.salon(), id, day().plusDays(5), 2, "18:00", 60).status())
                .isEqualTo(200);
        Salon salon = shop.salon();

        // A receptionist runs the desk, not events.
        Person desk = newMember(salon, "RECEPTIONIST");
        assertThat(call(get(path(salon, "/" + id + "/class")), null, desk.token())
                        .status())
                .isEqualTo(403);
        assertThat(saveClass(salon, desk.token(), id, shop.abebe(), studio, null)
                        .status())
                .isEqualTo(403);
        assertThat(call(
                                post(path(salon, "/" + id + "/class/check")),
                                Map.of(
                                        "locationId", salon.location1().toString(),
                                        "instructorStaffId", shop.abebe(),
                                        "roomResourceId", studio.id()),
                                desk.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(salon, "/" + id + "/class")), null, null).status())
                .isEqualTo(401);

        // An event manager sets it up and changes a date.
        Person manager = newMember(salon, "EVENT_MANAGER");
        Call saved = saveClass(salon, manager.token(), id, shop.abebe(), studio, null);
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        String date = saved.body().get("dates").get(0).get("occurrenceId").asString();
        assertThat(call(
                                put(path(salon, "/" + id + "/class/dates/" + date)),
                                Map.of("instructorStaffId", shop.sara()),
                                manager.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(
                                put(path(salon, "/" + id + "/class/dates/" + date)),
                                Map.of("instructorStaffId", shop.abebe()),
                                desk.token())
                        .status())
                .isEqualTo(403);

        // Another organization cannot see or touch it, and cannot lend an instructor or a room.
        Shop rival = shop();
        int seen = call(
                        get(path(salon, "/" + id + "/class")),
                        null,
                        rival.salon().owner().token())
                .status();
        assertThat(seen).isIn(403, 404);
        assertThat(call(
                                put(path(rival.salon(), "/" + id + "/class")),
                                Map.of(
                                        "locationId", rival.salon().location1().toString(),
                                        "instructorStaffId", rival.abebe(),
                                        "roomResourceId",
                                                room(rival, "Rival room", 1, 5).id()),
                                rival.salon().owner().token())
                        .status())
                .as("an event of another organization")
                .isEqualTo(404);
        Call borrowed = saveClass(salon, salon.owner().token(), id, rival.abebe(), studio, null);
        assertThat(borrowed.status()).isEqualTo(422);
        Room foreign = new Room(room(rival, "Foreign", 1, 5).id(), "Foreign");
        assertThat(saveClass(salon, salon.owner().token(), id, shop.abebe(), foreign, null)
                        .status())
                .isEqualTo(422);

        // Only a class has a class step.
        Call single = call(
                post(path(salon, "")),
                Map.of("title", "A talk", "category", "MUSIC", "kind", "SINGLE", "sourceLanguage", "en"),
                salon.owner().token());
        assertThat(call(
                                get(path(salon, "/" + single.text("id") + "/class")),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
    }
}
