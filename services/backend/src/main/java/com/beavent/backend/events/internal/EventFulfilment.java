package com.beavent.backend.events.internal;

import com.beavent.backend.payments.PaymentFulfilment;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.SQLDialect;
import org.jooq.exception.DataAccessException;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * What a captured payment means for an order of tickets (plan 6.4): the order's tickets are issued (6.5), the order is
 * announced and the reserved tickets are taken (confirmed, last: {@link #takeStock}). A payment that arrives after the
 * reservation ran out takes the tickets again if they are still there, and goes back to the buyer if they are not
 * (docs/04 §5).
 */
@Component
class EventFulfilment implements PaymentFulfilment {

    private static final Logger log = LoggerFactory.getLogger(EventFulfilment.class);
    /** PostgreSQL's check_violation: a bucket would be oversold. */
    private static final String CHECK_VIOLATION = "23514";

    private final DSLContext system;
    private final Outbox outbox;
    private final TicketIssuance issuance;

    EventFulfilment(@SystemDb DSLContext system, Outbox outbox, TicketIssuance issuance) {
        this.system = system;
        this.outbox = outbox;
        this.issuance = issuance;
    }

    @Override
    public Outcome onPaid(UUID orgId, UUID orderId, long paidMinor, boolean late, Instant now) {
        Record order = system.resultQuery(
                        "SELECT status FROM commerce.orders WHERE id = ? AND EXISTS (SELECT 1 FROM commerce.order_lines"
                                + " WHERE order_id = ? AND line_type = 'TICKET')",
                        orderId,
                        orderId)
                .fetchOne();
        if (order == null) {
            return Outcome.NOT_MINE;
        }
        if (OrderInventory.taken(system, orderId)) {
            return Outcome.CONFIRMED; // already taken (a repeated call)
        }
        if (!OrderInventory.open(system, orderId).isEmpty()) {
            // Paid in time: the tickets are issued and the order announced now; the reserved tickets become sold in
            // takeStock, which the payment calls last, right before its ledger postings.
            announce(orgId, orderId);
            return Outcome.CONFIRMED;
        }
        String status = order.get("status", String.class);
        if (status.equals("CANCELLED")) {
            return Outcome.REFUND;
        }
        // A series pass with a date cancelled since cannot be sold again as it was priced: the money goes back.
        if (SeriesPass.anyDateCancelled(system, orderId)) {
            return Outcome.REFUND;
        }
        // The reservation was let go (the order expired): the tickets are taken again only if they are still there.
        if (sellAgain(orgId, orderId)) {
            announce(orgId, orderId);
            return Outcome.CONFIRMED;
        }
        log.info("Late payment for ticket order {}: the tickets are gone, refunding", orderId);
        return Outcome.REFUND;
    }

    /**
     * The reserved tickets of an order paid in time become sold. The movement locks the date's stock rows (shared by every
     * order of the on-sale) until the commit, so it is written last, after the tickets were issued (docs/ops/
     * load-test-report.md §7). It moves nothing between "taken" and "free": reserved goes down by what sold goes up, so
     * no other order can be refused or let in because of it. The order is locked by the payment, so nothing can release
     * the reservation between {@code onPaid} and here. Nothing is left to convert after a late payment (its tickets were
     * sold again in {@code onPaid}) or a repeated call.
     */
    @Override
    public void takeStock(UUID orgId, UUID orderId) {
        List<OrderInventory.Move> reserved = OrderInventory.open(system, orderId);
        if (!reserved.isEmpty()) {
            OrderInventory.confirm(system, orgId, orderId, null, reserved);
        }
    }

    /**
     * Sells the tickets of the order again. The database's capacity check decides whether they are still there; a refusal
     * is answered "no" and the work so far in the transaction is kept (a savepoint).
     */
    private boolean sellAgain(UUID orgId, UUID orderId) {
        return system.connectionResult(connection -> {
            java.sql.Savepoint savepoint = connection.setSavepoint();
            try {
                OrderInventory.sell(DSL.using(connection, SQLDialect.POSTGRES), orgId, orderId, null);
                return true;
            } catch (DataAccessException e) {
                if (!CHECK_VIOLATION.equals(e.sqlState())) throw e;
                connection.rollback(savepoint);
                return false;
            }
        });
    }

    /** The tickets are issued in the transaction that confirms the order, then the order is announced (6.5). */
    private void announce(UUID orgId, UUID orderId) {
        issuance.issue(system, orderId);
        Record where = system.resultQuery(
                        "SELECT occ.event_id, occ.id AS occurrence_id FROM commerce.order_lines l"
                                + " JOIN events.occurrences occ ON occ.id = l.occurrence_id"
                                + " WHERE l.order_id = ? AND l.line_type = 'TICKET' ORDER BY l.seq LIMIT 1",
                        orderId)
                .fetchOne();
        outbox.publish(new DomainEvent(
                "events.order",
                orderId,
                "event_order.confirmed",
                1,
                orgId,
                Map.of(
                        "orderId", orderId,
                        "eventId", where.get("event_id", UUID.class),
                        "occurrenceId", where.get("occurrence_id", UUID.class))));
    }

    private Record occurrenceOf(UUID orderId) {
        return system.resultQuery(
                        "SELECT occ.starts_at, occ.ends_at, occ.status, occ.timezone, occ.slot_label, e.id AS event_id,"
                                + " p.name AS place_name,"
                                + " (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id"
                                + "   ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title"
                                + " FROM commerce.order_lines l JOIN events.occurrences occ ON occ.id = l.occurrence_id"
                                + " JOIN events.events e ON e.id = occ.event_id"
                                + " LEFT JOIN tenant.places p ON p.id = occ.place_id"
                                + " WHERE l.order_id = ? AND l.line_type = 'TICKET' ORDER BY l.seq LIMIT 1",
                        orderId)
                .fetchOne();
    }

    /**
     * The money is released a few days after the date ends (the payout delay counts from it). A series pass is
     * delivered when its last date is over; it is void only when every date it covers was cancelled.
     */
    @Override
    public Delivery delivery(UUID orgId, UUID orderId, Instant now) {
        Record pass = system.resultQuery(
                        "SELECT max(occ.ends_at) AS ends_at, bool_and(occ.status = 'CANCELLED') AS all_cancelled,"
                                + " bool_or(occ.status <> 'CANCELLED' AND (occ.status = 'POSTPONED'"
                                + "   OR occ.ends_at > ?::timestamptz)) AS any_to_come"
                                + " FROM events.pass_dates d JOIN events.occurrences occ ON occ.id = d.occurrence_id"
                                + " WHERE d.order_id = ? HAVING count(*) > 0",
                        now.atOffset(java.time.ZoneOffset.UTC).toString(),
                        orderId)
                .fetchOne();
        if (pass != null) {
            Instant last = pass.get("ends_at", OffsetDateTime.class).toInstant();
            DeliveryState state = Boolean.TRUE.equals(pass.get("all_cancelled", Boolean.class))
                    ? DeliveryState.VOID
                    : Boolean.TRUE.equals(pass.get("any_to_come", Boolean.class))
                            ? DeliveryState.PENDING
                            : DeliveryState.DELIVERED;
            return new Delivery(state, last);
        }
        Record occ = occurrenceOf(orderId);
        if (occ == null) {
            return null;
        }
        Instant ends = occ.get("ends_at", OffsetDateTime.class).toInstant();
        DeliveryState state = switch (occ.get("status", String.class)) {
            case "CANCELLED" -> DeliveryState.VOID;
            case "POSTPONED" -> DeliveryState.PENDING;
            default -> ends.isAfter(now) ? DeliveryState.PENDING : DeliveryState.DELIVERED;
        };
        return new Delivery(state, ends);
    }

    /** An order that was not paid, or was cancelled before payment: only what a gift card or balance paid goes back. */
    @Override
    public Settlement settlement(UUID orgId, UUID orderId, long paidMinor, Instant now) {
        Record order = system.resultQuery(
                        "SELECT status FROM commerce.orders WHERE id = ? AND EXISTS (SELECT 1 FROM commerce.order_lines"
                                + " WHERE order_id = ? AND line_type = 'TICKET')",
                        orderId,
                        orderId)
                .fetchOne();
        if (order == null) {
            return null;
        }
        return switch (order.get("status", String.class)) {
            case "EXPIRED" -> new Settlement(0, "ORDER_ADJUSTMENT", "SYSTEM", "ORIGINAL");
            case "CANCELLED" -> new Settlement(0, "ORDER_ADJUSTMENT", "CUSTOMER", "ORIGINAL");
            case "CONFIRMED", "COMPLETED" -> standingOrder(orderId);
            default -> null;
        };
    }

    /**
     * A sale that stands is settled only when the organizer cancelled its date (everything goes back, the fees too) or
     * the holder asked for the money back after a postponement (plan 6.6); otherwise it is not up for settlement. A
     * series pass never is as a whole (plan 6.7).
     */
    private Settlement standingOrder(UUID orderId) {
        // A series pass is settled date by date (SeriesPass#settle): a cancelled or moved date gives back its share,
        // never the whole order.
        if (SeriesPass.isPass(system, orderId)) {
            return null;
        }
        boolean cancelled = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM commerce.order_lines l JOIN events.occurrences occ"
                                + " ON occ.id = l.occurrence_id WHERE l.order_id = ? AND l.line_type = 'TICKET'"
                                + " AND occ.status = 'CANCELLED')",
                        orderId)
                .fetchOne(0, Boolean.class);
        if (cancelled) {
            return new Settlement(0, "EVENT_CANCELLED", "ORGANIZATION", "ORIGINAL");
        }
        boolean claimed = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.postponement_refund_claims WHERE order_id = ?)", orderId)
                .fetchOne(0, Boolean.class);
        return claimed ? new Settlement(0, "EVENT_POSTPONED", "CUSTOMER", "ORIGINAL") : null;
    }

    @Override
    public Description describe(UUID orgId, UUID orderId) {
        Record occ = occurrenceOf(orderId);
        if (occ == null) {
            return null;
        }
        List<String> items = system.resultQuery(
                        "SELECT description FROM commerce.order_lines WHERE order_id = ? AND line_type = 'TICKET'"
                                + " ORDER BY seq",
                        orderId)
                .fetch(r -> r.get(0, String.class));
        String reference = system.resultQuery("SELECT number FROM commerce.orders WHERE id = ?", orderId)
                .fetchOne(0, String.class);
        return new Description(
                "TICKETS",
                reference,
                occ.get("starts_at", OffsetDateTime.class).toInstant(),
                occ.get("timezone", String.class),
                items,
                occ.get("place_name", String.class));
    }
}
