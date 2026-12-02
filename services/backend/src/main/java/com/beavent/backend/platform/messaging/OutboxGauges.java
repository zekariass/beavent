package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.GaugeBoard;
import com.beavent.backend.platform.GaugeSource;
import com.beavent.backend.platform.SystemDb;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/** How far behind the outbox relay is: events committed but not yet confirmed by RabbitMQ (docs/ops runbooks). */
@Component
class OutboxGauges implements GaugeSource {

    /** What one reading finds. */
    record Reading(long backlog, long failing, double oldestAgeSeconds) {}

    private final DSLContext system;
    private final GaugeBoard.Series backlog;
    private final GaugeBoard.Series failing;
    private final GaugeBoard.Series oldest;

    OutboxGauges(@SystemDb DSLContext system, GaugeBoard board) {
        this.system = system;
        this.backlog = board.series("beavent.outbox.backlog", "Domain events written and not yet published", null);
        this.failing = board.series(
                "beavent.outbox.failing", "Unpublished domain events whose publishing has already failed", null);
        this.oldest =
                board.series("beavent.outbox.oldest.age", "Age of the oldest unpublished domain event", "seconds");
    }

    @Override
    public String name() {
        return "outbox";
    }

    @Override
    public void refresh() {
        Reading r = read(system);
        backlog.set(r.backlog());
        failing.set(r.failing());
        oldest.set(r.oldestAgeSeconds());
    }

    /** Uses the partial index of unpublished rows, so it stays cheap however large the table is. */
    static Reading read(DSLContext db) {
        Record r = db.resultQuery("""
                        SELECT count(*) AS backlog,
                               count(*) FILTER (WHERE attempts > 0) AS failing,
                               coalesce(extract(epoch FROM now() - min(occurred_at)), 0)::float8 AS oldest
                          FROM platform.outbox WHERE published_at IS NULL
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne();
        return new Reading(r.get("backlog", Long.class), r.get("failing", Long.class), r.get("oldest", Double.class));
    }
}
