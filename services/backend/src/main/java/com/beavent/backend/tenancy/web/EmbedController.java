package com.beavent.backend.tenancy.web;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.tenancy.OrgAccess;
import com.beavent.backend.tenancy.internal.EmbedSettings;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * The embeddable booking widget's settings (plan 8.6, services/backend/src/main/openapi/tenancy): the console reads and
 * changes them (read: any member; change: org.settings.manage); the public widget page reads a business's by slug to
 * build its {@code frame-ancestors} header, so what is returned there is exactly what the header will say.
 */
@RestController
class EmbedController {

    // Per address and minute. The web platform asks once per widget view (and caches for seconds), like the venue page.

    private final EmbedSettings settings;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    EmbedController(EmbedSettings settings, RateLimiter rateLimiter, Limits limits) {
        this.limits = limits;
        this.settings = settings;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/v1/orgs/{orgId}/embed-settings")
    EmbedSettings.Body get(@PathVariable UUID orgId) {
        return settings.get();
    }

    @PutMapping("/v1/orgs/{orgId}/embed-settings")
    EmbedSettings.Body save(@PathVariable UUID orgId, @Valid @RequestBody EmbedSettings.Input body) {
        return settings.save(OrgAccess.current(), body);
    }

    @GetMapping("/v1/public/embed/{businessSlug}")
    ResponseEntity<EmbedSettings.Public> publicSettings(@PathVariable String businessSlug, HttpServletRequest request) {
        rateLimiter.hit(
                "embed:ip:" + request.getRemoteAddr(), limits.pages().embedPerIpPerMinute(), Duration.ofMinutes(1));
        EmbedSettings.Public found = settings.forBusiness(businessSlug)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "This business is not on Beavent."));
        // Never cached: removing an origin must stop the next framing.
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(found);
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints embedPublicEndpoints() {
            return () -> List.of("/v1/public/embed/**");
        }
    }
}
