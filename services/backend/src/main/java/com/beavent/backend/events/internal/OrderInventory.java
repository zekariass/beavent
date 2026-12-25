package com.beavent.backend.events.internal;

import com.beavent.backend.platform.Ids;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;

/**
 * The inventory movements of a ticket order (plan 6.4): reserving the tickets when the order is placed, confirming
 * them when it is paid, letting them go when it is not. A ticket counts against every bucket it draws on (the date's
 * total, its type's, the pools it is in); movements are written in bucket-id order, so two orders at once cannot wait
 * for each other, and the database refuses the one that would oversell (docs/03 §7). A series pass draws on the
 * buckets of every date it covers in the same statement, so it gets a place on all of them or on none.
 */
final class OrderInventory {

    private OrderInventory() {}

    /** One movement to make: how many units of an order line against one bucket. */
    record Move(UUID bucketId, UUID lineId, int quantity) {}

    /** The buckets a ticket of this type on this date counts against. */
    static List<UUID> bucketsOf(DSLContext db, UUID occurrenceId, UUID ticketTypeId) {
        return db.resultQuery("""
                        SELECT b.id FROM events.inventory_buckets b
                         WHERE b.occurrence_id = ?
                           AND (b.scope = 'OCCURRENCE'
                                OR (b.scope = 'TICKET_TYPE' AND b.ticket_type_id = ?::uuid)
                                OR (b.scope = 'POOL' AND EXISTS (
                                      SELECT 1 FROM events.pool_ticket_types p
                                       WHERE p.bucket_id = b.id AND p.ticket_type_id = ?::uuid)))
                        """, occurrenceId, ticketTypeId, ticketTypeId).fetch(r -> r.get(0, UUID.class));
    }

    /** The bucket that counts an add-on's stock on a date, if it has a stock. */
    static List<UUID> bucketsOfExtra(DSLContext db, UUID occurrenceId, UUID extraId) {
        return db.resultQuery(
                        "SELECT id FROM events.inventory_buckets WHERE occurrence_id = ? AND scope = 'EXTRA'"
                                + " AND extra_id = ?",
                        occurrenceId,
                        extraId)
                .fetch(r -> r.get(0, UUID.class));
    }

    /**
     * What each line of an order that takes stock needs (its tickets, and the add-ons it bought), against each bucket
     * it counts against, in bucket order.
     */
    static List<Move> movesFor(DSLContext db, UUID orderId) {
        List<Move> moves = new ArrayList<>();
        for (Record line : db.resultQuery(
                        "SELECT id, occurrence_id, ticket_type_id, extra_id, quantity FROM commerce.order_lines"
                                + " WHERE order_id = ? AND line_type IN ('TICKET','EXTRA') ORDER BY seq",
                        orderId)
                .fetch()) {
            UUID extra = line.get("extra_id", UUID.class);
            List<UUID> buckets;
            if (extra != null) {
                buckets = bucketsOfExtra(db, line.get("occurrence_id", UUID.class), extra);
            } else {
                // A series pass takes a place on every date it covers (plan 6.7); any other line on its one date.
                List<SeriesPass.PassDate> dates = SeriesPass.datesOf(db, line.get("id", UUID.class));
                buckets = new ArrayList<>();
                if (dates.isEmpty()) {
                    buckets.addAll(bucketsOf(
                            db, line.get("occurrence_id", UUID.class), line.get("ticket_type_id", UUID.class)));
                }
                for (SeriesPass.PassDate date : dates) {
                    buckets.addAll(bucketsOf(db, date.occurrenceId(), line.get("ticket_type_id", UUID.class)));
                }
            }
            for (UUID bucket : buckets) {
                moves.add(new Move(bucket, line.get("id", UUID.class), line.get("quantity", Integer.class)));
            }
        }
        moves.sort(Comparator.comparing(Move::bucketId).thenComparing(Move::lineId));
        return moves;
    }

    /**
     * Writes one kind of movement for each of the moves, in the order given, in one statement (the database applies
     * them row by row in that order, so the bucket order above still holds, and a bucket's row is locked one round
     * trip after the first instead of one per move).
     */
    static void write(DSLContext db, UUID orgId, UUID orderId, UUID actor, String kind, List<Move> moves) {
        if (moves.isEmpty()) return;
        StringBuilder sql = new StringBuilder("INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind,"
                + " quantity, order_id, order_line_id, actor_user_id) VALUES ");
        List<Object> binds = new ArrayList<>(moves.size() * 8);
        for (int i = 0; i < moves.size(); i++) {
            Move m = moves.get(i);
            sql.append(i == 0 ? "" : ", ").append("(?, ?, ?, ?, ?, ?, ?, ?)");
            binds.add(Ids.newId());
            binds.add(orgId);
            binds.add(m.bucketId());
            binds.add(kind);
            binds.add(m.quantity());
            binds.add(orderId);
            binds.add(m.lineId());
            binds.add(actor);
        }
        db.execute(sql.toString(), binds.toArray());
    }

