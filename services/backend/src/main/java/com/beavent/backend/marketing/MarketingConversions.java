package com.beavent.backend.marketing;

import java.util.UUID;

/**
 * Credits bookings and ticket orders to the campaign or automation message that brought them (plan step 8.5).
 *
 * <p>The model, by person and time (no cookie): a booking or an order made by a client within the attribution window
 * ({@code beavent.marketing.attribution-window-days}, default 7) after the client last clicked the counted link of a
 * message from the same business is credited to that message's campaign or automation; when there are several, the
 * latest click wins. The same booking is also credited on a second basis, "received" (the latest message that was
 * sent to the person in the window, clicked or not), reported apart. Written once per booking and basis from the
 * announcements {@code appointment.booked}, {@code appointment.accepted} and {@code ticket.issued}; a repeated
 * announcement adds nothing, and another business's messages are never considered. The credited amount is kept as it
 * was (gross); refunds are not written into it but computed when a report is read, from what the credited order has
 * had refunded, so reports show revenue net of refunds with the gross and the refunded amount beside it. A refunded
 * order is still a conversion (the count does not change).
 */
public interface MarketingConversions {

    /** Days after a click (or a message) in which a booking or an order is credited to it. */
    int windowDays();

    /**
     * Credits a confirmed booking. Returns how many credits were written (0 to 2: by click, by receipt); 0 when the
     * booking is not confirmed, was already credited, or no message of the business reached the person in the window.
     */
    int attributeAppointment(UUID appointmentId);

    /** Credits an order of tickets (the same rules). */
    int attributeOrder(UUID orderId);
}
