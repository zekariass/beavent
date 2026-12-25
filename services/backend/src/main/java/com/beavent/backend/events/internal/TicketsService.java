package com.beavent.backend.events.internal;

import com.beavent.backend.discovery.Listings;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Ticket types, price phases, capacity and holds of an event (plan 6.3). What the organizer sets is kept on the
 * ticket types and the event; the inventory buckets of every date are made from it by {@link #sync} and counted by
 * inventory movements, never changed directly (docs/05 §6).
 */
@Component
class TicketsService implements Tickets {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final TypeReference<List<Pool>> POOLS = new TypeReference<>() {};
    private static final Set<String> PRICING = Set.of("PAID", "FREE", "DONATION", "PAY_WHAT_YOU_WANT");
    private static final Set<String> VISIBILITY = Set.of("VISIBLE", "HIDDEN", "HIDDEN_WHEN_UNAVAILABLE");
    private static final Set<String> STATUSES = Set.of("ACTIVE", "PAUSED", "ARCHIVED");
    private static final Set<String> LANGS = Set.of("am", "en", "om");
    private static final long MAX_PRICE = 100_000_000_00L;
    private static final int MAX_PHASES = 6;
    private static final int MAX_POOLS = 10;
    private static final int MAX_TYPES = 30;
    private static final Set<String> PUBLIC_STATUSES =
            Set.of("PUBLISHED", "SALES_PAUSED", "POSTPONED", "CANCELLED", "COMPLETED");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final Listings listings;
    private final AccessCodeService accessCodes;
    private final PreEventCap salesCap;

    TicketsService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            Listings listings,
            AccessCodeService accessCodes,
            PreEventCap salesCap) {
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.listings = listings;
        this.accessCodes = accessCodes;
        this.salesCap = salesCap;
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    private String write(Object value) {
        return json.writeValueAsString(value);
    }

    private Map<String, String> texts(JSONB value) {
        return value == null ? Map.of() : json.readValue(value.data(), TEXTS);
    }

    /** The event, locked for the change that follows. */
    private Record lock(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT id, status, kind, currency_code, capacity_total, capacity_pools::text AS pools,"
                                + " max_tickets_per_order FROM events.events WHERE org_id = ? AND id = ? FOR UPDATE",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) {
            throw notFound();
        }
        String status = e.get("status", String.class);
        if (status.equals("PENDING_REVIEW")) {
            throw conflict("This event is waiting for review. Take it back to change it.");
        }
        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(status)) {
            throw conflict("This event is over and cannot be changed.");
        }
        return e;
    }

    private void audited(UUID orgId, UUID userId, UUID eventId, String action, Map<String, Object> after) {
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "event." + action,
                "events.event",
                eventId.toString(),
                null,
                after,
                null));
    }

    /** A published event shows its new prices in search at once. */
    private void refreshListing(UUID eventId, String status, Instant now) {
        if (status.equals("PUBLISHED") || status.equals("SALES_PAUSED")) {
            listings.refreshEvent(eventId, now);
        }
    }

    // --- ticket types -----------------------------------------------------------------------------------------

    @Override
    public List<TicketTypeView> types(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw notFound();
        }
        return load(eventId, null);
    }

    private List<TicketTypeView> load(UUID eventId, UUID onlyType) {
        Map<UUID, List<PhaseView>> phases = new HashMap<>();
        for (Record p : system.resultQuery(
                        "SELECT p.id, p.ticket_type_id, p.name_i18n, p.price_minor, p.starts_at, p.ends_at,"
                                + " p.quantity_limit FROM events.price_phases p"
                                + " JOIN events.ticket_types t ON t.id = p.ticket_type_id WHERE t.event_id = ?"
                                + " ORDER BY p.ticket_type_id, p.seq",
                        eventId)
                .fetch()) {
            phases.computeIfAbsent(p.get("ticket_type_id", UUID.class), k -> new ArrayList<>())
                    .add(new PhaseView(
                            p.get("id", UUID.class),
                            texts(p.get("name_i18n", JSONB.class)),
                            p.get("price_minor", Long.class),
                            instant(p, "starts_at"),
                            instant(p, "ends_at"),
                            p.get("quantity_limit", Integer.class)));
        }
        List<TicketTypeView> out = new ArrayList<>();
        for (Record t : system.resultQuery("""
                        SELECT t.id, t.name_i18n, t.description_i18n, t.pricing, t.price_minor, t.min_price_minor,
                               t.currency_code, t.visibility, t.quantity, t.min_per_order, t.max_per_order,
                               t.sales_start_at, t.sales_end_at, t.release_after_ticket_type_id, t.is_transferable,
                               t.requires_attendee_details, t.fee_handling, t.admissions_per_unit, t.status, t.validity,
                               coalesce(sum(b.sold), 0) AS sold, coalesce(sum(b.reserved), 0) AS reserved,
                               coalesce(sum(b.held), 0) AS held
                          FROM events.ticket_types t
                          LEFT JOIN events.inventory_buckets b ON b.ticket_type_id = t.id AND b.scope = 'TICKET_TYPE'
                         WHERE t.event_id = ?
                         GROUP BY t.id
                         ORDER BY t.sort_order, t.created_at, t.id
                        """, eventId).fetch()) {
            UUID id = t.get("id", UUID.class);
            if (onlyType != null && !onlyType.equals(id)) {
                continue;
            }
            out.add(new TicketTypeView(
                    id,
                    texts(t.get("name_i18n", JSONB.class)),
                    texts(t.get("description_i18n", JSONB.class)),
                    t.get("pricing", String.class),
                    t.get("price_minor", Long.class),
                    t.get("min_price_minor", Long.class),
                    t.get("currency_code", String.class),
                    t.get("visibility", String.class),
                    t.get("quantity", Integer.class),
                    t.get("min_per_order", Integer.class),
                    t.get("max_per_order", Integer.class),
                    instant(t, "sales_start_at"),
                    instant(t, "sales_end_at"),
                    t.get("release_after_ticket_type_id", UUID.class),
                    t.get("is_transferable", Boolean.class),
                    t.get("requires_attendee_details", Boolean.class),
                    t.get("fee_handling", String.class),
                    t.get("admissions_per_unit", Integer.class),
                    t.get("status", String.class),
                    phases.getOrDefault(id, List.of()),
                    new Stock(
                            t.get("sold", Integer.class),
                            t.get("reserved", Integer.class),
                            t.get("held", Integer.class)),
                    t.get("validity", String.class)));
        }
        return out;
    }

    private static void cleanTexts(Map<String, String> in, String what, int max, boolean required) {
        boolean any = false;
        if (in != null) {
            for (Map.Entry<String, String> e : in.entrySet()) {
                if (!LANGS.contains(e.getKey())) {
                    throw invalid("The " + what + " can be in Amharic (am) or English (en).");
                }
                if (e.getValue() != null && !e.getValue().isBlank()) {
                    any = true;
                    if (e.getValue().length() > max) {
                        throw invalid("Keep the " + what + " under " + max + " characters.");
                    }
                }
            }
        }
        if (required && !any) {
            throw invalid("Give the " + what + " in at least one language.");
        }
    }

    private static Map<String, String> compact(Map<String, String> in) {
        Map<String, String> out = new LinkedHashMap<>();
        if (in != null) {
            in.forEach((k, v) -> {
                if (v != null && !v.isBlank()) out.put(k, v.strip());
            });
        }
        return out;
    }

    /** The input checked and with its defaults filled in. */
    private record Checked(
            TicketTypeInput in,
            int minPerOrder,
            int maxPerOrder,
            boolean transferable,
            boolean attendeeDetails,
            String feeHandling,
            int admissionsPerUnit,
            String visibility,
            String status,
            List<PhaseInput> phases,
            String validity) {}

    private Checked check(Record event, TicketTypeInput in) {
        if (in == null) {
            throw invalid("Describe the ticket type.");
        }
        cleanTexts(in.name(), "name", 120, true);
        cleanTexts(in.description(), "description", 500, false);
        String pricing = in.pricing();
        if (pricing == null || !PRICING.contains(pricing)) {
            throw invalid("Choose how it is priced: paid, free, donation or pay what you want.");
        }
        if (in.priceMinor() < 0 || in.priceMinor() > MAX_PRICE) {
            throw invalid("That price is not possible.");
        }
        switch (pricing) {
            case "PAID" -> {
                if (in.priceMinor() <= 0) {
                    throw invalid("A paid ticket has a price above zero.");
                }
                if (in.minPriceMinor() != null) {
                    throw invalid("A minimum amount is for donation and pay-what-you-want tickets.");
                }
            }
            case "FREE" -> {
                if (in.priceMinor() != 0 || in.minPriceMinor() != null) {
                    throw invalid("A free ticket costs nothing.");
                }
            }
            default -> {
                if (in.minPriceMinor() == null || in.minPriceMinor() < 0) {
                    throw invalid("Give the least a person may pay (0 for nothing).");
                }
                if (in.priceMinor() < in.minPriceMinor()) {
                    throw invalid("The suggested amount is not below the least a person may pay.");
                }
            }
        }
        String visibility = in.visibility() == null ? "VISIBLE" : in.visibility();
        if (!VISIBILITY.contains(visibility)) {
            throw invalid("A ticket type is visible, hidden, or hidden when unavailable. Access codes and box-office"
                    + " tickets come later.");
        }
        String status = in.status() == null ? "ACTIVE" : in.status();
        if (!STATUSES.contains(status)) {
            throw invalid("A ticket type is active, paused or archived.");
        }
        int min = in.minPerOrder() == null ? 1 : in.minPerOrder();
        int eventMax = event.get("max_tickets_per_order", Integer.class);
        int max = in.maxPerOrder() == null ? Math.min(10, eventMax) : in.maxPerOrder();
        if (min < 1 || max < min || max > eventMax) {
            throw invalid("An order has from " + min + " to " + eventMax + " tickets of a type (the event allows "
                    + eventMax + " in an order).");
        }
        if (in.quantity() != null && (in.quantity() < 1 || in.quantity() > 1_000_000)) {
            throw invalid("The quantity is from 1 to 1,000,000, or empty for no limit.");
        }
        int admissions = in.admissionsPerUnit() == null ? 1 : in.admissionsPerUnit();
        if (admissions < 1 || admissions > 100) {
            throw invalid("One ticket admits from 1 to 100 people.");
        }
        if (in.salesStartAt() != null
                && in.salesEndAt() != null
                && !in.salesEndAt().isAfter(in.salesStartAt())) {
            throw invalid("Sales end after they start.");
        }
        String fees = in.feeHandling() == null ? "PASS_TO_BUYER" : in.feeHandling();
        if (!Set.of("PASS_TO_BUYER", "ABSORB").contains(fees)) {
            throw invalid("Fees are passed to the buyer or absorbed.");
        }
        List<PhaseInput> phases = in.phases() == null ? List.of() : in.phases();
        if (phases.size() > MAX_PHASES) {
            throw invalid("A ticket type has up to " + MAX_PHASES + " price phases.");
        }
        if (!phases.isEmpty() && !pricing.equals("PAID")) {
            throw invalid("Price phases are for paid tickets.");
        }
        for (PhaseInput p : phases) {
            cleanTexts(p.name(), "phase name", 80, true);
            if (p.priceMinor() <= 0 || p.priceMinor() > MAX_PRICE) {
                throw invalid("A phase has a price above zero.");
            }
            if (p.startsAt() != null && p.endsAt() != null && !p.endsAt().isAfter(p.startsAt())) {
                throw invalid("A phase ends after it starts.");
            }
            if (p.quantityLimit() != null) {
                if (p.quantityLimit() < 1) {
                    throw invalid("A phase has at least one ticket.");
                }
                if (in.quantity() == null) {
                    throw invalid(
                            "A price that changes after some tickets are sold needs a quantity for the ticket type.");
                }
            }
        }
        String validity = in.validity() == null ? SeriesPass.SINGLE : in.validity();
        if (!validity.equals(SeriesPass.SINGLE) && !validity.equals(SeriesPass.VALIDITY)) {
            throw invalid("A ticket is for one date, or a pass for every date of a class series.");
        }
        if (validity.equals(SeriesPass.VALIDITY)) {
            // A series pass (plan 6.7): what is refunded date by date must be a plain price for one person a date.
            if (!"CLASS_SERIES".equals(event.get("kind", String.class))) {
                throw invalid("A pass for every date is for a class series.");
            }
            if (!pricing.equals("PAID") && !pricing.equals("FREE")) {
                throw invalid("A pass is paid or free.");
            }
            if (!phases.isEmpty()) {
                throw invalid("A pass has one price, without phases.");
            }
            if (admissions != 1) {
                throw invalid("A pass admits one person.");
            }
        }
        return new Checked(
                in,
                min,
                max,
                in.transferable() == null || in.transferable(),
                in.requiresAttendeeDetails() != null && in.requiresAttendeeDetails(),
                fees,
                admissions,
                visibility,
                status,
                phases,
                validity);
    }

    /** A type may wait for another of the same event, and the waiting never goes round in a circle. */
    private void checkRelease(UUID eventId, UUID typeId, UUID parent) {
        if (parent == null) {
            return;
        }
        if (parent.equals(typeId)) {
            throw invalid("A ticket type cannot wait for itself.");
        }
        UUID at = parent;
        Set<UUID> seen = new HashSet<>();
        while (at != null) {
            Record r = system.resultQuery(
                            "SELECT release_after_ticket_type_id AS parent FROM events.ticket_types WHERE event_id = ? AND id = ?",
                            eventId,
                            at)
                    .fetchOne();
            if (r == null) {
                throw invalid("The ticket type it waits for is not one of this event's.");
            }
            if (!seen.add(at) || (typeId != null && typeId.equals(r.get("parent", UUID.class)))) {
                throw invalid("Ticket types cannot wait for each other in a circle.");
            }
            at = r.get("parent", UUID.class);
        }
    }

    private void writePhases(UUID orgId, UUID typeId, List<PhaseInput> phases) {
        system.execute("DELETE FROM events.price_phases WHERE ticket_type_id = ?", typeId);
        short seq = 1;
        for (PhaseInput p : phases) {
            system.execute(
                    "INSERT INTO events.price_phases (id, org_id, ticket_type_id, seq, name_i18n, price_minor, starts_at,"
                            + " ends_at, quantity_limit) VALUES (?, ?, ?, ?, ?::jsonb, ?, ?::timestamptz, ?::timestamptz, ?)",
                    Ids.newId(),
                    orgId,
                    typeId,
                    seq++,
                    write(compact(p.name())),
                    p.priceMinor(),
                    p.startsAt() == null ? null : p.startsAt().toString(),
                    p.endsAt() == null ? null : p.endsAt().toString(),
                    p.quantityLimit());
        }
    }

    @Override
    public TicketTypeView create(UUID orgId, UUID userId, UUID eventId, TicketTypeInput input, Instant now) {
        UUID[] id = new UUID[1];
        String[] status = new String[1];
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            status[0] = e.get("status", String.class);
            Checked c = check(e, input);
            if (system.resultQuery("SELECT count(*) FROM events.ticket_types WHERE event_id = ?", eventId)
                            .fetchOne(0, Integer.class)
                    >= MAX_TYPES) {
                throw invalid("An event has up to " + MAX_TYPES + " ticket types.");
            }
            checkRelease(eventId, null, input.releaseAfterTicketTypeId());
            id[0] = Ids.newId();
            system.execute(
                    """
                    INSERT INTO events.ticket_types (id, org_id, event_id, name_i18n, description_i18n, pricing, visibility,
                      currency_code, price_minor, min_price_minor, fee_handling, min_per_order, max_per_order, sales_start_at,
                      sales_end_at, release_after_ticket_type_id, is_transferable, requires_attendee_details,
                      admissions_per_unit, status, quantity, validity, sort_order)
                    VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz, ?, ?, ?, ?, ?, ?, ?,
                      (SELECT coalesce(max(sort_order), 0) + 1 FROM events.ticket_types WHERE event_id = ?))
                    """,
                    id[0],
                    orgId,
                    eventId,
                    write(compact(input.name())),
                    write(compact(input.description())),
                    input.pricing(),
                    c.visibility(),
                    e.get("currency_code", String.class),
                    input.priceMinor(),
                    input.minPriceMinor(),
                    c.feeHandling(),
                    c.minPerOrder(),
                    c.maxPerOrder(),
                    input.salesStartAt() == null ? null : input.salesStartAt().toString(),
                    input.salesEndAt() == null ? null : input.salesEndAt().toString(),
                    input.releaseAfterTicketTypeId(),
                    c.transferable(),
                    c.attendeeDetails(),
                    c.admissionsPerUnit(),
                    c.status(),
                    input.quantity(),
                    c.validity(),
                    eventId);
            writePhases(orgId, id[0], c.phases());
            sync(orgId, eventId);
            audited(orgId, userId, eventId, "ticket_type_created", Map.of("ticketTypeId", id[0].toString()));
        });
        refreshListing(eventId, status[0], now);
        return load(eventId, id[0]).getFirst();
    }

    @Override
    public TicketTypeView update(
            UUID orgId, UUID userId, UUID eventId, UUID typeId, TicketTypeInput input, Instant now) {
        String[] status = new String[1];
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            status[0] = e.get("status", String.class);
            Record old = system.resultQuery(
                            "SELECT pricing, admissions_per_unit, validity FROM events.ticket_types"
                                    + " WHERE event_id = ? AND id = ?",
                            eventId,
                            typeId)
                    .fetchOne();
            if (old == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket type.");
            }
            Checked c = check(e, input);
            checkRelease(eventId, typeId, input.releaseAfterTicketTypeId());
            int taken = system.resultQuery(
                            "SELECT coalesce(sum(sold + reserved + held), 0) FROM events.inventory_buckets"
                                    + " WHERE ticket_type_id = ? AND scope = 'TICKET_TYPE'",
                            typeId)
                    .fetchOne(0, Integer.class);
            if (taken > 0
                    && (!old.get("pricing", String.class).equals(input.pricing())
                            || old.get("admissions_per_unit", Integer.class) != c.admissionsPerUnit()
                            || !old.get("validity", String.class).equals(c.validity()))) {
                throw conflict("Tickets of this type are already sold or held: its kind of price, how many people"
                        + " one ticket admits and whether it is a pass cannot change. Archive it and make a new one.");
            }
            system.execute(
                    """
                    UPDATE events.ticket_types SET name_i18n = ?::jsonb, description_i18n = ?::jsonb, pricing = ?,
                      visibility = ?, price_minor = ?, min_price_minor = ?, fee_handling = ?, min_per_order = ?,
                      max_per_order = ?, sales_start_at = ?::timestamptz, sales_end_at = ?::timestamptz,
                      release_after_ticket_type_id = ?, is_transferable = ?, requires_attendee_details = ?,
                      admissions_per_unit = ?, status = ?, quantity = ?, validity = ?, updated_at = now()
                     WHERE event_id = ? AND id = ?
                    """,
                    write(compact(input.name())),
                    write(compact(input.description())),
                    input.pricing(),
                    c.visibility(),
                    input.priceMinor(),
                    input.minPriceMinor(),
                    c.feeHandling(),
                    c.minPerOrder(),
                    c.maxPerOrder(),
                    input.salesStartAt() == null ? null : input.salesStartAt().toString(),
                    input.salesEndAt() == null ? null : input.salesEndAt().toString(),
                    input.releaseAfterTicketTypeId(),
                    c.transferable(),
                    c.attendeeDetails(),
                    c.admissionsPerUnit(),
                    c.status(),
                    input.quantity(),
                    c.validity(),
                    eventId,
                    typeId);
            writePhases(orgId, typeId, c.phases());
            sync(orgId, eventId);
            audited(orgId, userId, eventId, "ticket_type_saved", Map.of("ticketTypeId", typeId.toString()));
        });
        refreshListing(eventId, status[0], now);
        return load(eventId, typeId).getFirst();
    }

    @Override
    public void delete(UUID orgId, UUID userId, UUID eventId, UUID typeId, Instant now) {
        String[] status = new String[1];
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            status[0] = e.get("status", String.class);
            if (!system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.ticket_types WHERE event_id = ? AND id = ?)",
                            eventId,
                            typeId)
                    .fetchOne(0, Boolean.class)) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket type.");
            }
            boolean used = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.inventory_movements m JOIN events.inventory_buckets b"
                                    + " ON b.id = m.bucket_id WHERE b.ticket_type_id = ?)"
                                    + " OR EXISTS (SELECT 1 FROM events.inventory_holds WHERE ticket_type_id = ?)",
                            typeId,
                            typeId)
                    .fetchOne(0, Boolean.class);
            if (used) {
                throw conflict("Tickets of this type were sold or held. Archive it instead.");
            }
            if (system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.ticket_types WHERE release_after_ticket_type_id = ?)",
                            typeId)
                    .fetchOne(0, Boolean.class)) {
                throw conflict("Another ticket type waits for this one. Change that one first.");
            }
            system.execute("DELETE FROM events.pool_ticket_types WHERE ticket_type_id = ?", typeId);
            system.execute("DELETE FROM events.inventory_buckets WHERE ticket_type_id = ?", typeId);
            system.execute("DELETE FROM events.ticket_types WHERE id = ?", typeId);
            // A pool without it keeps the others.
            List<Pool> pools = pools(e.get("pools", String.class)).stream()
                    .map(p -> new Pool(
                            p.name(),
                            p.quantity(),
                            p.ticketTypeIds().stream()
                                    .filter(t -> !t.equals(typeId))
                                    .toList()))
                    .filter(p -> !p.ticketTypeIds().isEmpty())
                    .toList();
            system.execute(
                    "UPDATE events.events SET capacity_pools = ?::jsonb, updated_at = now() WHERE id = ?",
                    write(pools),
                    eventId);
            sync(orgId, eventId);
            audited(orgId, userId, eventId, "ticket_type_deleted", Map.of("ticketTypeId", typeId.toString()));
        });
        refreshListing(eventId, status[0], now);
    }

    // --- capacity ---------------------------------------------------------------------------------------------

    private List<Pool> pools(String raw) {
        return raw == null || raw.isBlank() ? List.of() : json.readValue(raw, POOLS);
    }

    @Override
    public Capacity capacity(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT capacity_total, capacity_pools::text AS pools FROM events.events WHERE org_id = ? AND id = ?",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) {
            throw notFound();
        }
        return new Capacity(e.get("capacity_total", Integer.class), pools(e.get("pools", String.class)));
    }

    @Override
    public Capacity saveCapacity(UUID orgId, UUID userId, UUID eventId, Capacity in, Instant now) {
        if (in == null) {
            throw invalid("Give the capacity.");
        }
        if (in.total() != null && (in.total() < 1 || in.total() > 10_000_000)) {
            throw invalid("The most one date holds is from 1 to 10,000,000, or empty for no limit.");
        }
        List<Pool> pools = in.pools() == null ? List.of() : in.pools();
        if (pools.size() > MAX_POOLS) {
            throw invalid("An event has up to " + MAX_POOLS + " pools.");
        }
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            // A class sells places on every date up to what its room holds (and always has a limit: the room's).
            Record room = system.resultQuery(
                            "SELECT r.capacity FROM events.class_series c"
                                    + " JOIN catalog.resources r ON r.id = c.room_resource_id WHERE c.event_id = ?",
                            eventId)
                    .fetchOne();
            if (room != null) {
                Integer limit = room.get("capacity", Integer.class);
                if (in.total() == null) {
                    throw invalid("A class date holds a number of people: give how many places it has.");
                }
                if (limit != null && in.total() > limit) {
                    throw invalid("The room holds " + limit + " people at most.");
                }
            }
            Set<UUID> types =
                    new HashSet<>(system.resultQuery("SELECT id FROM events.ticket_types WHERE event_id = ?", eventId)
                            .fetch(r -> r.get(0, UUID.class)));
            Set<String> names = new HashSet<>();
            List<Pool> clean = new ArrayList<>();
            for (Pool p : pools) {
                if (p.name() == null || p.name().isBlank() || p.name().length() > 60) {
                    throw invalid("Give each pool a name of up to 60 characters.");
                }
                if (!names.add(p.name().strip().toLowerCase())) {
                    throw invalid("Two pools have the same name.");
                }
                if (p.quantity() < 1 || p.quantity() > 10_000_000) {
                    throw invalid("A pool holds from 1 to 10,000,000 tickets.");
                }
                List<UUID> ids =
                        p.ticketTypeIds() == null ? List.of() : new ArrayList<>(new LinkedHashSet<>(p.ticketTypeIds()));
                if (ids.isEmpty() || !types.containsAll(ids)) {
                    throw invalid("A pool needs ticket types of this event.");
                }
                clean.add(new Pool(p.name().strip(), p.quantity(), ids));
            }
            system.execute(
                    "UPDATE events.events SET capacity_total = ?, capacity_pools = ?::jsonb, updated_at = now() WHERE id = ?",
                    in.total(),
                    write(clean),
                    eventId);
            sync(orgId, eventId);
            audited(
                    orgId,
                    userId,
                    eventId,
                    "capacity_saved",
                    Map.of("total", String.valueOf(in.total()), "pools", clean.size()));
            refreshListing(eventId, e.get("status", String.class), now);
        });
        return capacity(orgId, eventId);
    }

    /**
     * Makes the buckets of every date match what the organizer set: one for the date's total, one for each ticket type
     * that has a quantity, one for each pool. A limit cannot go below what has been taken; a limit taken away is
     * deleted, or, when tickets already moved through it, made too large to matter. Runs inside the caller's
     * transaction, with the event locked.
     */
    void sync(UUID orgId, UUID eventId) {
        Record event = system.resultQuery(
                        "SELECT capacity_total, capacity_pools::text AS pools FROM events.events WHERE id = ?", eventId)
                .fetchOne();
        Integer total = event.get("capacity_total", Integer.class);
        List<UUID> occurrences = system.resultQuery(
                        "SELECT id FROM events.occurrences WHERE event_id = ? ORDER BY starts_at, id", eventId)
                .fetch(r -> r.get(0, UUID.class));
        Map<UUID, Integer> quantities = new LinkedHashMap<>();
        for (Record t : system.resultQuery(
                        "SELECT id, quantity FROM events.ticket_types WHERE event_id = ? ORDER BY sort_order, id",
                        eventId)
                .fetch()) {
            if (t.get("quantity") != null) {
                quantities.put(t.get("id", UUID.class), t.get("quantity", Integer.class));
            }
        }
        // Add-ons with a stock for each date (plan 6.4): their buckets are made here, with the tickets'.
        Map<UUID, Integer> extraStock = new LinkedHashMap<>();
        for (Record x : system.resultQuery(
                        "SELECT id, quantity FROM events.extras WHERE event_id = ? AND quantity IS NOT NULL"
                                + " ORDER BY sort_order, id",
                        eventId)
                .fetch()) {
            extraStock.put(x.get("id", UUID.class), x.get("quantity", Integer.class));
        }
        Set<UUID> typeIds =
                new HashSet<>(system.resultQuery("SELECT id FROM events.ticket_types WHERE event_id = ?", eventId)
                        .fetch(r -> r.get(0, UUID.class)));
        List<Pool> pools = pools(event.get("pools", String.class));

        Map<String, Bucket> existing = new HashMap<>();
        for (Record b : system.resultQuery("""
                        SELECT b.id, b.occurrence_id, b.scope, b.ticket_type_id, b.extra_id, b.pool_name, b.capacity,
                               b.sold + b.reserved + b.held AS used,
                               EXISTS (SELECT 1 FROM events.inventory_movements m WHERE m.bucket_id = b.id) AS moved
                          FROM events.inventory_buckets b
                         WHERE b.event_id = ? AND b.scope IN ('OCCURRENCE','TICKET_TYPE','POOL','EXTRA')
                        """, eventId).fetch()) {
            existing.put(
                    key(
                            b.get("occurrence_id", UUID.class),
                            b.get("scope", String.class),
                            b.get("scope", String.class).equals("EXTRA")
                                    ? b.get("extra_id", UUID.class)
                                    : b.get("ticket_type_id", UUID.class),
                            b.get("pool_name", String.class)),
                    new Bucket(
                            b.get("id", UUID.class),
                            b.get("capacity", Integer.class),
                            b.get("used", Integer.class),
                            b.get("moved", Boolean.class)));
        }

        List<Object[]> inserts = new ArrayList<>();
        Map<UUID, Pool> poolBuckets = new LinkedHashMap<>(); // bucket id -> pool, to rebuild its members
        Set<String> wanted = new HashSet<>();
        for (UUID occurrence : occurrences) {
            if (total != null) {
                want(orgId, eventId, occurrence, "OCCURRENCE", null, null, total, existing, wanted, inserts);
            }
            for (Map.Entry<UUID, Integer> q : quantities.entrySet()) {
                want(
                        orgId,
                        eventId,
                        occurrence,
                        "TICKET_TYPE",
                        q.getKey(),
                        null,
                        q.getValue(),
                        existing,
                        wanted,
                        inserts);
            }
            for (Pool pool : pools) {
                want(orgId, eventId, occurrence, "POOL", null, pool.name(), pool.quantity(), existing, wanted, inserts);
            }
            for (Map.Entry<UUID, Integer> x : extraStock.entrySet()) {
                want(orgId, eventId, occurrence, "EXTRA", x.getKey(), null, x.getValue(), existing, wanted, inserts);
            }
        }
        for (int from = 0; from < inserts.size(); from += 300) {
            List<Object[]> chunk = inserts.subList(from, Math.min(inserts.size(), from + 300));
            StringBuilder sql = new StringBuilder(
                    "INSERT INTO events.inventory_buckets (id, org_id, event_id, occurrence_id, scope, ticket_type_id,"
                            + " extra_id, pool_name, capacity) VALUES ");
            List<Object> binds = new ArrayList<>();
            for (int i = 0; i < chunk.size(); i++) {
                sql.append(i == 0 ? "" : ", ").append("(?, ?, ?, ?, ?, ?, ?, ?, ?)");
                Object[] row = chunk.get(i);
                // The type slot of an add-on's bucket holds the add-on: it goes in its own column.
                boolean extra = "EXTRA".equals(row[4]);
                binds.addAll(java.util.Arrays.asList(
                        row[0],
                        row[1],
                        row[2],
                        row[3],
                        row[4],
                        extra ? null : row[5],
                        extra ? row[5] : null,
                        row[6],
                        row[7]));
            }
            system.execute(sql.toString(), binds.toArray());
        }
        // Limits that were taken away.
        for (Map.Entry<String, Bucket> e : existing.entrySet()) {
            if (wanted.contains(e.getKey())) {
                continue;
            }
            Bucket b = e.getValue();
            if (b.moved()) {
                if (b.capacity() != TicketRules.UNLIMITED) {
                    system.execute(
                            "UPDATE events.inventory_buckets SET capacity = ?, updated_at = now() WHERE id = ?",
                            TicketRules.UNLIMITED,
                            b.id());
                }
            } else {
                system.execute("DELETE FROM events.inventory_buckets WHERE id = ?", b.id());
            }
        }
        // Who shares each pool.
        for (Pool pool : pools) {
            List<UUID> members =
                    pool.ticketTypeIds().stream().filter(typeIds::contains).toList();
            system.execute(
                    "DELETE FROM events.pool_ticket_types WHERE bucket_id IN (SELECT id FROM events.inventory_buckets"
                            + " WHERE event_id = ? AND scope = 'POOL' AND pool_name = ?)",
                    eventId,
                    pool.name());
            for (UUID member : members) {
                system.execute(
                        "INSERT INTO events.pool_ticket_types (org_id, bucket_id, ticket_type_id)"
                                + " SELECT ?, id, ? FROM events.inventory_buckets"
                                + " WHERE event_id = ? AND scope = 'POOL' AND pool_name = ?",
                        orgId,
                        member,
                        eventId,
                        pool.name());
            }
        }
        // Pools that are gone leave no members behind.
        system.execute(
                "DELETE FROM events.pool_ticket_types WHERE bucket_id IN (SELECT id FROM events.inventory_buckets"
                        + " WHERE event_id = ? AND scope = 'POOL' AND pool_name <> ALL (?::text[]))",
                eventId,
                "{"
                        + String.join(
                                ",",
                                pools.stream()
                                        .map(p -> "\"" + p.name().replace("\"", "\\\"") + "\"")
                                        .toList())
                        + "}");
    }

    /** A bucket as it is now: what it can hold, what has been taken, and whether tickets ever moved through it. */
    private record Bucket(UUID id, int capacity, int used, boolean moved) {}

    private static String key(UUID occurrence, String scope, UUID type, String pool) {
        return occurrence + "|" + scope + "|" + (type == null ? "" : type) + "|" + (pool == null ? "" : pool);
    }

    private void want(
            UUID orgId,
            UUID eventId,
            UUID occurrence,
            String scope,
            UUID type,
            String pool,
            int capacity,
            Map<String, Bucket> existing,
            Set<String> wanted,
            List<Object[]> inserts) {
        String key = key(occurrence, scope, type, pool);
        wanted.add(key);
        Bucket found = existing.get(key);
        if (found == null) {
            inserts.add(new Object[] {Ids.newId(), orgId, eventId, occurrence, scope, type, pool, capacity});
            return;
        }
        if (found.capacity() == capacity) {
            return;
        }
        if (capacity < found.used()) {
            throw conflict(
                    "Already " + found.used() + " are sold, held or being bought: the limit cannot go below that.");
        }
        system.execute(
                "UPDATE events.inventory_buckets SET capacity = ?, updated_at = now() WHERE id = ?",
                capacity,
                found.id());
    }

    // --- holds ------------------------------------------------------------------------------------------------

    @Override
    public List<HoldView> holds(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw notFound();
        }
        return system.resultQuery(
                        "SELECT h.id, h.occurrence_id, h.ticket_type_id, h.name, h.quantity, h.status, h.created_at"
                                + " FROM events.inventory_holds h JOIN events.occurrences o ON o.id = h.occurrence_id"
                                + " WHERE o.event_id = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 200",
                        eventId)
                .fetch(r -> new HoldView(
                        r.get("id", UUID.class),
                        r.get("occurrence_id", UUID.class),
                        r.get("ticket_type_id", UUID.class),
                        r.get("name", String.class),
                        r.get("quantity", Integer.class),
                        r.get("status", String.class),
                        instant(r, "created_at")));
    }

    @Override
    public HoldView hold(UUID orgId, UUID userId, UUID eventId, HoldInput in) {
        if (in == null || in.name() == null || in.name().isBlank() || in.name().length() > 80) {
            throw invalid("Name the hold (who the tickets are for), up to 80 characters.");
        }
        if (in.quantity() < 1 || in.quantity() > 100_000) {
            throw invalid("Hold from 1 to 100,000 tickets.");
        }
        UUID[] id = new UUID[1];
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            if (!List.of("SCHEDULED", "PUBLISHED", "SALES_PAUSED").contains(e.get("status", String.class))) {
                throw conflict("Tickets can be held once the event is published or about to be.");
            }
            UUID occurrence = in.occurrenceId();
            if (occurrence == null) {
                List<UUID> all = system.resultQuery("SELECT id FROM events.occurrences WHERE event_id = ?", eventId)
                        .fetch(r -> r.get(0, UUID.class));
                if (all.size() != 1) {
                    throw invalid("Say which date the tickets are held for.");
                }
                occurrence = all.getFirst();
            } else if (!system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.occurrences WHERE event_id = ? AND id = ?)",
                            eventId,
                            occurrence)
                    .fetchOne(0, Boolean.class)) {
                throw invalid("That date is not one of this event's.");
            }
            if (in.ticketTypeId() != null
                    && !system.resultQuery(
                                    "SELECT EXISTS (SELECT 1 FROM events.ticket_types WHERE event_id = ? AND id = ?)",
                                    eventId,
                                    in.ticketTypeId())
                            .fetchOne(0, Boolean.class)) {
                throw invalid("That ticket type is not one of this event's.");
            }
            // Every limit the tickets count against: the date's total, the type's own, the pools it is in.
            List<UUID> buckets = system.resultQuery(
                            """
                            SELECT b.id FROM events.inventory_buckets b
                             WHERE b.occurrence_id = ?
                               AND (b.scope = 'OCCURRENCE'
                                    OR (?::uuid IS NOT NULL AND b.scope = 'TICKET_TYPE' AND b.ticket_type_id = ?::uuid)
                                    OR (?::uuid IS NOT NULL AND b.scope = 'POOL' AND EXISTS (
                                          SELECT 1 FROM events.pool_ticket_types p
                                           WHERE p.bucket_id = b.id AND p.ticket_type_id = ?::uuid)))
                             ORDER BY b.id
                            """, occurrence, in.ticketTypeId(), in.ticketTypeId(), in.ticketTypeId(), in.ticketTypeId())
                    .fetch(r -> r.get(0, UUID.class));
            if (buckets.isEmpty()) {
                throw invalid(
                        in.ticketTypeId() == null
                                ? "Set the most one date holds first."
                                : "Give the ticket type a quantity (or set the most one date holds) first.");
            }
            id[0] = Ids.newId();
            system.execute(
                    "INSERT INTO events.inventory_holds (id, org_id, occurrence_id, ticket_type_id, name, quantity, created_by)"
                            + " VALUES (?, ?, ?, ?, ?, ?, ?)",
                    id[0],
                    orgId,
                    occurrence,
                    in.ticketTypeId(),
                    in.name().strip(),
                    in.quantity(),
                    userId);
            // In bucket order, so two holds at once cannot wait for each other.
            for (UUID bucket : buckets) {
                system.execute(
                        "INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind, quantity, hold_id, reason,"
                                + " actor_user_id) VALUES (?, ?, ?, 'HOLD', ?, ?, ?, ?)",
                        Ids.newId(),
                        orgId,
                        bucket,
                        in.quantity(),
                        id[0],
                        in.name().strip(),
                        userId);
            }
            audited(
                    orgId,
                    userId,
                    eventId,
                    "tickets_held",
                    Map.of("holdId", id[0].toString(), "quantity", in.quantity()));
        });
        return holds(orgId, eventId).stream()
                .filter(h -> h.id().equals(id[0]))
                .findFirst()
                .orElseThrow();
    }

    @Override
    public void release(UUID orgId, UUID userId, UUID eventId, UUID holdId) {
        transactions.executeWithoutResult(s -> {
            lock(orgId, eventId);
            Record h = system.resultQuery(
                            "SELECT h.status FROM events.inventory_holds h JOIN events.occurrences o ON o.id = h.occurrence_id"
                                    + " WHERE o.event_id = ? AND h.id = ? FOR UPDATE OF h",
                            eventId,
                            holdId)
                    .fetchOne();
            if (h == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such hold.");
            }
            if (!h.get("status", String.class).equals("ACTIVE")) {
                throw conflict("This hold was already released.");
            }
            List<Record> held = system.resultQuery(
                            "SELECT bucket_id, quantity FROM events.inventory_movements WHERE hold_id = ? AND kind = 'HOLD'"
                                    + " ORDER BY bucket_id",
                            holdId)
                    .fetch();
            for (Record m : held) {
                system.execute(
                        "INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind, quantity, hold_id, reason,"
                                + " actor_user_id) VALUES (?, ?, ?, 'UNHOLD', ?, ?, 'released', ?)",
                        Ids.newId(),
                        orgId,
                        m.get("bucket_id", UUID.class),
                        m.get("quantity", Integer.class),
                        holdId,
                        userId);
            }
            system.execute(
                    "UPDATE events.inventory_holds SET status = 'RELEASED', updated_at = now() WHERE id = ?", holdId);
            audited(orgId, userId, eventId, "tickets_released", Map.of("holdId", holdId.toString()));
        });
    }

    // --- the public -------------------------------------------------------------------------------------------

    @Override
    public Optional<TicketOptions> options(String organizerSlug, String eventSlug, UUID occurrenceId, Instant now) {
        return options(organizerSlug, eventSlug, occurrenceId, now, null);
    }

    @Override
    public Optional<TicketOptions> options(
            String organizerSlug, String eventSlug, UUID occurrenceId, Instant now, String accessCode) {
        Record e = system.resultQuery(
                        "SELECT e.id, e.org_id, e.status, e.currency_code, e.waitlist_enabled FROM events.events e"
                                + " JOIN tenant.organizations o ON o.id = e.org_id"
                                + " WHERE o.slug = ?::citext AND e.slug = ?::citext"
                                + " AND o.status IN ('ACTIVE','ONBOARDING') AND e.visibility IN ('PUBLIC','UNLISTED')",
                        organizerSlug,
                        eventSlug)
                .fetchOne();
        if (e == null || !PUBLIC_STATUSES.contains(e.get("status", String.class))) {
            return Optional.empty();
        }
        UUID eventId = e.get("id", UUID.class);
        Record occurrence = occurrenceId == null
                ? system.resultQuery(
                                "SELECT id, starts_at, ends_at, sales_start_at, sales_end_at FROM events.occurrences"
                                        + " WHERE event_id = ? AND ends_at > ?::timestamptz AND status <> 'CANCELLED'"
                                        + " ORDER BY starts_at LIMIT 1",
                                eventId,
                                now.toString())
                        .fetchOne()
                : system.resultQuery(
                                "SELECT id, starts_at, ends_at, sales_start_at, sales_end_at FROM events.occurrences"
                                        + " WHERE event_id = ? AND id = ?",
                                eventId,
                                occurrenceId)
                        .fetchOne();
        if (occurrence == null) {
            return Optional.empty();
        }
        boolean typed = accessCode != null && !accessCode.isBlank();
        AccessCodeService.Unlock unlock = typed ? accessCodes.resolve(eventId, accessCode, now) : null;
        return Optional.of(build(
                e,
                eventId,
                occurrence,
                now,
                false,
                unlock == null ? Set.of() : unlock.ticketTypeIds(),
                typed ? (unlock == null ? "NOT_VALID" : "APPLIED") : null,
                salesCap.status(system, e.get("org_id", UUID.class), now).reached()));
    }

    /**
     * What the box office can sell on a date (plan 7.5): the types of the event on that date as the public sees them,
     * plus the ones that are hidden or for the door only, and a type is sellable until the date ends whatever its own end
     * of sales or its place in a release order. The caller checked the person may sell there.
     *
     * @return empty when the event is not on sale (not published, or paused) or the date is not the event's
     */
    Optional<TicketOptions> boxOfficeOptions(UUID orgId, UUID eventId, UUID occurrenceId, Instant now) {
        Record e = system.resultQuery(
                        "SELECT e.id, e.status, e.currency_code FROM events.events e WHERE e.org_id = ? AND e.id = ?",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null || !e.get("status", String.class).equals("PUBLISHED")) {
            return Optional.empty();
        }
        Record occurrence = system.resultQuery(
                        "SELECT id, starts_at, ends_at, sales_start_at, sales_end_at FROM events.occurrences"
                                + " WHERE org_id = ? AND event_id = ? AND id = ?",
                        orgId,
                        eventId,
                        occurrenceId)
                .fetchOne();
        return occurrence == null
                ? Optional.empty()
                : Optional.of(build(e, eventId, occurrence, now, true, Set.of(), null, false));
    }

    private TicketOptions build(
            Record e,
            UUID eventId,
            Record occurrence,
            Instant now,
            boolean boxOffice,
            Set<UUID> unlockedTypes,
            String accessCodeStatus,
            boolean salesPaused) {
        UUID occ = occurrence.get("id", UUID.class);
        boolean eventPaused = !e.get("status", String.class).equals("PUBLISHED");

        // What each bucket of this date has left.
        Integer totalLeft = null;
        Map<UUID, Integer> typeLeft = new HashMap<>();
        Map<UUID, Integer> typeSold = new HashMap<>();
        Map<UUID, Integer> poolLeft = new HashMap<>(); // bucket id
        Map<UUID, Set<UUID>> poolTypes = new HashMap<>(); // type id -> pool buckets
        for (Record b : system.resultQuery(
                        "SELECT id, scope, ticket_type_id, capacity, sold, reserved, held FROM events.inventory_buckets"
                                + " WHERE occurrence_id = ?",
                        occ)
                .fetch()) {
            int used = b.get("sold", Integer.class) + b.get("reserved", Integer.class) + b.get("held", Integer.class);
            Integer left = TicketRules.left(b.get("capacity", Integer.class), used);
            switch (b.get("scope", String.class)) {
                case "OCCURRENCE" -> totalLeft = left;
                case "TICKET_TYPE" -> {
                    typeLeft.put(b.get("ticket_type_id", UUID.class), left);
                    typeSold.put(
                            b.get("ticket_type_id", UUID.class),
                            b.get("sold", Integer.class) + b.get("reserved", Integer.class));
                }
                case "POOL" -> poolLeft.put(b.get("id", UUID.class), left);
                default -> {}
            }
        }
        for (Record m : system.resultQuery(
                        "SELECT p.bucket_id, p.ticket_type_id FROM events.pool_ticket_types p JOIN events.inventory_buckets b"
                                + " ON b.id = p.bucket_id WHERE b.occurrence_id = ?",
                        occ)
                .fetch()) {
            poolTypes
                    .computeIfAbsent(m.get("ticket_type_id", UUID.class), k -> new HashSet<>())
                    .add(m.get("bucket_id", UUID.class));
        }
        // People waiting on the waitlist come first: what they wait for is not on sale to others (the public sees
        // only what is left beyond them; the waitlist sweep offers it to them in the order they joined). The box office
        // sells at the door whatever is left.
        boolean waitlist = Boolean.TRUE.equals(e.field("waitlist_enabled") == null ? null : e.get("waitlist_enabled"));
        if (waitlist && !boxOffice) {
            Map<UUID, Integer> waiting = new HashMap<>();
            for (Record w : system.resultQuery(
                            "SELECT ticket_type_id, sum(quantity)::int AS n FROM commerce.waitlist_entries"
                                    + " WHERE occurrence_id = ? AND status = 'WAITING' GROUP BY ticket_type_id",
                            occ)
                    .fetch()) {
                waiting.put(w.get("ticket_type_id", UUID.class), w.get("n", Integer.class));
            }
            if (!waiting.isEmpty()) {
                int all = waiting.values().stream().mapToInt(Integer::intValue).sum();
                if (totalLeft != null) totalLeft = Math.max(0, totalLeft - all);
                typeLeft.replaceAll(
                        (type, left) -> left == null ? null : Math.max(0, left - waiting.getOrDefault(type, 0)));
                Map<UUID, Integer> poolDemand = new HashMap<>();
                poolTypes.forEach((type, pools) -> {
                    for (UUID pool : pools) poolDemand.merge(pool, waiting.getOrDefault(type, 0), Integer::sum);
                });
                poolLeft.replaceAll(
                        (pool, left) -> left == null ? null : Math.max(0, left - poolDemand.getOrDefault(pool, 0)));
            }
        }

        record Type(
                UUID id,
                Map<String, String> name,
                Map<String, String> description,
                String pricing,
                long price,
                Long minPrice,
                String visibility,
                int min,
                int max,
                Instant salesStart,
                Instant salesEnd,
                UUID parent,
                boolean transferable,
                String fees,
                int admissions,
                boolean attendeeDetails,
                boolean paused,
                boolean pass) {}
        Map<UUID, Type> types = new LinkedHashMap<>();
        for (Record t : system.resultQuery(
                        "SELECT id, name_i18n, description_i18n, pricing, price_minor, min_price_minor, visibility,"
                                + " min_per_order, max_per_order, sales_start_at, sales_end_at,"
                                + " release_after_ticket_type_id, is_transferable, fee_handling, admissions_per_unit, status,"
                                + " requires_attendee_details, validity"
                                + " FROM events.ticket_types WHERE event_id = ? AND status <> 'ARCHIVED'"
                                + " ORDER BY sort_order, created_at, id",
                        eventId)
                .fetch()) {
            types.put(
                    t.get("id", UUID.class),
                    new Type(
                            t.get("id", UUID.class),
                            texts(t.get("name_i18n", JSONB.class)),
                            texts(t.get("description_i18n", JSONB.class)),
                            t.get("pricing", String.class),
                            t.get("price_minor", Long.class),
                            t.get("min_price_minor", Long.class),
                            t.get("visibility", String.class),
                            t.get("min_per_order", Integer.class),
                            t.get("max_per_order", Integer.class),
                            instant(t, "sales_start_at"),
                            instant(t, "sales_end_at"),
                            t.get("release_after_ticket_type_id", UUID.class),
                            t.get("is_transferable", Boolean.class),
                            t.get("fee_handling", String.class),
                            t.get("admissions_per_unit", Integer.class),
                            t.get("requires_attendee_details", Boolean.class),
                            t.get("status", String.class).equals("PAUSED"),
                            SeriesPass.VALIDITY.equals(t.get("validity", String.class))));
        }
        Map<UUID, List<PhaseInput>> phases = new HashMap<>();
        for (Record p : system.resultQuery(
                        "SELECT p.ticket_type_id, p.name_i18n, p.price_minor, p.starts_at, p.ends_at, p.quantity_limit"
                                + " FROM events.price_phases p JOIN events.ticket_types t ON t.id = p.ticket_type_id"
                                + " WHERE t.event_id = ? ORDER BY p.ticket_type_id, p.seq",
                        eventId)
                .fetch()) {
            phases.computeIfAbsent(p.get("ticket_type_id", UUID.class), k -> new ArrayList<>())
                    .add(new PhaseInput(
                            texts(p.get("name_i18n", JSONB.class)),
                            p.get("price_minor", Long.class),
                            instant(p, "starts_at"),
                            instant(p, "ends_at"),
                            p.get("quantity_limit", Integer.class)));
        }

        Instant occStart = instant(occurrence, "sales_start_at");
        Instant occSalesEnd = instant(occurrence, "sales_end_at");
        Instant occEnd = instant(occurrence, "ends_at");
        Map<UUID, TicketRules.State> parentStates = new HashMap<>();
        final Integer total = totalLeft;
        // A series pass (plan 6.7) is the same offer on every date: the dates it covers if bought now, the fewest
        // places left on any of them, sold until the last of them starts, priced for the dates it covers.
        boolean anyPass = types.values().stream().anyMatch(Type::pass);
        SeriesPass.Coverage coverage = anyPass ? SeriesPass.coverage(system, eventId, now) : null;
        Map<UUID, Integer> passLeft = anyPass ? passLeft(coverage.dates()) : Map.of();
        java.util.function.Function<Type, Integer> leftOf = t -> {
            if (t.pass()) return passLeft.get(t.id());
            List<Integer> lefts = new ArrayList<>();
            lefts.add(total);
            lefts.add(typeLeft.get(t.id()));
            for (UUID bucket : poolTypes.getOrDefault(t.id(), Set.of())) {
                lefts.add(poolLeft.get(bucket));
            }
            return TicketRules.least(lefts);
        };
        java.util.function.Function<Type, Instant> endOf = t -> {
            if (t.pass()) {
                Instant last = coverage.empty() ? now : coverage.starts().getLast();
                return t.salesEnd() != null && t.salesEnd().isBefore(last) ? t.salesEnd() : last;
            }
            if (boxOffice) return occEnd; // at the door, sales go on until the date is over
            Instant end = occSalesEnd != null && occSalesEnd.isBefore(occEnd) ? occSalesEnd : occEnd;
            return t.salesEnd() != null && t.salesEnd().isBefore(end) ? t.salesEnd() : end;
        };
        java.util.function.Function<Type, Instant> startOf = t -> {
            if (t.pass()) return t.salesStart();
            if (t.salesStart() == null) return occStart;
            if (occStart == null) return t.salesStart();
            return t.salesStart().isAfter(occStart) ? t.salesStart() : occStart;
        };
        // A type's own state, ignoring what it waits for (that is what its followers look at).
        for (Type t : types.values()) {
            parentStates.put(
                    t.id(),
                    TicketRules.state(
                            now, t.paused() || eventPaused, startOf.apply(t), endOf.apply(t), leftOf.apply(t), true));
        }
        List<TicketOption> items = new ArrayList<>();
        for (Type t : types.values()) {
            boolean parentDone = boxOffice
                    || t.parent() == null
                    || parentStates.get(t.parent()) == TicketRules.State.SOLD_OUT
                    || parentStates.get(t.parent()) == TicketRules.State.ENDED
                    || !types.containsKey(t.parent()); // a parent that was archived no longer holds it back
            Integer left = leftOf.apply(t);
            TicketRules.State state = TicketRules.state(
                    now, t.paused() || eventPaused, startOf.apply(t), endOf.apply(t), left, parentDone);
            boolean unlocked = !boxOffice && unlockedTypes.contains(t.id());
            if (t.pass() && boxOffice) {
                continue; // a pass is bought online: the counter sells the date in front of it
            }
            if (boxOffice
                    ? t.visibility().equals("INVITE_ONLY")
                    : !unlocked
                            && (t.visibility().equals("HIDDEN")
                                    || (t.visibility().equals("HIDDEN_WHEN_UNAVAILABLE")
                                            && state != TicketRules.State.ON_SALE))) {
                continue;
            }
            PhaseInput phase = TicketRules.currentPhase(
                    phases.getOrDefault(t.id(), List.of()), now, typeSold.getOrDefault(t.id(), 0));
            Instant startsAt = startOf.apply(t);
            long price = phase == null ? t.price() : phase.priceMinor();
            if (t.pass()) {
                price = SeriesPass.price(t.price(), coverage.dates().size(), coverage.total());
            }
            items.add(new TicketOption(
                    t.id(),
                    t.name(),
                    t.description(),
                    t.pricing(),
                    price,
                    t.minPrice(),
                    e.get("currency_code", String.class),
                    phase == null ? null : phase.name(),
                    state.name(),
                    state == TicketRules.State.NOT_YET ? startsAt : null,
                    left,
                    t.min(),
                    // Sold out with a waitlist: the most one person may wait for (the type's own limit).
                    state == TicketRules.State.SOLD_OUT && waitlist && !boxOffice
                            ? t.max()
                            : Math.min(t.max(), left == null ? t.max() : Math.max(left, 0)),
                    t.admissions(),
                    t.transferable(),
                    t.fees(),
                    t.attendeeDetails(),
                    unlocked,
                    t.pass() ? SeriesPass.VALIDITY : SeriesPass.SINGLE,
                    t.pass() ? coverage.dates().size() : null));
        }
        return new TicketOptions(
                occ, instant(occurrence, "starts_at"), items, accessCodeStatus, salesPaused, waitlist && !boxOffice);
    }

    /**
     * For each pass type of the event, the fewest places left on any of the dates it would cover (the date's total, the
     * type's own and the pools it is in); no entry (or {@code null}) where none of them has a limit.
     */
    private Map<UUID, Integer> passLeft(List<UUID> dates) {
        Map<UUID, Integer> out = new HashMap<>();
        if (dates.isEmpty()) return out;
        for (Record r : system.resultQuery("""
                        SELECT t.id AS type_id, b.capacity, b.sold + b.reserved + b.held AS used
                          FROM events.ticket_types t
                          JOIN events.inventory_buckets b ON b.event_id = t.event_id
                         WHERE t.validity = 'ALL_OCCURRENCES' AND b.occurrence_id IN %s
                           AND (b.scope = 'OCCURRENCE'
                                OR (b.scope = 'TICKET_TYPE' AND b.ticket_type_id = t.id)
                                OR (b.scope = 'POOL' AND EXISTS (SELECT 1 FROM events.pool_ticket_types p
                                                                  WHERE p.bucket_id = b.id AND p.ticket_type_id = t.id)))
                        """.formatted(SeriesPass.in(dates)), dates.toArray())
                .fetch()) {
            UUID type = r.get("type_id", UUID.class);
            Integer left = TicketRules.left(r.get("capacity", Integer.class), r.get("used", Integer.class));
            out.put(type, TicketRules.least(java.util.Arrays.asList(out.get(type), left)));
        }
        return out;
    }
}
