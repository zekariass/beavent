package com.beavent.backend.events;

import com.beavent.backend.commerce.CashDrawers;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Selling tickets at the door (plan step 7.5): the counter of Stage 4 for one date of an event. A sale is an order of the
 * channel {@code BOX_OFFICE}, paid in cash into the date's box office drawer (or free), whose tickets are issued in the
 * same transaction through the same inventory movements as an online order, so a ticket cannot be sold twice and the
 * door and the website draw on one stock. Every sale carries a key from the seller's device: sending it again returns the
 * same sale.
 *
 * <p>The caller has checked the permission (see {@code OrgBoxOfficeController}): {@code pos.sell} for the date to sell,
 * {@code pos.cash_drawer} for the drawer, {@code refunds.create} to give money back.
 */
public interface BoxOffice {

    /**
     * What the door can sell on a date.
     *
     * @param tickets the ticket types with their price now and how many are left, as for a buyer
     * @param drawer the open drawer of the date; {@code null} while it is closed (paid tickets need it open)
     */
    record Menu(
            UUID eventId,
            String title,
            UUID occurrenceId,
            Instant startsAt,
            String timezone,
            String currency,
            List<Tickets.TicketOption> tickets,
            CashDrawers.Session drawer) {}

    /**
     * @param occurrenceId the date; the only one of an event with a single date
     * @param items what is sold, as in an online order
     * @param cashTenderedMinor the cash handed over; the total when absent; ignored for a free order
     * @param buyerName who the tickets are for, if asked
     * @param buyerPhone E.164 or an Ethiopian local number; the tickets' codes are sent there by text
     * @param language {@code am} or {@code en} for the text message
     */
    record Sale(
            UUID occurrenceId,
            List<Checkout.Item> items,
            Long cashTenderedMinor,
            String buyerName,
            String buyerPhone,
            String language) {}

    /**
     * A sale.
     *
     * @param replayed the sale was made before with the same key (a retry): nothing was sold again
     * @param tickets with their QR texts: shown here for printing or showing, the only answer that carries them for the
     *     seller (a retry of the same sale shows them again)
     * @param sms {@code NOT_ASKED}, {@code SENT} or {@code FAILED} (the sale stands; read the codes out or print them)
     */
    record Sold(
            UUID orderId,
            String orderNumber,
            boolean replayed,
            UUID occurrenceId,
            String currency,
            long totalMinor,
            long cashTenderedMinor,
            long changeMinor,
            String receiptNumber,
            List<TicketCredentials.Ticket> tickets,
            String sms,
            Instant soldAt,
            String timezone,
            List<SaleLine> lines) {}

    /**
     * One ticket line of a sale, for the cash refund screen: how many of it can still be given back.
     *
     * @param name the ticket type's name per language ({@code am}, {@code en}); what was sold may have been renamed
     *     since, this is the type's name now, else the description kept with the order
     * @param refundedQuantity tickets of the line already given back
     * @param refundableQuantity tickets still to give back ({@code quantity - refundedQuantity})
     * @param refundableMinor what is left of the line's total to give back
     */
    record SaleLine(
            UUID id,
            UUID ticketTypeId,
            Map<String, String> name,
            int quantity,
            long unitPriceMinor,
            long totalMinor,
            int refundedQuantity,
            long refundedMinor,
            int refundableQuantity,
            long refundableMinor) {}

    /** One sale in the list of a date. */
    record SaleRow(
            UUID orderId,
            String orderNumber,
            String status,
            String currency,
            long totalMinor,
            long refundedMinor,
            int tickets,
            int ticketsValid,
            String buyerName,
            UUID soldBy,
            Instant soldAt,
            String timezone) {}

    /**
     * The seller's drawer for a date: the open session (with its movements) and the closed ones.
     *
     * @param timezone the IANA zone of the date's place, to show the times of the movements (they stay UTC here)
     */
    record Drawer(String timezone, CashDrawers.Session current, List<CashDrawers.Session> history) {}

