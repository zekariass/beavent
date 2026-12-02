package com.beavent.backend.payments.internal;

import com.beavent.backend.platform.GaugeBoard;
import com.beavent.backend.platform.GaugeSource;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * How payments are going right now, read from the database: attempts that finished in the last hour by provider and
 * outcome (the payment success rate), attempts waiting to be looked up at the provider (the polling backlog) and
 * provider notifications waiting to be dealt with (the webhook backlog). The queries use the partial indexes of the
 * waiting rows, and the primary key's time order for "the last hour", so they stay cheap on a large table.
 */
@Component
class PaymentGauges implements GaugeSource {

    static final Duration WINDOW = Duration.ofHours(1);
    /** An attempt finishing inside the window was created at most this long before (an intent lasts far less). */
    static final Duration LONGEST_ATTEMPT = Duration.ofHours(6);

    /** Where waiting attempts stand; the oldest age is of the attempts already due. */
    record Polling(long open, long due, long needReview, double oldestDueAgeSeconds) {}

    /** Notifications not yet dealt with, by status ({@code RECEIVED} or {@code FAILED}). */
    record Webhooks(Map<String, Long> pendingByStatus, double oldestPendingAgeSeconds, long deadRecently) {}

    private final DSLContext system;
    private final GaugeBoard.Series attempts;
    private final GaugeBoard.Series open;
    private final GaugeBoard.Series due;
    private final GaugeBoard.Series needReview;
    private final GaugeBoard.Series oldestDue;
    private final GaugeBoard.Series pending;
    private final GaugeBoard.Series oldestPending;
    private final GaugeBoard.Series dead;

    PaymentGauges(@SystemDb DSLContext system, GaugeBoard board) {
        this.system = system;
        this.attempts = board.series(
                "beavent.payment.attempts.recent",
                "Payment attempts that reached a final state in the last hour",
                null,
                "provider",
                "outcome");
        this.open = board.series("beavent.payment.poll.open", "Payment attempts still waiting for the provider", null);
        this.due = board.series(
                "beavent.payment.poll.due",
                "Open payment attempts whose next lookup time has come (the backlog)",
                null);
        this.needReview = board.series(
                "beavent.payment.attempts.needs.review",
                "Payment attempts a person must look at (the provider's answer did not match ours)",
                null);
        this.oldestDue = board.series(
                "beavent.payment.poll.overdue.age",
                "How long the longest-waiting due payment lookup has waited",
                "seconds");
        this.pending = board.series(
                "beavent.webhook.pending", "Provider notifications stored and not yet dealt with", null, "status");
        this.oldestPending = board.series(
                "beavent.webhook.pending.oldest.age",
                "Age of the oldest provider notification not yet dealt with",
                "seconds");
        this.dead = board.series(
                "beavent.webhook.dead.recent", "Provider notifications given up on in the last 24 hours", null);
    }

    @Override
    public String name() {
        return "payments";
    }

    @Override
    public void refresh() {
        Instant now = Instant.now();
        attempts.replace(attemptsByOutcome(system, now));
        Polling p = polling(system);
        open.set(p.open());
        due.set(p.due());
        needReview.set(p.needReview());
        oldestDue.set(p.oldestDueAgeSeconds());
        Webhooks w = webhooks(system, now);
        Map<List<String>, Long> byStatus = new HashMap<>();
        byStatus.put(List.of("RECEIVED"), w.pendingByStatus().getOrDefault("RECEIVED", 0L));
        byStatus.put(List.of("FAILED"), w.pendingByStatus().getOrDefault("FAILED", 0L));
        pending.replace(byStatus);
        oldestPending.set(w.oldestPendingAgeSeconds());
        dead.set(w.deadRecently());
    }

    /**
     * How an attempt ended, in words an alert can use: {@code SUCCEEDED}; {@code DUPLICATE} (paid twice, one refund
     * owed); {@code FAILED_PLATFORM} (the provider or we could not take it: provider unavailable, unknown error, bad
     * request, duplicate reference); {@code FAILED_CUSTOMER} (declined, no funds, limit, timeout, risk); {@code EXPIRED}
     * and {@code CANCELLED} (the payer walked away).
     */
    static Map<List<String>, Long> attemptsByOutcome(DSLContext db, Instant now) {
        Map<List<String>, Long> out = new HashMap<>();
        for (Record r : db.resultQuery(
                        """
                        SELECT coalesce(a.provider_code, 'NONE') AS provider,
                               CASE t.status
                                 WHEN 'SUCCEEDED' THEN 'SUCCEEDED'
                                 WHEN 'SUCCEEDED_DUPLICATE' THEN 'DUPLICATE'
                                 WHEN 'EXPIRED' THEN 'EXPIRED'
                                 WHEN 'CANCELLED' THEN 'CANCELLED'
                                 WHEN 'FAILED' THEN CASE
                                   WHEN t.failure_code IN ('PROVIDER_UNAVAILABLE','UNKNOWN_ERROR','INVALID_REQUEST','DUPLICATE_REFERENCE')
                                     THEN 'FAILED_PLATFORM'
                                   ELSE 'FAILED_CUSTOMER' END
                                 ELSE 'OTHER' END AS outcome,
                               count(*) AS n
                          FROM payments.payment_attempts t
                          LEFT JOIN payments.provider_accounts a ON a.id = t.provider_account_id
                         WHERE t.id >= ? AND t.completed_at >= ?::timestamptz
                         GROUP BY 1, 2
                        """,
                        Ids.lowestAt(now.minus(WINDOW).minus(LONGEST_ATTEMPT)),
                        now.minus(WINDOW).toString())
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            out.put(List.of(r.get("provider", String.class), r.get("outcome", String.class)), r.get("n", Long.class));
        }
        return out;
    }

    /** The same statuses as the poll index, so the read is a range scan of the waiting attempts only. */
    static Polling polling(DSLContext db) {
        Record r = db.resultQuery("""
                        SELECT count(*) AS open,
                               count(*) FILTER (WHERE next_poll_at <= now()) AS due,
                               count(*) FILTER (WHERE status = 'UNKNOWN') AS review,
                               coalesce(extract(epoch FROM now() - min(next_poll_at) FILTER (WHERE next_poll_at <= now())), 0)::float8 AS oldest
                          FROM payments.payment_attempts
                         WHERE status IN ('AWAITING_CUSTOMER', 'PROCESSING', 'UNKNOWN')
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne();
        return new Polling(
                r.get("open", Long.class),
                r.get("due", Long.class),
                r.get("review", Long.class),
                r.get("oldest", Double.class));
    }

    static Webhooks webhooks(DSLContext db, Instant now) {
        Map<String, Long> byStatus = new HashMap<>();
        double oldest = 0;
        for (Record r : db.resultQuery("""
                        SELECT status, count(*) AS n,
                               coalesce(extract(epoch FROM now() - min(received_at)), 0)::float8 AS oldest
                          FROM payments.webhook_events
                         WHERE status IN ('RECEIVED', 'FAILED')
                         GROUP BY status
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            byStatus.put(r.get("status", String.class), r.get("n", Long.class));
            oldest = Math.max(oldest, r.get("oldest", Double.class));
        }
        Long dead = db.resultQuery(
                        "SELECT count(*) FROM payments.webhook_events WHERE id >= ? AND status = 'DEAD'"
                                + " AND received_at >= ?::timestamptz",
                        Ids.lowestAt(now.minus(Duration.ofHours(24))),
                        now.minus(Duration.ofHours(24)).toString())
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne(0, Long.class);
        return new Webhooks(byStatus, oldest, dead == null ? 0 : dead);
    }
}
