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
     * {@code BUSINESS_REVIEWS} ({@code orgId}), {@code BUSINESS_PAYOUTS} ({@code orgId}), {@code TICKET} (a ticket's
     * pass, {@code id}), {@code EVENT_ORDER} (an order of tickets, {@code id}) or {@code TICKET_OFFER} (a ticket
     * offered to the person, {@code id} is the transfer), {@code EVENT_WAITLIST} (the person's place on an event's
     * waitlist and its offer, {@code id} is the entry) or {@code EVENT} (an event's page: {@code id}, with
     * {@code organizerSlug} and {@code eventSlug}); and the event-service types of the contract.
     *
     * @param on the local date of the booking, for {@code BUSINESS_APPOINTMENT} (the calendar is asked by date); {@code null}
     *     for the rest
     */
    record Target(String type, UUID id, UUID orgId, String on, String organizerSlug, String eventSlug) {
        public Target(String type, UUID id, UUID orgId) {
            this(type, id, orgId, null, null, null);
        }

        public Target(String type, UUID id, UUID orgId, String on) {
            this(type, id, orgId, on, null, null);
        }
    }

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
