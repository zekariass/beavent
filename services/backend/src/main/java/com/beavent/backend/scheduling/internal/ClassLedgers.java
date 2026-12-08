package com.beavent.backend.scheduling.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.scheduling.ClassLedger;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * {@link ClassLedger}: the instructor and room of a class date are rows of {@code scheduling.occurrence_assignments}
 * and, for each, a row of {@code scheduling.schedule_reservations} in the same ledger the appointment engine reads
 * (plan 6.7). A room is held whole: one reservation for every one of its units.
 */
@Component
class ClassLedgers implements ClassLedger {

    private static final String LIVE = "r.status IN ('HELD','CONFIRMED','BLOCKED')"
            + " AND (r.status <> 'HELD' OR r.hold_expires_at > ?::timestamptz)";

    private final DSLContext system;
    private final Outbox outbox;

    ClassLedgers(@SystemDb DSLContext system, Outbox outbox) {
        this.system = system;
        this.outbox = outbox;
    }

    /** Calendars showing the location reload (live updates, plan 6.7): a class date was held, moved or let go. */
    private void calendarChanged(UUID orgId, UUID locationId) {
        outbox.publish(new DomainEvent(
                "scheduling.class_ledger",
                locationId,
                "calendar.class_changed",
                1,
                orgId,
                Map.of("locationId", locationId)));
    }

