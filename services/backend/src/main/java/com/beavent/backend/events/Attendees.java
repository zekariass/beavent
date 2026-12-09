package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Who is coming to an event, and how it is selling (plan step 6.6). The caller has checked the right ({@code
 * events.attendees} for the list and the export, {@code reports.view} or {@code events.manage} for the numbers); {@code
 * onlyOccurrences} narrows the list to the dates a person is assigned to. Contact details are given only when the caller
 * may see customers' phone numbers and emails.
 */
public interface Attendees {

    /**
     * One ticket, one person through the door.
     *
     * @param status {@code VALID}, {@code REFUNDED}, {@code CANCELLED} (the date or order was cancelled) or {@code VOID}
     *     (the organizer took it back)
     * @param checkIn {@code NOT_ARRIVED}, {@code INSIDE} or {@code LEFT}
     * @param phone the holder's phone number, only when the caller may see contact details (so is {@code email})
     * @param answers what the buyer answered to the organizer's questions: the ones for the whole order, and the ones for
     *     this ticket
     * @param extras the add-ons the order bought, to hand over at the event; listed with the first ticket of the order
     * @param firstAdmittedGate the gate the first entry was scanned at; absent when never admitted or not known
     * @param firstAdmittedBy the staff member who scanned the first entry, as the door team shows a name; absent when
     *     never admitted or not known
     */
    record Attendee(
            UUID ticketId,
            String serial,
            String holderName,
            String phone,
            String email,
            UUID orderId,
            String orderNumber,
            UUID ticketTypeId,
            Map<String, String> ticketType,
            UUID occurrenceId,
            Instant startsAt,
            String timezone,
            String slotLabel,
            String status,
            String voidReason,
            String checkIn,
            int entryCount,
            Instant firstAdmittedAt,
            Instant issuedAt,
            List<Answer> answers,
            List<Extra> extras,
            String firstAdmittedGate,
            String firstAdmittedBy) {}

    /** An add-on of the order to hand over: what it is and how many. */
    record Extra(UUID extraId, Map<String, String> name, int quantity) {}

    /**
     * One answer to a question.
     *
     * @param scope {@code ORDER} or {@code ATTENDEE}
     * @param text what was typed, for a text question
     * @param choice the answer chosen, in each language, for a choice question
     */
    record Answer(
            UUID questionId, Map<String, String> question, String scope, String text, Map<String, String> choice) {}

    /**
     * @param occurrenceId one date; every date when absent
     * @param q a part of the holder's name, a serial, an order number or the end of a phone number (4 digits or more)
     * @param status {@code VALID}, {@code REFUNDED}, {@code CANCELLED}, {@code VOID}; every status when absent
     * @param checkedIn {@code true}: came in at least once; {@code false}: never admitted; absent: either
     */
    record Filter(UUID occurrenceId, UUID ticketTypeId, String q, String status, Boolean checkedIn) {}

    /** @param matching how many tickets match the filter, over every page */
    record Page(List<Attendee> items, String nextCursor, int matching) {}

    Page list(
            UUID orgId,
            UUID eventId,
            Set<UUID> onlyOccurrences,
            Filter filter,
            boolean contact,
            String cursor,
            int limit);

    /**
     * The list as a spreadsheet (CSV, up to 50,000 tickets), audited as an export. {@code onlyOccurrences} as for {@link
     * #list}.
     */
    String export(UUID orgId, UUID userId, UUID eventId, Set<UUID> onlyOccurrences, Filter filter, boolean contact);

    // --- the numbers ----------------------------------------------------------------------------------------------

    /**
     * What was taken, in minor units of {@code currency}. {@code grossMinor} is what buyers paid (tax and a buyer's fee
     * included); {@code refundedMinor} what has been given back or is on its way. Tax, fees and net are of what was kept
     * after refunds, spread over each order in proportion to what it kept, so a fully refunded order counts for nothing:
     * {@code netMinor = grossMinor - refundedMinor - taxMinor - buyerFeesMinor - sellerFeesMinor}.
     *
     * @param buyerFeesMinor Beavent's fee paid by buyers
     * @param sellerFeesMinor Beavent's fee (with VAT) charged to the organizer
     */
    record Money(
            long grossMinor,
            long refundedMinor,
            long taxMinor,
            long buyerFeesMinor,
            long sellerFeesMinor,
            long netMinor) {}

    /**
     * Tickets of one type on one date.
     *
     * @param quantity how many may be sold on the date; {@code null} = no limit of its own
     * @param sold tickets issued and still good
     * @param takenBack tickets refunded, cancelled or voided
     * @param reserved tickets in orders waiting for payment
     * @param held tickets the organizer kept back
     * @param remaining how many can still be bought, counting every limit that applies; {@code null} = no limit
     */
    record TypeSales(
            UUID ticketTypeId,
            Map<String, String> name,
            Integer quantity,
            int sold,
            int takenBack,
            int reserved,
            int held,
            Integer remaining,
            long grossMinor) {}

    record DateSales(
            UUID occurrenceId,
            Instant startsAt,
            String timezone,
            String slotLabel,
            String status,
            Integer capacity,
            int sold,
            int reserved,
            int held,
            Integer remaining,
            int checkedIn,
            Money money,
            List<TypeSales> types) {}

    /**
     * The cap on online ticket sales before the organizer's first event is over (docs/04 §3): what may be sold, and what
     * has been paid or is waiting for payment for dates still to come.
     *
     * @param reached no more paid tickets are sold online until an event takes place or the cap is raised
     */
    record SalesCap(long capMinor, long soldMinor, boolean reached) {}

    /**
     * @param salesCap present while the cap holds for the organizer (it has no event that took place yet)
     */
    record SalesReport(
            String currency,
            int orders,
            int ticketsSold,
            int checkedIn,
            Money money,
            List<DateSales> dates,
            SalesCap salesCap) {}

    SalesReport sales(UUID orgId, UUID eventId);
}
