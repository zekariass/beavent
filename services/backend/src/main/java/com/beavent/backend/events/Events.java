package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Authoring of events for one organization (plan step 6.1). The caller has checked {@code events.manage} (changes) or
 * {@code events.publish} (sending for review and publishing).
 */
public interface Events {

    enum Kind {
        /** One date and time. */
        SINGLE,
        /** One run over several days (a festival). */
        MULTI_DAY,
        /** A pattern of dates: every Tuesday and Thursday, the first of the month. */
        RECURRING,
        /** Visitors book a slot of a day's opening hours (a museum, a tour). */
        TIMED_ENTRY,
        /**
         * A recurring class at the organization's own place, with an instructor and a room held in the booking ledger
         * (6.7): dated with a pattern like {@code RECURRING}, set up with {@link Classes}.
         */
        CLASS_SERIES
    }

    /**
     * @param title in the source language
     * @param category an event category code ({@code MUSIC}) or its id
     * @param sourceLanguage the language the organizer writes in ({@code am} or {@code en})
     */
    record NewEvent(String title, String category, Kind kind, String sourceLanguage) {}

    /** Title, summary and description in one language ({@code description}: paragraphs separated by a blank line). */
    record Translation(String title, String summary, String description, boolean machineTranslated) {}

    /** Agenda, line-up, FAQs, highlights and links shown on the event page. Every text is per language. */
    record Content(
            List<AgendaItem> agenda,
            List<Person> lineup,
            List<Faq> faqs,
            List<Map<String, String>> highlights,
            List<Link> links,
            List<Cohost> cohosts) {}

    /** Someone the organizer hosts the event with: a name as free text and an optional web link (plan 6.1). */
    record Cohost(String name, String url) {}

    record AgendaItem(String time, Map<String, String> title, Map<String, String> description) {}

    record Person(String name, Map<String, String> role, Map<String, String> bio) {}

    record Faq(Map<String, String> question, Map<String, String> answer) {}

    record Link(String label, String url) {}

    /**
     * When the event is. For {@code SINGLE} and {@code MULTI_DAY} there is one run.
     *
     * @param timezone the zone of the place ({@code Africa/Addis_Ababa})
     * @param doorsOpenAt when people may come in, if before {@code startsAt}
     */
    record Schedule(Instant startsAt, Instant endsAt, String timezone, Instant doorsOpenAt) {}

    /**
     * How a recurring or timed-entry event repeats; ends by {@code until} or {@code count}. Every date becomes an
     * occurrence (timed entry: one for every slot of every date).
     *
     * @param frequency {@code DAILY}, {@code WEEKLY} or {@code MONTHLY} (the day of the month of {@code startsOn})
     * @param interval every this many days, weeks or months (1 to 12)
     * @param weekdays {@code MO} … {@code SU} for {@code WEEKLY}; the weekday of {@code startsOn} when empty
     * @param until the last date (inclusive); or give {@code count}
     * @param count how many dates (before the skipped ones are taken away); or give {@code until}
     * @param skip dates that do not happen
     * @param startTime when it starts (timed entry: when the day opens), local time in {@code timezone}
     * @param durationMinutes recurring: how long each lasts
     * @param closesAt timed entry: when the day closes
     * @param slotMinutes timed entry: the length of a slot
     * @param doorsBeforeMinutes recurring: doors open this long before the start
     */
    record Pattern(
            String frequency,
            Integer interval,
            List<String> weekdays,
            java.time.LocalDate startsOn,
            java.time.LocalDate until,
            Integer count,
            List<java.time.LocalDate> skip,
            String timezone,
            java.time.LocalTime startTime,
            Integer durationMinutes,
            java.time.LocalTime closesAt,
            Integer slotMinutes,
            Integer doorsBeforeMinutes) {}

    /** One date of the event (a slot, for timed entry). */
    record OccurrenceView(UUID id, Instant startsAt, Instant endsAt, String slotLabel) {}

    /** Where it is: a place (own location or a shared venue), online, or both (hybrid). */
    record Venue(UUID locationId, UUID placeId, Online online) {}

    /**
     * @param provider {@code ZOOM, GOOGLE_MEET, YOUTUBE_LIVE, FACEBOOK_LIVE, TELEGRAM, CUSTOM}
     * @param url the join link; kept sealed and shown only to ticket holders
     * @param revealAt when ticket holders can see the link; {@code null} = as soon as they have a ticket
     */
    record Online(String provider, String url, String instructions, Instant revealAt) {}

    /** What a buyer is promised: the refund rule and the limits of an order. */
    record Settings(
            String refundPolicy,
            String refundPolicyText,
            Integer minAge,
            int maxTicketsPerOrder,
            boolean waitlist,
            boolean transfers,
            boolean askMarketingConsent) {}

    /** One step of what must be done before an event can be sent for review or published. */
    record Check(String code, boolean met, boolean required) {}

