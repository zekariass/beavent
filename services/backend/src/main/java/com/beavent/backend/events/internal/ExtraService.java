package com.beavent.backend.events.internal;

import com.beavent.backend.events.Extras;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The add-ons of an event (plan 6.4). Their stock is counted in inventory buckets of scope {@code EXTRA}, made for
 * every date by {@link TicketsService#sync} and moved by the same inventory movements as tickets, so an add-on cannot be
 * oversold.
 */
@Component
class ExtraService implements Extras {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final Set<String> STATUSES = Set.of("ACTIVE", "PAUSED", "ARCHIVED");
    private static final long MAX_PRICE = 100_000_000_00L;
    static final int MAX_EXTRAS = 30;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final TicketsService tickets;

    ExtraService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            TicketsService tickets) {
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.tickets = tickets;
    }

    private Map<String, String> texts(Record r, String field) {
        String raw = r.get(field, String.class);
        return raw == null ? Map.of() : json.readValue(raw, TEXTS);
    }

    private static Instant at(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private static final String SELECT = """
            SELECT x.id, x.name_i18n::text AS name, x.description_i18n::text AS description,
                   x.pickup_note_i18n::text AS pickup, x.price_minor, x.currency_code, x.quantity, x.max_per_order,
                   x.status, x.created_at,
                   coalesce((SELECT sum(b.sold) FROM events.inventory_buckets b WHERE b.extra_id = x.id), 0)::int AS sold,
                   coalesce((SELECT sum(b.reserved) FROM events.inventory_buckets b WHERE b.extra_id = x.id), 0)::int
                     AS reserved
              FROM events.extras x
            """;

    private View view(Record r) {
        return new View(
                r.get("id", UUID.class),
                texts(r, "name"),
                texts(r, "description"),
                texts(r, "pickup"),
                r.get("price_minor", Long.class),
                r.get("currency_code", String.class).trim(),
                r.get("quantity", Integer.class),
                r.get("max_per_order", Integer.class),
                r.get("status", String.class),
                new Stock(r.get("sold", Integer.class), r.get("reserved", Integer.class)),
                at(r, "created_at"));
    }

    private void requireEvent(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        }
    }

    @Override
    public List<View> list(UUID orgId, UUID eventId) {
        requireEvent(orgId, eventId);
        return system.resultQuery(
                        SELECT + " WHERE x.org_id = ? AND x.event_id = ? ORDER BY x.sort_order, x.created_at,"
                                + " x.id",
                        orgId,
                        eventId)
                .fetch(this::view);
    }

    private View one(UUID orgId, UUID eventId, UUID id) {
        Record r = system.resultQuery(
                        SELECT + " WHERE x.org_id = ? AND x.event_id = ? AND x.id = ?", orgId, eventId, id)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such add-on.");
        return view(r);
    }

    private Record lock(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT status, currency_code FROM events.events WHERE org_id = ? AND id = ? FOR UPDATE",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        String status = e.get("status", String.class);
        if (status.equals("PENDING_REVIEW")) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "This event is waiting for review. Take it back to change it.");
        }
        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(status)) {
            throw new ApiException(ProblemCode.CONFLICT, "This event is over and cannot be changed.");
        }
        return e;
    }

    private record Checked(
            Map<String, String> name,
            Map<String, String> description,
            Map<String, String> pickup,
            int maxPerOrder,
            String status) {}

    private Checked check(Input in) {
        if (in == null) throw FormTexts.invalid("Describe the add-on.");
        Map<String, String> name = FormTexts.clean(in.name(), "name", 120, true);
        Map<String, String> description = FormTexts.clean(in.description(), "description", 500, false);
        Map<String, String> pickup = FormTexts.clean(in.pickupNote(), "pickup note", 300, false);
        if (in.priceMinor() < 0 || in.priceMinor() > MAX_PRICE) throw FormTexts.invalid("That price is not possible.");
        if (in.quantity() != null && in.quantity() < 0) throw FormTexts.invalid("Stock cannot be negative.");
        int max = in.maxPerOrder() == null ? 10 : in.maxPerOrder();
        if (max < 1 || max > 100) throw FormTexts.invalid("An order can take 1 to 100 of an add-on.");
        String status = in.status() == null ? "ACTIVE" : in.status();
        if (!STATUSES.contains(status)) throw FormTexts.invalid("An add-on is active, paused or archived.");
        return new Checked(name, description, pickup, max, status);
    }

    @Override
    public View create(UUID orgId, UUID userId, UUID eventId, Input input) {
        UUID[] id = new UUID[1];
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            Checked c = check(input);
            if (system.resultQuery("SELECT count(*) FROM events.extras WHERE event_id = ?", eventId)
                            .fetchOne(0, Integer.class)
                    >= MAX_EXTRAS) {
                throw FormTexts.invalid("An event has up to " + MAX_EXTRAS + " add-ons.");
            }
            id[0] = Ids.newId();
            system.execute(
                    "INSERT INTO events.extras (id, org_id, event_id, name_i18n, description_i18n, pickup_note_i18n,"
                            + " price_minor, currency_code, quantity, max_per_order, status, sort_order)"
                            + " VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?,"
                            + " (SELECT coalesce(max(sort_order), 0) + 1 FROM events.extras WHERE event_id = ?))",
                    id[0],
                    orgId,
                    eventId,
                    json.writeValueAsString(c.name()),
                    json.writeValueAsString(c.description()),
                    json.writeValueAsString(c.pickup()),
                    input.priceMinor(),
                    e.get("currency_code", String.class),
                    input.quantity(),
                    c.maxPerOrder(),
                    c.status(),
                    eventId);
            tickets.sync(orgId, eventId);
            audited(orgId, userId, eventId, "extra_created", id[0]);
        });
        return one(orgId, eventId, id[0]);
    }

    @Override
    public View update(UUID orgId, UUID userId, UUID eventId, UUID extraId, Input input) {
        transactions.executeWithoutResult(s -> {
            lock(orgId, eventId);
            one(orgId, eventId, extraId);
            Checked c = check(input);
            system.execute(
                    "UPDATE events.extras SET name_i18n = ?::jsonb, description_i18n = ?::jsonb,"
                            + " pickup_note_i18n = ?::jsonb, price_minor = ?, quantity = ?, max_per_order = ?,"
                            + " status = ? WHERE id = ?",
                    json.writeValueAsString(c.name()),
                    json.writeValueAsString(c.description()),
                    json.writeValueAsString(c.pickup()),
                    input.priceMinor(),
                    input.quantity(),
                    c.maxPerOrder(),
                    c.status(),
                    extraId);
            tickets.sync(orgId, eventId);
            audited(orgId, userId, eventId, "extra_saved", extraId);
        });
        return one(orgId, eventId, extraId);
    }

    @Override
    public void delete(UUID orgId, UUID userId, UUID eventId, UUID extraId) {
        transactions.executeWithoutResult(s -> {
            lock(orgId, eventId);
            one(orgId, eventId, extraId);
            boolean ordered = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM commerce.order_lines WHERE extra_id = ?)", extraId)
                    .fetchOne(0, Boolean.class);
            if (ordered) {
                system.execute("UPDATE events.extras SET status = 'ARCHIVED' WHERE id = ?", extraId);
            } else {
                system.execute("DELETE FROM events.inventory_buckets WHERE extra_id = ?", extraId);
                system.execute("DELETE FROM events.extras WHERE id = ?", extraId);
            }
            tickets.sync(orgId, eventId);
            audited(orgId, userId, eventId, "extra_removed", extraId);
        });
    }

    private void audited(UUID orgId, UUID userId, UUID eventId, String action, UUID subject) {
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "event." + action,
                "events.event",
                eventId.toString(),
                null,
                Map.of("extraId", subject.toString()),
                null));
    }

    // --- the buyer --------------------------------------------------------------------------------------------

    @Override
    public Optional<Offers> offers(String organizerSlug, String eventSlug, UUID occurrenceId, Instant now) {
        Record e = system.resultQuery(
                        "SELECT e.id FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id"
                                + " WHERE o.slug = ?::citext AND e.slug = ?::citext AND o.status IN ('ACTIVE','ONBOARDING')"
                                + " AND e.visibility IN ('PUBLIC','UNLISTED') AND e.status IN ('PUBLISHED','SALES_PAUSED')",
                        organizerSlug,
                        eventSlug)
                .fetchOne();
        if (e == null) return Optional.empty();
        UUID eventId = e.get("id", UUID.class);
        UUID occurrence = occurrenceId != null
                ? system.resultQuery(
                                "SELECT id FROM events.occurrences WHERE event_id = ? AND id = ?",
                                eventId,
                                occurrenceId)
                        .fetchOptional(0, UUID.class)
                        .orElse(null)
                : system.resultQuery(
                                "SELECT id FROM events.occurrences WHERE event_id = ? AND ends_at > ?::timestamptz"
                                        + " AND status <> 'CANCELLED' ORDER BY starts_at LIMIT 1",
                                eventId,
                                now.toString())
                        .fetchOptional(0, UUID.class)
                        .orElse(null);
        if (occurrence == null) return Optional.empty();
        return Optional.of(new Offers(occurrence, offersOf(eventId, occurrence)));
    }

    /** The active extras of an event on a date, with how many are left on it. */
    List<Offer> offersOf(UUID eventId, UUID occurrenceId) {
        Map<UUID, Integer> left = new HashMap<>();
        for (Record b : system.resultQuery(
                        "SELECT extra_id, capacity - (sold + reserved + held) AS left FROM events.inventory_buckets"
                                + " WHERE occurrence_id = ? AND scope = 'EXTRA'",
                        occurrenceId)
                .fetch()) {
            left.put(b.get("extra_id", UUID.class), Math.max(0, b.get("left", Integer.class)));
        }
        List<Offer> out = new ArrayList<>();
        for (Record r : system.resultQuery(
                        SELECT + " WHERE x.event_id = ? AND x.status = 'ACTIVE' ORDER BY x.sort_order,"
                                + " x.created_at, x.id",
                        eventId)
                .fetch()) {
            UUID id = r.get("id", UUID.class);
            Integer remaining = r.get("quantity", Integer.class) == null ? null : left.getOrDefault(id, 0);
            int max = r.get("max_per_order", Integer.class);
            out.add(new Offer(
                    id,
                    texts(r, "name"),
                    texts(r, "description"),
                    texts(r, "pickup"),
                    r.get("price_minor", Long.class),
                    r.get("currency_code", String.class).trim(),
                    remaining == null ? max : Math.min(max, remaining),
                    remaining != null && remaining == 0 ? "SOLD_OUT" : "ON_SALE",
                    remaining));
        }
        return out;
    }

    /** What an order bought, with where to collect it; for the order page and the people-coming list. */
    record Pickup(UUID extraId, Map<String, String> name, Map<String, String> pickupNote, int quantity) {}

    List<Pickup> pickups(UUID orderId) {
        return system.resultQuery("""
                        SELECT x.id, x.name_i18n::text AS name, x.pickup_note_i18n::text AS pickup, l.quantity
                          FROM commerce.order_lines l JOIN events.extras x ON x.id = l.extra_id
                         WHERE l.order_id = ? AND l.line_type = 'EXTRA' AND l.status = 'ACTIVE'
                         ORDER BY l.seq
                        """, orderId)
                .fetch(r -> new Pickup(
                        r.get("id", UUID.class),
                        texts(r, "name"),
                        texts(r, "pickup"),
                        r.get("quantity", Integer.class)));
    }
}