    /** Reserves what the order needs; the database raises when a bucket would be oversold. */
    static void reserve(DSLContext db, UUID orgId, UUID orderId, UUID actor) {
        write(db, orgId, orderId, actor, "RESERVE", movesFor(db, orderId));
    }

    /** Takes tickets out of the buckets for an order that needs no reservation (free, or paid late). */
    static void sell(DSLContext db, UUID orgId, UUID orderId, UUID actor) {
        write(db, orgId, orderId, actor, "SELL", movesFor(db, orderId));
    }

    /** The reservations of an order that are neither confirmed nor released yet, in bucket order. */
    static List<Move> open(DSLContext db, UUID orderId) {
        return db.resultQuery("""
                        SELECT r.bucket_id, r.order_line_id, r.quantity FROM events.inventory_movements r
                         WHERE r.order_id = ? AND r.kind = 'RESERVE'
                           AND NOT EXISTS (SELECT 1 FROM events.inventory_movements s
                                            WHERE s.order_line_id = r.order_line_id AND s.bucket_id = r.bucket_id
                                              AND s.kind IN ('RELEASE', 'CONFIRM'))
                         ORDER BY r.bucket_id, r.order_line_id
                        """, orderId)
                .fetch(r -> new Move(
                        r.get("bucket_id", UUID.class),
                        r.get("order_line_id", UUID.class),
                        r.get("quantity", Integer.class)));
    }

    /** Turns the given open reservations of a paid order (from {@link #open}) into sales. */
    static void confirm(DSLContext db, UUID orgId, UUID orderId, UUID actor, List<Move> reserved) {
        write(db, orgId, orderId, actor, "CONFIRM", reserved);
    }

    static void release(DSLContext db, UUID orgId, UUID orderId, UUID actor) {
        write(db, orgId, orderId, actor, "RELEASE", open(db, orderId));
    }

    /**
     * Puts the places of refunded units back on sale (B7: a refund is one way tickets come back for the waitlist): for
     * each ticket or add-on line of the order, as many units as were refunded (all of them when the order was refunded
     * for its whole price) go back to every bucket the line took them from, less what went back already. The order row
     * is locked first, so two refunds of one order (a message, the sweep, the box office) cannot both return the same
     * units; safe to repeat. A series pass gives its places back through {@link SeriesPass}.
     *
     * @return how many movements were written
     */
    static int returnRefunded(DSLContext db, UUID orderId, UUID actor) {
        Record o = db.resultQuery("""
                        SELECT o.org_id, o.status, o.total_minor,
                               (SELECT coalesce(sum(r.amount_minor), 0) FROM payments.refunds r WHERE r.order_id = o.id
                                  AND r.status IN ('APPROVED','PROCESSING','SUCCEEDED')) AS refunded
                          FROM commerce.orders o WHERE o.id = ? FOR UPDATE OF o
                        """, orderId).fetchOne();
        if (o == null
                || List.of("DRAFT", "PENDING_PAYMENT", "CANCELLED", "EXPIRED")
                        .contains(o.get("status", String.class))) {
            return 0; // never taken, or let go through RELEASE
        }
        long total = o.get("total_minor", Long.class);
        boolean whole = total > 0 && o.get("refunded", Long.class) >= total;
        List<Move> moves = new ArrayList<>();
        for (Record r : db.resultQuery("""
                        SELECT l.id, l.refunded_quantity, m.bucket_id,
                               sum(CASE WHEN m.kind IN ('CONFIRM','SELL','HOLD_SELL') THEN m.quantity ELSE 0 END)::int
                                 AS taken,
                               sum(CASE WHEN m.kind = 'RETURN' THEN m.quantity ELSE 0 END)::int AS returned
                          FROM commerce.order_lines l
                          JOIN events.inventory_movements m ON m.order_line_id = l.id
                         WHERE l.order_id = ? AND l.line_type IN ('TICKET','EXTRA')
                           AND NOT EXISTS (SELECT 1 FROM events.pass_dates d WHERE d.order_line_id = l.id)
                         GROUP BY l.id, l.refunded_quantity, m.bucket_id
                         ORDER BY m.bucket_id, l.id
                        """, orderId).fetch()) {
            int taken = r.get("taken", Integer.class);
            int target = whole ? taken : Math.min(taken, r.get("refunded_quantity", Integer.class));
            int due = target - r.get("returned", Integer.class);
            if (due > 0) moves.add(new Move(r.get("bucket_id", UUID.class), r.get("id", UUID.class), due));
        }
        write(db, o.get("org_id", UUID.class), orderId, actor, "RETURN", moves);
        return moves.size();
    }

    /** Whether the tickets of an order were ever taken out of the buckets (confirmed, or sold directly). */
    static boolean taken(DSLContext db, UUID orderId) {
        return db.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.inventory_movements WHERE order_id = ?"
                                + " AND kind IN ('CONFIRM', 'SELL'))",
                        orderId)
                .fetchOne(0, Boolean.class);
    }
}
