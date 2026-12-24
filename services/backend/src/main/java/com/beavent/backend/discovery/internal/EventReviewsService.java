package com.beavent.backend.discovery.internal;

import com.beavent.backend.discovery.EventReviews;
import com.beavent.backend.discovery.Reviews;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Reviews of events in {@code discovery.reviews} (rows with {@code event_id} and {@code order_id}). A review exists only
 * for a person who was admitted at the door with a valid ticket they hold ({@code events.admissions}), once the date they
 * attended has ended, so every review shown is verified. After each change the event's average and count in
 * {@code discovery.listings} follow, in the same transaction. Place reviews are {@link ReviewsService}.
 */
@Component
class EventReviewsService implements EventReviews {

    /** Events people can see: the event page's own rule. */
    private static final String VISIBLE =
            "e.visibility IN ('PUBLIC','UNLISTED') AND o.status IN ('ACTIVE','ONBOARDING')"
                    + " AND e.status IN ('PUBLISHED','SALES_PAUSED','POSTPONED','CANCELLED','COMPLETED')";

    private static final String TITLE = "(SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id"
            + " ORDER BY (x.language_code = e.source_language) DESC, x.language_code LIMIT 1)";

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Outbox outbox;
    private final Audit audit;

    EventReviewsService(
            @SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Outbox outbox, Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.outbox = outbox;
        this.audit = audit;
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static OffsetDateTime utc(Instant at) {
        return at.atOffset(ZoneOffset.UTC);
    }

    private static LocalDate attendedOn(Record r) {
        OffsetDateTime starts = r.get("starts_at", OffsetDateTime.class);
        return starts == null
                ? null
                : starts.atZoneSameInstant(ZoneId.of(r.get("timezone", String.class)))
                        .toLocalDate();
    }

    private String language(String language) {
        if (language == null || language.isBlank()) {
            return null;
        }
        String code = language.strip().toLowerCase(java.util.Locale.ROOT);
        if (!system.resultQuery("SELECT EXISTS (SELECT 1 FROM ref.languages WHERE code = ?)", code)
                .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a language from the list.");
        }
        return code;
    }

    private Reviews.Summary summary(String where, Object... binds) {
        Record r = system.resultQuery("""
                        SELECT count(*) AS n, round(avg(rating), 2) AS avg,
                               count(*) FILTER (WHERE rating = 1) AS s1, count(*) FILTER (WHERE rating = 2) AS s2,
                               count(*) FILTER (WHERE rating = 3) AS s3, count(*) FILTER (WHERE rating = 4) AS s4,
                               count(*) FILTER (WHERE rating = 5) AS s5
                          FROM discovery.reviews r
                         WHERE r.status = 'PUBLISHED' AND r.event_id IS NOT NULL AND\s""" + where, binds).fetchSingle();
        int n = r.get("n", Integer.class);
        return new Reviews.Summary(
                n == 0 ? null : r.get("avg", java.math.BigDecimal.class).doubleValue(),
                n,
                List.of(
                        r.get("s1", Integer.class),
                        r.get("s2", Integer.class),
                        r.get("s3", Integer.class),
                        r.get("s4", Integer.class),
                        r.get("s5", Integer.class)));
    }

    // --- the public -------------------------------------------------------------------------------------------

    @Override
    public Reviews.Summary summaryOf(UUID eventId) {
        return summary("r.event_id = ?", eventId);
    }

    @Override
    public Reviews.Summary summaryOfOrganizer(UUID orgId) {
        return summary("r.org_id = ?", orgId);
    }

    @Override
    public Page forEvent(String organizerSlug, String eventSlug, String cursor, int limit) {
        UUID eventId = system.resultQuery(
                        "SELECT e.id FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id"
                                + " WHERE o.slug = ?::citext AND e.slug = ?::citext AND " + VISIBLE,
                        organizerSlug,
                        eventSlug)
                .fetchOne(0, UUID.class);
        if (eventId == null) {
            return null;
        }
        List<Object> binds = new ArrayList<>();
        binds.add(eventId);
        String after = "";
        if (cursor != null && !cursor.isBlank()) {
            List<String> parts = Cursors.decode(cursor, 2);
            after = " AND (r.created_at, r.id) < (?::timestamptz, ?::uuid)";
            binds.add(parts.get(0));
            binds.add(parts.get(1));
        }
        binds.add(limit + 1);
        List<Record> rows = system.resultQuery("""
                SELECT r.id, r.rating, r.body, r.language_code, r.created_at, r.response_body, r.responded_at,
                       occ.starts_at, occ.timezone, %s AS author_name
                  FROM discovery.reviews r
                  LEFT JOIN events.occurrences occ ON occ.id = r.occurrence_id
                  LEFT JOIN iam.user_profiles p ON p.user_id = r.author_user_id
                 WHERE r.status = 'PUBLISHED' AND r.event_id = ?%s
                 ORDER BY r.created_at DESC, r.id DESC
                 LIMIT ?
                """.formatted(ReviewsService.AUTHOR_NAME, after), binds.toArray())
                .fetch();
        List<Review> items = new ArrayList<>();
        for (Record r : rows.subList(0, Math.min(limit, rows.size()))) {
            items.add(new Review(
                    r.get("id", UUID.class),
                    r.get("rating", Integer.class),
                    r.get("body", String.class),
                    r.get("language_code", String.class),
                    r.get("author_name", String.class),
                    attendedOn(r),
                    ReviewsService.instant(r, "created_at"),
                    ReviewsService.response(r)));
        }
        String next = rows.size() > limit && !items.isEmpty()
                ? Cursors.encode(
                        items.getLast().createdAt().toString(),
                        items.getLast().id().toString())
                : null;
        return new Page(summaryOf(eventId), items, next);
    }

    // --- the reviewer -----------------------------------------------------------------------------------------

    @Override
    public Map<UUID, State> states(UUID userId, Collection<UUID> eventIds, Instant now) {
        Map<UUID, State> out = new HashMap<>();
        if (eventIds.isEmpty()) {
            return out;
        }
        UUID[] ids = eventIds.stream().distinct().toArray(UUID[]::new);
        Set<UUID> reviewed = new HashSet<>(system.resultQuery(
                        "SELECT event_id FROM discovery.reviews WHERE author_user_id = ? AND event_id = ANY(?::uuid[])",
                        userId,
                        (Object) ids)
                .fetch(0, UUID.class));
        // Events the person was admitted to with a ticket they hold: the latest attended date that has ended (if any).
        Map<UUID, Instant> attended = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT t.event_id, max(occ.ends_at) FILTER (WHERE occ.ends_at <= ?::timestamptz) AS ended
                          FROM events.tickets t
                          JOIN events.admissions ad ON ad.ticket_id = t.id AND ad.org_id = t.org_id
                          JOIN events.occurrences occ ON occ.id = ad.occurrence_id
                         WHERE t.holder_user_id = ? AND t.status = 'VALID' AND t.event_id = ANY(?::uuid[])
                         GROUP BY t.event_id
                        """, utc(now), userId, (Object) ids).fetch()) {
            attended.put(r.get("event_id", UUID.class), ReviewsService.instant(r, "ended"));
        }
        // Good tickets for a date that is still to come or running.
        Set<UUID> waiting = new HashSet<>(
                system.resultQuery("""
                        SELECT DISTINCT t.event_id
                          FROM events.tickets t
                          LEFT JOIN events.occurrences occ ON occ.id = t.occurrence_id
                         WHERE t.holder_user_id = ? AND t.status = 'VALID' AND t.event_id = ANY(?::uuid[])
                           AND (occ.id IS NULL OR (occ.ends_at > ?::timestamptz AND occ.status <> 'CANCELLED'))
                        """, userId, (Object) ids, utc(now)).fetch(0, UUID.class));
        for (UUID id : ids) {
            State state;
            if (reviewed.contains(id)) {
                state = State.DONE;
            } else if (attended.containsKey(id)) {
                Instant ended = attended.get(id);
                state = ended == null
                        ? State.NOT_YET
                        : ended.isAfter(now.minus(Duration.ofDays(WINDOW_DAYS))) ? State.ELIGIBLE : State.NOT_ELIGIBLE;
            } else {
                state = waiting.contains(id) ? State.NOT_YET : State.NOT_ELIGIBLE;
            }
            out.put(id, state);
        }
        return out;
    }

    private static final String MINE_SELECT = """
            SELECT r.id, r.event_id, r.rating, r.body, r.language_code, r.status, r.created_at, r.response_body,
                   r.responded_at, o.slug::text AS business_slug, e.slug::text AS event_slug, %s AS title
              FROM discovery.reviews r
              JOIN events.events e ON e.id = r.event_id
              JOIN tenant.organizations o ON o.id = r.org_id
            """.formatted(TITLE);

    private static Mine mine(Record r) {
        return new Mine(
                r.get("id", UUID.class),
                r.get("event_id", UUID.class),
                r.get("business_slug", String.class),
                r.get("event_slug", String.class),
                r.get("title", String.class),
                r.get("rating", Integer.class),
                r.get("body", String.class),
                r.get("language_code", String.class),
                r.get("status", String.class),
                ReviewsService.instant(r, "created_at"),
                ReviewsService.response(r));
    }

    private Mine mineOne(UUID reviewId) {
        return mine(
                system.resultQuery(MINE_SELECT + " WHERE r.id = ?", reviewId).fetchSingle());
    }

    @Override
    public MyReviews mine(UUID userId, Instant now) {
        List<Pending> pending = new ArrayList<>();
        for (Record r : system.resultQuery("""
                        SELECT e.id, o.slug::text AS business_slug, e.slug::text AS event_slug, %s AS title,
                               max(occ.ends_at) AS ended
                          FROM events.tickets t
                          JOIN events.admissions ad ON ad.ticket_id = t.id AND ad.org_id = t.org_id
                          JOIN events.occurrences occ ON occ.id = ad.occurrence_id
                          JOIN events.events e ON e.id = t.event_id
                          JOIN tenant.organizations o ON o.id = e.org_id
                         WHERE t.holder_user_id = ? AND t.status = 'VALID' AND occ.ends_at <= ?::timestamptz
                           AND %s
                           AND NOT EXISTS (SELECT 1 FROM discovery.reviews r
                                            WHERE r.event_id = e.id AND r.author_user_id = t.holder_user_id)
                         GROUP BY e.id, o.slug, e.slug
                        HAVING max(occ.ends_at) > ?::timestamptz - make_interval(days => ?)
                         ORDER BY max(occ.ends_at) DESC LIMIT 20
                        """.formatted(TITLE, VISIBLE), userId, utc(now), utc(now), WINDOW_DAYS)
                .fetch()) {
            Instant ended = ReviewsService.instant(r, "ended");
            pending.add(new Pending(
                    r.get("id", UUID.class),
                    r.get("business_slug", String.class),
                    r.get("event_slug", String.class),
                    r.get("title", String.class),
                    ended,
                    ended.plus(Duration.ofDays(WINDOW_DAYS))));
        }
        List<Mine> reviews = new ArrayList<>();
        for (Record r : system.resultQuery(
                        MINE_SELECT + " WHERE r.author_user_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 100",
                        userId)
                .fetch()) {
            reviews.add(mine(r));
        }
        return new MyReviews(pending, reviews);
    }

    @Override
    public Mine write(UUID userId, UUID eventId, int rating, String body, String language, Instant now) {
        ReviewsService.checkRating(rating);
        String text = ReviewsService.clean(body, MAX_BODY);
        String lang = language(language);
        UUID reviewId = transactions.execute(s -> {
            UUID orgId = system.resultQuery(
                            "SELECT e.org_id FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id"
                                    + " WHERE e.id = ? AND " + VISIBLE,
                            eventId)
                    .fetchOne(0, UUID.class);
            if (orgId == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
            }
            // The dates the person was admitted to with a ticket they hold, the latest first.
            List<Record> admitted = system.resultQuery("""
                            SELECT t.order_id, ad.occurrence_id, occ.ends_at
                              FROM events.tickets t
                              JOIN events.admissions ad ON ad.ticket_id = t.id AND ad.org_id = t.org_id
                              JOIN events.occurrences occ ON occ.id = ad.occurrence_id
                             WHERE t.holder_user_id = ? AND t.event_id = ? AND t.status = 'VALID'
                             ORDER BY occ.ends_at DESC, t.id LIMIT 50
                            """, userId, eventId).fetch();
            if (admitted.isEmpty()) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION, "Only people who came in with a ticket can review an event.");
            }
            Record attended = null;
            for (Record r : admitted) {
                if (!ReviewsService.instant(r, "ends_at").isAfter(now)) {
                    attended = r;
                    break;
                }
            }
            if (attended == null) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "You can review an event once the date you came to has ended.");
            }
            if (ReviewsService.instant(attended, "ends_at").isBefore(now.minus(Duration.ofDays(WINDOW_DAYS)))) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "Reviews can be written within " + WINDOW_DAYS + " days of the event.");
            }
            UUID id = system.resultQuery(
                            """
                            INSERT INTO discovery.reviews (org_id, event_id, order_id, occurrence_id, author_user_id,
                                                           rating, body, language_code)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT DO NOTHING RETURNING id
                            """,
                            orgId,
                            eventId,
                            attended.get("order_id"),
                            attended.get("occurrence_id"),
                            userId,
                            rating,
                            text,
                            lang)
                    .fetchOne(0, UUID.class);
            if (id == null) {
                throw new ApiException(ProblemCode.CONFLICT, "You already reviewed this event.");
            }
            ReviewRatings.refreshEvent(system, eventId);
            outbox.publish(new DomainEvent(
                    "review",
                    id,
                    "review.published",
                    1,
                    orgId,
                    Map.of("reviewId", id, "eventId", eventId, "rating", rating)));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "review.created",
                    "discovery.review",
                    id.toString(),
                    null,
                    Map.of("rating", rating, "eventId", eventId),
                    null));
            return id;
        });
        return mineOne(reviewId);
    }

    private Record ownPublished(UUID userId, UUID reviewId) {
        Record r = system.resultQuery(
                        "SELECT * FROM discovery.reviews WHERE id = ? AND author_user_id = ? AND event_id IS NOT NULL",
                        reviewId,
                        userId)
                .fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such review.");
        }
        if (!"PUBLISHED".equals(r.get("status", String.class))) {
            throw new ApiException(ProblemCode.CONFLICT, "Beavent took this review down; it cannot be changed.");
        }
        return r;
    }

    @Override
    public Mine edit(UUID userId, UUID reviewId, int rating, String body, String language) {
        ReviewsService.checkRating(rating);
        String text = ReviewsService.clean(body, MAX_BODY);
        String lang = language(language);
        transactions.executeWithoutResult(s -> {
            Record r = ownPublished(userId, reviewId);
            system.execute(
                    "UPDATE discovery.reviews SET rating = ?, body = ?, language_code = coalesce(?, language_code),"
                            + " updated_at = now() WHERE id = ?",
                    rating,
                    text,
                    lang,
                    reviewId);
            ReviewRatings.refreshEvent(system, r.get("event_id", UUID.class));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    r.get("org_id", UUID.class),
                    "review.edited",
                    "discovery.review",
                    reviewId.toString(),
                    Map.of("rating", r.get("rating", Integer.class)),
                    Map.of("rating", rating),
                    null));
        });
        return mineOne(reviewId);
    }

    @Override
    public void delete(UUID userId, UUID reviewId) {
        transactions.executeWithoutResult(s -> {
            Record r = ownPublished(userId, reviewId);
            system.execute("DELETE FROM trust.content_reports WHERE review_id = ?", reviewId);
            system.execute("DELETE FROM discovery.reviews WHERE id = ?", reviewId);
            ReviewRatings.refreshEvent(system, r.get("event_id", UUID.class));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    r.get("org_id", UUID.class),
                    "review.deleted",
                    "discovery.review",
                    reviewId.toString(),
                    Map.of("rating", r.get("rating", Integer.class)),
                    null,
                    null));
        });
    }

    // --- the organizer ----------------------------------------------------------------------------------------

    private static final String FOR_ORGANIZER = """
            SELECT r.id, r.rating, r.body, r.language_code, r.status, r.created_at, r.response_body, r.responded_at,
                   r.event_id, %s AS event_title, occ.starts_at, occ.timezone, %s AS author_name,
                   EXISTS (SELECT 1 FROM trust.content_reports cr
                            WHERE cr.review_id = r.id AND cr.status IN ('OPEN','IN_REVIEW')) AS reported
              FROM discovery.reviews r
              JOIN events.events e ON e.id = r.event_id
              LEFT JOIN events.occurrences occ ON occ.id = r.occurrence_id
              LEFT JOIN iam.user_profiles p ON p.user_id = r.author_user_id
            """.formatted(TITLE, ReviewsService.AUTHOR_NAME);

    private static ForOrganizer forOrganizer(Record r) {
        return new ForOrganizer(
                r.get("id", UUID.class),
                r.get("rating", Integer.class),
                r.get("body", String.class),
                r.get("language_code", String.class),
                r.get("author_name", String.class),
                r.get("event_id", UUID.class),
                r.get("event_title", String.class),
                attendedOn(r),
                ReviewsService.instant(r, "created_at"),
                r.get("status", String.class),
                ReviewsService.response(r),
                r.get("reported", Boolean.class));
    }

    private ForOrganizer organizerOne(UUID orgId, UUID reviewId) {
        Record r = system.resultQuery(FOR_ORGANIZER + " WHERE r.id = ? AND r.org_id = ?", reviewId, orgId)
                .fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such review.");
        }
        return forOrganizer(r);
    }

    private Record ownedBy(UUID orgId, UUID reviewId) {
        Record r = system.resultQuery(
                        "SELECT * FROM discovery.reviews WHERE id = ? AND org_id = ? AND event_id IS NOT NULL",
                        reviewId,
                        orgId)
                .fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such review.");
        }
        return r;
    }

    @Override
    public OrganizerPage ofOrganization(UUID orgId, UUID eventId, boolean unanswered, String cursor, int limit) {
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        String filter = "";
        List<Object> summaryBinds = new ArrayList<>(List.of(orgId));
        String summaryWhere = "r.org_id = ?";
        if (eventId != null) {
            filter += " AND r.event_id = ?";
            binds.add(eventId);
            summaryWhere += " AND r.event_id = ?";
            summaryBinds.add(eventId);
        }
        if (unanswered) {
            filter += " AND r.response_body IS NULL AND r.status = 'PUBLISHED'";
        }
        if (cursor != null && !cursor.isBlank()) {
            List<String> parts = Cursors.decode(cursor, 2);
            filter += " AND (r.created_at, r.id) < (?::timestamptz, ?::uuid)";
            binds.add(parts.get(0));
            binds.add(parts.get(1));
        }
        binds.add(limit + 1);
        List<Record> rows = system.resultQuery(
                        FOR_ORGANIZER + " WHERE r.org_id = ?" + filter
                                + " ORDER BY r.created_at DESC, r.id DESC LIMIT ?",
                        binds.toArray())
                .fetch();
        List<ForOrganizer> items = new ArrayList<>();
        for (Record r : rows.subList(0, Math.min(limit, rows.size()))) {
            items.add(forOrganizer(r));
        }
        String next = rows.size() > limit && !items.isEmpty()
                ? Cursors.encode(
                        items.getLast().createdAt().toString(),
                        items.getLast().id().toString())
                : null;
        return new OrganizerPage(summary(summaryWhere, summaryBinds.toArray()), items, next);
    }

    @Override
    public ForOrganizer respond(UUID orgId, UUID userId, UUID reviewId, String body) {
        String text = ReviewsService.clean(body, MAX_RESPONSE);
        if (text == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Write an answer.");
        }
        transactions.executeWithoutResult(s -> {
            Record r = ownedBy(orgId, reviewId);
            if (!"PUBLISHED".equals(r.get("status", String.class))) {
                throw new ApiException(ProblemCode.CONFLICT, "This review is not published.");
            }
            system.execute(
                    "UPDATE discovery.reviews SET response_body = ?, responded_by = ?, responded_at = now(),"
                            + " updated_at = now() WHERE id = ?",
                    text,
                    userId,
                    reviewId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "review.answered",
                    "discovery.review",
                    reviewId.toString(),
                    null,
                    Map.of("answered", true),
                    null));
        });
        return organizerOne(orgId, reviewId);
    }

    @Override
    public ForOrganizer removeResponse(UUID orgId, UUID userId, UUID reviewId) {
        transactions.executeWithoutResult(s -> {
            ownedBy(orgId, reviewId);
            system.execute(
                    "UPDATE discovery.reviews SET response_body = NULL, responded_by = NULL, responded_at = NULL,"
                            + " updated_at = now() WHERE id = ?",
                    reviewId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "review.answer_removed",
                    "discovery.review",
                    reviewId.toString(),
                    null,
                    null,
                    null));
        });
        return organizerOne(orgId, reviewId);
    }

    @Override
    public ForOrganizer report(UUID orgId, UUID userId, UUID reviewId, String reason, String details) {
        if (!ReviewsService.REPORT_REASONS.contains(reason)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a reason from the list.");
        }
        String text = ReviewsService.clean(details, 500);
        transactions.executeWithoutResult(s -> {
            ownedBy(orgId, reviewId);
            boolean open = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM trust.content_reports WHERE review_id = ?"
                                    + " AND status IN ('OPEN','IN_REVIEW'))",
                            reviewId)
                    .fetchOne(0, Boolean.class);
            if (!open) {
                system.execute(
                        "INSERT INTO trust.content_reports (reporter_user_id, org_id, review_id, reason, details)"
                                + " VALUES (?, ?, ?, ?, ?)",
                        userId,
                        orgId,
                        reviewId,
                        reason,
                        text);
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "review.reported",
                        "discovery.review",
                        reviewId.toString(),
                        null,
                        Map.of("reason", reason),
                        text));
            }
        });
        return organizerOne(orgId, reviewId);
    }

    @Override
    public ReportResult reportAsReader(
            UUID userId, String organizerSlug, String eventSlug, UUID reviewId, String reason, String note) {
        if (reason == null || !READER_REPORT_REASONS.contains(reason)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a reason from the list.");
        }
        String text = ReviewsService.clean(note, MAX_REPORT_NOTE);
        Record r = system.resultQuery(
                        "SELECT r.org_id, r.author_user_id FROM discovery.reviews r"
                                + " JOIN events.events e ON e.id = r.event_id"
                                + " JOIN tenant.organizations o ON o.id = e.org_id"
                                + " WHERE r.id = ? AND r.status = 'PUBLISHED' AND o.slug = ?::citext"
                                + " AND e.slug = ?::citext AND " + VISIBLE,
                        reviewId,
                        organizerSlug,
                        eventSlug)
                .fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such review.");
        }
        if (userId.equals(r.get("author_user_id", UUID.class))) {
            throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "You cannot report your own review.");
        }
        UUID orgId = r.get("org_id", UUID.class);
        boolean filed = Boolean.TRUE.equals(transactions.execute(s -> {
            boolean before = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM trust.content_reports WHERE review_id = ?"
                                    + " AND reporter_user_id = ?)",
                            reviewId,
                            userId)
                    .fetchOne(0, Boolean.class);
            if (before) {
                return false;
            }
            int rows = system.execute(
                    "INSERT INTO trust.content_reports (reporter_user_id, org_id, review_id, reason, details)"
                            + " VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
                    userId,
                    orgId,
                    reviewId,
                    reason,
                    text);
            if (rows == 0) {
                return false;
            }
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "review.reported",
                    "discovery.review",
                    reviewId.toString(),
                    null,
                    Map.of("reason", reason, "by", "reader"),
                    null));
            return true;
        }));
        return new ReportResult(filed ? ReportResult.REPORTED : ReportResult.ALREADY_REPORTED);
    }
}
