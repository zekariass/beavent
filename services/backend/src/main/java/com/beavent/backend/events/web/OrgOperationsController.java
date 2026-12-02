package com.beavent.backend.events.web;

import com.beavent.backend.events.Attendees;
import com.beavent.backend.events.Lifecycle;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * What an organizer does while an event runs (plan 6.6): who is coming (the list and its spreadsheet), how it is selling,
 * and pausing, postponing and cancelling it, or taking one ticket back. Pausing, postponing and cancelling need {@code
 * events.publish}; taking a ticket back and the numbers need {@code events.manage}; the list needs {@code
 * events.attendees} (for the organization, for this event, or for some of its dates through an assignment), and the
 * spreadsheet also a fresh one-time code. Phone numbers and emails show only to those who may see customers' contact
 * details.
 */
@RestController
class OrgOperationsController {

    static final String ATTENDEES = "events.attendees";
    static final String CONTACT = "customers.contact_details";
    static final String REPORTS = "reports.view";

    record ReasonBody(@Size(max = 500) String reason) {}

    record PostponeBody(
            UUID occurrenceId,
            @NotNull Instant startsAt,
            @NotNull Instant endsAt,
            Instant doorsOpenAt,
            @Min(0) @Max(60) Integer refundWindowDays,
            @Size(max = 500) String reason) {}

    record CancelBody(UUID occurrenceId, @Size(max = 500) String reason) {}

    record VoidBody(@NotBlank @Size(max = 500) String reason) {}

    record Actions(List<Lifecycle.Action> items) {}

    private final Lifecycle lifecycle;
    private final Attendees attendees;

    OrgOperationsController(Lifecycle lifecycle, Attendees attendees) {
        this.lifecycle = lifecycle;
        this.attendees = attendees;
    }

    private static OrgAccess publish() {
        return OrgAccess.current().require(OrgEventsController.PUBLISH);
    }

    // --- pause, postpone, cancel -------------------------------------------------------------------------------

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/pause")
    Lifecycle.Action pause(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @Valid @RequestBody(required = false) ReasonBody body) {
        OrgAccess access = publish();
        return lifecycle.pause(
                access.orgId(), access.userId(), eventId, body == null ? null : body.reason(), Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/resume")
    Lifecycle.Action resume(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = publish();
        return lifecycle.resume(access.orgId(), access.userId(), eventId, Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/postpone")
    Lifecycle.Action postpone(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody PostponeBody body) {
        OrgAccess access = publish();
        return lifecycle.postpone(
                access.orgId(),
                access.userId(),
                eventId,
                body.occurrenceId(),
                body.startsAt(),
                body.endsAt(),
                body.doorsOpenAt(),
                body.refundWindowDays(),
                body.reason(),
                Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/cancel")
    Lifecycle.Action cancel(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @Valid @RequestBody(required = false) CancelBody body) {
        OrgAccess access = publish();
        return lifecycle.cancel(
                access.orgId(),
                access.userId(),
                eventId,
                body == null ? null : body.occurrenceId(),
                body == null ? null : body.reason(),
                Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/tickets/{ticketId}/void")
    Lifecycle.Action voidTicket(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID ticketId,
            @Valid @RequestBody VoidBody body) {
        OrgAccess access = OrgAccess.current().requireForEvent(OrgEventsController.MANAGE, eventId);
        return lifecycle.voidTicket(access.orgId(), access.userId(), eventId, ticketId, body.reason(), Instant.now());
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/lifecycle")
    Actions history(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current().requireForEvent(OrgEventsController.MANAGE, eventId);
        return new Actions(lifecycle.history(access.orgId(), eventId));
    }

    // --- who is coming ------------------------------------------------------------------------------------------

    /** The dates the person may see: {@code null} = all; else only those they are assigned to. */
    private static Set<UUID> scope(OrgAccess access, UUID eventId) {
        if (access.canForEvent(ATTENDEES, eventId) || access.canForEvent(OrgEventsController.MANAGE, eventId)) {
            return null;
        }
        Set<UUID> only = new HashSet<>(access.occurrencesWith(ATTENDEES, eventId));
        only.addAll(access.occurrencesWith(OrgEventsController.MANAGE, eventId));
        if (only.isEmpty()) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + ATTENDEES + ").");
        }
        return only;
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/attendees")
    ResponseEntity<Attendees.Page> list(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @RequestParam(required = false) UUID occurrenceId,
            @RequestParam(required = false) UUID ticketTypeId,
            @RequestParam(required = false) @Size(max = 100) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Boolean checkedIn,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        OrgAccess access = OrgAccess.current();
        Set<UUID> only = scope(access, eventId);
        int size = limit == null ? 50 : Math.max(1, Math.min(limit, 200));
        Attendees.Page page = attendees.list(
                access.orgId(),
                eventId,
                only,
                new Attendees.Filter(occurrenceId, ticketTypeId, q, status, checkedIn),
                access.can(CONTACT),
                cursor,
                size);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(page);
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/attendees/export")
    ResponseEntity<byte[]> export(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @RequestParam(required = false) UUID occurrenceId,
            @RequestParam(required = false) UUID ticketTypeId,
            @RequestParam(required = false) @Size(max = 100) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Boolean checkedIn) {
        OrgAccess access = OrgAccess.current();
        Set<UUID> only = scope(access, eventId);
        Assurance.requireStepUp();
        String csv = attendees.export(
                access.orgId(),
                access.userId(),
                eventId,
                only,
                new Attendees.Filter(occurrenceId, ticketTypeId, q, status, checkedIn),
                access.can(CONTACT));
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .cacheControl(CacheControl.noStore())
                .header("Content-Disposition", "attachment; filename=\"attendees-" + eventId + ".csv\"")
                .body(csv.getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/sales")
    ResponseEntity<Attendees.SalesReport> sales(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current();
        if (!access.canForEvent(OrgEventsController.MANAGE, eventId) && !access.canForEvent(REPORTS, eventId)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + REPORTS + ").");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(attendees.sales(access.orgId(), eventId));
    }
}
