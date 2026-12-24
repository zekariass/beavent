package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The ticket credential (plan step 6.5): one ticket for each person a paid, free or guest order admits, each with an
 * opaque QR text only its holder is shown, and a short serial. The contract the door (Stage 7) and the wallet screens
 * build on is {@code docs/09-ticket-credential-contract.md}.
 *
 * <p>Tickets are issued when an order of tickets is confirmed ({@code event_order.confirmed}) and voided when the
 * order is refunded line by line or cancelled; both are idempotent and announce {@code ticket.issued} and
 * {@code ticket.voided}. Reading runs on the system role and checks ownership in code, like the orders it belongs to.
 */
public interface TicketCredentials {

    /** The kind of ticket, by its name in each language. */
    record Type(UUID id, Map<String, String> name) {}

    /**
     * One admission.
     *
     * @param status {@code VALID}, or taken back: {@code REFUNDED} (its unit was refunded), {@code CANCELLED} (the order
     *     was cancelled) or {@code VOID} (the organizer took it back). Whether the person came in is Stage 7's
     *     {@code events.admissions}, not a status here.
     * @param unitIndex which of the order line's tickets this is (1 up to the quantity bought)
     * @param admissionIndex which person of a ticket that admits several (a table for 8: 1 to 8)
     * @param holderName the name on the ticket: the buyer's until attendee details are collected
     * @param qrSecret the text the QR code carries; only in an answer for one ticket or for a guest's order, never in a
     *     list of a signed-in person's tickets, and never in an announcement or a log; and never for a ticket given away
     * @param used the person came in with this ticket (an admission exists)
     * @param transferBlocked why the ticket cannot be given to someone else now ({@code NOT_VALID}, {@code USED},
     *     {@code STARTED}, {@code TRANSFERS_OFF}, {@code TYPE_NOT_TRANSFERABLE}, {@code LIMIT}), or {@code null} when it can
     * @param transfer the offer waiting for an answer, when the holder has made one
     * @param transferredAway set when the ticket was given to someone else: this person no longer holds it and has no QR
     * @param endsAt when the date ends (the pass stays until then)
     * @param doorsOpenAt when the doors open, when the organizer said
     * @param format {@code IN_PERSON}, {@code ONLINE} or {@code HYBRID} (read it as an open list: an unknown value is
     *     treated as in person)
     * @param place where the date is held, landmark first; absent for an online-only event. The join link of an online
     *     event is never here: it is asked for with {@link #online}
     * @param review where the holder stands with a review of the event (plan 8.3 for events); absent for a guest's order,
     *     a box-office ticket and a ticket given away
     */
    record Ticket(
            UUID id,
            String serial,
            String status,
            UUID orderId,
            String orderNumber,
            int unitIndex,
            int admissionIndex,
            Type ticketType,
            Checkout.EventRef event,
            String holderName,
            Instant issuedAt,
            Instant voidedAt,
            String qrSecret,
            boolean used,
            String transferBlocked,
            PendingTransfer transfer,
            Moved transferredAway,
            Instant endsAt,
            Instant doorsOpenAt,
            String format,
            EventPages.Place place,
            ReviewPrompt review,
            String calendarPath) {}

    /**
     * Whether the holder can review the event, so the app can offer it.
     *
     * @param state {@code ELIGIBLE} (admitted, the date ended: write it now), {@code DONE} (already reviewed),
     *     {@code NOT_YET} (a good ticket for a date that has not ended) or {@code NOT_ELIGIBLE} (never admitted, the
     *     ticket was taken back, or the time to review passed). Read it as an open list.
     */
    record ReviewPrompt(String state) {}

    /**
     * How a holder joins an online or hybrid event. Only the holder of a good ticket gets the link, and not before the
     * organizer's reveal time; it is in no list and no log.
     *
     * @param provider {@code ZOOM}, {@code GOOGLE_MEET} … (open list)
     * @param available the link is revealed now; when {@code false} {@code url} is absent
     * @param url the join link
     * @param instructions what the organizer wrote for people joining
     * @param revealAt when the link will show, if it is not yet
     */
    record OnlineAccess(String provider, boolean available, String url, String instructions, Instant revealAt) {}

    /** An offer of a ticket that nobody has answered yet; {@code to} is the address with its middle hidden. */
    record PendingTransfer(UUID id, String to, Instant expiresAt) {}

    /** A ticket the person gave away, and when; {@code toName} is the recipient's given name. */
    record Moved(Instant at, String toName) {}

    /**
     * What anyone can learn from a serial: whether it names a ticket that is good now (issued, not taken back, for a date
     * that was not cancelled). An unknown serial and a ticket that is not good answer the same way, and nothing about the
     * ticket, its holder or its event is given.
     */
    record Check(boolean valid) {}

    /**
     * The signed-in person's tickets (those they hold), soonest event first, without secrets.
     *
     * @param orderId only the tickets of this order, when given
     * @param validOnly only tickets that are good
     */
    List<Ticket> mine(UUID userId, UUID orderId, boolean validOnly);

    /**
     * How the holder of a good ticket joins its online or hybrid event.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for a ticket the person does not hold, one that
     *     was taken back or given away, a date that is over or cancelled, and an event with no online part
     */
    OnlineAccess online(UUID userId, UUID ticketId);

    /**
     * One of the person's tickets, with its QR text.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for a ticket the person never held (one they
     *     gave away is answered without its QR text)
     */
    Ticket mineOne(UUID userId, UUID ticketId);

    /**
     * The tickets of a guest's order, with their QR texts; the key given when the order was placed opens them (until
     * the order is claimed by an account).
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when the key does not open the order
     */
    List<Ticket> ofGuestOrder(UUID orderId, String accessKey);

    /**
     * The tickets of an order sold at the door (plan 7.5), for the person who sold it, with the QR texts when asked: the
     * sale shows them once, to print or to show the buyer, and a retry of the same sale shows them again. The caller
     * checked the person may sell there.
     */
    List<Ticket> ofBoxOfficeOrder(UUID orgId, UUID orderId, boolean withSecret);

    /** Whether the serial names a good ticket (see {@link Check}). Any spelling of the serial is accepted. */
    Check check(String serial);
}
