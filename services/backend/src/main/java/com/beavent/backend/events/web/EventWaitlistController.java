package com.beavent.backend.events.web;

import com.beavent.backend.events.internal.EventWaitlistService;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The waitlist of a sold-out ticket type and "remind me when sales open" (B7): the person joins, sees and leaves their
 * entries and asks for reminders; the organizer sees what waits for each ticket type and the open offers. Buying from
 * an offer is the normal checkout with {@code waitlistOfferId}.
 */
@RestController
class EventWaitlistController {

    record JoinBody(
            @NotBlank String organizerSlug,
            @NotBlank String eventSlug,
            UUID occurrenceId,
            @NotNull UUID ticketTypeId,
            @Min(1) @Max(500) int quantity,
            boolean consent) {}

    record ReminderBody(
            @NotBlank String organizerSlug, @NotBlank String eventSlug) {}

    private final EventWaitlistService waitlist;

    EventWaitlistController(EventWaitlistService waitlist) {
        this.waitlist = waitlist;
    }

    private static UUID user(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    @PostMapping("/v1/me/event-waitlist")
    ResponseEntity<EventWaitlistService.Entry> join(
            @Valid @RequestBody JoinBody body, @AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(waitlist.join(
                        user(jwt),
                        body.organizerSlug(),
                        body.eventSlug(),
                        body.occurrenceId(),
                        body.ticketTypeId(),
                        body.quantity(),
                        body.consent(),
                        Instant.now()));
    }

    @GetMapping("/v1/me/event-waitlist")
    EventWaitlistService.Entries mine(@RequestParam(required = false) UUID eventId, @AuthenticationPrincipal Jwt jwt) {
        return waitlist.mine(user(jwt), eventId, Instant.now());
    }

    @GetMapping("/v1/me/event-waitlist/{entryId}")
    EventWaitlistService.Entry one(@PathVariable UUID entryId, @AuthenticationPrincipal Jwt jwt) {
        return waitlist.one(user(jwt), entryId);
    }

    @DeleteMapping("/v1/me/event-waitlist/{entryId}")
    ResponseEntity<Void> leave(@PathVariable UUID entryId, @AuthenticationPrincipal Jwt jwt) {
        waitlist.leave(user(jwt), entryId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/v1/me/event-reminders")
    ResponseEntity<EventWaitlistService.Reminder> remind(
            @Valid @RequestBody ReminderBody body, @AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(waitlist.remindMe(user(jwt), body.organizerSlug(), body.eventSlug(), Instant.now()));
    }

    @GetMapping("/v1/me/event-reminders")
    EventWaitlistService.Reminders reminders(
            @RequestParam(required = false) UUID eventId, @AuthenticationPrincipal Jwt jwt) {
        return waitlist.reminders(user(jwt), eventId);
    }

    @DeleteMapping("/v1/me/event-reminders/{reminderId}")
    ResponseEntity<Void> cancelReminder(@PathVariable UUID reminderId, @AuthenticationPrincipal Jwt jwt) {
        waitlist.cancelReminder(user(jwt), reminderId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/waitlist")
    EventWaitlistService.Overview overview(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current().require(OrgEventsController.MANAGE);
        return waitlist.overview(access.orgId(), eventId);
    }
}
