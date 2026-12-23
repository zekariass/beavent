package com.beavent.backend.vendors.web;

import com.beavent.backend.tenancy.OrgAccess;
import com.beavent.backend.vendors.internal.VendorBodies;
import com.beavent.backend.vendors.internal.VendorBookingService;
import com.beavent.backend.vendors.internal.VendorInboxService;
import com.beavent.backend.vendors.internal.VendorSetupService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The vendor's console (docs/11 §7): settings, packages and days need {@code vendor.manage}; the inbox, quotes,
 * bookings and the rest paid directly need {@code vendor.quotes}; cancelling a booking needs {@code refunds.create}.
 */
@RestController
class VendorConsoleController {

    private static final String MANAGE = "vendor.manage";
    private static final String QUOTES = "vendor.quotes";

    record NoteBody(@Size(max = 200) String note) {}

    record ReasonBody(@Size(max = 500) String reason) {}

    private final VendorSetupService setup;
    private final VendorInboxService inbox;
    private final VendorBookingService bookings;

    VendorConsoleController(VendorSetupService setup, VendorInboxService inbox, VendorBookingService bookings) {
        this.setup = setup;
        this.inbox = inbox;
        this.bookings = bookings;
    }

    private static int size(int limit) {
        return Math.max(1, Math.min(limit, 100));
    }

    // --- settings --------------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/vendor-profile")
    VendorBodies.Profile profile(@PathVariable UUID orgId) {
        return setup.profile(OrgAccess.current().require(MANAGE).orgId());
    }

    @PutMapping("/v1/orgs/{orgId}/vendor-profile")
    VendorBodies.Profile saveProfile(@PathVariable UUID orgId, @Valid @RequestBody VendorBodies.ProfileInput body) {
        OrgAccess access = OrgAccess.current().require(MANAGE);
        return setup.saveProfile(access.orgId(), access.userId(), body);
    }

    @GetMapping("/v1/orgs/{orgId}/vendor-packages")
    VendorBodies.Items<VendorBodies.Package> packages(@PathVariable UUID orgId) {
        return new VendorBodies.Items<>(
                setup.packages(OrgAccess.current().require(MANAGE).orgId(), false));
    }

    @PostMapping("/v1/orgs/{orgId}/vendor-packages")
    ResponseEntity<VendorBodies.Package> createPackage(
            @PathVariable UUID orgId, @Valid @RequestBody VendorBodies.PackageInput body) {
        UUID org = OrgAccess.current().require(MANAGE).orgId();
        return ResponseEntity.status(HttpStatus.CREATED).body(setup.createPackage(org, body));
    }

    @PutMapping("/v1/orgs/{orgId}/vendor-packages/{packageId}")
    VendorBodies.Package updatePackage(
            @PathVariable UUID orgId,
            @PathVariable UUID packageId,
            @Valid @RequestBody VendorBodies.PackageInput body) {
        return setup.updatePackage(OrgAccess.current().require(MANAGE).orgId(), packageId, body);
    }

    @DeleteMapping("/v1/orgs/{orgId}/vendor-packages/{packageId}")
    ResponseEntity<Void> archivePackage(@PathVariable UUID orgId, @PathVariable UUID packageId) {
        setup.archivePackage(OrgAccess.current().require(MANAGE).orgId(), packageId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/orgs/{orgId}/vendor-availability")
    VendorBodies.Availability availability(@PathVariable UUID orgId, @RequestParam String month) {
        return setup.month(OrgAccess.current().require(QUOTES).orgId(), month);
    }

    @PutMapping("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}")
    ResponseEntity<Void> closeDay(
            @PathVariable UUID orgId,
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @Valid @RequestBody(required = false) NoteBody body) {
        OrgAccess access = OrgAccess.current().require(MANAGE);
        setup.closeDay(access.orgId(), access.userId(), date, body == null ? null : body.note());
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/v1/orgs/{orgId}/vendor-availability/closed-days/{date}")
    ResponseEntity<Void> openDay(
            @PathVariable UUID orgId, @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        setup.openDay(OrgAccess.current().require(MANAGE).orgId(), date);
        return ResponseEntity.noContent().build();
    }

    // --- the inbox -------------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/quote-requests")
    VendorBodies.LeadPage leads(
            @PathVariable UUID orgId,
            @RequestParam(required = false, defaultValue = "NEW") String state,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false, defaultValue = "25") int limit) {
        return inbox.list(OrgAccess.current().require(QUOTES).orgId(), state, cursor, size(limit), Instant.now());
    }

    @GetMapping("/v1/orgs/{orgId}/quote-requests/{leadId}")
    VendorBodies.Lead lead(@PathVariable UUID orgId, @PathVariable UUID leadId) {
        return inbox.detail(OrgAccess.current().require(QUOTES).orgId(), leadId, Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/quote-requests/{leadId}/quote-preview")
    VendorBodies.Preview preview(
            @PathVariable UUID orgId, @PathVariable UUID leadId, @Valid @RequestBody VendorBodies.QuoteInput body) {
        OrgAccess access = OrgAccess.current().require(QUOTES);
        return inbox.preview(access.orgId(), access.userId(), leadId, body, Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/quote-requests/{leadId}/quote")
    ResponseEntity<VendorBodies.Quote> sendQuote(
            @PathVariable UUID orgId, @PathVariable UUID leadId, @Valid @RequestBody VendorBodies.QuoteInput body) {
        OrgAccess access = OrgAccess.current().require(QUOTES);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(inbox.send(access.orgId(), access.userId(), leadId, body, Instant.now()));
    }

    @PostMapping("/v1/orgs/{orgId}/quote-requests/{leadId}/decline")
    ResponseEntity<Void> decline(
            @PathVariable UUID orgId,
            @PathVariable UUID leadId,
            @Valid @RequestBody(required = false) ReasonBody body) {
        OrgAccess access = OrgAccess.current().require(QUOTES);
        inbox.decline(access.orgId(), access.userId(), leadId, body == null ? null : body.reason(), Instant.now());
        return ResponseEntity.noContent().build();
    }

    // --- bookings --------------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/vendor-bookings")
    VendorBodies.BookingPage bookings(
            @PathVariable UUID orgId,
            @RequestParam(required = false, defaultValue = "upcoming") String when,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false, defaultValue = "25") int limit) {
        return bookings.vendorBookings(
                OrgAccess.current().require(QUOTES).orgId(), "past".equals(when), cursor, size(limit), Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/vendor-bookings/{bookingId}/balance-received")
    VendorBodies.Booking balanceReceived(@PathVariable UUID orgId, @PathVariable UUID bookingId) {
        OrgAccess access = OrgAccess.current().require(QUOTES);
        return bookings.balanceReceived(access.orgId(), access.userId(), bookingId, Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/vendor-bookings/{bookingId}/cancel")
    VendorBodies.Booking cancel(
            @PathVariable UUID orgId,
            @PathVariable UUID bookingId,
            @Valid @RequestBody(required = false) ReasonBody body) {
        OrgAccess access = OrgAccess.current().require("refunds.create");
        return bookings.cancelByVendor(
                access.orgId(), access.userId(), bookingId, body == null ? null : body.reason(), Instant.now());
    }
}
