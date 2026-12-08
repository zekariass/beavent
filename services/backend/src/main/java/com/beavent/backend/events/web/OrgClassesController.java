package com.beavent.backend.events.web;

import com.beavent.backend.events.Classes;
import com.beavent.backend.scheduling.ClassLedger;
import com.beavent.backend.team.Rota;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.transaction.support.TransactionTemplate;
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
    private final Rota rota;
    private final TransactionTemplate transactions;

    OrgClassesController(Classes classes, Rota rota, TransactionTemplate transactions) {
        this.classes = classes;
        this.rota = rota;
        this.transactions = transactions;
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

    /** A date of the class when the instructor is not working (a warning: the organizer may still go ahead). */
    record OutsideHours(UUID occurrenceId, Instant startsAt, Instant endsAt) {}

    /**
     * What a setup would clash with ({@code ok}, {@code clashes}), and, as a warning only, the dates when the
     * instructor has no working time ({@code outsideHours}): a class made outside the person's rota is allowed.
     */
    record Clashes(boolean ok, List<ClassLedger.Clash> clashes, List<OutsideHours> outsideHours) {}

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/class/check")
    Clashes check(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody SetupBody body) {
        OrgAccess access = manage();
        Instant now = Instant.now();
        Classes.Check c = classes.check(access.orgId(), eventId, setup(body), now);
        return new Clashes(
                c.ok(),
                c.clashes(),
                outsideHours(
                        body.locationId(), body.instructorStaffId(), classes.get(access.orgId(), eventId, now), now));
    }

    /** The dates still to come that the instructor's working time (pattern and shifts, less time off) does not cover. */
    private List<OutsideHours> outsideHours(UUID locationId, UUID staffId, Classes.View view, Instant now) {
        List<Classes.DateView> dates = view.dates().stream()
                .filter(d -> !"CANCELLED".equals(d.status()) && d.endsAt().isAfter(now))
                .toList();
        if (dates.isEmpty()) {
            return List.of();
        }
        LocalDate first = dates.stream()
                .map(d -> d.startsAt().atZone(ZoneOffset.UTC).toLocalDate())
                .min(Comparator.naturalOrder())
                .orElseThrow();
        LocalDate last = dates.stream()
                .map(d -> d.endsAt().atZone(ZoneOffset.UTC).toLocalDate())
                .max(Comparator.naturalOrder())
                .orElseThrow();
        List<Rota.Interval> working = new ArrayList<>();
        for (LocalDate from = first; !from.isAfter(last); from = from.plusDays(61)) {
            LocalDate start = from;
            LocalDate end = start.plusDays(60).isAfter(last) ? last : start.plusDays(60);
            transactions.execute(status -> {
                for (Rota.Day day : rota.schedule(List.of(staffId), locationId, start, end)) {
                    working.addAll(day.intervals());
                }
                return null;
            });
        }
        working.sort(Comparator.comparing(Rota.Interval::startsAt));
        // Back-to-back and overlapping intervals are one stretch of working time.
        List<Instant[]> stretches = new ArrayList<>();
        for (Rota.Interval i : working) {
            Instant[] last0 = stretches.isEmpty() ? null : stretches.getLast();
            if (last0 != null && !i.startsAt().isAfter(last0[1])) {
                if (i.endsAt().isAfter(last0[1])) last0[1] = i.endsAt();
            } else {
                stretches.add(new Instant[] {i.startsAt(), i.endsAt()});
            }
        }
        List<OutsideHours> out = new ArrayList<>();
        for (Classes.DateView d : dates) {
            boolean covered =
                    stretches.stream().anyMatch(s -> !s[0].isAfter(d.startsAt()) && !s[1].isBefore(d.endsAt()));
            if (!covered) out.add(new OutsideHours(d.occurrenceId(), d.startsAt(), d.endsAt()));
        }
        return out;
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
