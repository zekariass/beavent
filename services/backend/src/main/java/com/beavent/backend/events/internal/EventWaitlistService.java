package com.beavent.backend.events.internal;

import com.beavent.backend.events.Tickets;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.platform.Timings;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The waitlist of a sold-out ticket type and "remind me when sales open" (audit B7; docs/07, events waitlist).
 *
 * <p><b>Joining.</b> A signed-in person who agreed to be told joins for some tickets of one ticket type on one date, when
 * the organizer keeps a waitlist and that type is sold out. What people wait for is not on sale to others: the public
 * sees only what is left beyond them ({@link TicketsService}).
 *
 * <p><b>Offers.</b> When tickets come back (a refund, an unpaid order that ran out, a released hold, a larger limit, an
 * offer that was not used) the sweep offers them to the people waiting, in the order they joined: as many as are free, up
 * to the number wanted. An offer holds its tickets for {@code beavent.scheduling.event-waitlist-offer-time} (30 minutes)
 * with an inventory {@code HOLD} movement against every bucket the tickets count against, under the same bucket locks
 * and in the same bucket order as a checkout, so the bucket check (sold + reserved + held &lt;= capacity) still refuses
 * anything that would oversell. The person buys through the normal checkout with the offer: the hold becomes the order's
 * reservation in one transaction ({@link #convert}). An offer that runs out, or is let go, goes back to the next person;
 * the entry ends (the person can join again, at the end of the line). An entry has at most one open offer, and a person
 * at most one active entry for a date and type: the database refuses a second.
 *
 * <p><b>Remind me.</b> Before tickets of an event go on sale, a person asks to be told once when they do. The sweep finds
 * events whose sales opened and plans one message for each reminder (sent once: {@code sent_at}, and a dedupe key).
 *
 * <p>Runs with the system role. Every sweep step is idempotent and claimed with {@code SKIP LOCKED} or an advisory lock,
 * so several API instances can run it at once.
 */
@Component
public class EventWaitlistService {

    static final int MAX_ACTIVE = 10;
    private static final int SWEEP_BATCH = 100;
    private static final List<String> ACTIVE = List.of("WAITING", "OFFERED");
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final Logger log = LoggerFactory.getLogger(EventWaitlistService.class);

    // --- what the API answers ----------------------------------------------------------------------------------

    /** The event and date an entry or a reminder is about. */
    public record EventRef(
            UUID eventId,
            String organizerSlug,
            String eventSlug,
            String organizerName,
            String title,
            UUID occurrenceId,
            Instant startsAt,
            String timezone) {}

    /** Tickets held for the person. */
    public record Offer(UUID id, int quantity, Instant offeredAt, Instant expiresAt, String status, UUID orderId) {}

    /**
     * One of the person's waitlist entries.
     *
     * @param status {@code WAITING}, {@code OFFERED}, {@code CONVERTED}, {@code EXPIRED}, {@code CANCELLED}
     * @param closedReason why an entry that no longer waits ended: {@code LEFT}, {@code BOUGHT}, {@code OFFER_EXPIRED},
     *     {@code WAITLIST_CLOSED}, {@code SALES_ENDED}, {@code ACCOUNT_CLOSED}
     * @param position for a waiting entry, its place in the line for this type (1 = next)
     * @param offer the open offer, or the last one
     */
    public record Entry(
            UUID id,
            String status,
            String closedReason,
            UUID ticketTypeId,
            Map<String, String> ticketTypeName,
            int quantity,
            Integer position,
            EventRef event,
            Offer offer,
            Instant createdAt) {}

    public record Entries(List<Entry> items) {}

    public record Reminder(UUID id, String status, EventRef event, Instant createdAt, Instant sentAt) {}

    public record Reminders(List<Reminder> items) {}

    /** What waits for one ticket type on one date (the organizer's view). */
    public record TypeLine(
            UUID occurrenceId,
            Instant startsAt,
            String timezone,
            UUID ticketTypeId,
            Map<String, String> ticketTypeName,
            int waitingPeople,
            int waitingTickets,
            int offeredPeople,
            int offeredTickets) {}

    /** An open offer as the organizer sees it: no name, only what is held and until when. */
    public record OpenOffer(
            UUID id, UUID occurrenceId, UUID ticketTypeId, int quantity, Instant offeredAt, Instant expiresAt) {}

    public record Overview(
            boolean enabled,
            int offerMinutes,
            List<TypeLine> types,
            List<OpenOffer> offers,
            int reminders,
            int converted) {}

    /** An open offer being bought (from {@link #lockOffer}). */
    record Held(UUID offerId, UUID entryId, UUID occurrenceId, UUID ticketTypeId, int quantity) {}

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Tickets tickets;
    private final Outbox outbox;
    private final Audit audit;
    private final RateLimiter rateLimiter;
    private final Limits limits;
    private final Timings timings;
    private final MeterRegistry meters;
    private final JsonMapper json;

    EventWaitlistService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Tickets tickets,
            Outbox outbox,
            Audit audit,
            RateLimiter rateLimiter,
            Limits limits,
            Timings timings,
            MeterRegistry meters,
            JsonMapper json) {
        this.system = system;
        this.transactions = transactions;
        this.tickets = tickets;
        this.outbox = outbox;
        this.audit = audit;
        this.rateLimiter = rateLimiter;
        this.limits = limits;
        this.timings = timings;
        this.meters = meters;
        this.json = json;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static ApiException noEntry() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist entry.");
    }

    private void count(String name, String outcome, int n) {
        if (n > 0) meters.counter(name, "outcome", outcome).increment(n);
    }

    private Record publicEvent(String organizerSlug, String eventSlug) {
        Record e = system.resultQuery("""
                        SELECT e.id, e.org_id, e.status, e.waitlist_enabled, e.max_tickets_per_order
                          FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id
                         WHERE o.slug = ?::citext AND e.slug = ?::citext
                           AND o.status IN ('ACTIVE','ONBOARDING') AND e.visibility IN ('PUBLIC','UNLISTED')
                           AND e.status IN ('PUBLISHED','SALES_PAUSED','POSTPONED','CANCELLED','COMPLETED')
                        """, organizerSlug, eventSlug).fetchOne();
        if (e == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        return e;
    }

    // --- joining and leaving -----------------------------------------------------------------------------------

    /**
     * Puts the person on the waitlist of a sold-out ticket type. Joining again while on it answers the entry there is.
     *
     * @param occurrenceId the date; {@code null} for the next one
     */
    public Entry join(
            UUID userId,
            String organizerSlug,
            String eventSlug,
            UUID occurrenceId,
            UUID ticketTypeId,
            int quantity,
            boolean consent,
            Instant now) {
        if (!consent) {
            throw invalid("Agree to be told when tickets come back.");
        }
        rateLimiter.hit(
                "event-waitlist:join:" + userId, limits.events().waitlistJoinsPerUserPerHour(), Duration.ofHours(1));
        Record e = publicEvent(organizerSlug, eventSlug);
        if (!e.get("status", String.class).equals("PUBLISHED")) {
            throw conflict("Tickets are not on sale right now.");
        }
        if (!e.get("waitlist_enabled", Boolean.class)) {
            throw conflict("This event has no waitlist.");
        }
        Tickets.TicketOptions options = tickets.options(organizerSlug, eventSlug, occurrenceId, now)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such date."));
        Tickets.TicketOption option = options.items().stream()
                .filter(o -> o.id().equals(ticketTypeId))
                .findFirst()
                .orElseThrow(() -> invalid("That ticket is not for sale."));
        if (SeriesPass.VALIDITY.equals(option.validity())) {
            throw invalid("A waitlist is for one date: a pass has none.");
        }
        switch (option.state()) {
            case "SOLD_OUT" -> {}
            case "ON_SALE" -> throw conflict("These tickets are on sale: buy them now.");
            default -> throw conflict("These tickets are not on sale, so they have no waitlist.");
        }
        Record type = system.resultQuery(
                        "SELECT min_per_order, max_per_order FROM events.ticket_types WHERE id = ?", ticketTypeId)
                .fetchOne();
        int min = Math.max(1, type.get("min_per_order", Integer.class));
        int max = Math.min(type.get("max_per_order", Integer.class), e.get("max_tickets_per_order", Integer.class));
        if (quantity < min || quantity > max) {
            throw invalid("Ask for " + min + " to " + max + " tickets.");
        }
        UUID orgId = e.get("org_id", UUID.class);
        UUID occ = options.occurrenceId();
        UUID id;
        try {
            id = transactions.execute(s -> {
                UUID existing = active(userId, occ, ticketTypeId);
                if (existing != null) return existing;
                int mine = system.resultQuery(
                                "SELECT count(*) FROM commerce.waitlist_entries WHERE user_id = ? AND status IN"
                                        + " ('WAITING','OFFERED') AND occurrence_id IS NOT NULL",
                                userId)
                        .fetchOne(0, Integer.class);
                if (mine >= MAX_ACTIVE) {
                    throw conflict("You are on " + MAX_ACTIVE + " waitlists already. Leave one first.");
                }
                UUID created = Ids.newId();
                system.execute(
                        "INSERT INTO commerce.waitlist_entries (id, org_id, user_id, occurrence_id, ticket_type_id,"
                                + " quantity, status, consented_at) VALUES (?, ?, ?, ?, ?, ?, 'WAITING', ?::timestamptz)",
                        created,
                        orgId,
                        userId,
                        occ,
                        ticketTypeId,
                        quantity,
                        now.atOffset(ZoneOffset.UTC).toString());
                return created;
            });
            count("beavent.event.waitlist.joins", "joined", 1);
        } catch (DuplicateKeyException race) {
            // Two taps at once: the other one made the entry.
            id = active(userId, occ, ticketTypeId);
            if (id == null) throw race;
        }
        return one(userId, id);
    }

    private UUID active(UUID userId, UUID occurrenceId, UUID ticketTypeId) {
        return system.resultQuery(
                        "SELECT id FROM commerce.waitlist_entries WHERE user_id = ? AND occurrence_id = ?"
                                + " AND ticket_type_id = ? AND status IN ('WAITING','OFFERED')",
                        userId,
                        occurrenceId,
                        ticketTypeId)
                .fetchOptional(0, UUID.class)
                .orElse(null);
    }

    /** Takes the person off the waitlist; an open offer is let go and its tickets go to the next person. */
    public void leave(UUID userId, UUID entryId) {
        transactions.executeWithoutResult(s -> {
            Record entry = system.resultQuery(
                            "SELECT id, org_id, status FROM commerce.waitlist_entries WHERE id = ? AND user_id = ?"
                                    + " AND occurrence_id IS NOT NULL FOR UPDATE",
                            entryId,
                            userId)
                    .fetchOne();
            if (entry == null) throw noEntry();
            if (!ACTIVE.contains(entry.get("status", String.class))) return; // already over: nothing to do
            UUID orgId = entry.get("org_id", UUID.class);
            UUID offer = system.resultQuery(
                            "SELECT id FROM commerce.waitlist_offers WHERE entry_id = ? AND status = 'OPEN' FOR UPDATE",
                            entryId)
                    .fetchOptional(0, UUID.class)
                    .orElse(null);
            if (offer != null) {
                letGo(system, orgId, offer, "DECLINED", userId);
                count("beavent.event.waitlist.offers", "declined", 1);
            }
            close(system, entryId, "CANCELLED", "LEFT");
        });
    }

    // --- reading -----------------------------------------------------------------------------------------------

    /** The reader's language (the request's Accept-Language), for the event title; two letters or English. */
    private static String readerLanguage() {
        String language = LocaleContextHolder.getLocale().getLanguage();
        return language != null && language.matches("[a-z]{2,3}") ? language : "en";
    }

    private static String entryColumns() {
        return ENTRY_COLUMNS_SQL.formatted(readerLanguage());
    }

    private static String reminderColumns() {
        return REMINDER_COLUMNS_SQL.formatted(readerLanguage());
    }

    private static final String ENTRY_COLUMNS_SQL = """
            SELECT w.id, w.status, w.closed_reason, w.ticket_type_id, w.quantity, w.created_at, w.occurrence_id,
                   tt.name_i18n, e.id AS event_id, org.slug::text AS org_slug, e.slug::text AS event_slug,
                   org.display_name, occ.starts_at, occ.timezone,
                   (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id
                     ORDER BY (t.language_code = '%1$s') DESC, (t.language_code = e.source_language) DESC
                     LIMIT 1) AS title,
                   CASE WHEN w.status = 'WAITING' THEN (
                     SELECT count(*) FROM commerce.waitlist_entries b
                      WHERE b.occurrence_id = w.occurrence_id AND b.ticket_type_id = w.ticket_type_id
                        AND b.status = 'WAITING' AND (b.created_at, b.id) <= (w.created_at, w.id)) END AS position,
                   o.id AS offer_id, o.quantity AS offer_quantity, o.offered_at, o.expires_at, o.status AS offer_status,
                   o.order_id
              FROM commerce.waitlist_entries w
              JOIN events.ticket_types tt ON tt.id = w.ticket_type_id
              JOIN events.occurrences occ ON occ.id = w.occurrence_id
              JOIN events.events e ON e.id = occ.event_id
              JOIN tenant.organizations org ON org.id = e.org_id
              LEFT JOIN LATERAL (SELECT * FROM commerce.waitlist_offers x WHERE x.entry_id = w.id
                                  ORDER BY x.offered_at DESC, x.id DESC LIMIT 1) o ON true
            """;

    private Entry entry(Record r) {
        UUID offerId = r.get("offer_id", UUID.class);
        Long position = r.get("position", Long.class);
        return new Entry(
                r.get("id", UUID.class),
                r.get("status", String.class),
                r.get("closed_reason", String.class),
                r.get("ticket_type_id", UUID.class),
                texts(r.get("name_i18n", JSONB.class)),
                r.get("quantity", Integer.class),
                position == null ? null : position.intValue(),
                new EventRef(
                        r.get("event_id", UUID.class),
                        r.get("org_slug", String.class),
                        r.get("event_slug", String.class),
                        r.get("display_name", String.class),
                        r.get("title", String.class),
                        r.get("occurrence_id", UUID.class),
                        instant(r, "starts_at"),
                        r.get("timezone", String.class)),
                offerId == null
                        ? null
                        : new Offer(
                                offerId,
                                r.get("offer_quantity", Integer.class),
                                instant(r, "offered_at"),
                                instant(r, "expires_at"),
                                r.get("offer_status", String.class),
                                r.get("order_id", UUID.class)),
                instant(r, "created_at"));
    }

    /**
     * The person's waitlist entries for events: the active ones, and those that ended in the last week (so an offer that
     * ran out or was bought still shows what happened).
     *
     * @param eventId only this event's, when given
     */
    public Entries mine(UUID userId, UUID eventId, Instant now) {
        return new Entries(system.resultQuery(
                        entryColumns()
                                + " WHERE w.user_id = ? AND w.occurrence_id IS NOT NULL"
                                + " AND (w.status IN ('WAITING','OFFERED') OR w.updated_at > ?::timestamptz)"
                                + " AND (?::uuid IS NULL OR e.id = ?::uuid)"
                                + " ORDER BY (w.status = 'OFFERED') DESC, (w.status = 'WAITING') DESC, occ.starts_at,"
                                + " w.created_at LIMIT 50",
                        userId,
                        now.minus(Duration.ofDays(7)).atOffset(ZoneOffset.UTC).toString(),
                        eventId,
                        eventId)
                .fetch(this::entry));
    }

    public Entry one(UUID userId, UUID entryId) {
        Record r = system.resultQuery(
                        entryColumns() + " WHERE w.id = ? AND w.user_id = ? AND w.occurrence_id IS NOT NULL",
                        entryId,
                        userId)
                .fetchOne();
        if (r == null) throw noEntry();
        return entry(r);
    }

    /** The organizer's view: who waits for what on each date (counts only), the open offers, and the reminders. */
    public Overview overview(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT waitlist_enabled FROM events.events WHERE org_id = ? AND id = ?", orgId, eventId)
                .fetchOne();
        if (e == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        List<TypeLine> types = system.resultQuery("""
                        SELECT w.occurrence_id, occ.starts_at, occ.timezone, w.ticket_type_id, tt.name_i18n,
                               count(*) FILTER (WHERE w.status = 'WAITING')::int AS waiting_people,
                               coalesce(sum(w.quantity) FILTER (WHERE w.status = 'WAITING'), 0)::int AS waiting_tickets,
                               count(*) FILTER (WHERE w.status = 'OFFERED')::int AS offered_people,
                               coalesce(sum(o.quantity) FILTER (WHERE w.status = 'OFFERED'), 0)::int AS offered_tickets
                          FROM commerce.waitlist_entries w
                          JOIN events.occurrences occ ON occ.id = w.occurrence_id
                          JOIN events.ticket_types tt ON tt.id = w.ticket_type_id
                          LEFT JOIN commerce.waitlist_offers o ON o.entry_id = w.id AND o.status = 'OPEN'
                         WHERE w.org_id = ? AND occ.event_id = ? AND w.status IN ('WAITING','OFFERED')
                         GROUP BY w.occurrence_id, occ.starts_at, occ.timezone, w.ticket_type_id, tt.name_i18n,
                                  tt.sort_order
                         ORDER BY occ.starts_at, tt.sort_order
                        """, orgId, eventId)
                .fetch(r -> new TypeLine(
                        r.get("occurrence_id", UUID.class),
                        instant(r, "starts_at"),
                        r.get("timezone", String.class),
                        r.get("ticket_type_id", UUID.class),
                        texts(r.get("name_i18n", JSONB.class)),
                        r.get("waiting_people", Integer.class),
                        r.get("waiting_tickets", Integer.class),
                        r.get("offered_people", Integer.class),
                        r.get("offered_tickets", Integer.class)));
        List<OpenOffer> offers = system.resultQuery("""
                        SELECT o.id, w.occurrence_id, w.ticket_type_id, o.quantity, o.offered_at, o.expires_at
                          FROM commerce.waitlist_offers o
                          JOIN commerce.waitlist_entries w ON w.id = o.entry_id
                          JOIN events.occurrences occ ON occ.id = w.occurrence_id
                         WHERE o.org_id = ? AND occ.event_id = ? AND o.status = 'OPEN'
                         ORDER BY o.expires_at LIMIT 200
                        """, orgId, eventId)
                .fetch(r -> new OpenOffer(
                        r.get("id", UUID.class),
                        r.get("occurrence_id", UUID.class),
                        r.get("ticket_type_id", UUID.class),
                        r.get("quantity", Integer.class),
                        instant(r, "offered_at"),
                        instant(r, "expires_at")));
        int reminders = system.resultQuery(
                        "SELECT count(*) FROM events.sale_reminders WHERE org_id = ? AND event_id = ?"
                                + " AND sent_at IS NULL AND cancelled_at IS NULL",
                        orgId,
                        eventId)
                .fetchOne(0, Integer.class);
        int converted = system.resultQuery(
                        "SELECT count(*) FROM commerce.waitlist_entries w JOIN events.occurrences occ"
                                + " ON occ.id = w.occurrence_id WHERE w.org_id = ? AND occ.event_id = ?"
                                + " AND w.status = 'CONVERTED'",
                        orgId,
                        eventId)
                .fetchOne(0, Integer.class);
        return new Overview(
                e.get("waitlist_enabled", Boolean.class),
                (int) timings.eventWaitlistOfferTime().toMinutes(),
                types,
                offers,
                reminders,
                converted);
    }

    // --- buying from an offer (called by the checkout, in its transaction) -----------------------------------

    /**
     * Locks the person's open offer for a checkout (the entry first, then the offer: the same order as leaving), or
     * refuses it. Called first in the checkout's transaction, before the order counter and the stock rows.
     */
    static Held lockOffer(DSLContext db, UUID userId, UUID offerId, Instant now) {
        Record r = db.resultQuery(
                        "SELECT w.id, w.status, w.user_id, w.occurrence_id, w.ticket_type_id FROM commerce.waitlist_entries w"
                                + " WHERE w.id = (SELECT entry_id FROM commerce.waitlist_offers WHERE id = ?)"
                                + " AND w.occurrence_id IS NOT NULL FOR UPDATE",
                        offerId)
                .fetchOne();
        if (r == null || userId == null || !userId.equals(r.get("user_id", UUID.class))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist offer.");
        }
        Record o = db.resultQuery(
                        "SELECT status, quantity, expires_at FROM commerce.waitlist_offers WHERE id = ? FOR UPDATE",
                        offerId)
                .fetchOne();
        if (!o.get("status", String.class).equals("OPEN")
                || !o.get("expires_at", OffsetDateTime.class).toInstant().isAfter(now)) {
            throw new ApiException(
                    ProblemCode.HOLD_EXPIRED, "This offer ran out: the tickets went to the next person.");
        }
        return new Held(
                offerId,
                r.get("id", UUID.class),
                r.get("occurrence_id", UUID.class),
                r.get("ticket_type_id", UUID.class),
                o.get("quantity", Integer.class));
    }

    /** What an offer lets the person buy, read without locks (to price the order before placing it). */
    static Held peekOffer(DSLContext db, UUID offerId) {
        Record r = db.resultQuery(
                        "SELECT o.id, o.entry_id, o.quantity, w.occurrence_id, w.ticket_type_id"
                                + " FROM commerce.waitlist_offers o JOIN commerce.waitlist_entries w ON w.id = o.entry_id"
                                + " WHERE o.id = ? AND o.status = 'OPEN' AND o.quantity IS NOT NULL",
                        offerId)
                .fetchOne();
        if (r == null) {
            throw new ApiException(
                    ProblemCode.HOLD_EXPIRED, "This offer ran out: the tickets went to the next person.");
        }
        return new Held(
                offerId,
                r.get("entry_id", UUID.class),
                r.get("occurrence_id", UUID.class),
                r.get("ticket_type_id", UUID.class),
                r.get("quantity", Integer.class));
    }

    /**
     * The held tickets become the order's: the hold is let go just before the order takes its tickets (the caller's
     * next statement), in the same transaction and after the order counter, so the lock order stays counter, then
     * stock rows. The offer is accepted and the entry converted. Tickets offered but not bought go back on sale.
     */
    static void convert(DSLContext db, UUID orgId, Held held, UUID orderId, UUID actor) {
        unhold(db, orgId, held.offerId(), actor, "bought from the waitlist");
        db.execute(
                "UPDATE commerce.waitlist_offers SET status = 'ACCEPTED', order_id = ? WHERE id = ? AND status = 'OPEN'",
                orderId,
                held.offerId());
        close(db, held.entryId(), "CONVERTED", "BOUGHT");
    }

    // --- holding and letting go ----------------------------------------------------------------------------------

    /** UNHOLD movements for what the offer still holds, in bucket order. */
    private static void unhold(DSLContext db, UUID orgId, UUID offerId, UUID actor, String reason) {
        for (Record m : db.resultQuery("""
                        SELECT bucket_id, sum(CASE kind WHEN 'HOLD' THEN quantity ELSE -quantity END)::int AS held
                          FROM events.inventory_movements WHERE waitlist_offer_id = ?
                         GROUP BY bucket_id HAVING sum(CASE kind WHEN 'HOLD' THEN quantity ELSE -quantity END) > 0
                         ORDER BY bucket_id
                        """, offerId).fetch()) {
            db.execute(
                    "INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind, quantity, waitlist_offer_id,"
                            + " reason, actor_user_id) VALUES (?, ?, ?, 'UNHOLD', ?, ?, ?, ?)",
                    Ids.newId(),
                    orgId,
                    m.get("bucket_id", UUID.class),
                    m.get("held", Integer.class),
                    offerId,
                    reason,
                    actor);
        }
    }

    /** Closes an open offer and puts its tickets back. */
    private static void letGo(DSLContext db, UUID orgId, UUID offerId, String status, UUID actor) {
        unhold(
                db,
                orgId,
                offerId,
                actor,
                status.equals("EXPIRED") ? "waitlist offer ran out" : "waitlist offer let go");
        db.execute("UPDATE commerce.waitlist_offers SET status = ? WHERE id = ? AND status = 'OPEN'", status, offerId);
    }

    private static void close(DSLContext db, UUID entryId, String status, String reason) {
        db.execute(
                "UPDATE commerce.waitlist_entries SET status = ?, closed_reason = ?, updated_at = now() WHERE id = ?",
                status,
                reason,
                entryId);
    }

    /**
     * The organizer turned the waitlist off: the people still waiting are told and their entries close. Open offers
     * stay until they are used or run out (those tickets were promised); nobody new can join. Called in the transaction
     * that saves the setting.
     *
     * @return how many entries closed
     */
    static int closeWaiting(DSLContext db, Outbox outbox, UUID orgId, UUID eventId) {
        List<UUID> closed = db.resultQuery("""
                        UPDATE commerce.waitlist_entries w
                           SET status = 'CANCELLED', closed_reason = 'WAITLIST_CLOSED', updated_at = now()
                          FROM events.occurrences occ
                         WHERE occ.id = w.occurrence_id AND occ.event_id = ? AND w.org_id = ? AND w.status = 'WAITING'
                        RETURNING w.id
                        """, eventId, orgId).fetch(r -> r.get(0, UUID.class));
        for (UUID entryId : closed) {
            outbox.publish(new DomainEvent(
                    "commerce.waitlist_entry",
                    entryId,
                    "event_waitlist.closed",
                    1,
                    orgId,
                    Map.of("entryId", entryId, "eventId", eventId)));
        }
        return closed.size();
    }

    // --- the sweep ----------------------------------------------------------------------------------------------

    @Scheduled(fixedDelayString = "${beavent.events.waitlist-sweep-interval-ms:15000}")
    void run() {
        try {
            sweep(Instant.now());
        } catch (RuntimeException e) {
            log.warn("The event waitlist sweep failed; it runs again shortly", e);
        }
    }

    /** One pass: offers that ran out, entries whose sales ended, new offers, reminders due. Answers the offers made. */
    public int sweep(Instant now) {
        expire(now);
        closeEnded(now);
        int offered = 0;
        for (Record c : transactions.execute(
                s -> system.resultQuery("""
                        SELECT DISTINCT w.org_id, w.occurrence_id FROM commerce.waitlist_entries w
                          JOIN events.occurrences occ ON occ.id = w.occurrence_id
                          JOIN events.events e ON e.id = occ.event_id
                         WHERE w.status = 'WAITING' AND e.status = 'PUBLISHED' AND e.waitlist_enabled
                           AND occ.status <> 'CANCELLED' AND occ.ends_at > ?::timestamptz
                         LIMIT ?
                        """, now.atOffset(ZoneOffset.UTC).toString(), SWEEP_BATCH)
                        .fetch())) {
            try {
                Integer n = transactions.execute(
                        s -> offerOn(c.get("org_id", UUID.class), c.get("occurrence_id", UUID.class), now));
                offered += n == null ? 0 : n;
            } catch (RuntimeException e) {
                log.warn("No waitlist offers for date {} this time: {}", c.get("occurrence_id"), e.toString());
            }
        }
        remind(now);
        return offered;
    }

    /** Offers that ran out: their tickets go back, the entries end (the next person is offered them next). */
    int expire(Instant now) {
        Integer n = transactions.execute(s -> {
            List<Record> due = system.resultQuery(
                            """
                            SELECT o.id, o.org_id, o.entry_id FROM commerce.waitlist_offers o
                              JOIN commerce.waitlist_entries w ON w.id = o.entry_id
                             WHERE o.status = 'OPEN' AND o.quantity IS NOT NULL AND o.expires_at <= ?::timestamptz
                             ORDER BY o.expires_at LIMIT ? FOR UPDATE OF w, o SKIP LOCKED
                            """, now.atOffset(ZoneOffset.UTC).toString(), SWEEP_BATCH)
                    .fetch();
            for (Record o : due) {
                letGo(system, o.get("org_id", UUID.class), o.get("id", UUID.class), "EXPIRED", null);
                close(system, o.get("entry_id", UUID.class), "EXPIRED", "OFFER_EXPIRED");
            }
            return due.size();
        });
        int expired = n == null ? 0 : n;
        count("beavent.event.waitlist.offers", "expired", expired);
        return expired;
    }

    /** Entries for a date that is over, cancelled or no longer sold online end without a message. */
    private void closeEnded(Instant now) {
        transactions.executeWithoutResult(s -> system.execute(
                """
                        UPDATE commerce.waitlist_entries w SET status = 'EXPIRED', closed_reason = 'SALES_ENDED',
                               updated_at = now()
                          FROM events.occurrences occ JOIN events.events e ON e.id = occ.event_id
                         WHERE w.occurrence_id = occ.id AND w.status = 'WAITING'
                           AND (occ.status = 'CANCELLED' OR occ.ends_at <= ?::timestamptz
                                OR (occ.sales_end_at IS NOT NULL AND occ.sales_end_at <= ?::timestamptz)
                                OR e.status NOT IN ('PUBLISHED','SALES_PAUSED'))
                        """,
                now.atOffset(ZoneOffset.UTC).toString(),
                now.atOffset(ZoneOffset.UTC).toString()));
    }

    /**
     * Offers what is free on one date to the people waiting for it, in the order they joined. One instance at a time
     * per date (an advisory lock for the transaction). Every stock row of the date is locked first, in bucket order, so
     * the free numbers read here hold until the commit and a checkout at the same moment waits instead of deadlocking.
     */
    Integer offerOn(UUID orgId, UUID occurrenceId, Instant now) {
        boolean mine = system.resultQuery(
                        "SELECT pg_try_advisory_xact_lock(hashtextextended('event-waitlist:' || ?::text, 0))",
                        occurrenceId.toString())
                .fetchOne(0, Boolean.class);
        if (!mine) return 0;
        List<Record> waiting = system.resultQuery(
                        """
                        SELECT w.id, w.ticket_type_id, w.quantity FROM commerce.waitlist_entries w
                          JOIN events.ticket_types tt ON tt.id = w.ticket_type_id
                         WHERE w.occurrence_id = ? AND w.status = 'WAITING'
                           AND tt.status = 'ACTIVE' AND (tt.sales_end_at IS NULL OR tt.sales_end_at > ?::timestamptz)
                         ORDER BY w.created_at, w.id LIMIT 200 FOR UPDATE OF w SKIP LOCKED
                        """, occurrenceId, now.atOffset(ZoneOffset.UTC).toString())
                .fetch();
        if (waiting.isEmpty()) return 0;
        Map<UUID, Integer> left = new HashMap<>(); // bucket -> free; absent = no limit
        for (Record b : system.resultQuery(
                        "SELECT id, capacity, sold, reserved, held FROM events.inventory_buckets WHERE occurrence_id = ?"
                                + " ORDER BY id FOR UPDATE",
                        occurrenceId)
                .fetch()) {
            Integer free = TicketRules.left(
                    b.get("capacity", Integer.class),
                    b.get("sold", Integer.class) + b.get("reserved", Integer.class) + b.get("held", Integer.class));
            if (free != null) left.put(b.get("id", UUID.class), free);
        }
        Map<UUID, List<UUID>> bucketsOfType = new HashMap<>();
        Duration hold = timings.eventWaitlistOfferTime();
        int offered = 0;
        for (Record w : waiting) {
            UUID type = w.get("ticket_type_id", UUID.class);
            List<UUID> buckets = bucketsOfType.computeIfAbsent(
                    type,
                    t -> OrderInventory.bucketsOf(system, occurrenceId, t).stream()
                            .sorted()
                            .toList());
            if (buckets.isEmpty()) continue; // no stock rows: nothing to hold
            Integer free = TicketRules.least(buckets.stream().map(left::get).toList());
            int quantity =
                    free == null ? w.get("quantity", Integer.class) : Math.min(free, w.get("quantity", Integer.class));
            if (quantity <= 0) continue; // nothing for this type now; the next person may wait for another
            UUID entryId = w.get("id", UUID.class);
            UUID offerId = Ids.newId();
            Instant until = now.plus(hold);
            system.execute(
                    "INSERT INTO commerce.waitlist_offers (id, org_id, entry_id, offered_at, expires_at, quantity, status)"
                            + " VALUES (?, ?, ?, ?::timestamptz, ?::timestamptz, ?, 'OPEN')",
                    offerId,
                    orgId,
                    entryId,
                    now.atOffset(ZoneOffset.UTC).toString(),
                    until.atOffset(ZoneOffset.UTC).toString(),
                    quantity);
            StringBuilder sql = new StringBuilder("INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind,"
                    + " quantity, waitlist_offer_id, reason) VALUES ");
            List<Object> binds = new ArrayList<>();
            for (int i = 0; i < buckets.size(); i++) {
                sql.append(i == 0 ? "" : ", ").append("(?, ?, ?, 'HOLD', ?, ?, 'waitlist offer')");
                binds.add(Ids.newId());
                binds.add(orgId);
                binds.add(buckets.get(i));
                binds.add(quantity);
                binds.add(offerId);
            }
            system.execute(sql.toString(), binds.toArray());
            for (UUID bucket : buckets) left.computeIfPresent(bucket, (k, v) -> v - quantity);
            system.execute(
                    "UPDATE commerce.waitlist_entries SET status = 'OFFERED', updated_at = now() WHERE id = ?",
                    entryId);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("offerId", offerId);
            payload.put("entryId", entryId);
            payload.put("occurrenceId", occurrenceId);
            payload.put("ticketTypeId", type);
            payload.put("quantity", quantity);
            payload.put("expiresAt", until.toString());
            outbox.publish(
                    new DomainEvent("commerce.waitlist_offer", offerId, "event_waitlist.offered", 1, orgId, payload));
            audit.record(new Audit.Entry(
                    Audit.Actor.SYSTEM,
                    null,
                    orgId,
                    "event.waitlist_offered",
                    "commerce.waitlist_offer",
                    offerId.toString(),
                    null,
                    Map.of("entryId", entryId.toString(), "ticketTypeId", type.toString(), "quantity", quantity),
                    null));
            offered++;
        }
        count("beavent.event.waitlist.offers", "offered", offered);
        return offered;
    }

    // --- remind me ----------------------------------------------------------------------------------------------

    private static final String REMINDER_COLUMNS_SQL = """
            SELECT r.id, r.created_at, r.sent_at, r.cancelled_at, e.id AS event_id, org.slug::text AS org_slug,
                   e.slug::text AS event_slug, org.display_name,
                   (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id
                     ORDER BY (t.language_code = '%1$s') DESC, (t.language_code = e.source_language) DESC
                     LIMIT 1) AS title,
                   occ.id AS occ_id, occ.starts_at, occ.timezone, occ.sales_start_at
              FROM events.sale_reminders r
              JOIN events.events e ON e.id = r.event_id
              JOIN tenant.organizations org ON org.id = e.org_id
              LEFT JOIN LATERAL (SELECT * FROM events.occurrences x WHERE x.event_id = e.id AND x.status <> 'CANCELLED'
                                  ORDER BY (x.ends_at > now()) DESC, x.starts_at LIMIT 1) occ ON true
            """;

    private Reminder reminder(Record r) {
        String status = r.get("sent_at") != null ? "SENT" : r.get("cancelled_at") != null ? "CANCELLED" : "ACTIVE";
        return new Reminder(
                r.get("id", UUID.class),
                status,
                new EventRef(
                        r.get("event_id", UUID.class),
                        r.get("org_slug", String.class),
                        r.get("event_slug", String.class),
                        r.get("display_name", String.class),
                        r.get("title", String.class),
                        r.get("occ_id", UUID.class),
                        instant(r, "starts_at"),
                        r.get("timezone", String.class)),
                instant(r, "created_at"),
                instant(r, "sent_at"));
    }

    /** Asks to be told once when tickets of the event go on sale; asking again answers the reminder there is. */
    public Reminder remindMe(UUID userId, String organizerSlug, String eventSlug, Instant now) {
        rateLimiter.hit("event-reminder:" + userId, limits.events().saleRemindersPerUserPerHour(), Duration.ofHours(1));
        Record e = publicEvent(organizerSlug, eventSlug);
        if (!List.of("PUBLISHED", "SALES_PAUSED").contains(e.get("status", String.class))) {
            throw conflict("This event is not selling tickets.");
        }
        Tickets.TicketOptions options = tickets.options(organizerSlug, eventSlug, null, now)
                .orElseThrow(() -> conflict("This event has no dates to come."));
        if (salesOpen(options)) {
            throw conflict("Tickets are on sale now.");
        }
        UUID eventId = e.get("id", UUID.class);
        UUID orgId = e.get("org_id", UUID.class);
        UUID id;
        try {
            id = transactions.execute(s -> {
                UUID existing = activeReminder(userId, eventId);
                if (existing != null) return existing;
                UUID created = Ids.newId();
                system.execute(
                        "INSERT INTO events.sale_reminders (id, org_id, event_id, user_id) VALUES (?, ?, ?, ?)",
                        created,
                        orgId,
                        eventId,
                        userId);
                return created;
            });
            count("beavent.event.sale_reminders", "asked", 1);
        } catch (DuplicateKeyException race) {
            id = activeReminder(userId, eventId);
            if (id == null) throw race;
        }
        return oneReminder(userId, id);
    }

    private UUID activeReminder(UUID userId, UUID eventId) {
        return system.resultQuery(
                        "SELECT id FROM events.sale_reminders WHERE user_id = ? AND event_id = ? AND sent_at IS NULL"
                                + " AND cancelled_at IS NULL",
                        userId,
                        eventId)
                .fetchOptional(0, UUID.class)
                .orElse(null);
    }

    private Reminder oneReminder(UUID userId, UUID id) {
        Record r = system.resultQuery(reminderColumns() + " WHERE r.id = ? AND r.user_id = ?", id, userId)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such reminder.");
        return reminder(r);
    }

    /** The person's reminders still to come (and, for one event, the last one sent). */
    public Reminders reminders(UUID userId, UUID eventId) {
        return new Reminders(system.resultQuery(
                        reminderColumns() + " WHERE r.user_id = ? AND r.cancelled_at IS NULL"
                                + " AND (r.sent_at IS NULL OR ?::uuid IS NOT NULL) AND (?::uuid IS NULL OR e.id = ?::uuid)"
                                + " ORDER BY r.created_at DESC LIMIT 50",
                        userId,
                        eventId,
                        eventId,
                        eventId)
                .fetch(this::reminder));
    }

    public void cancelReminder(UUID userId, UUID reminderId) {
        int n = transactions.execute(s -> system.execute(
                "UPDATE events.sale_reminders SET cancelled_at = now() WHERE id = ? AND user_id = ? AND sent_at IS NULL"
                        + " AND cancelled_at IS NULL",
                reminderId,
                userId));
        if (n == 0
                && !system.resultQuery(
                                "SELECT EXISTS (SELECT 1 FROM events.sale_reminders WHERE id = ? AND user_id = ?)",
                                reminderId,
                                userId)
                        .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such reminder.");
        }
    }

    /** Sales opened once some ticket type can be bought, or already sold out. */
    private static boolean salesOpen(Tickets.TicketOptions options) {
        return options.items().stream()
                .anyMatch(o -> o.state().equals("ON_SALE") || o.state().equals("SOLD_OUT"));
    }

    /** Events whose sales opened: each active reminder is marked sent once and its message is planned. */
    int remind(Instant now) {
        int sent = 0;
        for (Record e : system.resultQuery("""
                        SELECT DISTINCT e.id, e.org_id, e.status, org.slug::text AS org_slug, e.slug::text AS event_slug
                          FROM events.sale_reminders r JOIN events.events e ON e.id = r.event_id
                          JOIN tenant.organizations org ON org.id = e.org_id
                         WHERE r.sent_at IS NULL AND r.cancelled_at IS NULL LIMIT ?
                        """, SWEEP_BATCH).fetch()) {
            UUID eventId = e.get("id", UUID.class);
            UUID orgId = e.get("org_id", UUID.class);
            String status = e.get("status", String.class);
            try {
                if (!List.of("PUBLISHED", "SALES_PAUSED", "SCHEDULED", "POSTPONED")
                        .contains(status)) {
                    // Cancelled or over: nothing will go on sale.
                    transactions.executeWithoutResult(s -> system.execute(
                            "UPDATE events.sale_reminders SET cancelled_at = now() WHERE event_id = ? AND sent_at IS NULL"
                                    + " AND cancelled_at IS NULL",
                            eventId));
                    continue;
                }
                if (!status.equals("PUBLISHED")) continue;
                var options =
                        tickets.options(e.get("org_slug", String.class), e.get("event_slug", String.class), null, now);
                if (options.isEmpty() || !salesOpen(options.get())) continue;
                Integer n = transactions.execute(s -> {
                    List<UUID> due = system.resultQuery(
                                    "UPDATE events.sale_reminders SET sent_at = now() WHERE event_id = ? AND sent_at IS NULL"
                                            + " AND cancelled_at IS NULL RETURNING id",
                                    eventId)
                            .fetch(r -> r.get(0, UUID.class));
                    for (UUID id : due) {
                        outbox.publish(new DomainEvent(
                                "events.sale_reminder",
                                id,
                                "event_reminder.sales_opened",
                                1,
                                orgId,
                                Map.of("reminderId", id, "eventId", eventId)));
                    }
                    return due.size();
                });
                sent += n == null ? 0 : n;
            } catch (RuntimeException ex) {
                log.warn("Sale reminders for event {} wait for the next sweep: {}", eventId, ex.toString());
            }
        }
        count("beavent.event.sale_reminders", "sent", sent);
        return sent;
    }

    // --- small helpers ------------------------------------------------------------------------------------------

    private Map<String, String> texts(JSONB value) {
        return value == null ? Map.of() : json.readValue(value.data(), TEXTS);
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }
}
