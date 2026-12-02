package com.beavent.backend.events.internal;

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
 * Events as the on-call person needs them: cancellations whose refunds have not finished (and the ones waiting for the
 * organizer to pay in advance, {@code AWAITING_PREFUND}), and the door: scanner devices at a live door that have gone
 * quiet or whose manifest is old, what the scans of the last 15 minutes decided, how late offline scans arrive, and
 * double admissions. Counts only: no event, ticket or holder is named in a tag.
 */
@Component
class EventsGauges implements GaugeSource {

    static final Duration SCAN_WINDOW = Duration.ofMinutes(15);
    /** A device not heard from for this long at a live door is "silent". */
    static final String SILENT_AFTER = "15 minutes";
    /** An offline-capable device whose manifest was not refreshed for this long has an old manifest. */
    static final String MANIFEST_OLD_AFTER = "30 minutes";

    /** Devices assigned to an event with a date at or about to be at the door. */
    record Devices(long live, long silent, long manifestOld) {}

    /** What the scans received in the window decided, and the longest wait between scanning and receiving offline. */
    record Scans(Map<List<String>, Long> byResult, double maxSyncLagSeconds) {}

    private final DSLContext system;
    private final GaugeBoard.Series cancellations;
    private final GaugeBoard.Series shortfall;
    private final GaugeBoard.Series cancellationAge;
    private final GaugeBoard.Series devices;
    private final GaugeBoard.Series scans;
    private final GaugeBoard.Series syncLag;
    private final GaugeBoard.Series conflicts;

    EventsGauges(@SystemDb DSLContext system, GaugeBoard board) {
        this.system = system;
        this.cancellations = board.series(
                "beavent.event.cancellations.open",
                "Cancelled events or dates whose refunds are not finished; AWAITING_PREFUND waits for the organizer's advance",
                null,
                "state",
                "currency");
        this.shortfall = board.series(
                "beavent.event.cancellations.shortfall",
                "Money the organizer still has to pay in advance before refunds can start (minor units)",
                null,
                "state",
                "currency");
        this.cancellationAge = board.series(
                "beavent.event.cancellations.oldest.age",
                "Age of the oldest cancellation whose refunds are not finished",
                "seconds",
                "state");
        this.devices = board.series(
                "beavent.door.devices",
                "Scanner devices assigned to an event at, or about to be at, the door: live, silent, manifest_old",
                null,
                "state");
        this.scans = board.series(
                "beavent.door.scans.recent",
                "Scans received in the last 15 minutes by the server's decision; mode is online or offline (synced later)",
                null,
                "result",
                "mode");
        this.syncLag = board.series(
                "beavent.door.scan.sync.lag",
                "Longest wait between an offline scan and the server receiving it, among scans of the last 15 minutes",
                "seconds");
        this.conflicts = board.series(
                "beavent.door.conflicts.recent", "Tickets two devices both admitted, in the last 24 hours", null);
    }

    @Override
    public String name() {
        return "events";
    }

    @Override
    public Duration interval() {
        return Duration.ofSeconds(30);
    }

    @Override
    public void refresh() {
        Map<List<String>, Long> open = new HashMap<>();
        Map<List<String>, Long> short_ = new HashMap<>();
        Map<List<String>, Double> age = new HashMap<>();
        cancellations(system, open, short_, age);
        cancellations.replace(open);
        shortfall.replace(short_);
        cancellationAge.replace(age);

        Instant now = Instant.now();
        Devices d = devices(system);
        devices.replace(Map.of(
                List.of("live"), d.live(), List.of("silent"), d.silent(), List.of("manifest_old"), d.manifestOld()));
        Scans s = scans(system, now);
        scans.replace(s.byResult());
        syncLag.set(s.maxSyncLagSeconds());
        conflicts.set(recentConflicts(system, now));
    }

