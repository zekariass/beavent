package com.beavent.backend.vendors.web;

import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.vendors.internal.VendorBodies;
import com.beavent.backend.vendors.internal.VendorDirectoryService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Finding event vendors (public, docs/11 §1). */
@RestController
class VendorPublicController {

    private final VendorDirectoryService directory;

    VendorPublicController(VendorDirectoryService directory) {
        this.directory = directory;
    }

    @Bean
    PublicEndpoints vendorPublicEndpoints() {
        return () -> List.of("/v1/public/vendor-categories", "/v1/public/vendors", "/v1/public/vendors/*");
    }

    @GetMapping("/v1/public/vendor-categories")
    VendorBodies.Items<VendorBodies.Category> categories() {
        return new VendorBodies.Items<>(directory.categories());
    }

    @GetMapping("/v1/public/vendors")
    VendorBodies.CardPage search(
            @RequestParam String category,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) Integer guests,
            @RequestParam(required = false) UUID area,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false, defaultValue = "25") int limit) {
        return directory.search(category, date, guests, area, cursor, Math.max(1, Math.min(limit, 100)));
    }

    @GetMapping("/v1/public/vendors/{vendorId}")
    VendorBodies.Detail vendor(
            @PathVariable UUID vendorId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return directory.detail(vendorId, date, Instant.now());
    }
}
