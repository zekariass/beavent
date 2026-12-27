package com.beavent.backend.admin.internal;

import com.beavent.backend.discovery.Listings;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Merging a duplicate shared venue into the venue that is kept (docs/07 6.1, "Venue merge"). Needs
 * {@code admin.content.manage} in the venues' market, a fresh code and a reason; one transaction under row locks on
 * both venues; cannot be undone.
 *
 * <p>The duplicate may be active or archived (archiving only takes a venue off the picker, so it can still hold
 * everything an active one does); the venue kept must be active.
 *
 * <p>Every date held at the duplicate moves to the kept venue, so live event pages, the organizer's console and search
 * show the kept venue. A ticket already issued keeps printing the address it was sold with: the merge stamps the
 * duplicate on it ({@code events.tickets.sold_at_place_id}) before the date moves. The duplicate stays as
 * {@code MERGED}, naming the kept venue, and is never changed again; its names are kept on the kept venue
 * ({@code external_refs.mergedFrom}) so staff searching for the old name find the venue it went into.
 */
@Component
public class VenueMerge {

    /** A table and the column in it that names a venue ({@code tenant.places}). */
    public record Reference(String table, String column) {}

    /**
     * What moves to the kept venue. Every reference to {@code tenant.places} must be in this list or in
     * {@link #HISTORY}; a test checks it against the database (foreign keys and columns named like a place id).
     */
    public static final List<Reference> MOVED = List.of(
            // The dates of events: live pages, the console, door lists and search follow the kept venue.
            new Reference("events.occurrences", "place_id"),
            // Seat layouts of the hall.
            new Reference("events.seat_maps", "place_id"),
            // A business site at the venue (rare for a shared venue; a business's premises are its own place).
            new Reference("tenant.locations", "place_id"),
            // Venues merged into the duplicate earlier now name the kept venue, so a merged venue is one step away.
            new Reference("tenant.places", "merged_into_id"));

    /**
     * Kept as a record of what was sold: stamped by the merge, never moved. Tickets already issued keep the
     * duplicate's address (its row is frozen as {@code MERGED}).
     */
    public static final List<Reference> HISTORY = List.of(new Reference("events.tickets", "sold_at_place_id"));

    private static final Logger log = LoggerFactory.getLogger(VenueMerge.class);

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final VenueDesk desk;
    private final Listings listings;

