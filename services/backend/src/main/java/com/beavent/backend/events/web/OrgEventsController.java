package com.beavent.backend.events.web;

import com.beavent.backend.events.Events;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** An organizer writes, dates, places and publishes events (plan 6.1). */
@RestController
class OrgEventsController {

    static final String MANAGE = "events.manage";
    static final String PUBLISH = "events.publish";

    record NewEventBody(
            @NotBlank @Size(max = 120) String title,
            @NotBlank String category,
            @NotNull Events.Kind kind,
            @NotBlank String sourceLanguage) {}

    record TranslationBody(
            @NotBlank @Size(max = 120) String title,
            @Size(max = 280) String summary,
            @Size(max = 8000) String description,
            Boolean machineTranslated) {}

    record CoverBody(UUID fileId, java.util.Map<String, String> altText) {}

    record ScheduleBody(
            @NotNull Instant startsAt,
            @NotNull Instant endsAt,
            @NotBlank String timezone,
            Instant doorsOpenAt) {}

    record PatternBody(
            @NotBlank String frequency,
            @Min(1) @Max(12) Integer interval,
            List<String> weekdays,
            @NotNull LocalDate startsOn,
            LocalDate until,
            @Min(1) @Max(366) Integer count,
            @Size(max = 400) List<LocalDate> skip,
            @NotBlank String timezone,
            @NotNull LocalTime startTime,
            Integer durationMinutes,
            LocalTime closesAt,
            Integer slotMinutes,
            Integer doorsBeforeMinutes) {}

    record OnlineBody(
            @NotBlank String provider,
            @Size(max = 500) String url,
            @Size(max = 500) String instructions,
            Instant revealAt) {}

    record VenueBody(UUID locationId, UUID placeId, OnlineBody online) {}

    record SettingsBody(
            @NotBlank String refundPolicy,
            @Size(max = 500) String refundPolicyText,
            @Min(0) @Max(25) Integer minAge,
            @Min(1) @Max(500) int maxTicketsPerOrder,
            boolean waitlist,
            boolean transfers,
            boolean askMarketingConsent) {}

    record SubmitBody(Instant publishAt) {}

    private final Events events;

    OrgEventsController(Events events) {
        this.events = events;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(MANAGE);
    }

    private static OrgAccess publish() {
        return OrgAccess.current().require(PUBLISH);
    }

    record Venues(List<Events.SharedVenue> items) {}

    @GetMapping("/v1/orgs/{orgId}/event-venues")
    Venues venues(@PathVariable UUID orgId, @RequestParam(required = false) String q) {
        manage();
        return new Venues(events.sharedVenues(q, 30));
    }

    @GetMapping("/v1/orgs/{orgId}/events")
    Events.Page list(
            @PathVariable UUID orgId,
            @RequestParam(required = false) Events.Tab tab,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        int size = limit == null ? 20 : Math.max(1, Math.min(limit, 100));
        return events.list(manage().orgId(), tab == null ? Events.Tab.UPCOMING : tab, cursor, size);
    }

    @PostMapping("/v1/orgs/{orgId}/events")
    @ResponseStatus(HttpStatus.CREATED)
    Events.Detail create(@PathVariable UUID orgId, @Valid @RequestBody NewEventBody body) {
        OrgAccess access = manage();
        return events.create(
                access.orgId(),
                access.userId(),
                new Events.NewEvent(body.title(), body.category(), body.kind(), body.sourceLanguage()));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}")
    Events.Detail get(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return events.get(manage().orgId(), eventId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/translations/{language}")
    Events.Detail translation(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable String language,
            @Valid @RequestBody TranslationBody body) {
        OrgAccess access = manage();
        return events.saveTranslation(
                access.orgId(),
                access.userId(),
                eventId,
                language,
                new Events.Translation(
                        body.title(),
                        body.summary(),
                        body.description(),
                        Boolean.TRUE.equals(body.machineTranslated())));
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/content")
    Events.Detail content(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody Events.Content body) {
        OrgAccess access = manage();
        return events.saveContent(access.orgId(), access.userId(), eventId, body);
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/settings")
    Events.Detail settings(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody SettingsBody body) {
        OrgAccess access = manage();
        return events.saveSettings(
                access.orgId(),
                access.userId(),
                eventId,
                new Events.Settings(
                        body.refundPolicy(),
                        body.refundPolicyText(),
                        body.minAge(),
                        body.maxTicketsPerOrder(),
                        body.waitlist(),
                        body.transfers(),
                        body.askMarketingConsent()));
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/cover")
    Events.Detail cover(@PathVariable UUID orgId, @PathVariable UUID eventId, @RequestBody CoverBody body) {
        OrgAccess access = manage();
        return events.saveCover(access.orgId(), access.userId(), eventId, body.fileId(), body.altText());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/schedule")
    Events.Detail schedule(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody ScheduleBody body) {
        OrgAccess access = manage();
        return events.saveSchedule(
                access.orgId(),
                access.userId(),
                eventId,
                new Events.Schedule(body.startsAt(), body.endsAt(), body.timezone(), body.doorsOpenAt()),
                Instant.now());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/pattern")
    Events.Detail pattern(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody PatternBody body) {
        OrgAccess access = manage();
        return events.savePattern(
                access.orgId(),
                access.userId(),
                eventId,
                new Events.Pattern(
                        body.frequency(),
                        body.interval(),
                        body.weekdays(),
                        body.startsOn(),
                        body.until(),
                        body.count(),
                        body.skip(),
                        body.timezone(),
                        body.startTime(),
                        body.durationMinutes(),
                        body.closesAt(),
                        body.slotMinutes(),
                        body.doorsBeforeMinutes()),
                Instant.now());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/venue")
    Events.Detail venue(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody VenueBody body) {
        OrgAccess access = manage();
        Events.Online online = body.online() == null
                ? null
                : new Events.Online(
                        body.online().provider(),
                        body.online().url(),
                        body.online().instructions(),
                        body.online().revealAt());
        return events.saveVenue(
                access.orgId(), access.userId(), eventId, new Events.Venue(body.locationId(), body.placeId(), online));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/submit")
    Events.Detail submit(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @RequestBody(required = false) SubmitBody body) {
        OrgAccess access = publish();
        return events.submit(
                access.orgId(), access.userId(), eventId, body == null ? null : body.publishAt(), Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/withdraw")
    Events.Detail withdraw(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = publish();
        return events.withdraw(access.orgId(), access.userId(), eventId);
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}")
    ResponseEntity<Void> delete(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = manage();
        events.delete(access.orgId(), access.userId(), eventId);
        return ResponseEntity.noContent().build();
    }
}
