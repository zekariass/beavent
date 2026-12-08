package com.beavent.backend.events.internal;

import com.beavent.backend.commerce.RefundScope;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The series pass of a class (plan 6.7, where the decision and the rejected options are recorded): one order line that admits its holder to every date of
 * the series still to come when it was bought.
 *
 * <ul>
 *   <li><b>Dates and price.</b> A pass covers the dates that are not cancelled and have not started; bought after the
 *       first date it covers only those left, and costs the pass price times the dates it covers over every date the
 *       series has (cancelled ones included), rounded half up, never above the pass price.
 *   <li><b>Places.</b> The line reserves, confirms and lets go of a place on every date it covers, in bucket-id order and
 *       in one statement ({@link OrderInventory}), so it gets all of them or none.
 *   <li><b>Tickets.</b> One ticket per unit and date ({@code events.tickets.date_index}), each for its own date.
 *   <li><b>Refunds.</b> A date the organizer cancels (or that the holder cannot come to after it was postponed, within
 *       the 6.6 window) gives back its share of the line once: the line's total split equally over the dates it covers,
 *       rounded down in minor units with the remainder on the last date, and the same share of the buyer's fee line.
 *       The money moves through {@link Refunds#refundTender} with those order lines, so the platform's fee goes back by
 *       the market's {@code BUSINESS_CANCELLED} rule exactly as for any refund of part of a line.
 *   <li><b>A whole-pass refund by the business</b> (owner decision, 9 Dec 2026) gives back only the dates still to come:
 *       the same shares of the dates that have not started, are not cancelled or settled and where nobody has checked
 *       in ({@link #scope}); the tickets of those dates become {@code REFUNDED} and the dates are settled with the
 *       reason {@code BUSINESS_REFUND} ({@link #refunded}). Dates already started or attended are not given back.
 * </ul>
 */
@Component
class SeriesPass implements RefundScope {

    /** The ticket types' {@code validity} of a pass. */
    static final String VALIDITY = "ALL_OCCURRENCES";

    static final String SINGLE = "SINGLE_OCCURRENCE";

    /** What the market's fee policy looks at: a date the organizer cancelled or moved is the business's doing. */
    private static final String FEE_CAUSE = "BUSINESS_CANCELLED";

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Refunds refunds;
    private final TicketIssuance issuance;

    SeriesPass(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Refunds refunds,
            TicketIssuance issuance) {
        this.system = system;
        this.transactions = transactions;
        this.refunds = refunds;
        this.issuance = issuance;
    }

    // --- dates and price ----------------------------------------------------------------------------------------

    /**
     * The dates a pass bought now covers (in date order) and how many dates the series has in all.
     *
     * @param dates the dates not cancelled that have not started
     * @param total every date of the series, cancelled ones included
     */
    record Coverage(List<UUID> dates, List<Instant> starts, int total) {
        boolean empty() {
            return dates.isEmpty();
        }
    }

    static Coverage coverage(DSLContext db, UUID eventId, Instant now) {
        List<UUID> dates = new ArrayList<>();
        List<Instant> starts = new ArrayList<>();
        for (Record r : db.resultQuery(
                        "SELECT id, starts_at FROM events.occurrences WHERE event_id = ? AND status <> 'CANCELLED'"
                                + " AND starts_at > ?::timestamptz ORDER BY starts_at, id",
                        eventId,
                        now.atOffset(ZoneOffset.UTC).toString())
                .fetch()) {
            dates.add(r.get("id", UUID.class));
            starts.add(r.get("starts_at", OffsetDateTime.class).toInstant());
        }
        int total = db.resultQuery("SELECT count(*) FROM events.occurrences WHERE event_id = ?", eventId)
                .fetchOne(0, Integer.class);
        return new Coverage(dates, starts, Math.max(total, dates.size()));
    }

    /** The price of a pass that covers {@code covered} of the series' {@code total} dates. */
    static long price(long passPrice, int covered, int total) {
        if (covered <= 0 || total <= 0) return 0;
        if (covered >= total) return passPrice;
        long part = Math.floorDiv(Math.multiplyExact(passPrice, covered) * 2 + total, 2L * total);
        return Math.min(passPrice, part);
    }

    /**
     * Date {@code index} (1..n)'s share of {@code amount}: equal shares rounded down, the remainder on the last date, so
     * the shares add up to the amount exactly.
     */
    static long share(long amount, int index, int n) {
        if (n <= 0 || amount <= 0) return 0;
        long each = amount / n;
        return index == n ? amount - each * (n - 1) : each;
    }

    /** Records the dates a pass line covers, in date order. Call before the line's places are reserved. */
    static void record(DSLContext db, UUID orgId, UUID orderId, UUID lineId, List<UUID> dates, String currency) {
        short index = 1;
        for (UUID date : dates) {
            db.execute(
                    "INSERT INTO events.pass_dates (org_id, order_id, order_line_id, occurrence_id, date_index,"
                            + " currency_code) VALUES (?, ?, ?, ?, ?, ?)",
                    orgId,
                    orderId,
                    lineId,
                    date,
                    index++,
                    currency);
        }
    }

    /** One date of a pass line. */
    record PassDate(UUID occurrenceId, int index, String settlement) {}

    /** The dates of a pass line in order; empty for a line of one date. */
    static List<PassDate> datesOf(DSLContext db, UUID lineId) {
        return db.resultQuery(
                        "SELECT occurrence_id, date_index, settlement FROM events.pass_dates WHERE order_line_id = ?"
                                + " ORDER BY date_index",
                        lineId)
                .fetch(r -> new PassDate(
                        r.get("occurrence_id", UUID.class),
                        r.get("date_index", Integer.class),
                        r.get("settlement", String.class)));
    }

    /** Whether the order is a pass (its ticket line covers several dates). */
    static boolean isPass(DSLContext db, UUID orderId) {
        return db.resultQuery("SELECT EXISTS (SELECT 1 FROM events.pass_dates WHERE order_id = ?)", orderId)
                .fetchOne(0, Boolean.class);
    }

    /** Whether a date of the order's pass was cancelled (a late payment for it then goes back). */
    static boolean anyDateCancelled(DSLContext db, UUID orderId) {
        return db.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.pass_dates d JOIN events.occurrences occ"
                                + " ON occ.id = d.occurrence_id WHERE d.order_id = ? AND occ.status = 'CANCELLED')",
                        orderId)
                .fetchOne(0, Boolean.class);
    }

    /**
     * The places the passes held on cancelled dates go on sale again (a return movement against every bucket of that
     * date the line was sold on); the passes' other dates keep theirs. Runs in the cancellation's transaction; a place
     * already returned is not returned twice.
     */
    static int returnPlaces(DSLContext db, UUID orgId, List<UUID> dates, UUID actor) {
        if (dates.isEmpty()) return 0;
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(dates);
        record Sold(UUID orderId, OrderInventory.Move move) {}
        List<Sold> sold = new ArrayList<>();
        for (Record r :
                db.resultQuery("""
                        SELECT d.order_id, d.order_line_id, b.id AS bucket_id,
                               sum(CASE WHEN m.kind IN ('CONFIRM','SELL','HOLD_SELL') THEN m.quantity
                                        WHEN m.kind = 'RETURN' THEN -m.quantity ELSE 0 END) AS net
                          FROM events.pass_dates d
                          JOIN events.inventory_buckets b ON b.occurrence_id = d.occurrence_id
                          JOIN events.inventory_movements m ON m.bucket_id = b.id AND m.order_line_id = d.order_line_id
                         WHERE d.org_id = ? AND d.occurrence_id IN %s
                         GROUP BY d.order_id, d.order_line_id, b.id
                        HAVING sum(CASE WHEN m.kind IN ('CONFIRM','SELL','HOLD_SELL') THEN m.quantity
                                        WHEN m.kind = 'RETURN' THEN -m.quantity ELSE 0 END) > 0
                        """.formatted(in(dates)), binds.toArray()).fetch()) {
            sold.add(new Sold(
                    r.get("order_id", UUID.class),
                    new OrderInventory.Move(
                            r.get("bucket_id", UUID.class),
                            r.get("order_line_id", UUID.class),
                            r.get("net", Integer.class))));
        }
        // Bucket order across every order, so two cancellations at once cannot wait for each other.
        sold.sort(Comparator.comparing((Sold s) -> s.move().bucketId())
                .thenComparing(s -> s.move().lineId()));
        for (Sold s : sold) {
            OrderInventory.write(db, orgId, s.orderId(), actor, "RETURN", List.of(s.move()));
        }
        return sold.size();
    }

    static String in(List<?> values) {
        return "(" + String.join(",", values.stream().map(v -> "?").toList()) + ")";
    }

    // --- what goes back ----------------------------------------------------------------------------------------

    /** A pass date with a share still to settle. */
    record Due(UUID orgId, UUID orderId, UUID lineId, UUID occurrenceId) {}

    private static final String DUE = """
            FROM events.pass_dates d JOIN commerce.orders o ON o.id = d.order_id
            WHERE d.org_id = ? AND d.occurrence_id IN %s AND d.settlement = 'NONE'
              AND o.status IN ('CONFIRMED','COMPLETED')
            """;

    /** Pass dates on these dates whose share is not settled yet, oldest line first. */
    List<Due> due(UUID orgId, List<UUID> dates, int limit) {
        if (dates.isEmpty()) return List.of();
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(dates);
        binds.add(limit);
        return system.resultQuery(
                        "SELECT d.org_id, d.order_id, d.order_line_id, d.occurrence_id " + DUE.formatted(in(dates))
                                + " ORDER BY d.order_line_id, d.occurrence_id LIMIT ?",
                        binds.toArray())
                .fetch(r -> new Due(
                        r.get("org_id", UUID.class),
                        r.get("order_id", UUID.class),
                        r.get("order_line_id", UUID.class),
                        r.get("occurrence_id", UUID.class)));
    }

    /** How many orders have a pass date on these dates still to settle with money paid online. */
    int owedOrders(UUID orgId, List<UUID> dates) {
        if (dates.isEmpty()) return 0;
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(dates);
        return system.resultQuery(
                        "SELECT count(DISTINCT d.order_id) " + DUE.formatted(in(dates)) + " AND o.paid_minor > 0",
                        binds.toArray())
                .fetchOne(0, Integer.class);
    }

    /** What the pass dates on these dates still to settle would give back (an upper bound: before the fee goes back). */
    long owedMinor(UUID orgId, List<UUID> dates) {
        long sum = 0;
        for (Due d : due(orgId, dates, 100_000)) {
            sum += amounts(d.lineId(), d.occurrenceId(), true).total();
        }
        return sum;
    }

    /** What the pass dates on these dates gave back for that reason. */
    long refundedMinor(UUID orgId, List<UUID> dates, String reason) {
        if (dates.isEmpty()) return 0;
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.add(reason);
        binds.addAll(dates);
        Long sum = system.resultQuery(
                        "SELECT coalesce(sum(refunded_minor), 0) FROM events.pass_dates WHERE org_id = ?"
                                + " AND settled_reason = ? AND occurrence_id IN " + in(dates),
                        binds.toArray())
                .fetchOne(0, Long.class);
        return sum == null ? 0 : sum;
    }

    /** A date's share of the pass line and of its buyer's fee line, as far as either is left to give back. */
    record Amounts(UUID feeLineId, long ticketMinor, long feeMinor) {
        long total() {
            return ticketMinor + feeMinor;
        }
    }

    /**
     * @param clamp whether the shares are held to what is left of the lines (what is given back now); without it they are
     *     the date's shares as the rule gives them (what is recorded once they went back)
     */
    private Amounts amounts(UUID lineId, UUID occurrenceId, boolean clamp) {
        Record line = system.resultQuery(
                        "SELECT quantity, refunded_quantity, total_minor, refunded_minor,"
                                + " (SELECT count(*) FROM events.pass_dates x WHERE x.order_line_id = l.id) AS n,"
                                + " (SELECT d.date_index FROM events.pass_dates d WHERE d.order_line_id = l.id"
                                + "   AND d.occurrence_id = ?) AS idx"
                                + " FROM commerce.order_lines l WHERE l.id = ?",
                        occurrenceId,
                        lineId)
                .fetchSingle();
        Record fee = feeLine(lineId);
        int n = line.get("n", Integer.class);
        int idx = line.get("idx", Integer.class);
        int quantity = line.get("quantity", Integer.class);
        int active = quantity - line.get("refunded_quantity", Integer.class);
        long ticket = part(
                line.get("total_minor", Long.class),
                clamp ? line.get("refunded_minor", Long.class) : 0,
                idx,
                n,
                active,
                quantity);
        long fees = fee == null
                ? 0
                : part(
                        fee.get("total_minor", Long.class),
                        clamp ? fee.get("refunded_minor", Long.class) : 0,
                        idx,
                        n,
                        active,
                        quantity);
        return new Amounts(fee == null ? null : fee.get("id", UUID.class), ticket, fees);
    }

    /** The buyer's fee line of a pass line (id, total, refunded), or null when there is none. */
    private Record feeLine(UUID lineId) {
        return system.resultQuery(
                        "SELECT id, total_minor, refunded_minor FROM commerce.order_lines WHERE parent_line_id = ?"
                                + " AND line_type = 'BUYER_FEE' AND status = 'ACTIVE' ORDER BY seq LIMIT 1",
                        lineId)
                .fetchOne();
    }

    /** The date's share of a line, for the units still standing, never more than is left of the line. */
    private static long part(long total, long refunded, int index, int n, int active, int quantity) {
        long share = share(total, index, n);
        if (active < quantity) share = quantity <= 0 ? 0 : Math.multiplyExact(share, (long) active) / quantity;
        return Math.max(0, Math.min(share, total - refunded));
    }

    /**
     * Settles one date of a pass: its share goes back to the buyer the way they paid online (cash at a counter is given
     * back there), marked so it never goes back twice. Safe to repeat and to run at the same time as another settling
     * of the same date (the row is locked).
     *
     * @param reason {@code EVENT_CANCELLED} or {@code EVENT_POSTPONED}
     * @return what was given back now (0 when it was settled before or nothing was due)
     */
    long settle(Due due, String reason, Instant now) {
        Long given = transactions.execute(status -> {
            Record row = system.resultQuery(
                            "SELECT settlement FROM events.pass_dates WHERE order_line_id = ? AND occurrence_id = ?"
                                    + " FOR UPDATE",
                            due.lineId(),
                            due.occurrenceId())
                    .fetchOne();
            if (row == null || !row.get("settlement", String.class).equals("NONE")) return 0L;
            String orderStatus = system.resultQuery(
                            "SELECT status FROM commerce.orders WHERE id = ? FOR UPDATE", due.orderId())
                    .fetchOne(0, String.class);
            Amounts amounts = amounts(due.lineId(), due.occurrenceId(), true);
            long left = Set.of("CONFIRMED", "COMPLETED").contains(orderStatus) ? amounts.total() : 0;
            long done = 0;
            if (left > 0) {
                String key = "pass:" + due.lineId() + ":" + due.occurrenceId();
                long ticketLeft = amounts.ticketMinor();
                for (Refunds.Tender tender : refunds.tenders(due.orgId(), due.orderId())) {
                    if (left == 0) break;
                    if (tender.atVenue() || tender.method().equals("CASH")) continue;
                    long take = Math.min(tender.refundableMinor(), left);
                    if (take <= 0) continue;
                    // The money of this payment is for the ticket line first, then for its fee line.
                    List<Refunds.LineShare> lines = new ArrayList<>();
                    long onTicket = Math.min(ticketLeft, take);
                    if (onTicket > 0) lines.add(new Refunds.LineShare(due.lineId(), 0, onTicket));
                    long onFee = take - onTicket;
                    if (onFee > 0) lines.add(new Refunds.LineShare(amounts.feeLineId(), 0, onFee));
                    refunds.refundTender(
                            due.orgId(),
                            tender.attemptId(),
                            take,
                            reason,
                            null,
                            reason.equals("EVENT_CANCELLED")
                                    ? "A date of the series pass was cancelled"
                                    : "The holder could not come to a date of the series pass that was moved",
                            false,
                            null,
                            null,
                            lines,
                            FEE_CAUSE,
                            key,
                            now);
                    ticketLeft -= onTicket;
                    left -= take;
                    done += take;
                }
            }
            system.execute(
                    "UPDATE events.pass_dates SET settlement = ?, settled_reason = ?, refunded_minor = ?,"
                            + " settled_at = ?::timestamptz WHERE order_line_id = ? AND occurrence_id = ?",
                    done > 0 ? "REFUNDED" : "NOTHING_DUE",
                    reason,
                    done,
                    now.atOffset(ZoneOffset.UTC).toString(),
                    due.lineId(),
                    due.occurrenceId());
            if (reason.equals("EVENT_POSTPONED")) {
                // The holder gave the moved date up: its tickets are taken back (the other dates' stay good).
                issuance.takeBack(
                        "t.order_line_id = ? AND t.occurrence_id = ?",
                        List.of(due.lineId(), due.occurrenceId()),
                        "REFUNDED",
                        "The holder could not come to the moved date",
                        now);
            }
            return done;
        });
        return given == null ? 0 : given;
    }

    // --- a whole pass refunded by the business
    // -------------------------------------------------------------------------

    /**
     * The dates of a pass line a refund of the whole line still gives back: not settled, not cancelled, not started and
     * with nobody checked in. Dates already started or attended are kept by the holder.
     */
    private List<PassDate> refundableDates(UUID lineId, Instant now) {
        return system.resultQuery("""
                        SELECT d.occurrence_id, d.date_index, d.settlement
                          FROM events.pass_dates d JOIN events.occurrences occ ON occ.id = d.occurrence_id
                         WHERE d.order_line_id = ? AND d.settlement = 'NONE' AND occ.status <> 'CANCELLED'
                           AND occ.starts_at > ?::timestamptz
                           AND NOT EXISTS (SELECT 1 FROM events.admissions a JOIN events.tickets t ON t.id = a.ticket_id
                                            WHERE t.order_line_id = d.order_line_id
                                              AND t.occurrence_id = d.occurrence_id)
                         ORDER BY d.date_index
                        """, lineId, now.atOffset(ZoneOffset.UTC).toString())
                .fetch(r -> new PassDate(
                        r.get("occurrence_id", UUID.class),
                        r.get("date_index", Integer.class),
                        r.get("settlement", String.class)));
    }

    @Override
    public Optional<Scope> scope(UUID orgId, UUID orderId, Instant now) {
        List<UUID> lines = system.resultQuery(
                        "SELECT DISTINCT order_line_id FROM events.pass_dates WHERE org_id = ? AND order_id = ?",
                        orgId,
                        orderId)
                .fetch(0, UUID.class);
        if (lines.isEmpty()) return Optional.empty();
        Map<UUID, Long> perLine = new LinkedHashMap<>();
        int left = 0;
        int total = 0;
        for (UUID lineId : lines) {
            List<PassDate> dates = refundableDates(lineId, now);
            left += dates.size();
            total += datesOf(system, lineId).size();
            long ticket = 0;
            long fees = 0;
            for (PassDate d : dates) {
                Amounts a = amounts(lineId, d.occurrenceId(), true);
                ticket += a.ticketMinor();
                fees += a.feeMinor();
            }
            perLine.put(lineId, Math.min(ticket, balance(lineId)));
            Record fee = feeLine(lineId);
            if (fee != null) {
                perLine.put(
                        fee.get("id", UUID.class),
                        Math.min(fees, fee.get("total_minor", Long.class) - fee.get("refunded_minor", Long.class)));
            }
        }
        return Optional.of(new Scope(PASS_FUTURE_DATES_ONLY, left, total, perLine, Set.copyOf(lines)));
    }

    /** What is left of an order line to give back. */
    private long balance(UUID lineId) {
        return system.resultQuery("SELECT total_minor - refunded_minor FROM commerce.order_lines WHERE id = ?", lineId)
                .fetchOne(0, Long.class);
    }

    @Override
    public void refunded(UUID orgId, UUID orderId, Instant now) {
        List<UUID> lines = system.resultQuery(
                        "SELECT DISTINCT order_line_id FROM events.pass_dates WHERE org_id = ? AND order_id = ?",
                        orgId,
                        orderId)
                .fetch(0, UUID.class);
        transactions.executeWithoutResult(status -> {
            for (UUID lineId : lines) {
                for (PassDate d : refundableDates(lineId, now)) {
                    long share = amounts(lineId, d.occurrenceId(), false).total();
                    int marked = system.execute(
                            "UPDATE events.pass_dates SET settlement = ?, settled_reason = 'BUSINESS_REFUND',"
                                    + " refunded_minor = ?, settled_at = ?::timestamptz WHERE order_line_id = ?"
                                    + " AND occurrence_id = ? AND settlement = 'NONE'",
                            share > 0 ? "REFUNDED" : "NOTHING_DUE",
                            share,
                            now.atOffset(ZoneOffset.UTC).toString(),
                            lineId,
                            d.occurrenceId());
                    if (marked == 0) continue;
                    issuance.takeBack(
                            "t.order_line_id = ? AND t.occurrence_id = ?",
                            List.of(lineId, d.occurrenceId()),
                            "REFUNDED",
                            "The pass was refunded by the business",
                            now);
                }
            }
        });
    }
}