    VenueMerge(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            VenueDesk desk,
            Listings listings) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.desk = desk;
        this.listings = listings;
    }

    private record Outcome(AdminBodies.VenueMergeResult result, List<UUID> events) {}

    /** Merges {@code venueId} (the duplicate) into {@code intoId} (the venue kept). */
    public AdminBodies.VenueMergeResult merge(
            StaffAccess staff, UUID venueId, UUID intoId, String reason, Instant now) {
        staff.require(VenueDesk.PERMISSION);
        Assurance.requireStepUp();
        if (venueId.equals(intoId)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose two different venues.");
        }
        // Both exist as shared venues in a market the staff member manages (404 otherwise).
        desk.row(staff, venueId);
        desk.row(staff, intoId);
        Outcome outcome = transactions.execute(tx -> {
            // Lock both in a fixed order, so two merges of the same pair (either way round) cannot deadlock. An edit,
            // an archive and an organizer picking the venue take the same lock.
            Map<UUID, Record> locked = system.resultQuery(
                            "SELECT id, status, merged_into_id, country_code FROM tenant.places"
                                    + " WHERE id IN (?, ?) ORDER BY id FOR UPDATE",
                            venueId,
                            intoId)
                    .fetchMap(r -> r.get("id", UUID.class));
            Record duplicate = locked.get(venueId);
            Record keep = locked.get(intoId);
            String duplicateStatus = duplicate.get("status", String.class);
            String keepStatus = keep.get("status", String.class);
            if ("MERGED".equals(duplicateStatus)) {
                if (intoId.equals(duplicate.get("merged_into_id", UUID.class))) {
                    // The same merge again (a retry after a lost answer): nothing changes.
                    return new Outcome(
                            new AdminBodies.VenueMergeResult(
                                    desk.venue(desk.row(staff, venueId)),
                                    desk.venue(desk.row(staff, intoId)),
                                    new AdminBodies.VenueMergeMoved(0, 0, 0, 0, 0),
                                    true),
                            List.of());
                }
                throw new ApiException(ProblemCode.IMMUTABLE, "This venue was already merged into another venue.");
            }
            if ("MERGED".equals(keepStatus)) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "The venue to keep was itself merged into another venue. Merge into that one.");
            }
            // The duplicate may be archived: it is merged away like an active one. The venue kept takes its dates, so
            // it must be on the picker.
            if (!"ACTIVE".equals(keepStatus)) {
                throw new ApiException(ProblemCode.CONFLICT, "Restore the venue you keep before merging into it.");
            }
            if (!duplicate.get("country_code", String.class).equals(keep.get("country_code", String.class))) {
                throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "Both venues must be in the same country.");
            }

            AdminBodies.Venue before = desk.venue(desk.row(staff, venueId));
            AdminBodies.Venue keptBefore = desk.venue(desk.row(staff, intoId));
            List<UUID> events = system.resultQuery(
                            "SELECT DISTINCT event_id FROM events.occurrences WHERE place_id = ?", venueId)
                    .fetch(0, UUID.class);

            // Tickets first: each keeps the address it was sold with, before its date moves.
            int ticketsKept = system.execute("""
                    UPDATE events.tickets t SET sold_at_place_id = ?
                      FROM events.occurrences o
                     WHERE o.id = t.occurrence_id AND o.place_id = ? AND t.sold_at_place_id IS NULL
                    """, venueId, venueId);
            Map<String, Integer> moved = new LinkedHashMap<>();
            for (Reference ref : MOVED) {
                if (ref.table().equals("tenant.places")) {
                    moved.put(
                            ref.table() + "." + ref.column(),
                            system.execute(
                                    "UPDATE tenant.places SET merged_into_id = ?, updated_at = now()"
                                            + " WHERE merged_into_id = ?",
                                    intoId,
                                    venueId));
                    continue;
                }
                String touch = ref.table().equals("events.seat_maps") ? "" : ", updated_at = now()";
                moved.put(
                        ref.table() + "." + ref.column(),
                        system.execute(
                                "UPDATE " + ref.table() + " SET " + ref.column() + " = ?" + touch + " WHERE "
                                        + ref.column() + " = ?",
                                intoId,
                                venueId));
            }
            system.execute(
                    "UPDATE tenant.places SET status = 'MERGED', merged_into_id = ?, updated_at = now() WHERE id = ?",
                    intoId,
                    venueId);
            // The duplicate's names stay findable on the kept venue, and so do the names of venues merged into the
            // duplicate earlier (staff search reads them all).
            system.execute("""
                    UPDATE tenant.places k
                       SET external_refs = jsonb_set(k.external_refs, '{mergedFrom}',
                             COALESCE(k.external_refs -> 'mergedFrom', '[]'::jsonb)
                               || COALESCE(d.external_refs -> 'mergedFrom', '[]'::jsonb)
                               || jsonb_build_array(jsonb_build_object(
                                    'id', d.id, 'name', d.name, 'landmark', d.landmark,
                                    'i18n', COALESCE(d.external_refs -> 'i18n', '{}'::jsonb),
                                    'mergedAt', ?::timestamptz))),
                           updated_at = now()
                      FROM tenant.places d
                     WHERE k.id = ? AND d.id = ?
                    """, now.toString(), intoId, venueId);
            // Events changed where they are held: move their version on (caches and the console's ETags).
            if (!events.isEmpty()) {
                system.update(DSL.table("events.events"))
                        .set(DSL.field("updated_at"), OffsetDateTime.now())
                        .where(DSL.field("id", UUID.class).in(events))
                        .execute();
            }

            AdminBodies.VenueMergeMoved counts = new AdminBodies.VenueMergeMoved(
                    events.size(),
                    moved.get("events.occurrences.place_id"),
                    moved.get("events.seat_maps.place_id"),
                    moved.get("tenant.locations.place_id"),
                    ticketsKept);
            Map<String, Object> beforeAudit = new LinkedHashMap<>();
            beforeAudit.put("status", duplicateStatus);
            beforeAudit.put("name", before.name());
            beforeAudit.put("landmark", before.landmark());
            beforeAudit.put("keptName", keptBefore.name());
            Map<String, Object> afterAudit = new LinkedHashMap<>();
            afterAudit.put("status", "MERGED");
            afterAudit.put("mergedVenueId", venueId.toString());
            afterAudit.put("intoVenueId", intoId.toString());
            afterAudit.put("events", counts.events());
            afterAudit.put("dates", counts.dates());
            afterAudit.put("seatMaps", counts.seatMaps());
            afterAudit.put("locations", counts.locations());
            afterAudit.put("ticketsKeepingAddress", ticketsKept);
            afterAudit.put("earlierMerges", moved.get("tenant.places.merged_into_id"));
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "venue.merged",
                    "tenant.places",
                    venueId.toString(),
                    beforeAudit,
                    afterAudit,
                    reason.strip()));
            return new Outcome(
                    new AdminBodies.VenueMergeResult(
                            desk.venue(desk.row(staff, venueId)), desk.venue(desk.row(staff, intoId)), counts, false),
                    events);
        });
        // Search follows at once (the projector would within a minute anyway).
        for (UUID event : outcome.events()) {
            try {
                listings.refreshEvent(event, now);
            } catch (RuntimeException e) {
                log.warn("Search listing of event {} not refreshed after a venue merge; the sweep will", event, e);
            }
        }
        return outcome.result();
    }

    /** What is held at a venue, for the comparison before a merge. */
    public AdminBodies.VenueUsage usage(StaffAccess staff, UUID venueId, Instant now) {
        staff.require(VenueDesk.PERMISSION);
        desk.row(staff, venueId);
        Record counts =
                system.resultQuery("""
                        SELECT count(DISTINCT o.event_id) AS events, count(*) AS dates,
                               count(*) FILTER (WHERE o.ends_at > ?::timestamptz AND o.status <> 'CANCELLED') AS upcoming,
                               (SELECT count(*) FROM events.tickets t
                                  JOIN events.occurrences x ON x.id = t.occurrence_id
                                 WHERE COALESCE(t.sold_at_place_id, x.place_id) = ?) AS tickets
                          FROM events.occurrences o WHERE o.place_id = ?
                        """, now.toString(), venueId, venueId).fetchOne();
        List<AdminBodies.VenueDate> upcoming = system.resultQuery("""
                        SELECT e.id AS event_id, e.status AS event_status, o.starts_at, o.ends_at, o.timezone,
                               (SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id
                                 ORDER BY (x.language_code = e.source_language) DESC LIMIT 1) AS title
                          FROM events.occurrences o JOIN events.events e ON e.id = o.event_id
                         WHERE o.place_id = ? AND o.ends_at > ?::timestamptz AND o.status <> 'CANCELLED'
                         ORDER BY o.starts_at, o.id LIMIT 5
                        """, venueId, now.toString())
                .fetch(r -> new AdminBodies.VenueDate(
                        r.get("event_id", UUID.class),
                        r.get("title", String.class),
                        r.get("event_status", String.class),
                        r.get("starts_at", OffsetDateTime.class).toInstant(),
                        r.get("ends_at", OffsetDateTime.class).toInstant(),
                        r.get("timezone", String.class)));
        return new AdminBodies.VenueUsage(
                ((Number) counts.get("events")).intValue(),
                ((Number) counts.get("dates")).intValue(),
                ((Number) counts.get("upcoming")).intValue(),
                ((Number) counts.get("tickets")).intValue(),
                upcoming);
    }
}
