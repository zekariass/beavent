package com.beavent.backend.vendors.web;

import com.beavent.backend.vendors.internal.QuoteRequestService;
import com.beavent.backend.vendors.internal.VendorBodies;
import com.beavent.backend.vendors.internal.VendorBookingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in customer's quote requests and vendor bookings (docs/11 §2–§4). */
@RestController
class VendorCustomerController {

    record AddVendorsBody(@NotNull @Size(min = 1, max = 20) List<@NotNull UUID> vendorIds) {}

    record AcceptBody(@Size(max = 5) String language) {}

    record ReasonBody(@Size(max = 500) String reason) {}

    record ReviewBody(
            @Min(1) @Max(5) int rating, @Size(max = 2000) String body) {}

    private final QuoteRequestService requests;
    private final VendorBookingService bookings;

    VendorCustomerController(QuoteRequestService requests, VendorBookingService bookings) {
        this.requests = requests;
        this.bookings = bookings;
    }

    private static UUID user(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    private static int size(int limit) {
        return Math.max(1, Math.min(limit, 100));
    }

    @PostMapping("/v1/me/quote-requests")
    ResponseEntity<VendorBodies.Request> create(
            @Valid @RequestBody VendorBodies.RequestInput body, @AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.status(HttpStatus.CREATED).body(requests.create(user(jwt), body, Instant.now()));
    }

    @GetMapping("/v1/me/quote-requests")
    VendorBodies.RequestPage list(
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false, defaultValue = "25") int limit,
            @AuthenticationPrincipal Jwt jwt) {
        return requests.list(user(jwt), cursor, size(limit));
    }

    @GetMapping("/v1/me/quote-requests/{requestId}")
    VendorBodies.Request detail(@PathVariable UUID requestId, @AuthenticationPrincipal Jwt jwt) {
        return requests.detail(user(jwt), requestId, Instant.now());
    }

    @PostMapping("/v1/me/quote-requests/{requestId}/vendors")
    VendorBodies.Request addVendors(
            @PathVariable UUID requestId, @Valid @RequestBody AddVendorsBody body, @AuthenticationPrincipal Jwt jwt) {
        return requests.addVendors(user(jwt), requestId, body.vendorIds(), Instant.now());
    }

    @PostMapping("/v1/me/quote-requests/{requestId}/withdraw")
    VendorBodies.Request withdraw(@PathVariable UUID requestId, @AuthenticationPrincipal Jwt jwt) {
        return requests.withdraw(user(jwt), requestId, Instant.now());
    }

    @PostMapping("/v1/me/quotes/{quoteId}/accept")
    VendorBodies.Acceptance accept(
            @PathVariable UUID quoteId,
            @Valid @RequestBody(required = false) AcceptBody body,
            @AuthenticationPrincipal Jwt jwt) {
        return bookings.accept(user(jwt), quoteId, body == null ? null : body.language(), Instant.now());
    }

    @GetMapping("/v1/me/vendor-bookings")
    VendorBodies.BookingPage bookings(
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false, defaultValue = "25") int limit,
            @AuthenticationPrincipal Jwt jwt) {
        return bookings.myBookings(user(jwt), cursor, size(limit), Instant.now());
    }

    @GetMapping("/v1/me/vendor-bookings/{bookingId}")
    VendorBodies.Booking booking(@PathVariable UUID bookingId, @AuthenticationPrincipal Jwt jwt) {
        return bookings.myBooking(user(jwt), bookingId, Instant.now());
    }

    @PostMapping("/v1/me/vendor-bookings/{bookingId}/payment/check")
    VendorBodies.Booking check(@PathVariable UUID bookingId, @AuthenticationPrincipal Jwt jwt) {
        return bookings.checkPayment(user(jwt), bookingId, Instant.now());
    }

    @PostMapping("/v1/me/vendor-bookings/{bookingId}/cancel")
    VendorBodies.Booking cancel(
            @PathVariable UUID bookingId,
            @Valid @RequestBody(required = false) ReasonBody body,
            @AuthenticationPrincipal Jwt jwt) {
        return bookings.cancelByCustomer(user(jwt), bookingId, body == null ? null : body.reason(), Instant.now());
    }

    @PostMapping("/v1/me/vendor-bookings/{bookingId}/balance-link")
    VendorBodies.BalanceLink balanceLink(@PathVariable UUID bookingId, @AuthenticationPrincipal Jwt jwt) {
        return bookings.balanceLink(user(jwt), bookingId, Instant.now());
    }

    @PostMapping("/v1/me/vendor-bookings/{bookingId}/review")
    ResponseEntity<VendorBodies.ReviewCreated> review(
            @PathVariable UUID bookingId, @Valid @RequestBody ReviewBody body, @AuthenticationPrincipal Jwt jwt) {
        UUID id = bookings.review(user(jwt), bookingId, body.rating(), body.body(), Instant.now());
        return ResponseEntity.status(HttpStatus.CREATED).body(new VendorBodies.ReviewCreated(id));
    }
}
