package com.beavent.backend.events.web;

import com.beavent.backend.events.Doors;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * What the signed-in person works at the door (plan 7.1, "my door events"): the events and dates they are assigned to
 * across the organizations they belong to, so the business app can offer them, and nothing else, to a door-only member.
 * Own data only, so there is no permission to hold; it is never cached.
 */
@RestController
class MeDoorController {

    record DoorAssignments(List<Doors.MyAssignment> items) {}

    private final Doors doors;

    MeDoorController(Doors doors) {
        this.doors = doors;
    }

    @GetMapping("/v1/me/door-assignments")
    ResponseEntity<DoorAssignments> mine(@AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new DoorAssignments(doors.myAssignments(userId, Instant.now())));
    }
}
