package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket types, prices and capacity of an event (plan step 6.3). The caller has checked {@code events.manage}. Selling
 * (the order and the reservation) is 6.4; this is what is for sale, at what price, and how many.
 */
public interface Tickets {

    /** An early-bird or tiered price; the first phase that applies now gives the price (else the base price). */
    record PhaseInput(
            Map<String, String> name, long priceMinor, Instant startsAt, Instant endsAt, Integer quantityLimit) {}

    /**
     * @param pricing {@code PAID}, {@code FREE}, {@code DONATION} or {@code PAY_WHAT_YOU_WANT}
     * @param priceMinor {@code PAID}: the price; donation and pay-what-you-want: the suggested amount; free: 0
     * @param minPriceMinor donation and pay-what-you-want: the least a buyer may give (required)
     * @param visibility {@code VISIBLE}, {@code HIDDEN} (not listed) or {@code HIDDEN_WHEN_UNAVAILABLE}
     * @param quantity how many are for sale on each date; {@code null} = no limit of its own
     * @param releaseAfterTicketTypeId goes on sale when that type sells out or its sales end (sequential release)
     * @param feeHandling {@code PASS_TO_BUYER} or {@code ABSORB}
     * @param admissionsPerUnit a table for 8 sells one unit and admits 8
     * @param status {@code ACTIVE}, {@code PAUSED} or {@code ARCHIVED}
     * @param validity {@code SINGLE_OCCURRENCE} (a ticket for one date, the default) or {@code ALL_OCCURRENCES} (a series
     *     pass of a class: one purchase for every date still to come, plan 6.7)
     */
    record TicketTypeInput(
            Map<String, String> name,
            Map<String, String> description,
            String pricing,
            long priceMinor,
            Long minPriceMinor,
            String visibility,
            Integer quantity,
            Integer minPerOrder,
            Integer maxPerOrder,
            Instant salesStartAt,
            Instant salesEndAt,
            UUID releaseAfterTicketTypeId,
            Boolean transferable,
            Boolean requiresAttendeeDetails,
            String feeHandling,
            Integer admissionsPerUnit,
            String status,
            List<PhaseInput> phases,
            String validity) {}

    record PhaseView(
            UUID id,
            Map<String, String> name,
            long priceMinor,
            Instant startsAt,
            Instant endsAt,
            Integer quantityLimit) {}

    /** What has been taken from a ticket type, over every date of the event. */
    record Stock(int sold, int reserved, int held) {}

    record TicketTypeView(
            UUID id,
            Map<String, String> name,
            Map<String, String> description,
            String pricing,
            long priceMinor,
            Long minPriceMinor,
            String currency,
            String visibility,
            Integer quantity,
            int minPerOrder,
            int maxPerOrder,
            Instant salesStartAt,
            Instant salesEndAt,
            UUID releaseAfterTicketTypeId,
            boolean transferable,
            boolean requiresAttendeeDetails,
            String feeHandling,
            int admissionsPerUnit,
            String status,
            List<PhaseView> phases,
            Stock stock,
            String validity) {}

    /** A pool of capacity several ticket types share: all VIP types together have 200. */
    record Pool(String name, int quantity, List<UUID> ticketTypeIds) {}

    /**
     * @param total the most people one date holds (the place's limit); {@code null} = none
     */
    record Capacity(Integer total, List<Pool> pools) {}

    /** @param ticketTypeId which type's stock it comes out of; {@code null} = the date's total */
    record HoldInput(UUID occurrenceId, UUID ticketTypeId, String name, int quantity) {}

    record HoldView(
            UUID id,
            UUID occurrenceId,
            UUID ticketTypeId,
            String name,
            int quantity,
            String status,
            Instant createdAt) {}

    /**
     * What a buyer sees of a ticket type on one date.
     *
     * @param priceMinor the price now (the phase that applies, else the base price)
     * @param phaseName the name of that phase, if one applies
     * @param state {@code ON_SALE}, {@code NOT_YET} (see {@code salesStartAt}), {@code ENDED}, {@code SOLD_OUT} or
     *     {@code PAUSED}
     * @param left how many can still be bought on this date; {@code null} = no limit (for a series pass: on the date
     *     with the fewest left of those it covers)
     * @param validity {@code SINGLE_OCCURRENCE} or {@code ALL_OCCURRENCES} (a series pass: {@code priceMinor} is for
     *     every date it covers)
     * @param datesCovered a series pass: the dates it admits to if bought now; {@code null} for a ticket of one date
     */
    record TicketOption(
            UUID id,
            Map<String, String> name,
            Map<String, String> description,
            String pricing,
            long priceMinor,
            Long minPriceMinor,
            String currency,
            Map<String, String> phaseName,
            String state,
            Instant salesStartAt,
            Integer left,
            int minPerOrder,
            int maxPerOrder,
            int admissionsPerUnit,
            boolean transferable,
            String feeHandling,
            boolean requiresAttendeeDetails,
            boolean unlocked,
            String validity,
            Integer datesCovered) {}

    /**
     * @param accessCodeStatus when the buyer typed an access code: {@code APPLIED}, or {@code NOT_VALID} (it says no more:
     *     not whether the code exists, ran out or is not yet valid, so a guess learns nothing about hidden tickets)
     * @param salesPaused online sales for paid tickets are paused: the organizer's cap on what may be sold before their
     *     first event is over has been reached (plan 6.4). Free tickets can still be taken.
     * @param waitlist the organizer keeps a waitlist: a person can join it for a sold-out ticket type. What people on it
     *     wait for is not on sale to others ({@code left} counts only what is beyond them).
     */
    record TicketOptions(
            UUID occurrenceId,
            Instant startsAt,
            List<TicketOption> items,
            String accessCodeStatus,
            boolean salesPaused,
            boolean waitlist) {}

    // --- the organizer ----------------------------------------------------------------------------------------

    List<TicketTypeView> types(UUID orgId, UUID eventId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED}, {@code NOT_FOUND}, {@code CONFLICT} */
    TicketTypeView create(UUID orgId, UUID userId, UUID eventId, TicketTypeInput input, Instant now);

    TicketTypeView update(UUID orgId, UUID userId, UUID eventId, UUID typeId, TicketTypeInput input, Instant now);

    /** Deletes a type nothing was ever taken from; any other is archived instead ({@code CONFLICT}). */
    void delete(UUID orgId, UUID userId, UUID eventId, UUID typeId, Instant now);

    Capacity capacity(UUID orgId, UUID eventId);

    Capacity saveCapacity(UUID orgId, UUID userId, UUID eventId, Capacity capacity, Instant now);

    List<HoldView> holds(UUID orgId, UUID eventId);

    /** Takes tickets out of sale for sponsors, guests or press. Only once the event is on sale or on its way. */
    HoldView hold(UUID orgId, UUID userId, UUID eventId, HoldInput hold);

    /** Puts what a hold kept back on sale again. */
    void release(UUID orgId, UUID userId, UUID eventId, UUID holdId);

    // --- the public -------------------------------------------------------------------------------------------

    /** The ticket types a buyer can see on a date of a public event; the next date when {@code occurrenceId} is absent. */
    Optional<TicketOptions> options(String organizerSlug, String eventSlug, UUID occurrenceId, Instant now);

    /**
     * As {@link #options(String, String, UUID, Instant)}, and with an access code the hidden ticket types it unlocks
     * are listed too (marked {@code unlocked}). A code that is not valid changes nothing but the answer's
     * {@code accessCodeStatus}.
     */
    Optional<TicketOptions> options(
            String organizerSlug, String eventSlug, UUID occurrenceId, Instant now, String accessCode);
}
