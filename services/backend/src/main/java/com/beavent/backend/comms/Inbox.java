package com.beavent.backend.comms;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A person's in-app inbox (plan step 8.4): every message they were sent by any channel, newest first, readable in the
 * app. An item reaches a person directly or through their client record at a business. Marketing is not in the inbox,
 * and neither is a message that no longer applied (a reminder for a visit that moved).
 */
public interface Inbox {

    /**
     * Where an item leads. {@code type} is one of {@code APPOINTMENT} (a booking of the person's, {@code id}),
     * {@code WAITLIST} (a waitlist offer, {@code id}), {@code REVIEWS} (the person's reviews),
     * {@code BUSINESS_APPOINTMENT} (a booking in a business's calendar: {@code orgId} and {@code id}),
     * {@code BUSINESS_REVIEWS} ({@code orgId}), {@code BUSINESS_PAYOUTS} ({@code orgId}), {@code TICKET} (the pass of one
     * ticket, {@code id}), {@code TICKETS} (the person's tickets) or {@code TICKET_OFFER} (a ticket offered to the person,
     * {@code id} is the offer). An open list: a client treats a type it does not know as no target.
     */
    record Target(String type, UUID id, UUID orgId) {}

    /**
     * @param code the message kind, e.g. {@code APPOINTMENT_CONFIRMED}
     * @param title short heading in the person's language
     * @param body the message
     * @param receivedAt when it was sent
     * @param target where it leads, or {@code null}
     */
    record Item(UUID id, String code, String title, String body, Instant receivedAt, boolean read, Target target) {}

    /** @param nextCursor pass back for the next (older) page; {@code null} at the end */
    record Page(List<Item> items, String nextCursor, int unread) {}

    /**
     * @param language {@code am} or {@code en}; {@code null} uses the language on the person's account
     * @param unreadOnly only items not yet read
     * @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED} for a cursor that is not ours
     */
    Page list(UUID userId, String language, boolean unreadOnly, String cursor, int limit);

    int unread(UUID userId);

    /** @return whether the person has this item (reading twice is fine) */
    boolean markRead(UUID userId, UUID id);

    /** @return how many items changed */
    int markAllRead(UUID userId);

    /** Removes the item from the person's list. @return whether the person had this item */
    boolean dismiss(UUID userId, UUID id);
}
