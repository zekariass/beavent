package com.beavent.backend.tenancy;

import java.util.Set;

/**
 * What a person assigned to one event (or one date of it) may do there, on top of their organization role (plan 7.1).
 * The assignment is a row of {@code events.staff_assignments}; the permission codes are the ordinary organization
 * ones, but granted for that event only.
 */
public enum EventRole {
    /** Runs the door of one event: registers devices and sees who is staffing it. */
    EVENT_MANAGER(Set.of("events.manage", "events.attendees", "events.checkin")),
    /** Scans tickets at the door. */
    CHECK_IN(Set.of("events.checkin")),
    /** Scans and sells at the box office (plan 7.5). */
    BOX_OFFICE(Set.of("events.checkin", "pos.sell", "pos.cash_drawer")),
    SUPPORT(Set.of("events.attendees")),
    HOST(Set.of("events.attendees", "events.checkin"));

    private final Set<String> permissions;

    EventRole(Set<String> permissions) {
        this.permissions = permissions;
    }

    public Set<String> permissions() {
        return permissions;
    }
}
