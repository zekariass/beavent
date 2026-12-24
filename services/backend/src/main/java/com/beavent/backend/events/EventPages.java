package com.beavent.backend.events;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * What anyone may read of a published event (plan 6.1 slice 3): the event page. Nothing here needs a sign-in, and
 * nothing private leaves: the join link and its instructions of an online event are for ticket holders (6.5).
 */
public interface EventPages {

    /**
     * @param pastEvents how many of the organizer's public events have taken place (every date over, not cancelled)
     * @param rating the average of the published reviews of all the organizer's events (two decimals), only once there
     *     are enough of them to mean something ({@code beavent.events.organizer-rating-min-reviews}); else absent
     * @param ratingCount how many reviews that average is of; absent with it
     */
    record Organizer(String slug, String name, int pastEvents, Double rating, Integer ratingCount) {}

    /** The place, landmark first (docs/06 addresses). Coordinates are for the map. */
    record Place(
            String name,
            String landmark,
            String addressLine,
            String city,
            Map<String, String> area,
            Double latitude,
            Double longitude) {}

    /** What buyers are promised, without the limits only the checkout needs. */
    record PublicSettings(String refundPolicy, String refundPolicyText, Integer minAge, int maxTicketsPerOrder) {}

    /**
     * @param status {@code PUBLISHED}, {@code SALES_PAUSED}, {@code POSTPONED}, {@code CANCELLED} or {@code COMPLETED}
     * @param place absent for an online-only event
     * @param onlineProvider where an online or hybrid event is held ({@code ZOOM} …); the link is not public
     * @param rating the average of the event's published reviews (two decimals); absent when it has none (plan 8.3)
     * @param ratingCount how many published reviews there are; absent when none
     * @param postponement set when the page's date was moved (the status stays {@code PUBLISHED}); absent otherwise
     */
    record PublicEvent(
            UUID id,
            String slug,
            String status,
            Events.Kind kind,
            String format,
            String sourceLanguage,
            String currency,
            String categoryCode,
            Map<String, String> category,
            Map<String, Events.Translation> translations,
            Events.Content content,
            PublicSettings settings,
            String coverUrl,
            Map<String, String> coverVariants,
            Map<String, String> coverAltText,
            Events.ScheduleView schedule,
            Events.Pattern pattern,
            int occurrenceCount,
            java.util.List<Events.OccurrenceView> occurrences,
            Place place,
            String onlineProvider,
            Organizer organizer,
            Instant publishedAt,
            PublicClass classInfo,
            Double rating,
            Integer ratingCount,
            Postponement postponement) {}

    /**
     * A date that was moved: where it was, and until when a holder who cannot come may ask for the money back. Both
     * are about the date the page shows ({@code schedule}), which already carries the new time.
     *
     * @param from when the date was first planned
     * @param refundWindowEndsAt the end of the time to ask for the money back; absent when the organizer gave none
     */
    record Postponement(Instant from, Instant refundWindowEndsAt) {}

    /**
     * One date of a class: who teaches it and in which room.
     *
     * @param status {@code SCHEDULED}, {@code ON_SALE}, {@code POSTPONED} or {@code CANCELLED} …
     * @param substitute the instructor or room is not the usual one for this date
     * @param spotsLeft places left on this date; {@code null} when it has no limit
     */
    record ClassDate(
            UUID occurrenceId,
            Instant startsAt,
            Instant endsAt,
            String status,
            String instructorName,
            String roomName,
            boolean substitute,
            Integer spotsLeft) {}

    /** What a class page adds: the usual instructor and room, the place's name, and the dates still to come. */
    record PublicClass(
            String instructorName,
            String roomName,
            Integer capacity,
            String locationName,
            java.util.List<ClassDate> dates) {}

    /** The page of a public event of an organization, by their public addresses; empty when there is no such event. */
    Optional<PublicEvent> page(String organizerSlug, String eventSlug);
}
