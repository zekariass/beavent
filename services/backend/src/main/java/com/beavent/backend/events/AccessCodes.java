package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Access codes (plan 6.4): a ticket type with visibility {@code HIDDEN} is not listed; an organizer makes a code that
 * unlocks one or more of them, with an optional limit on the orders that may use it and an optional validity window.
 * The caller has checked {@code events.manage}. The buyer's side (typing the code on the event page) is {@link
 * Tickets#options} and {@link Checkout}.
 */
public interface AccessCodes {

    /**
     * @param code 3 to 32 letters, digits, {@code -} or {@code _}; unique within the event whatever its case
     * @param label the organizer's own note ("VIP guests of the sponsor")
     * @param maxUses how many orders may use it; {@code null} = no limit
     * @param status {@code ACTIVE} or {@code DISABLED}
     * @param ticketTypeIds the hidden ticket types of the event it unlocks (at least one)
     */
    record Input(
            String code,
            String label,
            Integer maxUses,
            Instant validFrom,
            Instant validUntil,
            String status,
            List<UUID> ticketTypeIds) {}

    /** @param uses orders that used it and still stand (waiting for payment or confirmed) */
    record View(
            UUID id,
            String code,
            String label,
            Integer maxUses,
            int uses,
            Instant validFrom,
            Instant validUntil,
            String status,
            List<UUID> ticketTypeIds,
            Instant createdAt) {}

    List<View> list(UUID orgId, UUID eventId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED}, {@code NOT_FOUND}, {@code CONFLICT} */
    View create(UUID orgId, UUID userId, UUID eventId, Input input);

    View update(UUID orgId, UUID userId, UUID eventId, UUID codeId, Input input);

    /** Deletes a code no order used; any other is disabled (the orders that used it keep their record). */
    void delete(UUID orgId, UUID userId, UUID eventId, UUID codeId);
}
