package com.beavent.backend.events.web;

import com.beavent.backend.events.EventPages;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** The event page: what anyone may read of a published event. Public. */
@RestController
class PublicEventController {

    private static final CacheControl CACHE =
            CacheControl.maxAge(Duration.ofSeconds(30)).cachePublic();

    private final EventPages pages;
    private final RateLimiter rateLimiter;

    PublicEventController(EventPages pages, RateLimiter rateLimiter) {
        this.pages = pages;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}")
    ResponseEntity<EventPages.PublicEvent> event(
            @PathVariable String organizerSlug, @PathVariable String eventSlug, HttpServletRequest request) {
        rateLimiter.hit("event:ip:" + request.getRemoteAddr(), 240, Duration.ofMinutes(1));
        EventPages.PublicEvent event = pages.page(organizerSlug, eventSlug)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
        return ResponseEntity.ok().cacheControl(CACHE).body(event);
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints eventPublicEndpoints() {
            return () -> List.of("/v1/public/events/**");
        }
    }
}
