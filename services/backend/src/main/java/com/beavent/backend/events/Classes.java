package com.beavent.backend.events;

import com.beavent.backend.scheduling.ClassLedger;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Classes: an event of kind {@code CLASS_SERIES} (plan step 6.7), a recurring class held at the organization's own
 * place by an instructor in a room. Every date holds the instructor and the room in the same reservation ledger the
 * appointment engine reads, so a class and an appointment can never take the same person or room. The caller has
 * checked {@code events.manage}. Dates come from the event's pattern ({@link Events#savePattern}); tickets, a
 * capacity per date, postponing and cancelling a date are the events' own ({@link Tickets}, {@link Lifecycle}).
 */
public interface Classes {

    /**
     * Where, by whom and in which room a class is held, and how many people a date holds.
     *
     * @param locationId the organization's own place
     * @param instructorStaffId a team member of that place
     * @param roomResourceId a room of that place; every date holds it whole
     * @param capacity the most people one date holds; at most the room's, and the room's when {@code null}
     */
    record Setup(UUID locationId, UUID instructorStaffId, UUID roomResourceId, Integer capacity) {}

    record Person(UUID id, String name) {}

    record Room(UUID id, String name, Integer capacity) {}

    /**
     * One date of a class.
     *
     * @param status the date's status ({@code SCHEDULED}, {@code ON_SALE}, {@code POSTPONED}, {@code CANCELLED} …)
     * @param substitute the instructor or the room is not the series' default for this date
     * @param spotsLeft places not taken, held or being bought; {@code null} when the date has no limit
     */
    record DateView(
            UUID occurrenceId,
            Instant startsAt,
            Instant endsAt,
            String status,
            Person instructor,
            Room room,
            boolean substitute,
            Integer spotsLeft) {}

    /** The class as its organizer sees it; the setup parts are {@code null} until it is set. */
    record View(
            UUID eventId,
            UUID locationId,
            String locationName,
            String landmark,
            Person instructor,
            Room room,
            Integer capacity,
            List<DateView> dates) {}

    /** What one date changes: its own instructor and/or room. Whatever is {@code null} stays. */
    record Change(UUID instructorStaffId, UUID roomResourceId) {}

    /** What would clash with a setup, without saving it. */
    record Check(boolean ok, List<ClassLedger.Clash> clashes) {}

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} (not a class) */
    View get(UUID orgId, UUID eventId, Instant now);

    /**
     * Sets where, by whom and in which room the class is held, and holds them on every date. Only while the event is a
     * draft with its dates set.
     *
     * @throws com.beavent.backend.platform.ApiException {@code SLOT_TAKEN} naming what clashes (an appointment, time
     *     off, a block, another class), {@code REFERENCE_NOT_FOUND}, {@code CONSTRAINT_VIOLATION} (the room is too
     *     small), {@code CONFLICT}
     */
    View save(UUID orgId, UUID userId, UUID eventId, Setup setup, Instant now);

    /** Looks for clashes of a setup against the event's dates, saving nothing. */
    Check check(UUID orgId, UUID eventId, Setup setup, Instant now);

    /**
     * Gives one date its own instructor (a substitute) and/or room; allowed until the date is over. Putting the
     * series' default back clears the mark.
     *
     * @throws com.beavent.backend.platform.ApiException {@code SLOT_TAKEN}, {@code NOT_FOUND}, {@code CONFLICT}
     */
    View changeDate(UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, Change change, Instant now);
}
