package com.beavent.backend.events.web;

import com.beavent.backend.events.DoorCounters;
import com.beavent.backend.events.internal.DoorStream;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.OrgAccess;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * The live counters of an event's door (plan 7.4): a snapshot of who is in and who is still expected, per date, ticket type
 * and gate, and a stream that says when to ask again. Needs {@code events.checkin} or {@code events.manage}, for the
 * organization, for this event, or for some of its dates through an assignment (a person assigned to dates sees those
 * dates' numbers only).
 */
@RestController
class OrgDoorCountersController {

    private final DoorCounters counters;
    private final DoorStream stream;

    OrgDoorCountersController(DoorCounters counters, DoorStream stream) {
        this.counters = counters;
        this.stream = stream;
    }

    /** The dates the person may see: {@code null} = all; else only those. */
    private static Set<UUID> scope(OrgAccess access, UUID eventId) {
        if (access.canForEvent(OrgDoorController.MANAGE, eventId)
                || access.canForEvent(OrgDoorController.CHECK_IN, eventId)) {
            return null;
        }
        Set<UUID> only = new HashSet<>(access.occurrencesWith(OrgDoorController.MANAGE, eventId));
        only.addAll(access.occurrencesWith(OrgDoorController.CHECK_IN, eventId));
        if (only.isEmpty()) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "Your role does not allow this (" + OrgDoorController.CHECK_IN + ").");
        }
        return only;
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/door/counters")
    ResponseEntity<DoorCounters.Snapshot> snapshot(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @RequestParam(required = false) UUID occurrenceId) {
        OrgAccess access = OrgAccess.current();
        Set<UUID> only = scope(access, eventId);
        if (occurrenceId != null && only != null && !only.contains(occurrenceId)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (events.checkin).");
        }
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(counters.snapshot(access.orgId(), eventId, occurrenceId, only));
    }

    /** Live updates (server-sent events: {@code ready}, then {@code changed} after each change; ask for the snapshot again). */
    @GetMapping(
            value = "/v1/orgs/{orgId}/events/{eventId}/door/counters/stream",
            produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter stream(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current();
        scope(access, eventId);
        // The event must be this organization's (a snapshot of nothing proves it exists and is theirs).
        counters.snapshot(access.orgId(), eventId, null, Set.of());
        return stream.subscribe(eventId);
    }
}
