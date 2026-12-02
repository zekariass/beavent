package com.beavent.backend.scheduling.internal;

import com.beavent.backend.platform.GaugeBoard;
import com.beavent.backend.platform.GaugeSource;
import com.beavent.backend.platform.SystemDb;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * Whether time-outs are being carried out: holds and unpaid orders past their time that the sweeps have not yet
 * released, and how many live calendar streams (server-sent events; the API has no WebSocket) this instance holds.
 * "Overdue" starts one minute after the time, a little over the sweep's own 30 seconds.
 */
@Component
class SchedulingGauges implements GaugeSource {

    /** Things past their time by more than {@link #GRACE} and still not released. */
    record Overdue(long count, double oldestSeconds) {}

    static final String GRACE = "1 minute";

    private final DSLContext system;
    private final CalendarStream streams;
    private final GaugeBoard.Series overdue;
    private final GaugeBoard.Series overdueOldest;
    private final GaugeBoard.Series activeHolds;
    private final GaugeBoard.Series connections;

    SchedulingGauges(@SystemDb DSLContext system, CalendarStream streams, GaugeBoard board) {
        this.system = system;
        this.streams = streams;
        this.overdue = board.series(
                "beavent.expiry.overdue",
                "Holds and unpaid orders past their time that have not been released yet",
                null,
                "kind");
        this.overdueOldest = board.series(
                "beavent.expiry.overdue.oldest.age",
                "How long past its time the longest-overdue hold or unpaid order is",
                "seconds",
                "kind");
        this.activeHolds = board.series("beavent.holds.active", "Booking holds currently held", null);
        this.connections = board.series(
                "beavent.stream.connections", "Open server-sent-event streams (live calendars) on this instance", null);
    }

    @Override
    public String name() {
        return "scheduling";
    }

    @Override
    public void refresh() {
        Map<List<String>, Long> count = new HashMap<>();
        Map<List<String>, Double> oldest = new HashMap<>();
        for (String kind : List.of("hold", "unpaid_order")) {
            Overdue o = kind.equals("hold") ? overdueHolds(system) : overdueOrders(system);
            count.put(List.of(kind), o.count());
            oldest.put(List.of(kind), o.oldestSeconds());
        }
        overdue.replace(count);
        overdueOldest.replace(oldest);
        activeHolds.set(activeHolds(system));
        connections.set(streams.connections());
    }

    /** Uses {@code holds_expiry_idx}, the partial index of live holds by expiry. */
    static Overdue overdueHolds(DSLContext db) {
        Record r = db.resultQuery(
                        "SELECT count(*) AS n, coalesce(extract(epoch FROM now() - min(expires_at)), 0)::float8 AS oldest"
                                + " FROM scheduling.holds WHERE status = 'ACTIVE' AND expires_at < now() - interval '"
                                + GRACE + "'")
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne();
        return new Overdue(r.get("n", Long.class), r.get("oldest", Double.class));
    }

    /** Appointments and ticket orders alike; uses {@code orders_expiry_idx}. */
    static Overdue overdueOrders(DSLContext db) {
        Record r = db.resultQuery(
                        "SELECT count(*) AS n, coalesce(extract(epoch FROM now() - min(expires_at)), 0)::float8 AS oldest"
                                + " FROM commerce.orders WHERE status = 'PENDING_PAYMENT' AND expires_at < now() - interval '"
                                + GRACE + "'")
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne();
        return new Overdue(r.get("n", Long.class), r.get("oldest", Double.class));
    }

    static long activeHolds(DSLContext db) {
        return db.resultQuery("SELECT count(*) FROM scheduling.holds WHERE status = 'ACTIVE'")
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne(0, Long.class);
    }
}
