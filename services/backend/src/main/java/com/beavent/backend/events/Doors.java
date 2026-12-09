package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * The door of an event (plan Stage 7). Step 7.1: the scanner devices of an event or one of its dates, and the people
 * assigned to work it. A device is registered by someone with permission and gets a one-time pairing code; the device
 * itself exchanges the code for a credential ({@link #pair}), which is kept only as a hash, expires and can be revoked.
 * Later steps (7.2 manifest, 7.3 scanning) authenticate a request with {@link #authenticate} and act inside the
 * {@link DeviceSession}'s scope.
 *
 * <p>Whoever calls the organization-side methods has checked the permission (see {@code OrgDoorController}).
 */
public interface Doors {

    /**
     * @param status {@code PENDING} (a pairing code is waiting), {@code PAIRING_EXPIRED} (the code ran out; ask for
     *     another), {@code ACTIVE}, {@code EXPIRED} (the credential ran out) or {@code REVOKED}
     * @param occurrenceId the one date the device works; {@code null} = every date of the event
     * @param gateName the gate it works ("North gate"), if one was given; devices with the same gate count together
     * @param staffName who works this phone, as the door team shows a name ("Abel T."); {@code null} when not known
     */
    record Device(
            UUID id,
            String name,
            UUID eventId,
            UUID occurrenceId,
            String status,
            boolean offlineEnabled,
            String platform,
            String appVersion,
            Instant pairingExpiresAt,
            Instant pairedAt,
            Instant credentialExpiresAt,
            Instant lastSeenAt,
            Instant revokedAt,
            String revokeReason,
            UUID registeredBy,
            Instant createdAt,
            String gateName,
            String staffName) {}

    /**
     * @param staffName who will work the phone, typed by the person registering it; wins over {@code forMe}
     * @param forMe the person registering the phone is the one who will scan with it: their short name (given name and
     *     an initial) is kept as the staff member
     */
    record NewDevice(
            String name, UUID occurrenceId, Boolean offlineEnabled, String gateName, String staffName, Boolean forMe) {}

    /** A device just registered, or given a new code: the code is in no other answer. */
    record Registration(Device device, String pairingCode, Instant pairingExpiresAt) {}

    /**
     * What the device sends to exchange its code.
     *
     * @param gateName the gate the person at the door says this phone is at; kept only when the registration did not
     *     name one
     * @param staffName who works this phone, as typed on it ("Abel T."); kept only when the registration did not name one
     */
    record Pairing(
            String code,
            String installationId,
            String platform,
            String appVersion,
            String gateName,
            String staffName) {}

    /** What the device gets: the credential is shown once. */
    record Paired(Device device, String credential, Instant credentialExpiresAt, EventSummary event) {}

    /**
     * @param timezone the IANA zone of the event's place: the zone of the device's own date, else of the date under way
     *     or next (an event of several dates has one zone in practice); times elsewhere in the answers stay UTC
     */
    record EventSummary(UUID id, String title, String timezone) {}

    /** An authenticated device: where it works. Outside this scope it may do nothing. */
    record DeviceSession(
            UUID deviceId,
            UUID orgId,
            UUID eventId,
            UUID occurrenceId,
            boolean offlineEnabled,
            Instant credentialExpiresAt) {}

    /** What a device sees of itself (and the server's clock, to notice a wrong phone clock). */
    record DeviceSelf(Device device, EventSummary event, Instant serverTime) {}

    /**
     * @param onlyOccurrences {@code null} = every device of the event; else the devices of those dates only
     */
    List<Device> devices(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences);

    Registration register(UUID orgId, UUID userId, UUID eventId, NewDevice device);

    /** A new pairing code for a device that is not paired yet; the old code stops working. */
    Registration newPairingCode(UUID orgId, UUID userId, UUID eventId, UUID deviceId);

    /** The device of the event, for checking whose it is before changing it. */
    Device device(UUID orgId, UUID eventId, UUID deviceId);

    /** Takes the device out of use; its credential stops working at once. Revoking twice is not an error. */
    Device revoke(UUID orgId, UUID userId, UUID eventId, UUID deviceId, String reason);

    /**
     * The device exchanges its pairing code for a credential. An installation that already holds a credential of the
     * same organization gets this one instead (the older device record is revoked).
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for a code that is wrong, used or expired
     */
    Paired pair(Pairing pairing);

    /**
     * The device behind a credential ({@code Authorization: Device <credential>}).
     *
     * @throws com.beavent.backend.platform.ApiException {@code UNAUTHENTICATED} when the credential is unknown,
     *     revoked or expired
     */
    DeviceSession authenticate(String credential);

    DeviceSelf self(DeviceSession session);

    // --- staff ----------------------------------------------------------------------------------------------

    /**
     * @param role {@code EVENT_MANAGER}, {@code CHECK_IN} or {@code BOX_OFFICE}
     * @param occurrenceId one date of the event; {@code null} = the whole event
     * @param validFrom when it starts to hold (default: now)
     * @param validUntil when it stops holding; {@code null} = until removed
     */
    record NewAssignment(UUID memberId, String role, UUID occurrenceId, Instant validFrom, Instant validUntil) {}

    record Assignment(
            UUID id,
            UUID memberId,
            UUID userId,
            String name,
            String role,
            UUID eventId,
            UUID occurrenceId,
            Instant validFrom,
            Instant validUntil,
            boolean active,
            Instant createdAt) {}

    List<Assignment> staff(UUID orgId, UUID eventId);

    /** One date an assignment reaches. */
    record MyDate(UUID occurrenceId, Instant startsAt, Instant endsAt, String timezone, String status) {}

    /**
     * What one assignment gives the signed-in person: where, as which role, and which dates are still to work.
     *
     * @param occurrenceId the one date the assignment is for; {@code null} = every date of the event
     * @param permissions what the role allows for this event (the organization's permission codes)
     * @param validUntil when the assignment stops holding; {@code null} = until removed
     * @param dates the dates it reaches that are not over (a day's grace after the end) or cancelled, soonest first
     */
    record MyAssignment(
            UUID id,
            UUID orgId,
            String orgName,
            UUID eventId,
            String eventTitle,
            String eventStatus,
            UUID occurrenceId,
            String role,
            List<String> permissions,
            Instant validFrom,
            Instant validUntil,
            List<MyDate> dates) {}

    /**
     * The events the person is assigned to work right now ({@code my door events}), in every organization they belong
     * to: only assignments that hold now, for an event that is not over, with at least one date left. Soonest first.
     */
    List<MyAssignment> myAssignments(UUID userId, Instant now);

    /**
     * An event of the organization the person may run the door for.
     *
     * @param status the event's status ({@code PUBLISHED}, {@code SALES_PAUSED}, {@code COMPLETED}; may grow)
     * @param timezone the IANA zone of the first date listed
     * @param scope how the right is held: {@code ORGANIZATION} (by the organization role), {@code EVENT} (assigned to
     *     the whole event) or {@code DATES} (assigned to some dates only; may grow)
     * @param permissions the door permissions held for it ({@code events.manage}, {@code events.checkin}, {@code
     *     pos.sell}, {@code pos.cash_drawer}), sorted
     * @param dates the dates the person may work that are not over (a day's grace after the end) or cancelled, soonest
     *     first (up to 14)
     */
    record DoorEvent(
            UUID id,
            String title,
            String status,
            String timezone,
            String scope,
            List<String> permissions,
            List<MyDate> dates) {}

    record DoorEventPage(List<DoorEvent> items, String nextCursor) {}

    /**
     * The events of the organization the caller may run the door for, by organization role or by assignment: published
     * (on sale or sales paused) with a date not over, or any event with a date within a day before to a day after
     * {@code now}. Never drafts, cancelled events, other organizations' events or events the caller holds no door
     * permission for. Soonest first.
     *
     * @param access the caller's verified access to the organization
     * @param limit at most this many events (1 to 100)
     * @param cursor from the previous page, or {@code null}
     */
    DoorEventPage doorEvents(com.beavent.backend.tenancy.OrgAccess access, Instant now, int limit, String cursor);

    Assignment assign(UUID orgId, UUID userId, UUID eventId, NewAssignment assignment);

    void unassign(UUID orgId, UUID userId, UUID eventId, UUID assignmentId);
}