    private static String at(Instant t) {
        return t.atOffset(ZoneOffset.UTC).toString();
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private static boolean overlaps(Instant aStart, Instant aEnd, Instant bStart, Instant bEnd) {
        return aStart.isBefore(bEnd) && bStart.isBefore(aEnd);
    }

    // --- looking first ------------------------------------------------------------------------------------------

    @Override
    public List<Clash> clashes(
            UUID orgId, UUID locationId, UUID staffId, UUID resourceId, List<Date> dates, Instant now) {
        if (dates.isEmpty()) {
            return List.of();
        }
        Instant from = dates.stream()
                .map(Date::startsAt)
                .min(Comparator.naturalOrder())
                .orElseThrow();
        Instant to =
                dates.stream().map(Date::endsAt).max(Comparator.naturalOrder()).orElseThrow();
        String own = dates.stream().map(d -> d.occurrenceId().toString()).collect(Collectors.joining(","));
        List<Clash> out = new ArrayList<>();
        if (staffId != null || resourceId != null) {
            for (Record r : system.resultQuery(
                            """
                            SELECT r.kind, lower(r.during) AS s, upper(r.during) AS e,
                                   CASE WHEN ap.id IS NOT NULL THEN 'APPOINTMENT'
                                        WHEN cb.id IS NOT NULL THEN 'BLOCK'
                                        WHEN oa.id IS NOT NULL THEN 'CLASS' ELSE 'HOLD' END AS what,
                                   coalesce(ap.reference, cb.title, cb.reason,
                                            (SELECT t.title FROM events.event_translations t
                                              WHERE t.event_id = oc.event_id
                                              ORDER BY (t.language_code = ev.source_language) DESC LIMIT 1)) AS label,
                                   oc.event_id AS other_event
                              FROM scheduling.schedule_reservations r
                              LEFT JOIN scheduling.appointment_item_stages st ON st.id = r.appointment_stage_id
                              LEFT JOIN scheduling.appointment_item_resources ir ON ir.id = r.appointment_resource_id
                              LEFT JOIN scheduling.appointment_items it
                                     ON it.id = coalesce(st.appointment_item_id, ir.appointment_item_id)
                              LEFT JOIN scheduling.appointments ap ON ap.id = it.appointment_id
                              LEFT JOIN scheduling.calendar_blocks cb ON cb.id = r.calendar_block_id
                              LEFT JOIN scheduling.occurrence_assignments oa ON oa.id = r.occurrence_assignment_id
                              LEFT JOIN events.occurrences oc ON oc.id = oa.occurrence_id
                              LEFT JOIN events.events ev ON ev.id = oc.event_id
                             WHERE r.org_id = ? AND %s
                               AND ((r.kind = 'STAFF' AND r.staff_id = ?::uuid)
                                    OR (r.kind = 'RESOURCE' AND r.resource_id = ?::uuid))
                               AND r.during && tstzrange(?::timestamptz, ?::timestamptz)
                               AND (oa.occurrence_id IS NULL
                                    OR oa.occurrence_id <> ALL (string_to_array(?, ',')::uuid[]))
                             ORDER BY lower(r.during)
                            """.formatted(LIVE), orgId, at(now), staffId, resourceId, at(from), at(to), own)
                    .fetch()) {
                String subject = r.get("kind", String.class).equals("STAFF") ? "INSTRUCTOR" : "ROOM";
                Instant s = instant(r, "s");
                Instant e = instant(r, "e");
                for (Date d : dates) {
                    if (overlaps(d.startsAt(), d.endsAt(), s, e)) {
                        out.add(new Clash(
                                subject,
                                r.get("what", String.class),
                                d.occurrenceId(),
                                s,
                                e,
                                r.get("label", String.class),
                                r.get("other_event", UUID.class)));
                    }
                }
            }
        }
        if (staffId != null) {
            for (Record r :
                    system.resultQuery("""
                            SELECT lower(during) AS s, upper(during) AS e, kind FROM team.time_off
                             WHERE org_id = ? AND staff_id = ? AND status = 'APPROVED'
                               AND during && tstzrange(?::timestamptz, ?::timestamptz)
                             ORDER BY lower(during)
                            """, orgId, staffId, at(from), at(to)).fetch()) {
                for (Date d : dates) {
                    if (overlaps(d.startsAt(), d.endsAt(), instant(r, "s"), instant(r, "e"))) {
                        out.add(new Clash(
                                "INSTRUCTOR",
                                "TIME_OFF",
                                d.occurrenceId(),
                                instant(r, "s"),
                                instant(r, "e"),
                                r.get("kind", String.class),
                                null));
                    }
                }
            }
        }
        if (locationId != null) {
            for (Record r :
                    system.resultQuery("""
                            SELECT lower(closed_during) AS s, upper(closed_during) AS e, reason
                              FROM tenant.location_closures
                             WHERE org_id = ? AND location_id = ?
                               AND closed_during && tstzrange(?::timestamptz, ?::timestamptz)
                             ORDER BY lower(closed_during)
                            """, orgId, locationId, at(from), at(to)).fetch()) {
                for (Date d : dates) {
                    if (overlaps(d.startsAt(), d.endsAt(), instant(r, "s"), instant(r, "e"))) {
                        out.add(new Clash(
                                "PLACE",
                                "CLOSED",
                                d.occurrenceId(),
                                instant(r, "s"),
                                instant(r, "e"),
                                r.get("reason", String.class),
                                null));
                    }
                }
            }
        }
        out.sort(Comparator.comparing(Clash::startsAt).thenComparing(Clash::subject));
        return out;
    }

    // --- holding ------------------------------------------------------------------------------------------------

    @Override
    public void hold(
            UUID orgId,
            UUID locationId,
            UUID staffId,
            UUID resourceId,
            List<Date> dates,
            boolean substitute,
            Instant now) {
        if (dates.isEmpty() || (staffId == null && resourceId == null)) {
            return;
        }
        List<Clash> clashes = clashes(orgId, locationId, staffId, resourceId, dates, now);
        if (!clashes.isEmpty()) {
            throw ClassLedger.taken(clashes);
        }
        String ids = in(dates.size());
        List<Object> binds = new ArrayList<>();
        dates.forEach(d -> binds.add(d.occurrenceId()));
        // Whoever held these dates in the role being replaced lets go (their reservations go with the assignment).
        if (staffId != null) {
            List<Object> b = new ArrayList<>();
            b.add(orgId);
            b.addAll(binds);
            system.execute(
                    "DELETE FROM scheduling.occurrence_assignments WHERE org_id = ? AND role = 'INSTRUCTOR'"
                            + " AND occurrence_id IN " + ids,
                    b.toArray());
        }
        if (resourceId != null) {
            List<Object> b = new ArrayList<>();
            b.add(orgId);
            b.addAll(binds);
            system.execute(
                    "DELETE FROM scheduling.occurrence_assignments WHERE org_id = ? AND role = 'ROOM'"
                            + " AND occurrence_id IN " + ids,
                    b.toArray());
        }
        if (staffId != null) {
            insert(orgId, locationId, dates, staffId, null, 0, substitute);
        }
        if (resourceId != null) {
            Integer units = system.resultQuery(
                            "SELECT units FROM catalog.resources WHERE org_id = ? AND id = ?", orgId, resourceId)
                    .fetchOne(0, Integer.class);
            if (units == null) {
                throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That room is not one of yours.");
            }
            for (int unit = 1; unit <= units; unit++) {
                insert(orgId, locationId, dates, null, resourceId, unit, substitute);
            }
        }
        calendarChanged(orgId, locationId);
    }

    private static String in(int n) {
        return "(" + String.join(",", java.util.Collections.nCopies(n, "?")) + ")";
    }

    /** One assignment and one reservation per date, for one person or one unit of a room. */
    private void insert(
            UUID orgId,
            UUID locationId,
            List<Date> dates,
            UUID staffId,
            UUID resourceId,
            int unit,
            boolean substitute) {
        for (int from = 0; from < dates.size(); from += 200) {
            List<Date> chunk = dates.subList(from, Math.min(dates.size(), from + 200));
            StringBuilder assignments = new StringBuilder(
                    "INSERT INTO scheduling.occurrence_assignments (id, org_id, occurrence_id, staff_id, resource_id,"
                            + " resource_unit, role, is_substitute) VALUES ");
            StringBuilder reservations = new StringBuilder(
                    "INSERT INTO scheduling.schedule_reservations (id, org_id, location_id, kind, staff_id, resource_id,"
                            + " resource_unit, during, status, occurrence_assignment_id) VALUES ");
            List<Object> assignmentBinds = new ArrayList<>();
            List<Object> reservationBinds = new ArrayList<>();
            for (int i = 0; i < chunk.size(); i++) {
                Date d = chunk.get(i);
                UUID assignment = Ids.newId();
                assignments.append(i == 0 ? "" : ", ").append("(?, ?, ?, ?::uuid, ?::uuid, ?::smallint, ?, ?)");
                assignmentBinds.add(assignment);
                assignmentBinds.add(orgId);
                assignmentBinds.add(d.occurrenceId());
                assignmentBinds.add(staffId);
                assignmentBinds.add(resourceId);
                assignmentBinds.add(resourceId == null ? null : (short) unit);
                assignmentBinds.add(staffId != null ? "INSTRUCTOR" : "ROOM");
                assignmentBinds.add(substitute);
                reservations
                        .append(i == 0 ? "" : ", ")
                        .append("(?, ?, ?, ?, ?::uuid, ?::uuid, ?::smallint,"
                                + " tstzrange(?::timestamptz, ?::timestamptz), 'CONFIRMED', ?)");
                reservationBinds.add(Ids.newId());
                reservationBinds.add(orgId);
                reservationBinds.add(locationId);
                reservationBinds.add(staffId != null ? "STAFF" : "RESOURCE");
                reservationBinds.add(staffId);
                reservationBinds.add(resourceId);
                reservationBinds.add(resourceId == null ? null : (short) unit);
                reservationBinds.add(at(d.startsAt()));
                reservationBinds.add(at(d.endsAt()));
                reservationBinds.add(assignment);
            }
            system.execute(assignments.toString(), assignmentBinds.toArray());
            system.execute(reservations.toString(), reservationBinds.toArray());
        }
    }

    // --- letting go and moving ----------------------------------------------------------------------------------

    @Override
    public void release(UUID orgId, Collection<UUID> occurrenceIds) {
        if (occurrenceIds.isEmpty()) {
            return;
        }
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(occurrenceIds);
        List<UUID> locations = system.resultQuery(
                        "SELECT DISTINCT r.location_id FROM scheduling.schedule_reservations r"
                                + " WHERE r.org_id = ? AND r.status <> 'RELEASED' AND r.occurrence_assignment_id IN"
                                + " (SELECT id FROM scheduling.occurrence_assignments WHERE occurrence_id IN "
                                + in(occurrenceIds.size()) + ")",
                        binds.toArray())
                .fetch(0, UUID.class);
        locations.forEach(l -> calendarChanged(orgId, l));
        system.execute(
                "UPDATE scheduling.schedule_reservations SET status = 'RELEASED', updated_at = now()"
                        + " WHERE org_id = ? AND status <> 'RELEASED' AND occurrence_assignment_id IN"
                        + " (SELECT id FROM scheduling.occurrence_assignments WHERE occurrence_id IN "
                        + in(occurrenceIds.size()) + ")",
                binds.toArray());
    }

    @Override
    public void move(UUID orgId, UUID occurrenceId, Instant startsAt, Instant endsAt, Instant now) {
        Record any = system.resultQuery("""
                        SELECT r.location_id,
                               (SELECT a.staff_id FROM scheduling.occurrence_assignments a
                                 WHERE a.occurrence_id = ? AND a.role = 'INSTRUCTOR') AS staff_id,
                               (SELECT a.resource_id FROM scheduling.occurrence_assignments a
                                 WHERE a.occurrence_id = ? AND a.role = 'ROOM' LIMIT 1) AS resource_id
                          FROM scheduling.schedule_reservations r
                          JOIN scheduling.occurrence_assignments oa ON oa.id = r.occurrence_assignment_id
                         WHERE oa.occurrence_id = ? AND r.status <> 'RELEASED' LIMIT 1
                        """, occurrenceId, occurrenceId, occurrenceId)
                .fetchOne();
        if (any == null) {
            return;
        }
        List<Clash> clashes = clashes(
                orgId,
                any.get("location_id", UUID.class),
                any.get("staff_id", UUID.class),
                any.get("resource_id", UUID.class),
                List.of(new Date(occurrenceId, startsAt, endsAt)),
                now);
        if (!clashes.isEmpty()) {
            throw ClassLedger.taken(clashes);
        }
        system.execute(
                "UPDATE scheduling.schedule_reservations SET during = tstzrange(?::timestamptz, ?::timestamptz),"
                        + " updated_at = now() WHERE org_id = ? AND status <> 'RELEASED' AND occurrence_assignment_id IN"
                        + " (SELECT id FROM scheduling.occurrence_assignments WHERE occurrence_id = ?)",
                at(startsAt),
                at(endsAt),
                orgId,
                occurrenceId);
        calendarChanged(orgId, any.get("location_id", UUID.class));
    }

    // --- who holds a date ---------------------------------------------------------------------------------------

    @Override
    public Map<UUID, Holders> holders(Collection<UUID> occurrenceIds) {
        Map<UUID, Holders> out = new LinkedHashMap<>();
        if (occurrenceIds.isEmpty()) {
            return out;
        }
        for (Record r : system.resultQuery("""
                        SELECT o.id AS occurrence_id,
                               i.staff_id, s.display_name AS staff_name, coalesce(i.is_substitute, false) AS i_sub,
                               m.resource_id, rs.name AS room_name, rs.capacity AS room_capacity,
                               coalesce(m.is_substitute, false) AS r_sub,
                               NOT EXISTS (SELECT 1 FROM scheduling.schedule_reservations x
                                            WHERE x.status <> 'RELEASED'
                                              AND x.occurrence_assignment_id IN (i.id, m.id)) AS released
                          FROM events.occurrences o
                          LEFT JOIN scheduling.occurrence_assignments i
                                 ON i.occurrence_id = o.id AND i.role = 'INSTRUCTOR'
                          LEFT JOIN team.staff s ON s.id = i.staff_id
                          LEFT JOIN LATERAL (SELECT a.id, a.resource_id, a.is_substitute
                                               FROM scheduling.occurrence_assignments a
                                              WHERE a.occurrence_id = o.id AND a.role = 'ROOM'
                                              ORDER BY a.resource_unit LIMIT 1) m ON true
                          LEFT JOIN catalog.resources rs ON rs.id = m.resource_id
                         WHERE o.id IN %s AND (i.id IS NOT NULL OR m.id IS NOT NULL)
                        """.formatted(in(occurrenceIds.size())), occurrenceIds.toArray())
                .fetch()) {
            out.put(
                    r.get("occurrence_id", UUID.class),
                    new Holders(
                            r.get("occurrence_id", UUID.class),
                            r.get("staff_id", UUID.class),
                            r.get("staff_name", String.class),
                            r.get("resource_id", UUID.class),
                            r.get("room_name", String.class),
                            r.get("room_capacity", Integer.class),
                            r.get("i_sub", Boolean.class),
                            r.get("r_sub", Boolean.class),
                            r.get("released", Boolean.class)));
        }
        return out;
    }
}
