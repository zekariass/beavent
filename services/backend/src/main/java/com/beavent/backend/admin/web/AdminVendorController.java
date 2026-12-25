package com.beavent.backend.admin.web;

import com.beavent.backend.admin.internal.AdminBodies;
import com.beavent.backend.admin.internal.StaffAccess;
import com.beavent.backend.admin.internal.VendorDesk;
import com.beavent.backend.admin.internal.VendorOversightBodies;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Event vendors in the admin console (openapi/admin/vendor-paths.yaml). Staff access is checked by the interceptor. */
@RestController
class AdminVendorController {

    private final VendorDesk desk;

    AdminVendorController(VendorDesk desk) {
        this.desk = desk;
    }

    @GetMapping("/v1/admin/vendors")
    AdminBodies.Page<VendorOversightBodies.VendorSummary> vendors(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String area,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) Double minRating,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return desk.list(StaffAccess.current(), q, category, area, state, minRating, cursor, limit(limit));
    }

    @GetMapping("/v1/admin/vendors/{orgId}")
    VendorOversightBodies.Vendor360 vendor(@PathVariable UUID orgId) {
        return desk.vendor(StaffAccess.current(), orgId);
    }

    @PostMapping("/v1/admin/vendors/{orgId}/suspension")
    VendorOversightBodies.ListingSuspension suspend(
            @PathVariable UUID orgId, @Valid @RequestBody AdminBodies.Reason body) {
        return desk.suspend(StaffAccess.current(), orgId, body.reason());
    }

    @DeleteMapping("/v1/admin/vendors/{orgId}/suspension")
    VendorOversightBodies.ListingSuspension restore(
            @PathVariable UUID orgId, @Valid @RequestBody AdminBodies.Reason body) {
        return desk.restore(StaffAccess.current(), orgId, body.reason());
    }

    @GetMapping("/v1/admin/vendor-bookings")
    AdminBodies.Page<VendorOversightBodies.BookingSummary> bookings(
            @RequestParam(required = false) UUID orgId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return desk.bookings(StaffAccess.current(), orgId, status, cursor, limit(limit));
    }

    @GetMapping("/v1/admin/vendor-bookings/{bookingId}")
    VendorOversightBodies.BookingDetail booking(@PathVariable UUID bookingId) {
        return desk.booking(StaffAccess.current(), bookingId);
    }

    @PostMapping("/v1/admin/vendor-bookings/{bookingId}/cancellation")
    VendorOversightBodies.BookingDetail cancel(
            @PathVariable UUID bookingId, @Valid @RequestBody VendorOversightBodies.StaffCancel body) {
        return desk.cancel(StaffAccess.current(), bookingId, body);
    }

    private static int limit(Integer limit) {
        if (limit == null) return 25;
        if (limit < 1 || limit > 100) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "limit must be between 1 and 100.");
        }
        return limit;
    }
}
