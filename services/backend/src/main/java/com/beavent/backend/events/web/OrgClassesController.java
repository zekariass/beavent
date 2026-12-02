package com.beavent.backend.events.web;

import com.beavent.backend.events.Classes;
import com.beavent.backend.scheduling.ClassLedger;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** An organizer sets the place, instructor and room of a class series, and changes one date (plan 6.7). */
@RestController
class OrgClassesController {

    static final String MANAGE = "events.manage";

    record SetupBody(
            @NotNull UUID locationId,
            @NotNull UUID instructorStaffId,
            @NotNull UUID roomResourceId,
            @Min(1) @Max(5000) Integer capacity) {}

    record DateBody(UUID instructorStaffId, UUID roomResourceId) {}

    private final Classes classes;

    OrgClassesController(Classes classes) {
        this.classes = classes;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(MANAGE);
    }

    private static Classes.Setup setup(SetupBody body) {
        return new Classes.Setup(body.locationId(), body.instructorStaffId(), body.roomResourceId(), body.capacity());
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/class")
    Classes.View get(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return classes.get(manage().orgId(), eventId, Instant.now());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/class")
    Classes.View save(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody SetupBody body) {
        OrgAccess access = manage();
        return classes.save(access.orgId(), access.userId(), eventId, setup(body), Instant.now());
    }

    record Clashes(boolean ok, List<ClassLedger.Clash> clashes) {}

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/class/check")
    Clashes check(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody SetupBody body) {
        Classes.Check c = classes.check(manage().orgId(), eventId, setup(body), Instant.now());
        return new Clashes(c.ok(), c.clashes());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/class/dates/{occurrenceId}")
    Classes.View changeDate(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID occurrenceId,
            @Valid @RequestBody DateBody body) {
        OrgAccess access = manage();
        return classes.changeDate(
                access.orgId(),
                access.userId(),
                eventId,
                occurrenceId,
                new Classes.Change(body.instructorStaffId(), body.roomResourceId()),
                Instant.now());
    }
}
