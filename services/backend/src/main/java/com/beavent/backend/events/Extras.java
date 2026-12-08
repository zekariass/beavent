package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Merchandise add-ons for pickup at the event (plan 6.4): a T-shirt, a drinks voucher. The organizer sets a name and
 * description in each language, a price, an optional stock for each date, the most one order may take and a note on
 * where to pick them up. A buyer adds them to an order of tickets; they are collected at the event, so there is no
 * shipping and there are no variants. The caller has checked {@code events.manage}.
 */
public interface Extras {

    /**
     * @param priceMinor what one costs, in the event's currency (tax is taken by the extra's tax category, goods)
     * @param quantity how many are for sale on each date; {@code null} = no limit of its own
     * @param maxPerOrder the most one order may take (1 to 100); 10 when absent
     * @param status {@code ACTIVE}, {@code PAUSED} or {@code ARCHIVED}
     */
    record Input(
            Map<String, String> name,
            Map<String, String> description,
            Map<String, String> pickupNote,
            long priceMinor,
            Integer quantity,
            Integer maxPerOrder,
            String status) {}

    /** What has been taken from an extra, over every date of the event. */
    record Stock(int sold, int reserved) {}

    record View(
            UUID id,
            Map<String, String> name,
            Map<String, String> description,
            Map<String, String> pickupNote,
            long priceMinor,
            String currency,
            Integer quantity,
            int maxPerOrder,
            String status,
            Stock stock,
            Instant createdAt) {}

    /**
     * What a buyer sees of an extra on one date.
     *
     * @param state {@code ON_SALE} or {@code SOLD_OUT}
     * @param left how many can still be bought on this date; {@code null} = no limit
     */
    record Offer(
            UUID id,
            Map<String, String> name,
            Map<String, String> description,
            Map<String, String> pickupNote,
            long priceMinor,
            String currency,
            int maxPerOrder,
            String state,
            Integer left) {}

    record Offers(UUID occurrenceId, List<Offer> items) {}

    List<View> list(UUID orgId, UUID eventId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED}, {@code NOT_FOUND}, {@code CONFLICT} */
    View create(UUID orgId, UUID userId, UUID eventId, Input input);

    View update(UUID orgId, UUID userId, UUID eventId, UUID extraId, Input input);

    /** Deletes an extra nobody bought or reserved; any other is archived (orders keep their lines). */
    void delete(UUID orgId, UUID userId, UUID eventId, UUID extraId);

    /** The extras a buyer can add on a date of a public event (the next date when absent); empty when none. */
    Optional<Offers> offers(String organizerSlug, String eventSlug, UUID occurrenceId, Instant now);
}