    /** Uses {@code lifecycle_open_idx}, the partial index of cancellations not yet done. */
    static void cancellations(
            DSLContext db,
            Map<List<String>, Long> open,
            Map<List<String>, Long> shortfall,
            Map<List<String>, Double> age) {
        Map<String, Double> oldestByState = new HashMap<>();
        for (Record r : db.resultQuery("""
                        SELECT state, coalesce(trim(currency_code), '-') AS currency, count(*) AS n,
                               sum(shortfall_minor)::bigint AS shortfall,
                               extract(epoch FROM now() - min(created_at))::float8 AS oldest
                          FROM events.lifecycle_actions
                         WHERE kind = 'CANCEL' AND state <> 'DONE'
                         GROUP BY state, currency_code
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            List<String> key = List.of(r.get("state", String.class), r.get("currency", String.class));
            open.put(key, r.get("n", Long.class));
            shortfall.put(key, r.get("shortfall", Long.class));
            oldestByState.merge(r.get("state", String.class), r.get("oldest", Double.class), Math::max);
        }
        oldestByState.forEach((state, oldest) -> age.put(List.of(state), oldest));
    }

    /**
     * A door is live from an hour before the doors open until the date ends. A device without a date is assigned to the
     * whole event, so any live date counts.
     */
    static Devices devices(DSLContext db) {
        Record r = db.resultQuery("""
                        SELECT count(*) AS live,
                               count(*) FILTER (WHERE d.last_seen_at IS NULL
                                                   OR d.last_seen_at < now() - interval '%s') AS silent,
                               count(*) FILTER (WHERE d.offline_enabled
                                                   AND (d.last_sync_at IS NULL
                                                        OR d.last_sync_at < now() - interval '%s')) AS manifest_old
                          FROM events.checkin_devices d
                         WHERE d.status = 'ACTIVE' AND d.event_id IS NOT NULL
                           AND EXISTS (SELECT 1 FROM events.occurrences o
                                        WHERE o.event_id = d.event_id
                                          AND (d.occurrence_id IS NULL OR o.id = d.occurrence_id)
                                          AND o.status NOT IN ('CANCELLED', 'POSTPONED', 'COMPLETED')
                                          AND now() BETWEEN coalesce(o.doors_open_at, o.starts_at) - interval '1 hour'
                                                        AND o.ends_at)
                        """.formatted(SILENT_AFTER, MANIFEST_OLD_AFTER))
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne();
        return new Devices(r.get("live", Long.class), r.get("silent", Long.class), r.get("manifest_old", Long.class));
    }

    /**
     * Reads the scans of devices heard from in the last hour through {@code scans_device_idx} (device, time received),
     * so the cost follows the devices at doors now, not the size of the scan history.
     */
    static Scans scans(DSLContext db, Instant now) {
        Map<List<String>, Long> byResult = new HashMap<>();
        double lag = 0;
        for (Record r : db.resultQuery(
                        """
                        SELECT s.result, s.was_offline, count(*) AS n,
                               coalesce(max(extract(epoch FROM s.received_at - s.scanned_at)) FILTER (WHERE s.was_offline), 0)::float8 AS lag
                          FROM events.scans s
                         WHERE s.device_id IN (SELECT d.id FROM events.checkin_devices d
                                                WHERE d.status = 'ACTIVE' AND d.last_seen_at > ?::timestamptz)
                           AND s.received_at > ?::timestamptz
                         GROUP BY s.result, s.was_offline
                        """,
                        now.minus(Duration.ofHours(1)).toString(),
                        now.minus(SCAN_WINDOW).toString())
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            String mode = r.get("was_offline", Boolean.class) ? "offline" : "online";
            byResult.put(List.of(r.get("result", String.class), mode), r.get("n", Long.class));
            lag = Math.max(lag, r.get("lag", Double.class));
        }
        return new Scans(byResult, Math.max(0, lag));
    }

    static long recentConflicts(DSLContext db, Instant now) {
        Instant since = now.minus(Duration.ofHours(24));
        return db.resultQuery(
                        "SELECT count(*) FROM events.scan_conflicts WHERE id >= ? AND detected_at >= ?::timestamptz",
                        Ids.lowestAt(since),
                        since.toString())
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetchOne(0, Long.class);
    }
}