    record VenueView(
            String type,
            UUID locationId,
            UUID placeId,
            String placeName,
            String landmark,
            String onlineProvider,
            boolean onlineLinkSet,
            Instant onlineRevealAt,
            String onlineInstructions) {}

    record ScheduleView(UUID occurrenceId, Instant startsAt, Instant endsAt, String timezone, Instant doorsOpenAt) {}

    /** The whole event as its organizer sees it. */
    record Detail(
            UUID id,
            String slug,
            String status,
            Kind kind,
            String format,
            String sourceLanguage,
            String currency,
            UUID categoryId,
            String categoryCode,
            Map<String, Translation> translations,
            Content content,
            Settings settings,
            UUID coverFileId,
            String coverUrl,
            Map<String, String> coverAltText,
            ScheduleView schedule,
            Pattern pattern,
            int occurrenceCount,
            List<OccurrenceView> occurrences,
            VenueView venue,
            Instant publishAt,
            Instant publishedAt,
            Instant submittedAt,
            String reviewNote,
            List<Check> readiness,
            Instant createdAt) {}

    /** A line of the organizer's list of events. */
    record Row(
            UUID id,
            String slug,
            String title,
            String status,
            Kind kind,
            String format,
            Instant nextStartsAt,
            String timezone,
            String coverUrl,
            Instant createdAt) {}

    record Page(List<Row> items, String nextCursor) {}

    enum Tab {
        UPCOMING,
        DRAFTS,
        PAST
    }

    enum Decision {
        APPROVE,
        REJECT
    }

    /** An event waiting for (or past) staff review. */
    record Review(
            UUID id,
            UUID orgId,
            String organizer,
            String title,
            String status,
            Kind kind,
            Instant startsAt,
            String timezone,
            String categoryCode,
            Instant submittedAt,
            String reviewNote) {}

    /** A venue shared by all organizers (a hall, a hotel's conference room) that an event can be held at. */
    record SharedVenue(UUID id, String name, String landmark, String city) {}

    // --- the organizer ----------------------------------------------------------------------------------------

    /** Shared venues whose name, landmark or city contains {@code query} (all when blank), by name. */
    List<SharedVenue> sharedVenues(String query, int limit);

    Page list(UUID orgId, Tab tab, String cursor, int limit);

    Optional<Detail> get(UUID orgId, UUID eventId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED}, {@code REFERENCE_NOT_FOUND}, {@code CONSTRAINT_VIOLATION} (no business registration yet) */
    Detail create(UUID orgId, UUID userId, NewEvent event);

    Detail saveTranslation(UUID orgId, UUID userId, UUID eventId, String language, Translation translation);

    Detail saveContent(UUID orgId, UUID userId, UUID eventId, Content content);

    Detail saveSettings(UUID orgId, UUID userId, UUID eventId, Settings settings);

    /**
     * Sets or takes away the cover (an uploaded image of the organization) with its optional alternative text per
     * language; taking the cover away drops the text too.
     */
    Detail saveCover(UUID orgId, UUID userId, UUID eventId, UUID fileId, Map<String, String> altText);

    /** Changes when the event is; only while it is a draft. */
    Detail saveSchedule(UUID orgId, UUID userId, UUID eventId, Schedule schedule, Instant now);

    /**
     * Sets the pattern of a {@code RECURRING}, {@code TIMED_ENTRY} or {@code CLASS_SERIES} event and makes every date of it; replaces the
     * dates made before. Only while it is a draft; the place and online link already set carry over.
     */
    Detail savePattern(UUID orgId, UUID userId, UUID eventId, Pattern pattern, Instant now);

    /** Changes where the event is; only while it is a draft. */
    Detail saveVenue(UUID orgId, UUID userId, UUID eventId, Venue venue);

    /**
     * Sends the event to be published: a new organizer's first event goes to staff review; any other is published
     * now, or at {@code publishAt}. {@code CONSTRAINT_VIOLATION} when something required is missing.
     */
    Detail submit(UUID orgId, UUID userId, UUID eventId, Instant publishAt, Instant now);

    /** Takes an event back from review to draft. */
    Detail withdraw(UUID orgId, UUID userId, UUID eventId);

    /** Deletes a draft. */
    void delete(UUID orgId, UUID userId, UUID eventId);

    // --- staff ------------------------------------------------------------------------------------------------

    /** The market of the organizer of an event, or {@code null} when there is no such event. */
    UUID marketOf(UUID eventId);

    /** The organization an event belongs to, or {@code null}. */
    UUID organizationOf(UUID eventId);

    /** These events as staff see them, in the order given. */
    List<Review> forReview(List<UUID> eventIds);

    /** Approves (the event goes live, or waits for its publish time) or sends back with a reason. */
    Review decide(UUID eventId, UUID staffUserId, Decision decision, String reason, Instant now);

    /** Publishes events whose time has come; returns how many. */
    int publishDue(Instant now);
}
