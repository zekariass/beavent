package com.beavent.backend.events.internal;

import com.beavent.backend.discovery.Listings;
import com.beavent.backend.events.Lifecycle;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.scheduling.ClassLedger;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * {@link Lifecycle}: pausing, postponing and cancelling events (plan 6.6). Every change of state is one transaction that
 * also writes the action, the audit entry and the announcement, so the three never disagree; the money part of a
 * cancellation runs through {@link Refunds#settleOrder}, once per order, and is safe to repeat.
 */
@Service
class LifecycleService implements Lifecycle {

    private static final Logger log = LoggerFactory.getLogger(LifecycleService.class);
    /** How many orders one pass refunds; a bigger cancellation is carried on by the sweep. */
    private static final int BATCH = 100;

    private static final int DEFAULT_REFUND_WINDOW_DAYS = 14;
    private static final String REFUND_STATES = "('APPROVED','PROCESSING','SUCCEEDED')";

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final Outbox outbox;
    private final Listings listings;
    private final Refunds refunds;
    private final Recoveries recoveries;
    private final Payments payments;
    private final TicketIssuance issuance;
    private final ClassLedger classLedger;
    private final SeriesPass passes;

    LifecycleService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            Outbox outbox,
            Listings listings,
            Refunds refunds,
            Recoveries recoveries,
            Payments payments,
            TicketIssuance issuance,
            ClassLedger classLedger,
            SeriesPass passes) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.outbox = outbox;
        this.listings = listings;
        this.refunds = refunds;
        this.recoveries = recoveries;
        this.payments = payments;
        this.issuance = issuance;
        this.classLedger = classLedger;
        this.passes = passes;
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static String at(Instant t) {
        return t.atOffset(ZoneOffset.UTC).toString();
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private static String clean(String reason, boolean required) {
        String text = reason == null ? "" : reason.strip();
        if (required && text.isEmpty()) {
            throw invalid("Say why.");
        }
        if (text.length() > 500) {
            throw invalid("Keep the reason under 500 letters.");
        }
        return text.isEmpty() ? null : text;
    }

    private static String in(List<?> values) {
        return "(" + String.join(",", values.stream().map(v -> "?").toList()) + ")";
    }

    /** The event, locked, for the change that follows. */
    private Record lockEvent(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT id, status, currency_code, slug::text AS slug FROM events.events"
                                + " WHERE org_id = ? AND id = ? FOR UPDATE",
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) {
            throw notFound();
        }
        return e;
    }

    private void announce(UUID orgId, UUID eventId, UUID actionId, String type, Map<String, Object> more) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("eventId", eventId);
        payload.put("actionId", actionId);
        payload.putAll(more);
        outbox.publish(new DomainEvent("event", eventId, type, 1, orgId, payload));
    }

    private void audited(UUID orgId, UUID userId, UUID eventId, String action, Map<String, Object> after, String why) {
        audit.record(new Audit.Entry(
                Audit.Actor.USER, userId, orgId, action, "events.event", eventId.toString(), null, after, why));
    }

    private UUID insertAction(
            UUID orgId,
            UUID userId,
            UUID eventId,
            UUID occurrenceId,
            UUID ticketId,
            String kind,
            String reason,
            String state,
            Instant now) {
        UUID id = Ids.newId();
        system.execute(
                "INSERT INTO events.lifecycle_actions (id, org_id, event_id, occurrence_id, ticket_id, kind, reason,"
                        + " actor_user_id, state, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz)",
                id,
                orgId,
                eventId,
                occurrenceId,
                ticketId,
                kind,
                reason,
                userId,
                state,
                state.equals("DONE") ? at(now) : null);
        return id;
    }

    private Record actionRow(UUID actionId) {
        return system.resultQuery("SELECT * FROM events.lifecycle_actions WHERE id = ?", actionId)
                .fetchSingle();
    }

    private String statusOf(UUID eventId) {
        return system.resultQuery("SELECT status FROM events.events WHERE id = ?", eventId)
                .fetchOne(0, String.class);
    }

    private Action view(Record a, boolean repeated, String eventStatus) {
        String kind = a.get("kind", String.class);
        UUID eventId = a.get("event_id", UUID.class);
        int toRefund = a.get("orders_to_refund", Integer.class);
        int refundedOrders = 0;
        long refundedMinor = 0;
        long shortfall = a.get("shortfall_minor", Long.class);
        if (kind.equals("CANCEL")) {
            List<UUID> dates = targetDates(a);
            if (!dates.isEmpty()) {
                refundedOrders = Math.max(0, toRefund - candidateCount(a.get("org_id", UUID.class), dates));
                refundedMinor = refundedBy(a.get("org_id", UUID.class), dates);
            }
        }
        String currency = a.get("currency_code", String.class);
        return new Action(
                a.get("id", UUID.class),
                kind,
                a.get("occurrence_id", UUID.class),
                a.get("ticket_id", UUID.class),
                a.get("reason", String.class),
                instant(a, "created_at"),
                eventStatus != null ? eventStatus : statusOf(eventId),
                instant(a, "old_starts_at"),
                instant(a, "old_ends_at"),
                instant(a, "new_starts_at"),
                instant(a, "new_ends_at"),
                instant(a, "refund_window_ends_at"),
                a.get("state", String.class),
                currency == null ? null : currency.trim(),
                a.get("tickets_voided", Integer.class),
                toRefund,
                refundedOrders,
                a.get("refund_needed_minor", Long.class),
                refundedMinor,
                shortfall,
                repeated);
    }

    // --- pause and resume ---------------------------------------------------------------------------------------

    @Override
    public Action pause(UUID orgId, UUID userId, UUID eventId, String reason, Instant now) {
        String why = clean(reason, false);
        UUID[] id = new UUID[1];
        boolean[] repeated = new boolean[1];
        transactions.executeWithoutResult(tx -> {
            Record e = lockEvent(orgId, eventId);
            String status = e.get("status", String.class);
            if (status.equals("SALES_PAUSED")) {
                id[0] = lastOf(eventId, "PAUSE");
                repeated[0] = id[0] != null;
                if (repeated[0]) return;
            }
            if (!status.equals("PUBLISHED") && !status.equals("SALES_PAUSED")) {
                throw conflict("Sales can be paused only while the event is on sale.");
            }
            system.execute(
                    "UPDATE events.events SET status = 'SALES_PAUSED', updated_at = now() WHERE id = ?", eventId);
            id[0] = insertAction(orgId, userId, eventId, null, null, "PAUSE", why, "DONE", now);
            announce(orgId, eventId, id[0], "event.paused", Map.of());
            audited(orgId, userId, eventId, "event.sales_paused", Map.of("status", "SALES_PAUSED"), why);
        });
        if (!repeated[0]) listings.refreshEvent(eventId, now);
        return view(actionRow(id[0]), repeated[0], null);
    }

    @Override
    public Action resume(UUID orgId, UUID userId, UUID eventId, Instant now) {
        UUID[] id = new UUID[1];
        boolean[] repeated = new boolean[1];
        transactions.executeWithoutResult(tx -> {
            Record e = lockEvent(orgId, eventId);
            String status = e.get("status", String.class);
            if (status.equals("PUBLISHED")) {
                UUID last = lastActionId(eventId, "PAUSE", "RESUME");
                if (last != null && actionRow(last).get("kind", String.class).equals("RESUME")) {
                    id[0] = last;
                    repeated[0] = true;
                    return;
                }
                throw conflict("Sales are not paused.");
            }
            if (!status.equals("SALES_PAUSED")) {
                throw conflict("Sales are not paused.");
            }
            system.execute("UPDATE events.events SET status = 'PUBLISHED', updated_at = now() WHERE id = ?", eventId);
            id[0] = insertAction(orgId, userId, eventId, null, null, "RESUME", null, "DONE", now);
            announce(orgId, eventId, id[0], "event.resumed", Map.of());
            audited(orgId, userId, eventId, "event.sales_resumed", Map.of("status", "PUBLISHED"), null);
        });
        if (!repeated[0]) listings.refreshEvent(eventId, now);
        return view(actionRow(id[0]), repeated[0], null);
    }

    private UUID lastOf(UUID eventId, String kind) {
        return system.resultQuery(
                        "SELECT id FROM events.lifecycle_actions WHERE event_id = ? AND kind = ?"
                                + " ORDER BY created_at DESC, id DESC LIMIT 1",
                        eventId,
                        kind)
                .fetchOne(0, UUID.class);
    }

    private UUID lastActionId(UUID eventId, String... kinds) {
        return system.resultQuery(
                        "SELECT id FROM events.lifecycle_actions WHERE event_id = ? AND kind IN " + in(List.of(kinds))
                                + " ORDER BY created_at DESC, id DESC LIMIT 1",
                        concat(eventId, kinds))
                .fetchOne(0, UUID.class);
    }

    private static Object[] concat(Object first, Object[] rest) {
        Object[] all = new Object[rest.length + 1];
        all[0] = first;
        System.arraycopy(rest, 0, all, 1, rest.length);
        return all;
    }

    // --- postponing ---------------------------------------------------------------------------------------------

    @Override
    public Action postpone(
            UUID orgId,
            UUID userId,
            UUID eventId,
            UUID occurrenceId,
            Instant newStartsAt,
            Instant newEndsAt,
            Instant newDoorsOpenAt,
            Integer refundWindowDays,
            String reason,
            Instant now) {
        String why = clean(reason, false);
        if (newStartsAt == null || newEndsAt == null) {
            throw invalid("Give the new start and end.");
        }
        if (!newStartsAt.isAfter(now)) {
            throw invalid("The new time must be in the future.");
        }
        if (!newEndsAt.isAfter(newStartsAt)) {
            throw invalid("The event must end after it starts.");
        }
        if (Duration.between(newStartsAt, newEndsAt).compareTo(Duration.ofDays(14)) > 0) {
            throw invalid("A date lasts at most 14 days.");
        }
        if (newDoorsOpenAt != null && newDoorsOpenAt.isAfter(newStartsAt)) {
            throw invalid("Doors cannot open after the start.");
        }
        int days = refundWindowDays == null ? DEFAULT_REFUND_WINDOW_DAYS : refundWindowDays;
        if (days < 0 || days > 60) {
            throw invalid("The time to ask for the money back is 0 to 60 days.");
        }
        UUID[] id = new UUID[1];
        boolean[] repeated = new boolean[1];
        transactions.executeWithoutResult(tx -> {
            Record e = lockEvent(orgId, eventId);
            String status = e.get("status", String.class);
            if (!status.equals("PUBLISHED") && !status.equals("SALES_PAUSED")) {
                throw conflict("Only an event that is on sale can be postponed.");
            }
            Record occ = occurrence(orgId, eventId, occurrenceId, now);
            UUID occId = occ.get("id", UUID.class);
            Instant oldStart = instant(occ, "starts_at");
            Instant oldEnd = instant(occ, "ends_at");
            if (oldStart.equals(newStartsAt) && oldEnd.equals(newEndsAt)) {
                // The same request again, or no change at all.
                UUID last = system.resultQuery(
                                "SELECT id FROM events.lifecycle_actions WHERE occurrence_id = ? AND kind = 'POSTPONE'"
                                        + " AND new_starts_at = ?::timestamptz AND new_ends_at = ?::timestamptz"
                                        + " ORDER BY created_at DESC LIMIT 1",
                                occId,
                                at(newStartsAt),
                                at(newEndsAt))
                        .fetchOne(0, UUID.class);
                if (last == null) throw invalid("That is the time it already has.");
                id[0] = last;
                repeated[0] = true;
                return;
            }
            // Moving a date tells every holder and opens a refund window: a fresh one-time code first (SEC-06, plan
            // 9.2).
            // Repeating a request that was made before needs none, it changes nothing.
            Assurance.requireStepUp();
            // A class holds its instructor and room at the new time, or the postponement is refused with what clashes.
            classLedger.move(orgId, occId, newStartsAt, newEndsAt, now);
            // Where the date was before the first postponement stays on record.
            system.execute(
                    "UPDATE events.occurrences SET starts_at = ?::timestamptz, ends_at = ?::timestamptz,"
                            + " doors_open_at = ?::timestamptz, updated_at = now(),"
                            + " postponed_from = coalesce(postponed_from, tstzrange(starts_at, ends_at))"
                            + " WHERE id = ?",
                    at(newStartsAt),
                    at(newEndsAt),
                    newDoorsOpenAt == null ? null : at(newDoorsOpenAt),
                    occId);
            Instant windowEnds = days == 0 ? null : earlier(now.plus(Duration.ofDays(days)), newStartsAt);
            UUID action = Ids.newId();
            system.execute(
                    "INSERT INTO events.lifecycle_actions (id, org_id, event_id, occurrence_id, kind, reason,"
                            + " actor_user_id, old_starts_at, old_ends_at, new_starts_at, new_ends_at,"
                            + " new_doors_open_at, refund_window_ends_at, state, completed_at)"
                            + " VALUES (?, ?, ?, ?, 'POSTPONE', ?, ?, ?::timestamptz, ?::timestamptz, ?::timestamptz,"
                            + " ?::timestamptz, ?::timestamptz, ?::timestamptz, 'DONE', now())",
                    action,
                    orgId,
                    eventId,
                    occId,
                    why,
                    userId,
                    at(oldStart),
                    at(oldEnd),
                    at(newStartsAt),
                    at(newEndsAt),
                    newDoorsOpenAt == null ? null : at(newDoorsOpenAt),
                    windowEnds == null ? null : at(windowEnds));
            id[0] = action;
            Map<String, Object> more = new LinkedHashMap<>();
            more.put("occurrenceId", occId);
            more.put("oldStartsAt", oldStart.toString());
            more.put("newStartsAt", newStartsAt.toString());
            more.put("newEndsAt", newEndsAt.toString());
            if (windowEnds != null) more.put("refundWindowEndsAt", windowEnds.toString());
            announce(orgId, eventId, action, "event.postponed", more);
            Map<String, Object> after = new LinkedHashMap<>();
            after.put("occurrenceId", occId.toString());
            after.put("from", oldStart.toString());
            after.put("to", newStartsAt.toString());
            audited(orgId, userId, eventId, "event.postponed", after, why);
        });
        if (!repeated[0]) listings.refreshEvent(eventId, now);
        return view(actionRow(id[0]), repeated[0], null);
    }

    private static Instant earlier(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    /** The date a change is about: the one named, or the only upcoming one. */
    private Record occurrence(UUID orgId, UUID eventId, UUID occurrenceId, Instant now) {
        Record occ;
        if (occurrenceId != null) {
            occ = system.resultQuery(
                            "SELECT id, starts_at, ends_at, status FROM events.occurrences"
                                    + " WHERE org_id = ? AND event_id = ? AND id = ? FOR UPDATE",
                            orgId,
                            eventId,
                            occurrenceId)
                    .fetchOne();
            if (occ == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such date.");
        } else {
            List<Record> upcoming = system.resultQuery(
                            "SELECT id, starts_at, ends_at, status FROM events.occurrences WHERE org_id = ?"
                                    + " AND event_id = ? AND ends_at > ?::timestamptz AND status <> 'CANCELLED'"
                                    + " ORDER BY starts_at FOR UPDATE",
                            orgId,
                            eventId,
                            at(now))
                    .fetch();
            if (upcoming.isEmpty()) throw conflict("Every date of this event is over or cancelled.");
            if (upcoming.size() > 1) throw invalid("Choose a date.");
            occ = upcoming.get(0);
        }
        if (occ.get("status", String.class).equals("CANCELLED")) {
            throw conflict("This date was cancelled.");
        }
        if (!occ.get("ends_at", OffsetDateTime.class).toInstant().isAfter(now)) {
            throw conflict("This date is over.");
        }
        return occ;
    }

    // --- cancelling ---------------------------------------------------------------------------------------------

    private Record cancelActionFor(UUID eventId, UUID occurrenceId) {
        return occurrenceId == null
                ? system.resultQuery(
                                "SELECT * FROM events.lifecycle_actions WHERE event_id = ? AND kind = 'CANCEL'"
                                        + " AND occurrence_id IS NULL",
                                eventId)
                        .fetchOne()
                : system.resultQuery(
                                "SELECT * FROM events.lifecycle_actions WHERE event_id = ? AND kind = 'CANCEL'"
                                        + " AND occurrence_id = ?",
                                eventId,
                                occurrenceId)
                        .fetchOne();
    }

    @Override
    public Action cancel(UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, String reason, Instant now) {
        String why = clean(reason, false);
        UUID[] id = new UUID[1];
        boolean[] repeated = new boolean[1];
        List<UUID> pendingOrders = new ArrayList<>();
        transactions.executeWithoutResult(tx -> {
            Record e = lockEvent(orgId, eventId);
            String status = e.get("status", String.class);
            Record existing = cancelActionFor(eventId, occurrenceId);
            if (existing == null && occurrenceId != null) existing = cancelActionFor(eventId, null);
            if (existing == null && status.equals("CANCELLED")) {
                existing = system.resultQuery(
                                "SELECT * FROM events.lifecycle_actions WHERE event_id = ? AND kind = 'CANCEL'"
                                        + " ORDER BY created_at DESC LIMIT 1",
                                eventId)
                        .fetchOne();
            }
            if (existing != null) {
                id[0] = existing.get("id", UUID.class);
                repeated[0] = true;
                return;
            }
            switch (status) {
                case "PUBLISHED", "SALES_PAUSED", "POSTPONED" -> {}
                case "COMPLETED", "ARCHIVED", "CANCELLED" -> throw conflict("This event is over.");
                default ->
                    throw conflict("Only an event that was published can be cancelled. Delete a draft or take it back"
                            + " from review instead.");
            }
            List<UUID> dates;
            if (occurrenceId != null) {
                dates = List.of(occurrence(orgId, eventId, occurrenceId, now).get("id", UUID.class));
            } else {
                dates = system.resultQuery(
                                "SELECT id FROM events.occurrences WHERE org_id = ? AND event_id = ?"
                                        + " AND status NOT IN ('CANCELLED','COMPLETED') AND ends_at > ?::timestamptz",
                                orgId,
                                eventId,
                                at(now))
                        .fetch(r -> r.get("id", UUID.class));
                if (dates.isEmpty()) throw conflict("Every date of this event is over or cancelled.");
            }
            // Cancelling takes every ticket back and refunds everyone who paid: one fresh one-time code covers all of
            // it
            // (the refunds this starts are not asked for again), SEC-06 and plan 9.2. A repeat changes nothing.
            Assurance.requireStepUp();
            List<Object> binds = new ArrayList<>(dates);
            system.execute(
                    "UPDATE events.occurrences SET status = 'CANCELLED', updated_at = now() WHERE id IN " + in(dates),
                    binds.toArray());
            // A cancelled class date lets go of its instructor and room, so they can be booked again.
            classLedger.release(orgId, dates);
            int left = system.resultQuery(
                            "SELECT count(*) FROM events.occurrences WHERE event_id = ?"
                                    + " AND status NOT IN ('CANCELLED','COMPLETED') AND ends_at > ?::timestamptz",
                            eventId,
                            at(now))
                    .fetchOne(0, Integer.class);
            String after = left == 0 ? "CANCELLED" : status;
            system.execute("UPDATE events.events SET status = ?, updated_at = now() WHERE id = ?", after, eventId);

            // Orders still waiting for payment: the tickets go back, the order closes, and the payment stops.
            List<Object> pendingBinds = new ArrayList<>();
            pendingBinds.add(orgId);
            pendingBinds.addAll(dates);
            pendingBinds.addAll(dates);
            for (Record o : system.resultQuery(
                            "SELECT DISTINCT o.id FROM commerce.orders o JOIN commerce.order_lines l ON l.order_id = o.id"
                                    + " AND l.line_type = 'TICKET' WHERE o.org_id = ? AND o.status = 'PENDING_PAYMENT'"
                                    + " AND (l.occurrence_id IN " + in(dates)
                                    + " OR EXISTS (SELECT 1 FROM events.pass_dates d WHERE d.order_line_id = l.id"
                                    + " AND d.occurrence_id IN " + in(dates) + ")) ORDER BY o.id",
                            pendingBinds.toArray())
                    .fetch()) {
                UUID orderId = o.get("id", UUID.class);
                OrderInventory.release(system, orgId, orderId, userId);
                CheckoutSweeps.close(system, orgId, orderId, "CANCELLED", null, now);
                pendingOrders.add(orderId);
            }

            // Every ticket of the dates is taken back, so the door sees it as void.
            List<Object> ticketBinds = new ArrayList<>();
            ticketBinds.add(orgId);
            ticketBinds.addAll(dates);
            int voided = issuance.takeBack(
                    "t.org_id = ? AND t.occurrence_id IN " + in(dates),
                    ticketBinds,
                    "CANCELLED",
                    occurrenceId == null ? "The event was cancelled" : "The date was cancelled",
                    now);
            // A series pass lets go of its place on these dates; its other dates keep theirs (plan 6.7).
            SeriesPass.returnPlaces(system, orgId, dates, userId);

            // What has to go back, and whether Beavent holds enough for the organizer to pay it.
            String currency = e.get("currency_code", String.class).trim();
            int orders = candidateCount(orgId, dates);
            long needed = fundingNeed(orgId, dates);
            Recoveries.Cover cover = needed > 0 ? recoveries.cover(orgId, currency, needed) : null;
            long shortfall = cover == null ? 0 : cover.shortfallMinor();
            String state = orders == 0 ? "DONE" : shortfall > 0 ? "AWAITING_PREFUND" : "REFUNDING";
            UUID action = Ids.newId();
            system.execute(
                    "INSERT INTO events.lifecycle_actions (id, org_id, event_id, occurrence_id, kind, reason,"
                            + " actor_user_id, state, currency_code, tickets_voided, orders_to_refund,"
                            + " refund_needed_minor, shortfall_minor, completed_at)"
                            + " VALUES (?, ?, ?, ?, 'CANCEL', ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz)",
                    action,
                    orgId,
                    eventId,
                    occurrenceId,
                    why,
                    userId,
                    state,
                    currency,
                    voided,
                    orders,
                    needed,
                    shortfall,
                    state.equals("DONE") ? at(now) : null);
            id[0] = action;
            Map<String, Object> more = new LinkedHashMap<>();
            if (occurrenceId != null) more.put("occurrenceId", occurrenceId);
            more.put("dates", dates.stream().map(UUID::toString).toList());
            announce(orgId, eventId, action, occurrenceId == null ? "event.cancelled" : "event.date_cancelled", more);
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("status", after);
            summary.put("dates", dates.size());
            summary.put("ticketsVoided", voided);
            summary.put("ordersToRefund", orders);
            summary.put("refundNeededMinor", needed);
            summary.put("shortfallMinor", shortfall);
            audited(
                    orgId,
                    userId,
                    eventId,
                    occurrenceId == null ? "event.cancelled" : "event.date_cancelled",
                    summary,
                    why);
        });
        if (!repeated[0]) {
            for (UUID orderId : pendingOrders) {
                try {
                    payments.cancel(orgId, orderId, "CANCELLED");
                } catch (RuntimeException e) {
                    log.warn("Could not stop the payment of order {} of a cancelled event", orderId, e);
                }
            }
            listings.refreshEvent(eventId, now);
            carryOn(id[0], now);
        }
        return view(actionRow(id[0]), repeated[0], null);
    }

    // --- the money of a cancellation ----------------------------------------------------------------------------

    /** The dates a cancellation action covers. */
    private List<UUID> targetDates(Record action) {
        UUID occurrence = action.get("occurrence_id", UUID.class);
        if (occurrence != null) return List.of(occurrence);
        return system.resultQuery("""
                        SELECT o.id FROM events.occurrences o
                         WHERE o.event_id = ? AND o.status = 'CANCELLED'
                           AND NOT EXISTS (SELECT 1 FROM events.lifecycle_actions x
                                            WHERE x.event_id = o.event_id AND x.kind = 'CANCEL'
                                              AND x.occurrence_id = o.id)
                        """, action.get("event_id", UUID.class)).fetch(r -> r.get("id", UUID.class));
    }

    /**
     * Orders of the dates whose payers are still owed money (cash at a counter is given back there, not here). A series
     * pass is not one of them: its dates are settled one by one ({@link SeriesPass}).
     */
    private static final String OWED = """
            o.org_id = ? AND o.status IN ('CONFIRMED','COMPLETED')
              AND EXISTS (SELECT 1 FROM commerce.order_lines l WHERE l.order_id = o.id AND l.line_type = 'TICKET'
                           AND l.occurrence_id IN %s
                           AND NOT EXISTS (SELECT 1 FROM events.pass_dates d WHERE d.order_line_id = l.id))
              AND EXISTS (SELECT 1 FROM payments.payment_intents i
                           WHERE i.order_id = o.id AND i.status = 'SUCCEEDED' AND i.captured_minor > 0
                             AND i.captured_minor > coalesce((SELECT sum(r.amount_minor) FROM payments.refunds r
                                    WHERE r.intent_id = i.id AND r.status IN %s), 0)
                             AND EXISTS (SELECT 1 FROM payments.payment_attempts a
                                          WHERE a.intent_id = i.id AND a.status = 'SUCCEEDED'
                                            AND a.method_code <> 'CASH'))
            """;

    private List<Object> owedBinds(UUID orgId, List<UUID> dates) {
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(dates);
        return binds;
    }

    private int candidateCount(UUID orgId, List<UUID> dates) {
        return system.resultQuery(
                                "SELECT count(*) FROM commerce.orders o WHERE "
                                        + OWED.formatted(in(dates), REFUND_STATES),
                                owedBinds(orgId, dates).toArray())
                        .fetchOne(0, Integer.class)
                + passes.owedOrders(orgId, dates);
    }

    private List<UUID> candidates(UUID orgId, List<UUID> dates, int limit) {
        List<Object> binds = owedBinds(orgId, dates);
        binds.add(limit);
        return system.resultQuery(
                        "SELECT o.id FROM commerce.orders o WHERE " + OWED.formatted(in(dates), REFUND_STATES)
                                + " ORDER BY o.id LIMIT ?",
                        binds.toArray())
                .fetch(r -> r.get("id", UUID.class));
    }

    /**
     * What Beavent would pay out of money it holds for the organizer or its own float: what is left to give back on
     * payments made online, less the fees Beavent gives back with it (the organizer's share of the refunds is what
     * the organizer's balance has to cover).
     */
    private long fundingNeed(UUID orgId, List<UUID> dates) {
        List<Object> binds = owedBinds(orgId, dates);
        Long paid = system.resultQuery(
                        """
                        SELECT coalesce(sum(i.captured_minor - coalesce((SELECT sum(r.amount_minor) FROM payments.refunds r
                                 WHERE r.intent_id = i.id AND r.status IN %s), 0)), 0)
                          FROM payments.payment_intents i JOIN commerce.orders o ON o.id = i.order_id
                         WHERE i.status = 'SUCCEEDED' AND i.captured_minor > 0 AND %s
                           AND NOT EXISTS (SELECT 1 FROM payments.payment_attempts a
                                            WHERE a.intent_id = i.id AND a.status = 'SUCCEEDED'
                                              AND a.method_code IN ('CASH','GIFT_CARD','STORE_CREDIT'))
                        """.formatted(REFUND_STATES, OWED.formatted(in(dates), REFUND_STATES)), binds.toArray())
                .fetchOne(0, Long.class);
        long passShares = passes.owedMinor(orgId, dates);
        if (paid == null || paid <= 0) return passShares;
        Long fees = system.resultQuery("""
                        SELECT coalesce(sum(f.amount_minor + f.vat_minor - f.returned_minor), 0)
                          FROM billing.fee_assessments f JOIN commerce.orders o ON o.id = f.order_id
                         WHERE f.status NOT IN ('REVERSED','WAIVED') AND %s
                        """.formatted(OWED.formatted(in(dates), REFUND_STATES)), binds.toArray())
                .fetchOne(0, Long.class);
        return Math.max(0, paid - (fees == null ? 0 : fees)) + passShares;
    }

    private long refundedBy(UUID orgId, List<UUID> dates) {
        List<Object> binds = owedBinds(orgId, dates);
        Long sum = system.resultQuery("""
                        SELECT coalesce(sum(r.amount_minor), 0) FROM payments.refunds r
                         WHERE r.org_id = ? AND r.status IN %s AND r.reason = 'EVENT_CANCELLED'
                           AND EXISTS (SELECT 1 FROM commerce.order_lines l WHERE l.order_id = r.order_id
                                        AND l.line_type = 'TICKET' AND l.occurrence_id IN %s)
                           AND NOT EXISTS (SELECT 1 FROM events.pass_dates d WHERE d.order_id = r.order_id)
                        """.formatted(REFUND_STATES, in(dates)), binds.toArray())
                .fetchOne(0, Long.class);
        return (sum == null ? 0 : sum) + passes.refundedMinor(orgId, dates, "EVENT_CANCELLED");
    }

    /** The sweep: starts what was waiting for the organizer's advance, does the next batch, finishes what is done. */
    @Scheduled(fixedDelayString = "${beavent.events.cancellation-sweep-interval-ms:30000}")
    void run() {
        try {
            carryOnRefunds(Instant.now());
        } catch (RuntimeException e) {
            log.warn("The cancellation refund sweep failed; it runs again shortly", e);
        }
    }

    @Override
    public int carryOnRefunds(Instant now) {
        int done = 0;
        for (UUID id : system.resultQuery(
                        "SELECT id FROM events.lifecycle_actions WHERE kind = 'CANCEL' AND state <> 'DONE'"
                                + " ORDER BY updated_at LIMIT 20")
                .fetch(r -> r.get("id", UUID.class))) {
            done += carryOn(id, now);
        }
        return done;
    }

    /** One pass over one cancellation; answers how many orders were refunded in it. */
    int carryOn(UUID actionId, Instant now) {
        Record a = system.resultQuery(
                        "SELECT * FROM events.lifecycle_actions WHERE id = ? AND kind = 'CANCEL' AND state <> 'DONE'",
                        actionId)
                .fetchOne();
        if (a == null) return 0;
        UUID orgId = a.get("org_id", UUID.class);
        List<UUID> dates = targetDates(a);
        List<UUID> batch = dates.isEmpty() ? List.of() : candidates(orgId, dates, BATCH);
        List<SeriesPass.Due> passDates = passes.due(orgId, dates, BATCH);
        if (batch.isEmpty() && passDates.isEmpty()) {
            system.execute(
                    "UPDATE events.lifecycle_actions SET state = 'DONE', shortfall_minor = 0,"
                            + " completed_at = ?::timestamptz, updated_at = now() WHERE id = ?",
                    at(now),
                    actionId);
            return 0;
        }
        long needed = fundingNeed(orgId, dates);
        Recoveries.Cover cover = needed > 0
                ? recoveries.cover(orgId, a.get("currency_code", String.class).trim(), needed)
                : null;
        long shortfall = cover == null ? 0 : cover.shortfallMinor();
        system.execute(
                "UPDATE events.lifecycle_actions SET state = ?, shortfall_minor = ?, updated_at = now() WHERE id = ?",
                shortfall > 0 ? "AWAITING_PREFUND" : "REFUNDING",
                shortfall,
                actionId);
        if (shortfall > 0) {
            return 0;
        }
        int n = 0;
        for (UUID orderId : batch) {
            try {
                refunds.settleOrder(orgId, orderId, now);
                n++;
            } catch (RuntimeException e) {
                log.warn("Refunding order {} of a cancelled event failed; the sweep tries again", orderId, e);
            }
        }
        for (SeriesPass.Due due : passDates) {
            try {
                passes.settle(due, "EVENT_CANCELLED", now);
                n++;
            } catch (RuntimeException e) {
                log.warn(
                        "Refunding a cancelled date of the pass of order {} failed; the sweep tries again",
                        due.orderId(),
                        e);
            }
        }
        if (candidateCount(orgId, dates) == 0 && passes.due(orgId, dates, 1).isEmpty()) {
            system.execute(
                    "UPDATE events.lifecycle_actions SET state = 'DONE', shortfall_minor = 0,"
                            + " completed_at = ?::timestamptz, updated_at = now() WHERE id = ?",
                    at(now),
                    actionId);
        }
        return n;
    }

    // --- a ticket by hand ---------------------------------------------------------------------------------------

    @Override
    public Action voidTicket(UUID orgId, UUID userId, UUID eventId, UUID ticketId, String reason, Instant now) {
        String why = clean(reason, true);
        UUID[] id = new UUID[1];
        boolean[] repeated = new boolean[1];
        transactions.executeWithoutResult(tx -> {
            lockEvent(orgId, eventId);
            Record t = system.resultQuery(
                            "SELECT id, status FROM events.tickets WHERE org_id = ? AND event_id = ? AND id = ? FOR UPDATE",
                            orgId,
                            eventId,
                            ticketId)
                    .fetchOne();
            if (t == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket.");
            String status = t.get("status", String.class);
            if (!status.equals("VALID")) {
                UUID earlier = system.resultQuery(
                                "SELECT id FROM events.lifecycle_actions WHERE ticket_id = ? AND kind = 'VOID_TICKET'"
                                        + " ORDER BY created_at DESC LIMIT 1",
                                ticketId)
                        .fetchOne(0, UUID.class);
                if (status.equals("VOID") && earlier != null) {
                    id[0] = earlier;
                    repeated[0] = true;
                    return;
                }
                throw conflict("This ticket was already taken back (" + status.toLowerCase() + ").");
            }
            Assurance.requireStepUp();
            issuance.takeBack("t.id = ?", List.of(ticketId), "VOID", why, now);
            id[0] = insertAction(orgId, userId, eventId, null, ticketId, "VOID_TICKET", why, "DONE", now);
            audited(orgId, userId, eventId, "ticket.voided_by_organizer", Map.of("ticketId", ticketId.toString()), why);
        });
        return view(actionRow(id[0]), repeated[0], null);
    }

    @Override
    public List<Action> history(UUID orgId, UUID eventId) {
        String status = system.resultQuery(
                        "SELECT status FROM events.events WHERE org_id = ? AND id = ?", orgId, eventId)
                .fetchOne(0, String.class);
        if (status == null) throw notFound();
        return system.resultQuery(
                        "SELECT * FROM events.lifecycle_actions WHERE org_id = ? AND event_id = ?"
                                + " ORDER BY created_at DESC, id DESC LIMIT 100",
                        orgId,
                        eventId)
                .fetch(r -> view(r, false, status));
    }

    // --- holders asking for their money back ----------------------------------------------------------------------

    private Record postponement(UUID orderId) {
        return system.resultQuery("""
                        SELECT a.id, a.refund_window_ends_at FROM events.lifecycle_actions a
                         WHERE a.kind = 'POSTPONE' AND a.refund_window_ends_at IS NOT NULL
                           AND a.occurrence_id IN (SELECT l.occurrence_id FROM commerce.order_lines l
                                                    WHERE l.order_id = ? AND l.line_type = 'TICKET'
                                                      AND NOT EXISTS (SELECT 1 FROM events.pass_dates d
                                                                       WHERE d.order_line_id = l.id)
                                                   UNION
                                                   SELECT d.occurrence_id FROM events.pass_dates d
                                                    WHERE d.order_id = ? AND d.settlement = 'NONE')
                         ORDER BY a.created_at DESC LIMIT 1
                        """, orderId, orderId).fetchOne();
    }

    @Override
    public Optional<Instant> refundWindowOf(UUID orderId, Instant now) {
        Record p = postponement(orderId);
        if (p == null) return Optional.empty();
        Instant ends = instant(p, "refund_window_ends_at");
        return ends.isAfter(now) ? Optional.of(ends) : Optional.empty();
    }

    @Override
    public Claim claimPostponementRefund(UUID orderId, UUID userId, Instant now) {
        Record o = system.resultQuery(
                        "SELECT org_id, status, buyer_user_id, currency_code FROM commerce.orders WHERE id = ?",
                        orderId)
                .fetchOne();
        if (o == null || (userId != null && !userId.equals(o.get("buyer_user_id", UUID.class)))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        UUID orgId = o.get("org_id", UUID.class);
        String currency = o.get("currency_code", String.class).trim();
        if (SeriesPass.isPass(system, orderId)) {
            return claimForPass(orgId, orderId, userId, currency, o.get("status", String.class), now);
        }
        Record claim = system.resultQuery("SELECT 1 FROM events.postponement_refund_claims WHERE order_id = ?", orderId)
                .fetchOne();
        if (claim == null) {
            Record p = postponement(orderId);
            if (p == null)
                throw conflict("The date of these tickets was not postponed, or there is nothing to refund.");
            if (!instant(p, "refund_window_ends_at").isAfter(now)) {
                throw conflict("The time to ask for the money back has passed.");
            }
            if (!List.of("CONFIRMED", "COMPLETED").contains(o.get("status", String.class))) {
                throw conflict("This order stands no more.");
            }
            transactions.executeWithoutResult(tx -> {
                system.execute(
                        "INSERT INTO events.postponement_refund_claims (order_id, org_id, action_id, claimed_by_user_id)"
                                + " VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
                        orderId,
                        orgId,
                        p.get("id", UUID.class),
                        userId);
                audit.record(new Audit.Entry(
                        userId == null ? Audit.Actor.SYSTEM : Audit.Actor.USER,
                        userId,
                        orgId,
                        "event.postponement_refund_claimed",
                        "commerce.order",
                        orderId.toString(),
                        null,
                        Map.of("actionId", p.get("id", UUID.class).toString()),
                        null));
            });
        }
        refunds.settleOrder(orgId, orderId, now);
        Long sum = system.resultQuery(
                        "SELECT coalesce(sum(amount_minor), 0) FROM payments.refunds WHERE order_id = ? AND status IN "
                                + REFUND_STATES + " AND reason = 'EVENT_POSTPONED'",
                        orderId)
                .fetchOne(0, Long.class);
        return new Claim(orderId, sum == null ? 0 : sum, currency);
    }

    /**
     * A series pass (plan 6.7): the holder gives up the dates that were moved and whose time to ask is still open; each
     * gives back its share of the pass (as a cancelled date does) and its tickets are taken back, the other dates stay
     * good. Asking again changes nothing.
     */
    private Claim claimForPass(UUID orgId, UUID orderId, UUID userId, String currency, String status, Instant now) {
        List<SeriesPass.Due> moved = system.resultQuery("""
                        SELECT DISTINCT d.order_line_id, d.occurrence_id FROM events.pass_dates d
                          JOIN events.lifecycle_actions a ON a.occurrence_id = d.occurrence_id AND a.kind = 'POSTPONE'
                         WHERE d.order_id = ? AND d.settlement = 'NONE' AND a.refund_window_ends_at > ?::timestamptz
                         ORDER BY d.order_line_id, d.occurrence_id
                        """, orderId, at(now))
                .fetch(r -> new SeriesPass.Due(
                        orgId, orderId, r.get("order_line_id", UUID.class), r.get("occurrence_id", UUID.class)));
        boolean claimedBefore = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.pass_dates WHERE order_id = ?"
                                + " AND settled_reason = 'EVENT_POSTPONED')",
                        orderId)
                .fetchOne(0, Boolean.class);
        if (moved.isEmpty() && !claimedBefore) {
            throw conflict("No date of this pass was moved with time left to ask for the money back.");
        }
        if (!moved.isEmpty() && !List.of("CONFIRMED", "COMPLETED").contains(status)) {
            throw conflict("This order stands no more.");
        }
        for (SeriesPass.Due due : moved) {
            // The share goes back and the claim is audited in one transaction.
            transactions.executeWithoutResult(tx -> {
                passes.settle(due, "EVENT_POSTPONED", now);
                audit.record(new Audit.Entry(
                        userId == null ? Audit.Actor.SYSTEM : Audit.Actor.USER,
                        userId,
                        orgId,
                        "event.postponement_refund_claimed",
                        "commerce.order",
                        orderId.toString(),
                        null,
                        Map.of("occurrenceId", due.occurrenceId().toString()),
                        null));
            });
        }
        Long sum = system.resultQuery(
                        "SELECT coalesce(sum(amount_minor), 0) FROM payments.refunds WHERE order_id = ? AND status IN "
                                + REFUND_STATES + " AND reason = 'EVENT_POSTPONED'",
                        orderId)
                .fetchOne(0, Long.class);
        return new Claim(orderId, sum == null ? 0 : sum, currency);
    }
}