    /**
     * @param lines which ticket lines of the order to give back and how many units of each (ticket lines are the {@code
     *     lines} of the sale; tickets are given back whole, the highest unit first, never an arbitrary amount); {@code
     *     null} = all that is left of the order
     * @param reason {@code CUSTOMER_REQUEST}, {@code GOODWILL} or {@code ORDER_ADJUSTMENT}
     */
    record RefundRequest(List<RefundLine> lines, String reason, String note) {}

    record RefundLine(UUID orderLineId, int quantity) {}

    /**
     * @param cashBackMinor the cash taken out of the drawer
     * @param ticketsTakenBack tickets that stopped being valid (the door refuses them)
     * @param repeated the same request (same key) was made before
     */
    record Refunded(UUID orderId, long refundedMinor, long cashBackMinor, int ticketsTakenBack, boolean repeated) {}

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} when the event is not on sale */
    Menu menu(UUID orgId, UUID eventId, UUID occurrenceId, Instant now);

    /** What the sale would cost, without making it (the total with fees and tax, as the sale will charge). */
    Checkout.Quote quote(UUID orgId, UUID eventId, Sale sale, Instant now);

    /**
     * Makes the sale.
     *
     * @param key the seller's key for this sale ({@code Idempotency-Key}): the same key and request again returns the
     *     same sale, the same key with another request is {@code IDEMPOTENCY_KEY_REUSED}
     * @throws com.beavent.backend.platform.ApiException {@code SOLD_OUT}, {@code CONFLICT} (not on sale, drawer closed),
     *     {@code VALIDATION_FAILED}
     */
    Sold sell(UUID orgId, UUID userId, UUID eventId, String key, Sale sale, Instant now);

    /** Sales of a date, newest first (up to 100). */
    List<SaleRow> sales(UUID orgId, UUID eventId, UUID occurrenceId);

    /** One sale of the event, without the QR texts. */
    Sold sale(UUID orgId, UUID eventId, UUID orderId);

    /** The receipt of a sale (Stage 4.3); {@code NOT_FOUND} for a free sale, which has none. */
    com.beavent.backend.commerce.Receipts.View receipt(UUID orgId, UUID eventId, UUID orderId);

    /** Sends the buyer a link to the receipt by text message; {@code VALIDATION_FAILED} when the buyer left no contact. */
    com.beavent.backend.commerce.Receipts.Sent sendReceipt(
            UUID orgId, UUID userId, UUID eventId, UUID orderId, Instant now);

    Drawer drawer(UUID orgId, UUID eventId, UUID occurrenceId);

    CashDrawers.Session openDrawer(UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, long openingFloatMinor);

    /** @param kind {@code PAY_IN}, {@code PAY_OUT} or {@code DROP} */
    CashDrawers.Session drawerMovement(
            UUID orgId, UUID userId, UUID eventId, UUID sessionId, String kind, long amountMinor, String note);

    CashDrawers.Session closeDrawer(UUID orgId, UUID userId, UUID eventId, UUID sessionId, long countedMinor);

    /** The date a drawer session belongs to (to check who may use it); {@code NOT_FOUND} when it is not this event's. */
    UUID drawerOccurrence(UUID orgId, UUID eventId, UUID sessionId);

    /** The date a sale was made for; {@code NOT_FOUND} when the order is not a box office sale of this event. */
    UUID saleOccurrence(UUID orgId, UUID eventId, UUID orderId);

    /**
     * Gives the cash back for tickets sold at the door, out of the date's open drawer: the money, the fees and the
     * tickets (taken back, and the places put on sale again) in one go. Idempotent per {@code key}.
     *
     * @throws com.beavent.backend.platform.ApiException {@code CONFLICT} (drawer closed, nothing left to give back),
     *     {@code CONSTRAINT_VIOLATION} (not that much cash in the drawer)
     */
    Refunded refund(
            UUID orgId, UUID userId, UUID eventId, UUID orderId, String key, RefundRequest request, Instant now);
}
