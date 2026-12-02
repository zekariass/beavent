package com.beavent.backend.comms.internal;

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
 * Message delivery as it stands: what became of the deliveries created in the last hour (sent, failed, suppressed) and
 * how long the oldest delivery that is due has been waiting, per channel (SMS, EMAIL, PUSH). Counts only: no
 * destinations, no message text, no recipient.
 */
@Component
class CommsGauges implements GaugeSource {

    static final Duration WINDOW = Duration.ofHours(1);

    /** What is waiting in one channel: queued deliveries, and the age of the oldest that is due now. */
    record Queue(long queued, double oldestDueSeconds) {}

    private final DSLContext system;
    private final GaugeBoard.Series recent;
    private final GaugeBoard.Series queued;
    private final GaugeBoard.Series queueAge;

    CommsGauges(@SystemDb DSLContext system, GaugeBoard board) {
        this.system = system;
        this.recent = board.series(
                "beavent.deliveries.recent",
                "Message deliveries created in the last hour, by channel and where they stand",
                null,
                "channel",
                "status");
        this.queued = board.series(
                "beavent.deliveries.queued", "Message deliveries queued for sending or a retry", null, "channel");
        this.queueAge = board.series(
                "beavent.deliveries.queue.age",
                "How long the oldest message delivery that is due has been waiting",
                "seconds",
                "channel");
    }

    @Override
    public String name() {
        return "comms";
    }

    @Override
    public void refresh() {
        recent.replace(recentByStatus(system, Instant.now()));
        Map<String, Queue> queues = queues(system);
        Map<List<String>, Long> count = new HashMap<>();
        Map<List<String>, Double> age = new HashMap<>();
        queues.forEach((channel, q) -> {
            count.put(List.of(channel), q.queued());
            age.put(List.of(channel), q.oldestDueSeconds());
        });
        queued.replace(count);
        queueAge.replace(age);
    }

    /** Deliveries are keyed by time-ordered ids, so "the last hour" is a range of the primary key. */
    static Map<List<String>, Long> recentByStatus(DSLContext db, Instant now) {
        Map<List<String>, Long> out = new HashMap<>();
        for (Record r : db.resultQuery(
                        "SELECT channel, status, count(*) AS n FROM comms.deliveries WHERE id >= ?"
                                + " AND created_at >= ?::timestamptz GROUP BY channel, status",
                        Ids.lowestAt(now.minus(WINDOW)),
                        now.minus(WINDOW).toString())
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            out.put(List.of(r.get("channel", String.class), r.get("status", String.class)), r.get("n", Long.class));
        }
        return out;
    }

    /** Uses {@code deliveries_retry_idx}, the partial index of queued deliveries. */
    static Map<String, Queue> queues(DSLContext db) {
        Map<String, Queue> out = new HashMap<>();
        for (Record r : db.resultQuery("""
                        SELECT channel, count(*) AS n,
                               coalesce(extract(epoch FROM now() - min(coalesce(next_attempt_at, created_at))
                                        FILTER (WHERE coalesce(next_attempt_at, created_at) <= now())), 0)::float8 AS oldest
                          FROM comms.deliveries WHERE status = 'QUEUED' GROUP BY channel
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            out.put(r.get("channel", String.class), new Queue(r.get("n", Long.class), r.get("oldest", Double.class)));
        }
        return out;
    }
}
