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

    Status status(DSLContext db, UUID orgId, Instant now) {
        if (tookPlace(db, orgId, now)) return new Status(false, 0, 0);
        // The platform's own limit for the organizer: a table the organizer's role cannot read.
        Long own = system.resultQuery(
                        "SELECT max_outstanding_receivable_minor FROM trust.risk_profiles WHERE org_id = ?", orgId)
                .fetchOptional(0, Long.class)
                .orElse(null);
        long sold = db.resultQuery("""
                        SELECT coalesce(sum(o.total_minor - coalesce((SELECT sum(l.refunded_minor)
                                  FROM commerce.order_lines l WHERE l.order_id = o.id), 0)), 0)
                          FROM commerce.orders o
                         WHERE o.org_id = ? AND o.status IN ('PENDING_PAYMENT','CONFIRMED') AND o.channel <> 'BOX_OFFICE'
                           AND EXISTS (SELECT 1 FROM commerce.order_lines l
                                         JOIN events.occurrences occ ON occ.id = l.occurrence_id
                                        WHERE l.order_id = o.id AND l.line_type = 'TICKET'
                                          AND occ.ends_at > ?::timestamptz)
                        """, orgId, now.toString()).fetchOne(0, Long.class);
        return new Status(true, own != null ? own : defaultCapMinor, sold);
    }

    /**
     * Refuses an order that would take the organizer's online sales over the cap. Runs in the order's transaction: for an
     * organizer the cap holds for it first waits for the orders placed at the same moment, so two cannot both fit.
     *
     * @throws ApiException {@code CONFLICT} with {@code reason = PRE_EVENT_SALES_CAP}
     */
    void require(DSLContext db, UUID orgId, long orderTotalMinor, Instant now) {
        check(db, orgId, orderTotalMinor, now, true);
    }

    /** As {@link #require} but without waiting for orders being placed (for a price check, which reserves nothing). */
    void check(DSLContext db, UUID orgId, long orderTotalMinor, Instant now, boolean lock) {
        if (orderTotalMinor <= 0 || tookPlace(db, orgId, now)) return;
        if (lock) {
            db.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", "events.sales-cap:" + orgId);
        }
        Status status = status(db, orgId, now);
        if (status.applies() && status.soldMinor() + orderTotalMinor > status.capMinor()) {
            throw new ApiException(
                    ProblemCode.CONFLICT,
                    "Online ticket sales for this event are paused for now.",
                    Map.of("reason", REASON));
        }
    }
}
