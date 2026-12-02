package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Giving a ticket to someone else (plan 6.5): the holder offers one ticket to a phone number or an email address; the
 * recipient accepts with an account (the one the offer names, or any signed-in person who holds the link with its code);
 * on acceptance the ticket gets <b>a new QR text</b> (the old one stops working in the same transaction, the sender never
 * learns the new one), the holder changes and {@code ticket.transferred} is announced, which puts the change into the door
 * manifest. The contract is {@code docs/09-ticket-credential-contract.md}.
 *
 * <p>An offer is refused for a ticket that was used, taken back, or whose date started, for an event or a ticket type that
 * does not allow transfers, and after the limit of transfers of one ticket. It runs out (default 72 hours, never later than
 * the start of the date), can be cancelled by the sender and declined by the recipient. Everything is idempotent: the same
 * offer twice is one offer, accepting twice is one transfer.
 */
public interface TicketTransfers {

    /** Whom an offer is for: exactly one of a phone number (E.164) and an email address. */
    record Recipient(String phone, String email) {}

    /**
     * An offer, as the sender or the recipient sees it.
     *
     * @param status {@code PENDING}, {@code ACCEPTED}, {@code DECLINED}, {@code CANCELLED} or {@code EXPIRED} (an offer
     *     past its time reads {@code EXPIRED} before the sweep has marked it)
     * @param role {@code SENDER} or {@code RECIPIENT}: who is looking
     * @param to the recipient's phone or email with the middle hidden
     * @param toName the recipient's given name once they accepted
     */
    record Transfer(
            UUID id,
            UUID ticketId,
            String status,
            String role,
            String to,
            String fromName,
            String toName,
            Instant expiresAt,
            Instant createdAt,
            Instant completedAt,
            TicketCredentials.Type ticketType,
            Checkout.EventRef event) {}

    /** An offer made now ({@code created}) or the one already waiting for the same person. */
    record Sent(Transfer transfer, boolean created) {}

    /**
     * Offers the ticket of a signed-in holder.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for a ticket the person does not hold,
     *     {@code VALIDATION_FAILED} for a bad address, {@code CONSTRAINT_VIOLATION} when the ticket cannot be given away
     *     (used, taken back, started, transfers off, limit, the person themselves), {@code CONFLICT} when an offer to
     *     someone else is waiting, {@code RATE_LIMITED}
     */
    Sent offer(UUID userId, UUID ticketId, Recipient to, String language);

    /** Offers the ticket of a guest's order; the order's key is the proof. Same refusals; {@code NOT_FOUND} for a wrong key. */
    Sent offerAsGuest(UUID orderId, String accessKey, UUID ticketId, Recipient to, String language);

    /** The sender takes the offer back. Cancelling twice is fine. {@code CONFLICT} once it was accepted. */
    Transfer cancel(UUID userId, UUID transferId);

    /** The guest sender takes the offer back. */
    Transfer cancelAsGuest(UUID orderId, String accessKey, UUID transferId);

    /** Offers waiting for the person: addressed to their account, or to a phone or email they have verified. */
    List<Transfer> incoming(UUID userId);

    /**
     * One offer, for its sender, for the account it names, or for anyone who knows its code.
     *
     * @param code the code of the link; may be {@code null} for the sender and the named recipient
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for anyone else
     */
    Transfer view(UUID userId, UUID transferId, String code);

    /**
     * Accepts: the ticket is the person's, with a new QR text; the answer is the ticket with it. Accepting again as the
     * same person answers the same ticket (the QR text is not changed again).
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} for an offer that was
     *     cancelled, declined, expired or accepted by someone else, or whose ticket can no longer be given
     */
    TicketCredentials.Ticket accept(UUID userId, UUID transferId, String code);

    /** The recipient turns the offer down; the ticket stays with the sender. */
    Transfer decline(UUID userId, UUID transferId, String code);
}
