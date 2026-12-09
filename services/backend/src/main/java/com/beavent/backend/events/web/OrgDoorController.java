package com.beavent.backend.events.web;

import com.beavent.backend.events.Doors;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.EventRole;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The door of an organization's event (plan 7.1): scanner devices and the people assigned to work the event.
 *
 * <p>Seeing devices needs {@code events.checkin} or {@code events.manage}; registering, re-issuing a code and revoking
 * need {@code events.manage}; each either for the organization or for this event (or the device's date) through an
 * assignment. Assigning staff needs {@code events.manage} for the whole organization, and cannot hand out more than
 * the person assigning holds.
 */
@RestController
class OrgDoorController {

    static final String MANAGE = "events.manage";
    static final String CHECK_IN = "events.checkin";

    record DeviceBody(
            @NotBlank @Size(max = 80) String name,
            UUID occurrenceId,
            Boolean offlineEnabled,
            @Size(max = 40) String gateName,
            @Size(max = 60) String staffName,
            Boolean forMe) {}

    record RevokeBody(@Size(max = 200) String reason) {}

    record AssignmentBody(
            @NotNull UUID memberId, @NotBlank String role, UUID occurrenceId, Instant validFrom, Instant validUntil) {}

    record Devices(List<Doors.Device> items) {}

    record Staff(List<Doors.Assignment> items) {}

    private final Doors doors;

    OrgDoorController(Doors doors) {
        this.doors = doors;
    }

    private static ApiException forbidden(String permission) {
        return new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + permission + ").");
    }

    /** Some right to manage this event's devices: for the event, or for one of its dates. */
    private static void requireAnyManage(OrgAccess access, UUID eventId) {
        if (!access.canForEvent(MANAGE, eventId)
                && access.occurrencesWith(MANAGE, eventId).isEmpty()) {
            throw forbidden(MANAGE);
        }
    }

    /** The right to manage devices of this scope: the whole event, or the one date. */
    private static void requireManage(OrgAccess access, UUID eventId, UUID occurrenceId) {
        boolean allowed = occurrenceId == null
                ? access.canForEvent(MANAGE, eventId)
                : access.canForOccurrence(MANAGE, eventId, occurrenceId);
        if (!allowed) {
            throw forbidden(MANAGE);
        }
    }

    /**
     * The organization's events the caller may run the door for, by organization role or by assignment, for a door-only
     * member who cannot list events ({@code GET /events} needs {@code events.manage}). Open to every member: what comes
     * back is limited to what the member holds a door right on, and is empty for a member with none.
     */
    @GetMapping("/v1/orgs/{orgId}/door-events")
    ResponseEntity<Doors.DoorEventPage> doorEvents(
            @PathVariable UUID orgId,
            @RequestParam(required = false, defaultValue = "25") int limit,
            @RequestParam(required = false) String cursor) {
        OrgAccess access = OrgAccess.current();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(doors.doorEvents(access, Instant.now(), limit, cursor));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/devices")
    Devices list(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current();
        Set<UUID> only = null;
        if (!access.canForEvent(MANAGE, eventId) && !access.canForEvent(CHECK_IN, eventId)) {
            // Assigned to some dates only: those dates' devices.
            only = new HashSet<>(access.occurrencesWith(MANAGE, eventId));
            only.addAll(access.occurrencesWith(CHECK_IN, eventId));
            if (only.isEmpty()) {
                throw forbidden(CHECK_IN);
            }
        }
        return new Devices(doors.devices(access.orgId(), eventId, only));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/devices")
    @ResponseStatus(HttpStatus.CREATED)
    Doors.Registration register(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody DeviceBody body) {
        OrgAccess access = OrgAccess.current();
        requireManage(access, eventId, body.occurrenceId());
        return doors.register(
                access.orgId(),
                access.userId(),
                eventId,
                new Doors.NewDevice(
                        body.name(),
                        body.occurrenceId(),
                        body.offlineEnabled(),
                        body.gateName(),
                        body.staffName(),
                        body.forMe()));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/devices/{deviceId}/pairing-code")
    Doors.Registration newCode(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID deviceId) {
        OrgAccess access = OrgAccess.current();
        requireAnyManage(access, eventId);
        requireManage(
                access, eventId, doors.device(access.orgId(), eventId, deviceId).occurrenceId());
        return doors.newPairingCode(access.orgId(), access.userId(), eventId, deviceId);
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/devices/{deviceId}/revoke")
    Doors.Device revoke(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID deviceId,
            @Valid @RequestBody(required = false) RevokeBody body) {
        OrgAccess access = OrgAccess.current();
        requireAnyManage(access, eventId);
        requireManage(
                access, eventId, doors.device(access.orgId(), eventId, deviceId).occurrenceId());
        return doors.revoke(access.orgId(), access.userId(), eventId, deviceId, body == null ? null : body.reason());
    }

    // --- staff ----------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/staff")
    Staff staff(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        OrgAccess access = OrgAccess.current().requireForEvent(MANAGE, eventId);
        return new Staff(doors.staff(access.orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/staff")
    @ResponseStatus(HttpStatus.CREATED)
    Doors.Assignment assign(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody AssignmentBody body) {
        OrgAccess access = OrgAccess.current().require(MANAGE);
        EventRole role;
        try {
            role = EventRole.valueOf(body.role());
        } catch (IllegalArgumentException e) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED, "The role must be EVENT_MANAGER, CHECK_IN or BOX_OFFICE.");
        }
        // Nobody hands out what they do not hold themselves.
        if (!access.holdsAll(role.permissions())) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "You cannot give a role with permissions you do not hold yourself.");
        }
        return doors.assign(
                access.orgId(),
                access.userId(),
                eventId,
                new Doors.NewAssignment(
                        body.memberId(), role.name(), body.occurrenceId(), body.validFrom(), body.validUntil()));
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/staff/{assignmentId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unassign(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID assignmentId) {
        OrgAccess access = OrgAccess.current().require(MANAGE);
        doors.unassign(access.orgId(), access.userId(), eventId, assignmentId);
    }
}
