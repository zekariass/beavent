package com.beavent.backend.vendors.internal;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** The request and response bodies of the vendor endpoints (contract: openapi/vendors/schemas.yaml). */
public final class VendorBodies {

    private VendorBodies() {}

    public record Money(long amountMinor, String currency) {

        static Money of(Long amountMinor, String currency) {
            return amountMinor == null ? null : new Money(amountMinor, currency.trim());
        }
    }

    public record PageInfo(
            @JsonInclude(JsonInclude.Include.ALWAYS) String nextCursor) {}

    public record Category(UUID id, String code, Map<String, String> name) {}

    public record Items<T>(List<T> items) {}

    // --- public discovery ------------------------------------------------------------------------------------------

    public record Card(
            UUID id,
            String slug,
            String name,
            Map<String, String> description,
            List<Category> categories,
            String logoUrl,
            String coverUrl,
            Map<String, String> coverAltText,
            String area,
            String landmark,
            Double rating,
            int reviewCount,
            Money fromPrice,
            String fromPricing,
            Boolean available,
            Integer typicalReplyMinutes) {}

    public record CardPage(List<Card> items, PageInfo page) {}

    public record Package(
            UUID id,
            String categoryCode,
            Map<String, String> name,
            Map<String, String> description,
            String pricing,
            Money price,
            Integer minGuests,
            Integer maxGuests,
            Integer hours,
            String status,
            int sortOrder) {}

    public record GalleryItem(String url, Map<String, String> alt) {}

    public record Review(UUID id, int rating, String body, String author, Instant createdAt) {}

    public record Detail(
            UUID id,
            String slug,
            String name,
            Map<String, String> description,
            List<Category> categories,
            String logoUrl,
            String coverUrl,
            Map<String, String> coverAltText,
            String area,
            String landmark,
            String phone,
            Double rating,
            int reviewCount,
            Integer minGuests,
            Integer maxGuests,
            int depositPercent,
            int freeCancelDays,
            Integer typicalReplyMinutes,
            String timezone,
            String currency,
            Money fromPrice,
            String fromPricing,
            Boolean available,
            List<Package> packages,
            List<GalleryItem> gallery,
            List<Review> reviews) {}

    // --- the vendor's settings -------------------------------------------------------------------------------------

    public record Profile(
            boolean configured,
            boolean capabilityEnabled,
            String marketplaceStatus,
            UUID locationId,
            List<Category> categories,
            Integer eventsPerDay,
            Integer minGuests,
            Integer maxGuests,
            Integer depositPercent,
            Integer freeCancelDays,
            Integer balanceDueDays,
            String status,
            ListingSuspension suspension) {}

    /** Platform staff took the listing off: when, and the reason the vendor reads. */
    public record ListingSuspension(Instant at, String reason) {}

    public record ProfileInput(
            @NotNull UUID locationId,
            @NotNull @Size(min = 1, max = 6) List<@NotBlank @Size(max = 40) String> categories,
            @Min(1) @Max(20) int eventsPerDay,
            @Min(1) Integer minGuests,
            @Min(1) Integer maxGuests,
            @Min(1) @Max(100) int depositPercent,
            @Min(0) @Max(90) int freeCancelDays,
            @Min(0) @Max(60) int balanceDueDays,
            @Pattern(regexp = "ACTIVE|PAUSED") String status) {}

    public record PackageInput(
            @NotBlank @Size(max = 40) String categoryCode,
            @NotNull Map<String, String> name,
            Map<String, String> description,
            @NotNull @Pattern(regexp = "PER_GUEST|FIXED") String pricing,
            @Min(1) long priceMinor,
            @Min(1) Integer minGuests,
            @Min(1) Integer maxGuests,
            @Min(1) @Max(48) Integer hours,
            @Min(0) @Max(1000) Integer sortOrder) {}

    public record Day(LocalDate date, int booked, boolean closed, boolean full, String note) {}

    public record Availability(String month, int eventsPerDay, List<Day> days) {}

    // --- quotes ----------------------------------------------------------------------------------------------------

