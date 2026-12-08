package com.beavent.backend.events.internal;

import com.beavent.backend.events.Classes;
import com.beavent.backend.events.EventPages;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.scheduling.ClassLedger;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * {@link Classes}: a class series' instructor and room (plan 6.7). The default ones are in {@code events.class_series};
 * each date's holders are in the reservation ledger ({@link ClassLedger}), so the engine that books appointments sees
 * them as busy. Clashes are looked for first and named; if two people still race for the same instructor or room, the
 * ledger's exclusion constraint refuses the second and the answer names what clashes all the same.
 */
@Component
class ClassService implements Classes {

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final ClassLedger ledger;
    private final TicketsService tickets;
    private final Audit audit;
    private final Outbox outbox;

    ClassService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            ClassLedger ledger,
            TicketsService tickets,
            Audit audit,
            Outbox outbox) {
        this.system = system;
        this.transactions = transactions;
        this.ledger = ledger;
        this.tickets = tickets;
        this.audit = audit;
        this.outbox = outbox;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    /** The class event, locked for the change that follows. */
    private Record lock(UUID orgId, UUID eventId) {
        system.execute("SELECT id FROM events.events WHERE id = ? AND org_id = ? FOR UPDATE", eventId, orgId);
        Record e = event(orgId, eventId);
        if (!e.get("kind", String.class).equals("CLASS_SERIES")) {
            throw conflict("This event is not a class series.");
        }
        return e;
    }

    private Record event(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT id, status, kind, capacity_total FROM events.events WHERE org_id = ? AND id = ?",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        }
        return e;
    }

    // --- reading ------------------------------------------------------------------------------------------------

    @Override
    public View get(UUID orgId, UUID eventId, Instant now) {
        Record e = event(orgId, eventId);
        if (!e.get("kind", String.class).equals("CLASS_SERIES")) {
            throw conflict("This event is not a class series.");
        }
        return view(orgId, eventId, e.get("capacity_total", Integer.class));
    }

    private View view(UUID orgId, UUID eventId, Integer capacity) {
        Record series = system.resultQuery("""
                        SELECT c.location_id, l.name AS location_name, p.landmark,
                               c.instructor_staff_id, s.display_name AS staff_name,
                               c.room_resource_id, r.name AS room_name, r.capacity AS room_capacity
                          FROM events.class_series c
                          JOIN tenant.locations l ON l.id = c.location_id
                          JOIN tenant.places p ON p.id = l.place_id
                          JOIN team.staff s ON s.id = c.instructor_staff_id
                          JOIN catalog.resources r ON r.id = c.room_resource_id
                         WHERE c.org_id = ? AND c.event_id = ?
                        """, orgId, eventId).fetchOne();
        List<Record> dates = system.resultQuery(
                        "SELECT id, starts_at, ends_at, status FROM events.occurrences WHERE event_id = ?"
                                + " ORDER BY starts_at, id",
                        eventId)
                .fetch();
        Map<UUID, ClassLedger.Holders> holders =
                ledger.holders(dates.stream().map(r -> r.get("id", UUID.class)).toList());
        Map<UUID, Integer> left = spotsLeft(eventId);
        UUID defaultStaff = series == null ? null : series.get("instructor_staff_id", UUID.class);
        UUID defaultRoom = series == null ? null : series.get("room_resource_id", UUID.class);
        List<DateView> out = new ArrayList<>();
        for (Record d : dates) {
            UUID id = d.get("id", UUID.class);
            ClassLedger.Holders h = holders.get(id);
            out.add(new DateView(
                    id,
                    instant(d, "starts_at"),
                    instant(d, "ends_at"),
                    d.get("status", String.class),
                    h == null || h.staffId() == null ? null : new Person(h.staffId(), h.staffName()),
                    h == null || h.resourceId() == null
                            ? null
                            : new Room(h.resourceId(), h.resourceName(), h.roomCapacity()),
                    h != null
                            && ((h.staffId() != null && !h.staffId().equals(defaultStaff))
                                    || (h.resourceId() != null
                                            && !h.resourceId().equals(defaultRoom))),
                    left.get(id)));
        }
        if (series == null) {
            return new View(eventId, null, null, null, null, null, capacity, out);
        }
        return new View(
                eventId,
                series.get("location_id", UUID.class),
                series.get("location_name", String.class),
                series.get("landmark", String.class),
                new Person(defaultStaff, series.get("staff_name", String.class)),
                new Room(
                        defaultRoom, series.get("room_name", String.class), series.get("room_capacity", Integer.class)),
                capacity,
                out);
    }

    /** Places left on each date: what the date's total holds less what is sold, kept for a buyer or held back. */
    private Map<UUID, Integer> spotsLeft(UUID eventId) {
        Map<UUID, Integer> out = new LinkedHashMap<>();
        for (Record b : system.resultQuery(
                        "SELECT occurrence_id, capacity, sold, reserved, held FROM events.inventory_buckets"
                                + " WHERE event_id = ? AND scope = 'OCCURRENCE'",
                        eventId)
                .fetch()) {
            int used = b.get("sold", Integer.class) + b.get("reserved", Integer.class) + b.get("held", Integer.class);
            out.put(b.get("occurrence_id", UUID.class), Math.max(0, b.get("capacity", Integer.class) - used));
        }
        return out;
    }

    /** What the event page shows of a class; {@code null} for an event that is not one (or has no setup yet). */
    EventPages.PublicClass publicView(UUID eventId, Instant now) {
        Record e = system.resultQuery("SELECT org_id, kind, capacity_total FROM events.events WHERE id = ?", eventId)
                .fetchOne();
        if (e == null || !e.get("kind", String.class).equals("CLASS_SERIES")) {
            return null;
        }
        View v = view(e.get("org_id", UUID.class), eventId, e.get("capacity_total", Integer.class));
        if (v.instructor() == null) {
            return null;
        }
        List<EventPages.ClassDate> dates = v.dates().stream()
                .filter(d -> d.endsAt().isAfter(now))
                .limit(100)
                .map(d -> new EventPages.ClassDate(
                        d.occurrenceId(),
                        d.startsAt(),
                        d.endsAt(),
                        d.status(),
                        d.instructor() == null ? null : d.instructor().name(),
                        d.room() == null ? null : d.room().name(),
                        d.substitute(),
                        d.spotsLeft()))
                .toList();
        return new EventPages.PublicClass(
                v.instructor().name(), v.room().name(), v.capacity(), v.locationName(), dates);
    }

    // --- looking first --------------------------------------------------------------------------------------------

    private List<ClassLedger.Date> dates(UUID eventId) {
        return system.resultQuery(
                        "SELECT id, starts_at, ends_at FROM events.occurrences WHERE event_id = ?"
                                + " AND status NOT IN ('CANCELLED','COMPLETED') ORDER BY starts_at",
                        eventId)
                .fetch(r ->
                        new ClassLedger.Date(r.get("id", UUID.class), instant(r, "starts_at"), instant(r, "ends_at")));
    }

    /** The place, instructor and room, checked to be this organization's, active and at the place. */
    private record Resolved(UUID locationId, UUID placeId, UUID staffId, UUID roomId, Integer roomCapacity) {}

    private Resolved resolve(UUID orgId, Setup setup) {
        if (setup == null
                || setup.locationId() == null
                || setup.instructorStaffId() == null
                || setup.roomResourceId() == null) {
            throw invalid("Choose the place, the instructor and the room.");
        }
        Record l = system.resultQuery(
                        "SELECT place_id FROM tenant.locations WHERE org_id = ? AND id = ? AND status = 'ACTIVE'",
                        orgId,
                        setup.locationId())
                .fetchOne();
        if (l == null) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That place is not one of yours.");
        }
        boolean teaches = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM team.staff s JOIN team.staff_locations sl ON sl.staff_id = s.id"
                                + " WHERE s.org_id = ? AND s.id = ? AND s.status = 'ACTIVE' AND sl.location_id = ?)",
                        orgId,
                        setup.instructorStaffId(),
                        setup.locationId())
                .fetchOne(0, Boolean.class);
        if (!teaches) {
            throw new ApiException(
                    ProblemCode.REFERENCE_NOT_FOUND, "That instructor is not on your team at this place.");
        }
        Record room = system.resultQuery(
                        "SELECT capacity FROM catalog.resources WHERE org_id = ? AND id = ? AND location_id = ?"
                                + " AND is_active AND kind IN ('ROOM','OTHER')",
                        orgId,
                        setup.roomResourceId(),
                        setup.locationId())
                .fetchOne();
        if (room == null) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That room is not at this place.");
        }
        return new Resolved(
                setup.locationId(),
                l.get("place_id", UUID.class),
                setup.instructorStaffId(),
                setup.roomResourceId(),
                room.get("capacity", Integer.class));
    }

    private static int capacityOf(Setup setup, Resolved r) {
        Integer asked = setup.capacity() != null ? setup.capacity() : r.roomCapacity();
        if (asked == null) {
            throw invalid("Say how many people a date holds: the room has no size set.");
        }
        if (asked < 1 || asked > 5000) {
            throw invalid("A date holds from 1 to 5,000 people.");
        }
        if (r.roomCapacity() != null && asked > r.roomCapacity()) {
            throw new ApiException(
                    ProblemCode.CONSTRAINT_VIOLATION, "The room holds " + r.roomCapacity() + " people at most.");
        }
        return asked;
    }

    private List<ClassLedger.Date> dateOf(UUID occurrenceId) {
        return system.resultQuery("SELECT id, starts_at, ends_at FROM events.occurrences WHERE id = ?", occurrenceId)
                .fetch(r ->
                        new ClassLedger.Date(r.get("id", UUID.class), instant(r, "starts_at"), instant(r, "ends_at")));
    }

    @Override
    public Check check(UUID orgId, UUID eventId, Setup setup, Instant now) {
        lockless(orgId, eventId);
        Resolved r = resolve(orgId, setup);
        List<ClassLedger.Clash> clashes =
                ledger.clashes(orgId, r.locationId(), r.staffId(), r.roomId(), dates(eventId), now);
        return new Check(clashes.isEmpty(), clashes);
    }

    private void lockless(UUID orgId, UUID eventId) {
        Record e = event(orgId, eventId);
        if (!e.get("kind", String.class).equals("CLASS_SERIES")) {
            throw conflict("This event is not a class series.");
        }
    }

    // --- writing --------------------------------------------------------------------------------------------------

    /** Runs a change that holds the ledger; a race lost to the exclusion constraint is answered by naming the clash. */
    private <T> T holding(
            UUID orgId,
            UUID locationId,
            UUID staffId,
            UUID roomId,
            java.util.function.Supplier<List<ClassLedger.Date>> scope,
            Instant now,
            java.util.function.Supplier<T> change) {
        try {
            return change.get();
        } catch (DataAccessException e) {
            if (isExclusion(e)) {
                List<ClassLedger.Clash> clashes = ledger.clashes(orgId, locationId, staffId, roomId, scope.get(), now);
                if (!clashes.isEmpty()) {
                    throw ClassLedger.taken(clashes);
                }
            }
            throw e;
        }
    }

    private static boolean isExclusion(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql && "23P01".equals(sql.getSQLState())) {
                return true;
            }
        }
        return false;
    }

    @Override
    public View save(UUID orgId, UUID userId, UUID eventId, Setup setup, Instant now) {
        Resolved r = resolve(orgId, setup);
        holding(orgId, r.locationId(), r.staffId(), r.roomId(), () -> dates(eventId), now, () -> {
            transactions.executeWithoutResult(s -> {
                Record e = lock(orgId, eventId);
                String status = e.get("status", String.class);
                if (status.equals("PENDING_REVIEW")) {
                    throw conflict("This event is waiting for review. Take it back to change it.");
                }
                if (!status.equals("DRAFT")) {
                    throw conflict("A published class changes one date at a time: choose a substitute or postpone"
                            + " a date.");
                }
                List<ClassLedger.Date> dates = dates(eventId);
                if (dates.isEmpty()) {
                    throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "Set the dates first.");
                }
                int capacity = capacityOf(setup, r);
                writeSeries(orgId, eventId, r, capacity);
                ledger.hold(orgId, r.locationId(), r.staffId(), r.roomId(), dates, false, now);
                tickets.sync(orgId, eventId);
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "event.class_saved",
                        "events.event",
                        eventId.toString(),
                        null,
                        Map.of(
                                "locationId", r.locationId().toString(),
                                "instructorStaffId", r.staffId().toString(),
                                "roomResourceId", r.roomId().toString(),
                                "capacity", capacity,
                                "dates", dates.size()),
                        null));
            });
            return null;
        });
        return get(orgId, eventId, now);
    }

    /** Stores the setup and makes the place and the capacity of every date follow it. */
    private void writeSeries(UUID orgId, UUID eventId, Resolved r, int capacity) {
        system.execute(
                "INSERT INTO events.class_series (event_id, org_id, location_id, instructor_staff_id, room_resource_id)"
                        + " VALUES (?, ?, ?, ?, ?) ON CONFLICT (event_id) DO UPDATE SET location_id = excluded.location_id,"
                        + " instructor_staff_id = excluded.instructor_staff_id,"
                        + " room_resource_id = excluded.room_resource_id",
                eventId,
                orgId,
                r.locationId(),
                r.staffId(),
                r.roomId());
        system.execute(
                "UPDATE events.occurrences SET place_id = ?, updated_at = now() WHERE event_id = ?",
                r.placeId(),
                eventId);
        system.execute(
                "UPDATE events.events SET location_id = ?, format = 'IN_PERSON', capacity_total = ?,"
                        + " updated_at = now() WHERE id = ?",
                r.locationId(),
                capacity,
                eventId);
    }

    /** After the dates were made again: holds the saved instructor and room on every new date (or refuses them). */
    void reapply(UUID orgId, UUID eventId, Instant now) {
        Record series = system.resultQuery(
                        "SELECT location_id, instructor_staff_id, room_resource_id FROM events.class_series"
                                + " WHERE event_id = ?",
                        eventId)
                .fetchOne();
        if (series == null) {
            return;
        }
        List<ClassLedger.Date> dates = dates(eventId);
        UUID location = series.get("location_id", UUID.class);
        UUID staff = series.get("instructor_staff_id", UUID.class);
        UUID room = series.get("room_resource_id", UUID.class);
        // Inside the caller's transaction: a lost race there is the database's plain SLOT_TAKEN.
        ledger.hold(orgId, location, staff, room, dates, false, now);
    }

    @Override
    public View changeDate(UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, Change change, Instant now) {
        if (change == null || (change.instructorStaffId() == null && change.roomResourceId() == null)) {
            throw invalid("Choose a different instructor or room for this date.");
        }
        Record series = system.resultQuery(
                        "SELECT location_id, instructor_staff_id, room_resource_id FROM events.class_series"
                                + " WHERE org_id = ? AND event_id = ?",
                        orgId,
                        eventId)
                .fetchOne();
        if (series == null) {
            throw conflict("Set the class's place, instructor and room first.");
        }
        UUID location = series.get("location_id", UUID.class);
        Resolved target = resolve(
                orgId,
                new Setup(
                        location,
                        change.instructorStaffId() != null
                                ? change.instructorStaffId()
                                : series.get("instructor_staff_id", UUID.class),
                        change.roomResourceId() != null
                                ? change.roomResourceId()
                                : series.get("room_resource_id", UUID.class),
                        null));
        holding(
                orgId,
                location,
                change.instructorStaffId(),
                change.roomResourceId(),
                () -> dateOf(occurrenceId),
                now,
                () -> {
                    transactions.executeWithoutResult(s -> {
                        Record e = lock(orgId, eventId);
                        String status = e.get("status", String.class);
                        if (List.of("PENDING_REVIEW").contains(status)) {
                            throw conflict("This event is waiting for review. Take it back to change it.");
                        }
                        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(status)) {
                            throw conflict("This class is over and cannot be changed.");
                        }
                        Record date = system.resultQuery(
                                        "SELECT id, starts_at, ends_at, status FROM events.occurrences"
                                                + " WHERE org_id = ? AND event_id = ? AND id = ? FOR UPDATE",
                                        orgId,
                                        eventId,
                                        occurrenceId)
                                .fetchOne();
                        if (date == null) {
                            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such date.");
                        }
                        if (date.get("status", String.class).equals("CANCELLED")) {
                            throw conflict("This date was cancelled.");
                        }
                        if (!instant(date, "ends_at").isAfter(now)) {
                            throw conflict("This date is over.");
                        }
                        Integer capacity = e.get("capacity_total", Integer.class);
                        if (change.roomResourceId() != null
                                && target.roomCapacity() != null
                                && capacity != null
                                && capacity > target.roomCapacity()) {
                            throw new ApiException(
                                    ProblemCode.CONSTRAINT_VIOLATION,
                                    "That room holds " + target.roomCapacity() + " people; this class sells " + capacity
                                            + " places a date. Lower its places first.");
                        }
                        UUID defaultStaff = series.get("instructor_staff_id", UUID.class);
                        UUID defaultRoom = series.get("room_resource_id", UUID.class);
                        // Asking for who already holds the date changes nothing and tells nobody.
                        ClassLedger.Holders current =
                                ledger.holders(List.of(occurrenceId)).get(occurrenceId);
                        UUID newStaff = change.instructorStaffId() != null
                                        && (current == null
                                                || !change.instructorStaffId().equals(current.staffId()))
                                ? change.instructorStaffId()
                                : null;
                        UUID newRoom = change.roomResourceId() != null
                                        && (current == null
                                                || !change.roomResourceId().equals(current.resourceId()))
                                ? change.roomResourceId()
                                : null;
                        if (newStaff == null && newRoom == null) {
                            return;
                        }
                        ClassLedger.Date d = new ClassLedger.Date(
                                occurrenceId, instant(date, "starts_at"), instant(date, "ends_at"));
                        if (newStaff != null) {
                            ledger.hold(
                                    orgId, location, newStaff, null, List.of(d), !newStaff.equals(defaultStaff), now);
                        }
                        if (newRoom != null) {
                            ledger.hold(orgId, location, null, newRoom, List.of(d), !newRoom.equals(defaultRoom), now);
                        }
                        system.execute("UPDATE events.events SET updated_at = now() WHERE id = ?", eventId);
                        Map<String, Object> after = new LinkedHashMap<>();
                        after.put("occurrenceId", occurrenceId.toString());
                        if (newStaff != null) after.put("instructorStaffId", newStaff.toString());
                        if (newRoom != null) after.put("roomResourceId", newRoom.toString());
                        audit.record(new Audit.Entry(
                                Audit.Actor.USER,
                                userId,
                                orgId,
                                "event.class_date_changed",
                                "events.event",
                                eventId.toString(),
                                null,
                                after,
                                null));
                        // The holders of tickets for this date are told (comms): one action for this change, so a
                        // redelivered announcement adds nothing.
                        Map<String, Object> announced = new LinkedHashMap<>(after);
                        announced.put("eventId", eventId.toString());
                        announced.put("actionId", UUID.randomUUID().toString());
                        outbox.publish(
                                new DomainEvent("event", eventId, "event.class_date_changed", 1, orgId, announced));
                    });
                    return null;
                });
        return get(orgId, eventId, now);
    }
}
