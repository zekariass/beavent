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

    record Organizer(String slug, String name) {}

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
            Events.ScheduleView schedule,
            Events.Pattern pattern,
            int occurrenceCount,
            java.util.List<Events.OccurrenceView> occurrences,
            Place place,
            String onlineProvider,
            Organizer organizer,
            Instant publishedAt) {}

    /** The page of a public event of an organization, by their public addresses; empty when there is no such event. */
    Optional<PublicEvent> page(String organizerSlug, String eventSlug);
}
