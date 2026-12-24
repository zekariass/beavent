package com.beavent.backend.discovery.web;

import com.beavent.backend.discovery.EventReviews;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Reviews of events as the public reads them, and as the person who was admitted writes and manages them. */
@RestController
class EventReviewsController {

    record Input(
            @Min(1) @Max(5) int rating,
            @Size(max = EventReviews.MAX_BODY) String body,
            @Size(max = 8) String language) {}

    record ReportInput(
            @NotBlank @Size(max = 40) String reason,
            @Size(max = EventReviews.MAX_REPORT_NOTE) String note) {}

    private static final CacheControl CACHE =
            CacheControl.maxAge(Duration.ofSeconds(30)).cachePublic();

    private final EventReviews reviews;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    EventReviewsController(EventReviews reviews, RateLimiter rateLimiter, Limits limits) {
        this.limits = limits;
        this.reviews = reviews;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/reviews")
    ResponseEntity<EventReviews.Page> ofEvent(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request) {
        rateLimiter.hit(
                "reviews:ip:" + request.getRemoteAddr(), limits.reviews().readsPerIpPerMinute(), Duration.ofMinutes(1));
        int size = limit == null ? 10 : Math.max(1, Math.min(limit, 50));
        EventReviews.Page page = reviews.forEvent(organizerSlug, eventSlug, cursor, size);
        if (page == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        }
        return ResponseEntity.ok().cacheControl(CACHE).body(page);
    }

    /** A signed-in reader asks staff to look at a review. Once per person and review; asking again is not an error. */
    @PostMapping("/v1/events/{organizerSlug}/{eventSlug}/reviews/{reviewId}/report")
    EventReviews.ReportResult report(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @PathVariable UUID reviewId,
            @Valid @RequestBody ReportInput body) {
        UUID userId = UUID.fromString(jwt.getSubject());
        rateLimiter.hit("review-report:user:" + userId, limits.reviews().reportsPerUserPerHour(), Duration.ofHours(1));
        return reviews.reportAsReader(userId, organizerSlug, eventSlug, reviewId, body.reason(), body.note());
    }

    @GetMapping("/v1/me/event-reviews")
    EventReviews.MyReviews mine(@AuthenticationPrincipal Jwt jwt) {
        return reviews.mine(UUID.fromString(jwt.getSubject()), Instant.now());
    }

    @PostMapping("/v1/me/events/{eventId}/review")
    @ResponseStatus(HttpStatus.CREATED)
    EventReviews.Mine write(
            @AuthenticationPrincipal Jwt jwt, @PathVariable UUID eventId, @Valid @RequestBody Input body) {
        return reviews.write(
                UUID.fromString(jwt.getSubject()), eventId, body.rating(), body.body(), body.language(), Instant.now());
    }

    @PutMapping("/v1/me/event-reviews/{reviewId}")
    EventReviews.Mine edit(
            @AuthenticationPrincipal Jwt jwt, @PathVariable UUID reviewId, @Valid @RequestBody Input body) {
        return reviews.edit(UUID.fromString(jwt.getSubject()), reviewId, body.rating(), body.body(), body.language());
    }

    @DeleteMapping("/v1/me/event-reviews/{reviewId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID reviewId) {
        reviews.delete(UUID.fromString(jwt.getSubject()), reviewId);
        return ResponseEntity.noContent().build();
    }
}
