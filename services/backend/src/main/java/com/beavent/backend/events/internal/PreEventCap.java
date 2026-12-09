package com.beavent.backend.events.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * The cap on online ticket sales before an organizer's first event is over (docs/04 §3, "Events"): until one of their
 * events has taken place with tickets sold, what buyers have paid or reserved online for dates still to come cannot
 * pass the cap, because the platform may owe all of it back if the event does not happen. The cap is the one Stage 5.3
 * already configures for what an organizer may owe in refunds: their own limit in {@code trust.risk_profiles} when
 * the platform set one, else {@code beavent.events.pre-event-sales-cap-minor} (which follows {@code
 * beavent.recovery.default-exposure-cap-minor} unless set). Free tickets and box-office sales take no online money and
 * do not count.
 */
@Component
class PreEventCap {

    static final String REASON = "PRE_EVENT_SALES_CAP";

    /**
     * @param applies the organizer has no event that took place yet, so the cap holds
     * @param capMinor the most that may be sold online
     * @param soldMinor what is paid or waiting for payment for dates still to come, after refunds
     */
    record Status(boolean applies, long capMinor, long soldMinor) {

        boolean reached() {
            return applies && soldMinor >= capMinor;
        }

        long roomMinor() {
            return applies ? Math.max(0, capMinor - soldMinor) : Long.MAX_VALUE;
        }
    }

    private final long defaultCapMinor;
    private final DSLContext system;

    PreEventCap(
            @SystemDb DSLContext system,
            @Value("${beavent.events.pre-event-sales-cap-minor:5000000}") long defaultCapMinor) {
        this.system = system;
        this.defaultCapMinor = defaultCapMinor;
    }

    /** Whether the organizer has an event that took place: a date that ended, not cancelled, with a ticket still good. */
    private static boolean tookPlace(DSLContext db, UUID orgId, Instant now) {
        return db.resultQuery("""
                        SELECT EXISTS (
                          SELECT 1 FROM events.occurrences occ
                            JOIN events.events e ON e.id = occ.event_id
                           WHERE e.org_id = ? AND occ.ends_at < ?::timestamptz AND occ.status <> 'CANCELLED'
                             AND e.status IN ('PUBLISHED','SALES_PAUSED','COMPLETED','ARCHIVED')
                             AND EXISTS (SELECT 1 FROM events.tickets t
                                          WHERE t.occurrence_id = occ.id AND t.status = 'VALID'))
                        """, orgId, now.toString()).fetchOne(0, Boolean.class);
    }

    /** The organizer's limit: their own in {@code trust.risk_profiles} when the platform set one, else the default. */
    private long limit(UUID orgId) {
        // The platform's own limit for the organizer: a table the organizer's role cannot read.
        Long own = system.resultQuery(
                        "SELECT max_outstanding_receivable_minor FROM trust.risk_profiles WHERE org_id = ?", orgId)
                .fetchOptional(0, Long.class)
                .orElse(null);
        return own != null ? own : defaultCapMinor;
    }

    /** What is paid or waiting for payment for dates still to come, after refunds (the order being placed included). */
    private static long exposure(DSLContext db, UUID orgId, Instant now) {
        return db.resultQuery("""
                        SELECT coalesce(sum(o.total_minor - coalesce((SELECT sum(l.refunded_minor)
                                  FROM commerce.order_lines l WHERE l.order_id = o.id), 0)), 0)
                          FROM commerce.orders o
                         WHERE o.org_id = ? AND o.status IN ('PENDING_PAYMENT','CONFIRMED') AND o.channel <> 'BOX_OFFICE'
                           AND EXISTS (SELECT 1 FROM commerce.order_lines l
                                         JOIN events.occurrences occ ON occ.id = l.occurrence_id
                                        WHERE l.order_id = o.id AND l.line_type = 'TICKET'
                                          AND occ.ends_at > ?::timestamptz)
                        """, orgId, now.toString()).fetchOne(0, Long.class);
    }

    Status status(DSLContext db, UUID orgId, Instant now) {
        if (tookPlace(db, orgId, now)) return new Status(false, 0, 0);
        return new Status(true, limit(orgId), exposure(db, orgId, now));
    }

    /**
     * Turns away an order that would already take the organizer's online sales over the cap, without waiting for anyone
     * and without reserving anything: for a price check, and as the first look of a checkout, so that a buyer who cannot
     * be served costs nothing once the cap is reached. It is not the guarantee; {@link #settle} is.
     *
     * @throws ApiException {@code CONFLICT} with {@code reason = PRE_EVENT_SALES_CAP}
     */
    void check(DSLContext db, UUID orgId, long orderTotalMinor, Instant now) {
        if (orderTotalMinor <= 0 || tookPlace(db, orgId, now)) return;
        Status status = status(db, orgId, now);
        if (status.applies() && status.soldMinor() + orderTotalMinor > status.capMinor()) throw paused();
    }

    /**
     * The guarantee: called in the order's own transaction <em>after</em> the order and its reservation are written, as
     * one of its last statements. It waits, under a per-organizer advisory lock, for the orders being settled at the same
     * moment, then sums what the organizer has sold, this order included (written by this transaction, so it is seen),
     * and refuses (the transaction rolls back) when that is over the cap. Settling one at a time, each seeing what the
     * ones before it committed, means a burst can never take the total over the cap. The lock is held for this one
     * statement and the commit: the placement itself (pricing, lines, fees, stock) runs concurrently, the lock is the
     * last thing taken and nothing is waited for while holding it (a leaf of the lock order), and different organizers
     * never meet.
     *
     * @throws ApiException {@code CONFLICT} with {@code reason = PRE_EVENT_SALES_CAP}
     */
    void settle(DSLContext db, UUID orgId, long orderTotalMinor, Instant now) {
        if (orderTotalMinor <= 0 || tookPlace(db, orgId, now)) return;
        long cap = limit(orgId);
        db.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", "events.sales-cap:" + orgId);
        if (exposure(db, orgId, now) > cap) throw paused();
    }

    private static ApiException paused() {
        return new ApiException(
                ProblemCode.CONFLICT,
                "Online ticket sales for this event are paused for now.",
                Map.of("reason", REASON));
    }
}
