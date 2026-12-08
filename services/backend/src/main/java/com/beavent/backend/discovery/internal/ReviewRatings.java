package com.beavent.backend.discovery.internal;

import java.util.UUID;
import org.jooq.DSLContext;

/** Keeps an event's average and count in {@code discovery.listings} (search) in step with its published reviews. */
final class ReviewRatings {

    private ReviewRatings() {}

    /** Recomputes the rating of an event's listing (listed or not: it is right again whenever it is listed). */
    static void refreshEvent(DSLContext system, UUID eventId) {
        system.execute("""
                UPDATE discovery.listings li
                   SET rating_avg = s.avg, rating_count = s.n, updated_at = now()
                  FROM (SELECT round(avg(rating), 2) AS avg, count(*)::int AS n
                          FROM discovery.reviews WHERE event_id = ? AND status = 'PUBLISHED') s
                 WHERE li.event_id = ? AND (li.rating_avg, li.rating_count) IS DISTINCT FROM (s.avg, s.n)
                """, eventId, eventId);
    }
}
