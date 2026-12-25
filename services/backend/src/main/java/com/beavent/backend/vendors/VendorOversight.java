package com.beavent.backend.vendors;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * What platform staff may do to event vendors (docs/11 §9): take a vendor's listing off (and put it back), and cancel a
 * confirmed booking on behalf of one side. The admin module decides who may (permission, market, step-up, not their own
 * organization); this decides what it means for requests, quotes, bookings and money, and records it.
 *
 * <p>A suspended vendor is not found, cannot be asked, cannot send a quote and cannot take a deposit. Its deposits still
 * being paid are let go, as if their time ran out; a payment that still arrives is refunded (the late-payment path).
 * Confirmed bookings stand: the vendor or staff may cancel them under the usual terms.
 */
public interface VendorOversight {

    /**
     * When customers can find and ask a vendor, as SQL over {@code p} ({@code vendors.profiles}), {@code o} ({@code
     * tenant.organizations}) and {@code l} (its base {@code tenant.locations}): listed, active, capability on, profile
     * active and not suspended by staff. Public search and the staff list share it.
     */
    String VISIBLE_SQL = """
            p.status = 'ACTIVE' AND p.suspended_at IS NULL
            AND o.status IN ('ACTIVE','ONBOARDING') AND o.marketplace_status = 'LISTED'
            AND l.status = 'ACTIVE'
            AND EXISTS (SELECT 1 FROM tenant.organization_capabilities c
                         WHERE c.org_id = o.id AND c.capability = 'VENDOR' AND c.status = 'ENABLED')
            """;

    /**
     * The listing's suspension after the change.
     *
     * @param suspendedAt {@code null} when the listing is not suspended
     * @param holdsReleased deposits being paid that were let go by this change
     */
    record Suspension(UUID orgId, Instant suspendedAt, String reason, int holdsReleased) {}

    /**
     * Suspends the vendor's listing; the vendor's team is told the reason. Suspending a suspended listing changes nothing.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when the organization has no vendor profile
     */
    Suspension suspend(UUID orgId, UUID staffUserId, String reason, Instant now);

    /** Lifts the suspension; the vendor's team is told. Lifting a listing that is not suspended changes nothing. */
    Suspension restore(UUID orgId, UUID staffUserId, String reason, Instant now);

    /**
     * What cancelling a booking now would give back, under each side's terms (docs/11 §4).
     *
     * @param cancellable a confirmed booking whose event day has not ended
     * @param paidMinor what the customer paid through Beavent and has not had back
     * @param backForCustomerMinor given back when cancelled on behalf of the customer (the deposit is kept after the
     *     free-cancellation day)
     * @param backForVendorMinor given back when cancelled on behalf of the vendor (everything)
     */
    record CancelTerms(
            boolean cancellable,
            long paidMinor,
            long backForCustomerMinor,
            long backForVendorMinor,
            String currency,
            LocalDate freeCancelOn) {}

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when there is no such booking */
    CancelTerms cancelTerms(UUID bookingId, Instant now);

    /**
     * Cancels a confirmed booking on behalf of {@code onBehalfOf} ({@code CUSTOMER} or {@code VENDOR}): the same path
     * as that side's own cancellation (the same refund, ledger entries and fee rule), recorded as done by staff, and
     * both sides are told. Safe to repeat: a cancelled booking is left as it is and nothing more is refunded.
     *
     * @throws com.beavent.backend.platform.ApiException {@code CONFLICT} when the booking is not confirmed or its day is
     *     over
     */
    void cancel(UUID bookingId, String onBehalfOf, UUID staffUserId, String reason, Instant now);
}