    public record Quote(
            UUID id,
            UUID vendorId,
            String vendorName,
            UUID packageId,
            String description,
            String pricing,
            Money unitPrice,
            int quantity,
            Money total,
            int depositPercent,
            Money deposit,
            Money balance,
            LocalDate balanceDueOn,
            LocalDate freeCancelOn,
            Instant validUntil,
            String note,
            String status,
            Instant sentAt,
            Money fee,
            Money youGet) {}

    public record QuoteInput(
            UUID packageId,
            @NotBlank @Size(max = 200) String description,
            @NotNull @Pattern(regexp = "PER_GUEST|FIXED") String pricing,
            @Min(1) long unitPriceMinor,
            @Min(1) @Max(100000) int quantity,
            @Min(1) @Max(100) Integer depositPercent,
            @Min(1) @Max(30) Integer validDays,
            @Size(max = 1000) String note) {}

    public record Preview(
            Money total,
            Money deposit,
            Money balance,
            Money fee,
            Money youGet,
            int depositPercent,
            LocalDate balanceDueOn,
            LocalDate freeCancelOn,
            Instant validUntil) {}

    // --- the customer's requests -----------------------------------------------------------------------------------

    public record RequestInput(
            @NotBlank @Size(max = 40) String categoryCode,

            @NotNull @Pattern(regexp = "WEDDING|GRADUATION|BIRTHDAY|COMPANY|OTHER")
            String eventType,

            @NotNull LocalDate eventOn,
            @Min(1) @Max(100000) int guests,
            @NotBlank @Size(max = 200) String place,
            UUID areaId,
            @Min(1) Long budgetMinor,
            @Size(max = 1000) String notes,
            @NotNull @Size(min = 1, max = 20) List<@NotNull UUID> vendorIds) {}

    public record RequestVendor(
            UUID leadId,
            UUID vendorId,
            String vendorName,
            String slug,
            String logoUrl,
            String status,
            String lostReason,
            Quote quote) {}

    public record Request(
            UUID id,
            Category category,
            String eventType,
            LocalDate eventOn,
            String timezone,
            int guests,
            String place,
            UUID areaId,
            Money budget,
            String notes,
            String currency,
            String status,
            Instant createdAt,
            List<RequestVendor> vendors,
            Booking booking) {}

    public record RequestRow(
            UUID id,
            Category category,
            String eventType,
            LocalDate eventOn,
            int guests,
            String status,
            int vendorCount,
            int quoteCount,
            Instant createdAt) {}

    public record RequestPage(List<RequestRow> items, PageInfo page) {}

    // --- bookings --------------------------------------------------------------------------------------------------

    public record PaymentStart(
            UUID attemptId, String redirectUrl, Instant expiresAt, long amountMinor, String currency) {}

    public record Acceptance(UUID bookingId, UUID orderId, PaymentStart payment) {}

    public record Refund(Money amount, String state) {}

    public record Booking(
            UUID id,
            UUID vendorId,
            String vendorName,
            String customerName,
            String customerPhone,
            UUID requestId,
            UUID quoteId,
            LocalDate eventOn,
            String timezone,
            String status,
            Instant holdExpiresAt,
            String description,
            Integer guests,
            String place,
            Money total,
            Money deposit,
            Money balance,
            Money paid,
            LocalDate balanceDueOn,
            LocalDate freeCancelOn,
            String balanceSettled,
            String paymentState,
            String cancelledBy,
            String cancelReason,
            Refund refund,
            Boolean reviewable) {}

    public record BookingPage(List<Booking> items, PageInfo page) {}

    public record BalanceLink(String url, Instant expiresAt, Money amount) {}

    public record ReviewCreated(UUID id) {}

    // --- the vendor's inbox ----------------------------------------------------------------------------------------

    public record Lead(
            UUID id,
            UUID requestId,
            String status,
            String lostReason,
            String declineReason,
            Category category,
            String eventType,
            LocalDate eventOn,
            String timezone,
            int guests,
            String place,
            String area,
            Money budget,
            String notes,
            String customerName,
            Instant createdAt,
            Instant replyBy,
            boolean seen,
            int otherVendors,
            Quote quote,
            Booking booking) {}

    public record LeadCounts(
            @com.fasterxml.jackson.annotation.JsonProperty("new")
            int fresh,

            int quoted,
            int won,
            int lost) {}

    public record LeadPage(List<Lead> items, LeadCounts counts, PageInfo page) {}
}
