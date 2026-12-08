package com.beavent.backend.events.web;

import com.beavent.backend.events.EventPages;
import com.beavent.backend.events.Questions;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.platform.ApiException;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The event page: what anyone may read of a published event. Public. */
@RestController
class PublicEventController {

    private static final CacheControl CACHE =
            CacheControl.maxAge(Duration.ofSeconds(30)).cachePublic();

    private final EventPages pages;
    private final Tickets tickets;
    private final Questions questions;
    private final RateLimiter rateLimiter;

    PublicEventController(EventPages pages, Tickets tickets, Questions questions, RateLimiter rateLimiter) {
        this.pages = pages;
        this.tickets = tickets;
        this.questions = questions;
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

    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/tickets")
    ResponseEntity<Tickets.TicketOptions> tickets(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @RequestParam(required = false) UUID occurrenceId,
            HttpServletRequest request) {
        rateLimiter.hit("event:ip:" + request.getRemoteAddr(), 240, Duration.ofMinutes(1));
        Tickets.TicketOptions options = tickets.options(organizerSlug, eventSlug, occurrenceId, Instant.now())
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event or date."));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(Duration.ofSeconds(10)).cachePublic())
                .body(options);
    }

    record QuestionList(List<Questions.Asked> items) {}

    /** What the buyer is asked at checkout: the organizer's questions for the order and for each ticket. */
    @GetMapping("/v1/public/events/{organizerSlug}/{eventSlug}/questions")
    ResponseEntity<QuestionList> questions(
            @PathVariable String organizerSlug, @PathVariable String eventSlug, HttpServletRequest request) {
        rateLimiter.hit("event:ip:" + request.getRemoteAddr(), 240, Duration.ofMinutes(1));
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
