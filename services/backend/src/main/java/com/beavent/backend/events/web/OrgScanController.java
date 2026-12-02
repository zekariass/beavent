package com.beavent.backend.events.web;

import com.beavent.backend.events.Scanning;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.tenancy.OrgAccess;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * What door staff ask of an event while it runs (plan 7.3): find a ticket by hand by a part of the holder's name, the end
 * of their phone number or the serial, and see the tickets two devices both admitted. Needs {@code events.checkin} (or
 * {@code events.manage}) for the organization, for this event, or for some of its dates through an assignment: a person
 * assigned to dates sees those dates' tickets only. Staff admit a ticket they found by sending its serial as a scan from
 * their paired device, so a manual entry is recorded exactly like a scanned one.
 */
@RestController
class OrgScanController {

    record Hits(List<Scanning.TicketHit> items) {}

    record Conflicts(List<Scanning.Conflict> items) {}

    private static final int SEARCHES_PER_MINUTE = 60;

    private final Scanning scanning;
    private final RateLimiter rateLimiter;

    OrgScanController(Scanning scanning, RateLimiter rateLimiter) {
        this.scanning = scanning;
        this.rateLimiter = rateLimiter;
    }

    /** The dates the person may work: {@code null} = all; else only those. */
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

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/door/tickets")
    ResponseEntity<Hits> search(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @RequestParam String q,
            @RequestParam(defaultValue = "20") int limit) {
        OrgAccess access = OrgAccess.current();
        Set<UUID> only = scope(access, eventId);
        rateLimiter.hit("door-search:user:" + access.userId(), SEARCHES_PER_MINUTE, Duration.ofMinutes(1));
        return noStore(new Hits(scanning.search(access.orgId(), eventId, only, q, limit)));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/door/conflicts")
    ResponseEntity<Conflicts> conflicts(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current();
        return noStore(new Conflicts(scanning.conflicts(access.orgId(), eventId, scope(access, eventId))));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
