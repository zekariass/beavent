package com.beavent.backend.admin.web;

import com.beavent.backend.admin.internal.AdminBodies;
import com.beavent.backend.admin.internal.SupportContacts;
import com.beavent.backend.platform.PublicEndpoints;
import java.time.Duration;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The one public endpoint of the admin module: a market's support contacts for the Help screens (what staff set in the
 * admin console, without the internal escalation contact). Cacheable for five minutes.
 */
@RestController
class PublicSupportController {

    private static final CacheControl PUBLIC_CACHE =
            CacheControl.maxAge(Duration.ofMinutes(5)).cachePublic();

    private final SupportContacts contacts;

    PublicSupportController(SupportContacts contacts) {
        this.contacts = contacts;
    }

    @GetMapping("/v1/public/support")
    ResponseEntity<AdminBodies.PublicSupport> support(@RequestParam String market) {
        return ResponseEntity.ok().cacheControl(PUBLIC_CACHE).body(contacts.publicView(market));
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {
        @Bean
        PublicEndpoints adminPublicEndpoints() {
            return () -> List.of("/v1/public/support");
        }
    }
}
