package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The questions an organizer asks buyers at checkout (plan 6.4): free text or a choice, required or not, once for the
 * order or once for each ticket. The caller has checked {@code events.manage}. What buyers answered is kept with their
 * orders (see {@link Checkout.Request#answers}) and read through {@link Attendees}.
 */
public interface Questions {

    /** One answer a person may choose from. */
    record Choice(String key, Map<String, String> label) {}

    /**
     * @param scope {@code ORDER} (asked once) or {@code ATTENDEE} (asked for each ticket of a type that needs attendee
     *     details)
     * @param kind {@code TEXT} or {@code CHOICE}
     * @param choices two to twenty for a choice; none for a text. A choice's {@code key} is made from its position
     *     when absent
     */
    record Input(Map<String, String> label, String scope, String kind, Boolean required, List<Choice> choices) {}

    /** @param status {@code ACTIVE} or {@code ARCHIVED} (a question that was answered is archived, not deleted) */
    record View(
            UUID id,
            Map<String, String> label,
            String scope,
            String kind,
            boolean required,
            List<Choice> choices,
            String status,
            int answers,
            int sortOrder,
            Instant createdAt) {}

    /** What a buyer is asked; only the active questions. */
    record Asked(
            UUID id, Map<String, String> label, String scope, String kind, boolean required, List<Choice> choices) {}

    List<View> list(UUID orgId, UUID eventId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED}, {@code NOT_FOUND}, {@code CONFLICT} */
    View create(UUID orgId, UUID userId, UUID eventId, Input input);

    View update(UUID orgId, UUID userId, UUID eventId, UUID questionId, Input input);

    /** Deletes a question nobody answered; any other is archived (it stays in the answers already given). */
    void delete(UUID orgId, UUID userId, UUID eventId, UUID questionId);

    /** What the buyer of a public event is asked. Empty when the event is not public. */
    List<Asked> forBuyer(String organizerSlug, String eventSlug);
}
