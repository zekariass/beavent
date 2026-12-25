package com.beavent.backend.admin.internal;

import com.beavent.backend.discovery.Reviews;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Bodies of the admin API for event vendors (services/backend/src/main/openapi/admin/vendor-schemas.yaml). */
public final class VendorOversightBodies {

    private VendorOversightBodies() {}

    public record Money(long amountMinor, String currency) {}

    public record Category(String code, Map<String, String> name) {}

    /**
     * A vendor in the staff list.
     *
     * @param state {@code LISTED} (customers find it), {@code NOT_LISTED} (not on the marketplace, capability off or the
     *     organization not active), {@code PAUSED} (by the vendor), {@code SUSPENDED} (by staff)
     */
    public record VendorSummary(
            UUID orgId,
            String name,
            String slug,
            String marketCode,
            String state,
            String marketplaceStatus,
            List<Category> categories,
            String area,
            String landmark,
            Double rating,
            int reviewCount,
            int upcomingBookings,
            Instant suspendedAt) {}

    public record Suspension(Instant at, String reason, String byName) {}

    public record Package(
            UUID id, String categoryCode, Map<String, String> name, String pricing, Money price, String status) {}

    /** Requests and bookings of the vendor, by state. */
    public record Counts(
            int requests, int openRequests, int held, int confirmed, int completed, int cancelled, int expired) {}

    /**
     * Money through Beavent, in the vendor's currency; only for staff who may see payments.
     *
     * @param booked quotes of confirmed and completed bookings
     * @param paidOnline deposits and rests paid online
     * @param refunded given back or on its way
     * @param fees Beavent's fee assessed (with VAT), net of what was given back
     */
    public record Totals(Money booked, Money paidOnline, Money refunded, Money fees) {}

    public record Vendor360(
            VendorSummary vendor,
            String organizationStatus,
            boolean capabilityEnabled,
            String profileStatus,
            String timezone,
            String currency,
            int eventsPerDay,
            Integer minGuests,
            Integer maxGuests,
            int depositPercent,
            int freeCancelDays,
            int balanceDueDays,
            Suspension suspension,
            List<Package> packages,
            Counts counts,
            Totals totals,
            List<Reviews.ForStaff> reviews,
            Instant createdAt) {}

    public record ListingSuspension(UUID orgId, String state, Instant suspendedAt, String reason, int holdsReleased) {}

    // --- bookings --------------------------------------------------------------------------------------------------

    /** @param customerName given name and the initial of the father's name ("Hana T."), or absent */
    public record BookingSummary(
            UUID id,
            UUID orgId,
            String vendorName,
            String marketCode,
            String customerName,
            LocalDate eventOn,
            String timezone,
            String status,
            Money total,
            Money deposit,
            Money balance,
            String orderNumber,
            Instant createdAt) {}

    public record Installment(String kind, Money amount, String status, Instant dueAt) {}

    public record Refund(UUID id, Money amount, String status, String method, String reason, Instant createdAt) {}

    /** @param status {@code SCHEDULED}, {@code ON_HOLD}, {@code RELEASED} or {@code CANCELLED} (an open list) */
    public record Release(Money amount, String status, Instant releaseAt) {}

    public record HistoryEntry(String fromStatus, String toStatus, String actorKind, String reason, Instant at) {}

    /**
     * @param by {@code CUSTOMER}, {@code VENDOR} or {@code SYSTEM}: whose cancellation (whose terms the refund followed)
     * @param staffName the staff member who cancelled on that side's behalf, if staff did
     */
    public record Cancellation(Instant at, String by, String staffName, String reason) {}

    public record CancelTerms(
            boolean cancellable, Money paid, Money backForCustomer, Money backForVendor, LocalDate freeCancelOn) {}

    /**
     * @param fee Beavent's fee assessed on the order (with VAT), net of what was given back; absent when none was
     * @param balanceSettled how the rest was settled: {@code ONLINE}, {@code DIRECT}, {@code PRESUMED}, or absent
     */
    public record BookingDetail(
            BookingSummary booking,
            String description,
            String pricing,
            Money unitPrice,
            int quantity,
            int depositPercent,
            LocalDate balanceDueOn,
            LocalDate freeCancelOn,
            String eventType,
            int guests,
            String orderStatus,
            Money paid,
            Money refunded,
            Money fee,
            String balanceSettled,
            List<Installment> installments,
            List<Refund> refunds,
            List<Release> releases,
            Cancellation cancellation,
            List<HistoryEntry> history,
            CancelTerms cancelTerms,
            Instant confirmedAt,
            Instant completedAt) {}

    public record StaffCancel(
            @NotNull @Pattern(regexp = "CUSTOMER|VENDOR") String onBehalfOf,

            @NotBlank @Size(min = 5, max = 500) String reason) {}
}
