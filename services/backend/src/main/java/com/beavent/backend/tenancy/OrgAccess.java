package com.beavent.backend.tenancy;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The caller's verified membership in the organization named by the request path ({@code /v1/orgs/{orgId}/...}).
 * Bound for the request by the tenancy module after it checked the membership; the database context is narrowed to
 * the same organization at the same time, so row-level security and these checks always agree.
 *
 * @param permissions organization permission codes of the member's role (owners hold every permission)
 * @param locationIds the locations the member may work in; ignored when {@code allLocations}
 * @param eventGrants what the member may do at one event (or one date) only, from their event assignments
 */
public record OrgAccess(
        UUID orgId,
        UUID userId,
        UUID memberId,
        String roleCode,
        boolean isOwner,
        Set<String> permissions,
        boolean allLocations,
        Set<UUID> locationIds,
        List<EventGrant> eventGrants) {

    /**
     * Permissions held for one event, or for one date of it when {@code occurrenceId} is set.
     *
     * @param permissions the permission codes of the assignment's {@link EventRole}
     */
    public record EventGrant(UUID eventId, UUID occurrenceId, Set<String> permissions) {
        public EventGrant {
            permissions = Set.copyOf(permissions);
        }
    }

    private static final ThreadLocal<OrgAccess> CURRENT = new ThreadLocal<>();

    public OrgAccess {
        permissions = Set.copyOf(permissions);
        locationIds = Set.copyOf(locationIds);
        eventGrants = List.copyOf(eventGrants);
    }

    /**
     * @throws IllegalStateException outside a {@code /v1/orgs/{orgId}/...} request
     */
    public static OrgAccess current() {
        OrgAccess access = CURRENT.get();
        if (access == null) {
            throw new IllegalStateException("No organization access bound: not a /v1/orgs/{orgId}/... request");
        }
        return access;
    }

    public boolean can(String permission) {
        return isOwner || permissions.contains(permission);
    }

    /** @throws ApiException {@link ProblemCode#FORBIDDEN} unless the member holds {@code permission} */
    public OrgAccess require(String permission) {
        if (!can(permission)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + permission + ").");
        }
        return this;
    }

    /** The permission for the whole event: from the organization role or from an assignment to the event. */
    public boolean canForEvent(String permission, UUID eventId) {
        return can(permission)
                || eventGrants.stream()
                        .anyMatch(g -> g.occurrenceId() == null
                                && g.eventId().equals(eventId)
                                && g.permissions().contains(permission));
    }

    /** The permission for one date of an event: held for the organization, the whole event, or that date. */
    public boolean canForOccurrence(String permission, UUID eventId, UUID occurrenceId) {
        return canForEvent(permission, eventId)
                || eventGrants.stream()
                        .anyMatch(g -> occurrenceId.equals(g.occurrenceId())
                                && g.eventId().equals(eventId)
                                && g.permissions().contains(permission));
    }

    /** The dates of {@code eventId} for which the member holds {@code permission} through an assignment to one date. */
    public Set<UUID> occurrencesWith(String permission, UUID eventId) {
        return eventGrants.stream()
                .filter(g -> g.occurrenceId() != null
                        && g.eventId().equals(eventId)
                        && g.permissions().contains(permission))
                .map(EventGrant::occurrenceId)
                .collect(Collectors.toSet());
    }

    /** @throws ApiException {@link ProblemCode#FORBIDDEN} unless the member holds {@code permission} for the event */
    public OrgAccess requireForEvent(String permission, UUID eventId) {
        if (!canForEvent(permission, eventId)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + permission + ").");
        }
        return this;
    }

    public boolean canAccessLocation(UUID locationId) {
        return allLocations || isOwner || locationIds.contains(locationId);
    }

    /** True if the member holds every permission in {@code wanted} (used to stop privilege escalation). */
    public boolean holdsAll(Set<String> wanted) {
        return isOwner || permissions.containsAll(wanted);
    }

    /** Binds {@code access} to the current thread until the returned handle is closed. Tenancy module only. */
    public static Binding bind(OrgAccess access) {
        CURRENT.set(access);
        return CURRENT::remove;
    }

    @FunctionalInterface
    public interface Binding extends AutoCloseable {
        @Override
        void close();
    }
}
