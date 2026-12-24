package com.beavent.backend.discovery;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Verified reviews of events (plan step 8.3 for events). The rules are those of {@link Reviews} for places, with the
 * event's own meaning of "a completed visit":
 *
 * <ul>
 *   <li><b>Who.</b> A person who was admitted at the door: a scan of a valid ticket they hold (the buyer, or for a
 *       ticket that was given to someone else, its current holder) made an {@code events.admissions} row. Buying a
 *       ticket is not enough.
 *   <li><b>When.</b> After the date they were admitted to has ended (for an event with several dates, the date they
 *       attended, as a place reviews each visit once it is over), and for {@link #WINDOW_DAYS} days after the latest
 *       such date, the same window as a place visit.
 *   <li><b>How often.</b> Once per person and event, however many dates or tickets. A deleted review can be written
 *       again within the window.
 * </ul>
 *
 * The organizer may answer a review once and report one that breaks the rules; staff hide or restore reviews through
 * the same queue as place reviews ({@link Reviews#moderate}). An event's average and count follow its published
 * reviews at once in {@code discovery.listings} (search) and on the event page.
 */
public interface EventReviews {

    /** An attended date can be reviewed for this long after it ended (as {@link Reviews#WINDOW_DAYS}). */
    int WINDOW_DAYS = Reviews.WINDOW_DAYS;

    int MAX_BODY = Reviews.MAX_BODY;
    int MAX_RESPONSE = Reviews.MAX_RESPONSE;

    /** The reasons a reader can give when reporting a review (an open set: new ones may be added). */
    java.util.Set<String> READER_REPORT_REASONS = java.util.Set.of("SPAM", "OFFENSIVE", "NOT_ABOUT_EVENT", "OTHER");

    /** The longest note that comes with a report. */
    int MAX_REPORT_NOTE = 500;

    /** What happened to a reader's report: filed now, or this person had already reported that review. */
    record ReportResult(String status) {
        public static final String REPORTED = "REPORTED";
        public static final String ALREADY_REPORTED = "ALREADY_REPORTED";
    }

    /** Where a person stands with an event, for the prompt on their ticket. */
    enum State {
        /** Admitted, the date has ended, in the window, nothing written yet. */
        ELIGIBLE,
        /** The person has a review of the event (published or taken down by staff). */
        DONE,
        /** Not yet: a good ticket for a date that has not ended, or admitted to a date that is still running. */
        NOT_YET,
        /** Never admitted, ticket taken back, or the window has passed. */
        NOT_ELIGIBLE
    }

    /**
     * A published review as the public reads it. The author is shown by given name and the initial of the father's
     * name ("Hana T."). {@code attendedOn} is the day of the date they attended, in the event's time zone.
     */
    record Review(
            UUID id,
            int rating,
            String body,
            String language,
            String authorName,
            LocalDate attendedOn,
            Instant createdAt,
            Reviews.Response response) {}

    record Page(Reviews.Summary summary, List<Review> items, String nextCursor) {}

    /** An attended event that has no review yet and can still get one. */
    record Pending(
            UUID eventId,
            String businessSlug,
            String eventSlug,
            String title,
            Instant attendedAt,
            Instant canReviewUntil) {}

    /** A person's own review of an event, whatever its state ({@code PUBLISHED} or {@code HIDDEN} by staff). */
    record Mine(
            UUID id,
            UUID eventId,
            String businessSlug,
            String eventSlug,
            String title,
            int rating,
            String body,
            String language,
            String status,
            Instant createdAt,
            Reviews.Response response) {}

    record MyReviews(List<Pending> pending, List<Mine> reviews) {}

    /** A review of an event in the organizer's list. */
    record ForOrganizer(
            UUID id,
            int rating,
            String body,
            String language,
            String authorName,
            UUID eventId,
            String eventTitle,
            LocalDate attendedOn,
            Instant createdAt,
            String status,
            Reviews.Response response,
            boolean reported) {}

    record OrganizerPage(Reviews.Summary summary, List<ForOrganizer> items, String nextCursor) {}

    // --- the public -------------------------------------------------------------------------------------------

    /**
     * Published reviews of a public event, newest first. {@code null} when there is no such public event. Reviews
     * taken down by staff are left out.
     */
    Page forEvent(String organizerSlug, String eventSlug, String cursor, int limit);

    /** The average and count of an event's published reviews (the event page). */
    Reviews.Summary summaryOf(UUID eventId);

    /** The published reviews of all of an organization's events together (the organizer's standing). */
    Reviews.Summary summaryOfOrganizer(UUID orgId);

    // --- the reviewer -----------------------------------------------------------------------------------------

    /** Where the person stands with each of these events (an event with no ticket of theirs is {@code NOT_ELIGIBLE}). */
    Map<UUID, State> states(UUID userId, Collection<UUID> eventIds, Instant now);

    /** Events waiting for a review, and the reviews written. */
    MyReviews mine(UUID userId, Instant now);

    /**
     * Writes the review of an event the person was admitted to.
     *
     * @param language the language the review is written in ({@code am}, {@code en}); {@code null} when not said
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when there is no such public event;
     *     {@code CONFLICT} when the person already reviewed it; {@code CONSTRAINT_VIOLATION} when they were not
     *     admitted, the date has not ended, or the window has passed
     */
    Mine write(UUID userId, UUID eventId, int rating, String body, String language, Instant now);

    /** Changes the rating or text of the person's own published review; the organizer's answer stays. */
    Mine edit(UUID userId, UUID reviewId, int rating, String body, String language);

    /** Deletes the person's own published review (a hidden one stays with staff). */
    void delete(UUID userId, UUID reviewId);

    // --- the organizer ----------------------------------------------------------------------------------------

    /** All reviews of the organization's events, newest first; {@code eventId} narrows to one event. */
    OrganizerPage ofOrganization(UUID orgId, UUID eventId, boolean unanswered, String cursor, int limit);

    /** Answers a published review, or replaces the answer. */
    ForOrganizer respond(UUID orgId, UUID userId, UUID reviewId, String body);

    /** Takes the answer back. */
    ForOrganizer removeResponse(UUID orgId, UUID userId, UUID reviewId);

    /** Asks staff to look at a review; reporting it again while a report is open changes nothing. */
    ForOrganizer report(UUID orgId, UUID userId, UUID reviewId, String reason, String details);

    // --- the reader -------------------------------------------------------------------------------------------

    /**
     * A signed-in person asks staff to look at a published review of a public event. It goes into the queue organizer
     * reports use. Once per person and review: asking again, even after staff closed the first report, changes
     * nothing and answers {@code ALREADY_REPORTED}.
     *
     * @param reason one of {@link #READER_REPORT_REASONS}
     * @param note up to {@link #MAX_REPORT_NOTE} characters, or {@code null}
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when there is no such public event or review
     *     on it; {@code CONSTRAINT_VIOLATION} for the person's own review; {@code VALIDATION_FAILED} for an unknown
     *     reason or a long note
     */
    ReportResult reportAsReader(
            UUID userId, String organizerSlug, String eventSlug, UUID reviewId, String reason, String note);
}
