package com.beavent.backend.events.internal;

import com.beavent.backend.events.DoorCounters;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@link DoorCounters}: four small aggregate queries over the tickets, the admissions and the scans of one event (each
 * uses an index of its date), put together here. Runs on the system role like the rest of the door; every query is
 * filtered by the organization and the event.
 */
@Component
class DoorCountersService implements DoorCounters {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private final DSLContext system;
    private final JsonMapper json;

    DoorCountersService(@SystemDb DSLContext system, JsonMapper json) {
        this.system = system;
        this.json = json;
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    private static int number(Record r, String field) {
        Number n = r.get(field, Number.class);
        return n == null ? 0 : n.intValue();
    }

    /** The counters of one ticket type on one date, before they are put together. */
    private static final class Tally {
        int sold;
        int admitted;
        int admittedValid;
        int inside;

        Counts counts() {
            return new Counts(sold, admitted, inside, Math.max(0, sold - admittedValid));
        }
    }

    @Override
    public Snapshot snapshot(UUID orgId, UUID eventId, UUID occurrenceId, Set<UUID> onlyOccurrences) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        }
        List<Record> dates = system
                .resultQuery(
                        "SELECT id, starts_at, ends_at, timezone, status, slot_label FROM events.occurrences"
                                + " WHERE org_id = ? AND event_id = ? ORDER BY starts_at, id",
                        orgId,
                        eventId)
                .fetch()
                .stream()
                .filter(r -> occurrenceId == null || r.get("id", UUID.class).equals(occurrenceId))
                .filter(r -> onlyOccurrences == null || onlyOccurrences.contains(r.get("id", UUID.class)))
                .toList();
        if (occurrenceId != null && dates.isEmpty()) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such date.");
        }

        Map<UUID, Map<String, String>> typeNames = new LinkedHashMap<>();
        Map<UUID, Boolean> typeArchived = new HashMap<>();
        for (Record t : system.resultQuery(
                        "SELECT id, name_i18n::text AS name, status FROM events.ticket_types WHERE org_id = ? AND event_id = ?"
                                + " ORDER BY sort_order, created_at, id",
                        orgId,
                        eventId)
                .fetch()) {
            typeNames.put(t.get("id", UUID.class), json.readValue(t.get("name", String.class), TEXTS));
            typeArchived.put(t.get("id", UUID.class), "ARCHIVED".equals(t.get("status", String.class)));
        }

        // date -> type -> tally
        Map<UUID, Map<UUID, Tally>> tallies = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT occ.id AS occ_id, t.ticket_type_id, count(*) FILTER (WHERE t.status = 'VALID') AS sold
                          FROM events.occurrences occ
                          JOIN events.tickets t ON t.event_id = occ.event_id
                                               AND (t.occurrence_id = occ.id OR t.occurrence_id IS NULL)
                         WHERE occ.org_id = ? AND occ.event_id = ?
                         GROUP BY occ.id, t.ticket_type_id
                        """, orgId, eventId).fetch()) {
            tally(tallies, r.get("occ_id", UUID.class), r.get("ticket_type_id", UUID.class)).sold = number(r, "sold");
        }
        for (Record r : system.resultQuery("""
                        SELECT a.occurrence_id AS occ_id, t.ticket_type_id, count(*) AS admitted,
                               count(*) FILTER (WHERE t.status = 'VALID') AS admitted_valid,
                               count(*) FILTER (WHERE a.state = 'INSIDE') AS inside
                          FROM events.admissions a JOIN events.tickets t ON t.id = a.ticket_id
                         WHERE a.org_id = ? AND t.event_id = ? AND a.session_id IS NULL
                         GROUP BY a.occurrence_id, t.ticket_type_id
                        """, orgId, eventId).fetch()) {
            Tally tally = tally(tallies, r.get("occ_id", UUID.class), r.get("ticket_type_id", UUID.class));
            tally.admitted = number(r, "admitted");
            tally.admittedValid = number(r, "admitted_valid");
            tally.inside = number(r, "inside");
        }

        Map<UUID, List<GateCounts>> gates = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT s.occurrence_id AS occ_id, s.gate,
                               count(*) FILTER (WHERE s.result = 'ADMITTED') AS admitted,
                               count(*) FILTER (WHERE s.result = 'READMITTED') AS readmitted,
                               count(*) FILTER (WHERE s.result = 'EXITED' AND coalesce(s.detail, '') <> 'ALREADY_OUTSIDE')
                                 AS exited,
                               max(s.received_at) AS last_at
                          FROM events.scans s JOIN events.occurrences occ ON occ.id = s.occurrence_id
                         WHERE occ.org_id = ? AND occ.event_id = ? AND s.result IN ('ADMITTED','READMITTED','EXITED')
                         GROUP BY s.occurrence_id, s.gate
                         ORDER BY s.gate NULLS LAST
                        """, orgId, eventId).fetch()) {
            gates.computeIfAbsent(r.get("occ_id", UUID.class), k -> new ArrayList<>())
                    .add(new GateCounts(
                            r.get("gate", String.class),
                            number(r, "admitted"),
                            number(r, "readmitted"),
                            number(r, "exited"),
                            instant(r, "last_at")));
        }

        List<DateCounts> out = new ArrayList<>();
        int sold = 0;
        int admitted = 0;
        int inside = 0;
        int remaining = 0;
        for (Record d : dates) {
            UUID occ = d.get("id", UUID.class);
            Map<UUID, Tally> byType = tallies.getOrDefault(occ, Map.of());
            List<TypeCounts> types = new ArrayList<>();
            Tally total = new Tally();
            for (Map.Entry<UUID, Map<String, String>> type : typeNames.entrySet()) {
                Tally t = byType.get(type.getKey());
                if (t == null && typeArchived.get(type.getKey())) continue;
                if (t == null) t = new Tally();
                types.add(new TypeCounts(type.getKey(), type.getValue(), t.counts()));
                total.sold += t.sold;
                total.admitted += t.admitted;
                total.admittedValid += t.admittedValid;
                total.inside += t.inside;
            }
            Counts counts = total.counts();
            sold += counts.sold();
            admitted += counts.admitted();
            inside += counts.inside();
            remaining += counts.remaining();
            out.add(new DateCounts(
                    occ,
                    instant(d, "starts_at"),
                    instant(d, "ends_at"),
                    d.get("timezone", String.class),
                    d.get("status", String.class),
                    d.get("slot_label", String.class),
                    counts,
                    types,
                    gates.getOrDefault(occ, List.of())));
        }
        return new Snapshot(
                eventId,
                Instant.now(),
                out.isEmpty() ? null : out.get(0).timezone(),
                new Counts(sold, admitted, inside, remaining),
                out);
    }

    private static Tally tally(Map<UUID, Map<UUID, Tally>> all, UUID occurrenceId, UUID typeId) {
        return all.computeIfAbsent(occurrenceId, k -> new HashMap<>()).computeIfAbsent(typeId, k -> new Tally());
    }
}
