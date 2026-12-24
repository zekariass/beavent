package com.beavent.backend.events.web;

import com.beavent.backend.events.EventPages;
import com.beavent.backend.events.Extras;
import com.beavent.backend.events.Questions;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The event page: what anyone may read of a published event. Public. */
@RestController
class PublicEventController {

    static final String ACCESS_CODE_HEADER = "X-Access-Code";

    private static final CacheControl CACHE =
            CacheControl.maxAge(Duration.ofSeconds(30)).cachePublic();

    private final EventPages pages;
    private final Tickets tickets;
    private final Questions questions;
    private final Extras extras;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    PublicEventController(
            EventPages pages,
            Tickets tickets,
            Questions questions,
            Extras extras,
            RateLimiter rateLimiter,
            Limits limits) {
        this.limits = limits;
        this.pages = pages;
        this.tickets = tickets;
        this.questions = questions;
        this.extras = extras;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}")
    ResponseEntity<EventPages.PublicEvent> event(
            @PathVariable String organizerSlug, @PathVariable String eventSlug, HttpServletRequest request) {
        rateLimiter.hit(
                "event:ip:" + request.getRemoteAddr(), limits.pages().eventPerIpPerMinute(), Duration.ofMinutes(1));
        EventPages.PublicEvent event = pages.page(organizerSlug, eventSlug)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
        return ResponseEntity.ok().cacheControl(CACHE).body(event);
    }

    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/tickets")
    ResponseEntity<Tickets.TicketOptions> tickets(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @RequestParam(required = false) UUID occurrenceId,
            @RequestHeader(value = ACCESS_CODE_HEADER, required = false) String accessCode,
            HttpServletRequest request) {
        rateLimiter.hit(
                "event:ip:" + request.getRemoteAddr(), limits.pages().eventPerIpPerMinute(), Duration.ofMinutes(1));
        boolean typed = accessCode != null && !accessCode.isBlank();
        if (typed) {
            // Someone guessing codes learns nothing from a wrong one, and gets few tries.
            rateLimiter.hit(
                    "access-code:ip:" + request.getRemoteAddr(),
                    limits.events().accessCodesPerIpPer10Minutes(),
                    Duration.ofMinutes(10));
            rateLimiter.hit(
                    "access-code:event:" + organizerSlug + "/" + eventSlug,
                    limits.events().accessCodesPerEventPerHour(),
                    Duration.ofHours(1));
        }
        Tickets.TicketOptions options = tickets.options(
                        organizerSlug, eventSlug, occurrenceId, Instant.now(), typed ? accessCode : null)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event or date."));
        // What a code reveals is for the person who typed it: never kept by a shared cache.
        return ResponseEntity.ok()
                .cacheControl(
                        typed
                                ? CacheControl.noStore()
                                : CacheControl.maxAge(Duration.ofSeconds(10)).cachePublic())
                .body(options);
    }

    /** The add-ons a buyer can add to tickets on a date, for pickup at the event. */
    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/extras")
    ResponseEntity<Extras.Offers> extras(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @RequestParam(required = false) UUID occurrenceId,
            HttpServletRequest request) {
        rateLimiter.hit(
                "event:ip:" + request.getRemoteAddr(), limits.pages().eventPerIpPerMinute(), Duration.ofMinutes(1));
        Extras.Offers offers = extras.offers(organizerSlug, eventSlug, occurrenceId, Instant.now())
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event or date."));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(Duration.ofSeconds(10)).cachePublic())
                .body(offers);
    }

    record QuestionList(List<Questions.Asked> items) {}

    /** What the buyer is asked at checkout: the organizer's questions for the order and for each ticket. */
    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/questions")
    ResponseEntity<QuestionList> questions(
            @PathVariable String organizerSlug, @PathVariable String eventSlug, HttpServletRequest request) {
        rateLimiter.hit(
                "event:ip:" + request.getRemoteAddr(), limits.pages().eventPerIpPerMinute(), Duration.ofMinutes(1));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(Duration.ofSeconds(10)).cachePublic())
                .body(new QuestionList(questions.forBuyer(organizerSlug, eventSlug)));
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints eventPublicEndpoints() {
            return () -> List.of("/v1/public/events/**");
        }
    }
}
