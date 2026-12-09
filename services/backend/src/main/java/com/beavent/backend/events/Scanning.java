package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Scanning at the door (plan steps 7.2 and 7.3). The server is authoritative: a device scans online (a batch of one) or
 * offline against the manifest it downloaded and submits what it did later; the server decides each scan's result,
 * records it once (the device's own scan id makes sending again harmless) and keeps who is inside. The contract with the
 * device is {@code docs/10-door-manifest-and-scan-sync.md}.
 *
 * <p>The device-side methods take the {@link Doors.DeviceSession} of an authenticated device and act only inside its
 * scope. The staff-side methods ({@link #search}, {@link #conflicts}) are called after the controller checked the
 * permission; {@code onlyOccurrences} narrows them to the dates the person is assigned to.
 */
public interface Scanning {

    // --- 7.2 manifest -------------------------------------------------------------------------------------------

    /** The key a device verifies manifests with. */
    record ManifestKey(String keyId, String algorithm, String publicKey) {}

    /**
     * One ticket of the manifest. A device keeps one entry per {@code ticketId}: a later entry for the same ticket
     * replaces the earlier (a ticket taken back, or given a new QR).
     *
     * @param status {@code VALID} or taken back ({@code REFUNDED}, {@code CANCELLED}, {@code VOID}): a taken-back ticket
     *     is rejected offline with {@code VOID}
     * @param occurrenceId the one date it admits to; {@code null} = every date
     */
    record ManifestEntry(
            UUID ticketId,
            String hash,
            String serial,
            String status,
            UUID occurrenceId,
            int credentialVersion,
            long seq) {}

    /**
     * A date the device may work, so it can tell a wrong date or a gate not yet open without the server.
     *
     * @param timezone the IANA zone of the date's place, to show its times (they stay UTC here); display only, so it is
     *     not part of the signed digest line
     */
    record ManifestOccurrence(
            UUID id,
            String startsAt,
            String endsAt,
            String doorsOpenAt,
            boolean allowReentry,
            String status,
            String timezone) {}

    /**
     * A signed slice of the tickets of the device's scope.
     *
     * @param since the version the device asked from
     * @param version the version the device holds once it applied this slice; ask {@code since=version} next
     * @param full the entries are the whole manifest: drop what was held before (a first download, or a version the
     *     server does not know)
     * @param hasMore the slice was cut at the limit: ask again from {@code version} before relying on it
     * @param digest SHA-256 (hex) over the lines of {@code occurrences} and {@code entries}, see the contract
     * @param signature base64 Ed25519 signature over the header text, see the contract
     */
    record Manifest(
            String format,
            String keyId,
            UUID deviceId,
            UUID eventId,
            UUID occurrenceId,
            long since,
            long version,
            boolean full,
            boolean hasMore,
            String generatedAt,
            List<ManifestOccurrence> occurrences,
            List<ManifestEntry> entries,
            String digest,
            String signature) {}

    ManifestKey manifestKey();

    /**
     * @param since the version the device holds ({@code 0} = nothing)
     * @param limit most entries in this answer
     * @throws com.beavent.backend.platform.ApiException {@code FORBIDDEN} when the device is not set up for offline use
     */
    Manifest manifest(Doors.DeviceSession session, long since, int limit);

    // --- 7.3 scans ------------------------------------------------------------------------------------------------

    /**
     * What the device submits. Exactly one of {@code credentialHash} (SHA-256 hex of the QR text, which is all an
     * offline device keeps), {@code qr} (the QR text, from a device that is online) and {@code serial} (typed by hand)
     * names the ticket.
     *
     * @param clientScanId made on the device; sending the same scan again returns the first answer
     * @param scannedAt the device's clock; used to judge scans made offline
     * @param direction {@code IN} (default) or {@code OUT}
     * @param occurrenceId the date being worked, for a device that works every date of the event; without it the
     *     server takes the only date of the event, or the date that is open at {@code scannedAt}
     * @param offline the device had no connection when it scanned
     * @param deviceResult what the device decided itself; two offline devices that both said {@code ADMITTED} for
     *     one ticket is a conflict
     */
    record ScanInput(
            UUID clientScanId,
            String credentialHash,
            String qr,
            String serial,
            Instant scannedAt,
            String direction,
            UUID occurrenceId,
            String gate,
            boolean offline,
            String deviceResult) {}

    record ScannedTicket(
            UUID id,
            String serial,
            String status,
            String holderName,
            Map<String, String> ticketType,
            UUID occurrenceId,
            int admissionIndex) {}

    /**
     * The admission that came first for a ticket: when, where and by whom ("who entered, at which gate"). Every part but
     * the time is optional, because a scan from before the staff name was kept has no name, and a gate may be unnamed.
     *
     * @param at when the person was let in (UTC; the device's clock for a scan made offline)
     * @param timezone the IANA zone of the date's place, to show {@code at}
     * @param gate the gate (or the device's name) the scan was made at
     * @param staffName the staff member as the door team shows a name ("Abel T."); never a phone number or an address
     */
    record EarlierAdmission(Instant at, String timezone, String gate, String staffName) {}

    /**
     * The server's decision.
     *
     * @param result one of {@code ADMITTED}, {@code READMITTED}, {@code EXITED}, {@code ALREADY_INSIDE} (a duplicate:
     *     the ticket's entry is used), {@code NOT_FOUND} (unknown), {@code WRONG_OCCURRENCE} (wrong date), {@code VOID}
     *     (taken back), {@code NOT_YET_OPEN}, {@code CONFLICT}; {@code null} when {@code error} is set
     * @param detail the reason when the result alone does not say it
     * @param replay this scan was received before; the answer is the first one
     * @param error the scan could not be judged and was not recorded ({@code OCCURRENCE_UNKNOWN})
     * @param earlierAdmission for {@code ALREADY_INSIDE} and {@code CONFLICT}: the admission that came first; absent
     *     otherwise
     */
    record ScanResult(
            UUID clientScanId,
            UUID scanId,
            String result,
            String detail,
            boolean replay,
            String error,
            ScannedTicket ticket,
            Instant firstAdmittedAt,
            int entryCount,
            EarlierAdmission earlierAdmission) {}

    record ScanReport(List<ScanResult> results, Instant serverTime) {}

    /** Records the batch; the answers are in the order of {@code scans}. */
    ScanReport scan(Doors.DeviceSession session, List<ScanInput> scans);

    // --- 7.3 manual lookup and conflicts
    // ---------------------------------------------------------------------------------

    /**
     * @param phoneHint the last digits of the phone only
     * @param admission {@code NONE}, {@code INSIDE} or {@code OUTSIDE}
     * @param firstAdmission when, where and by whom the ticket first came in; absent when it never did
     */
    record TicketHit(
            UUID ticketId,
            String serial,
            String status,
            String holderName,
            String phoneHint,
            Map<String, String> ticketType,
            UUID occurrenceId,
            String admission,
            int entryCount,
            Instant firstAdmittedAt,
            EarlierAdmission firstAdmission) {}

    /**
     * Tickets of the event by a part of the holder's name, the end of the phone number, or the serial.
     *
     * @param onlyOccurrences {@code null} = every date; else the tickets of those dates (and tickets valid on every date)
     */
    List<TicketHit> search(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences, String query, int limit);

    /**
     * @param gate the gate the scan was made at; absent for a scan recorded before gates were kept
     * @param staffName who scanned, as the door team shows a name; absent when not known
     */
    record ConflictScan(
            UUID scanId,
            UUID deviceId,
            String deviceName,
            Instant scannedAt,
            Instant receivedAt,
            String gate,
            String staffName) {}

    /**
     * What the door manager decided about a conflict: which of the two admissions stands, and why. A record only: it
     * changes no ticket, admission or counter.
     *
     * @param decision {@code FIRST_STANDS} or {@code SECOND_STANDS} (may grow)
     * @param resolvedByName the person's name, as the staff list shows it
     */
    record ConflictResolution(String decision, String note, Instant resolvedAt, String resolvedByName) {}

    /**
     * @param timezone the IANA zone of the date's place, to show the times of the scans
     * @param resolution {@code null} while nobody has decided
     */
    record Conflict(
            UUID id,
            UUID ticketId,
            String serial,
            String holderName,
            UUID occurrenceId,
            String timezone,
            Instant detectedAt,
            ConflictScan first,
            ConflictScan second,
            ConflictResolution resolution) {}

    /**
     * @param state {@code OPEN} (nobody decided yet), {@code RESOLVED}, or {@code null} for all
     */
    List<Conflict> conflicts(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences, String state);

    /**
     * Records which admission of a double entry stands (plan 7.3). Decided once: the same decision again is answered with
     * the first, the other one is refused; nothing else changes.
     *
     * @param manageOccurrences the dates the person may manage; {@code null} = every date of the event
     * @param decision {@code FIRST_STANDS} or {@code SECOND_STANDS}
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} (no such conflict in this event),
     *     {@code FORBIDDEN} (a date the person does not manage), {@code CONFLICT} (decided the other way already)
     */
    Conflict resolveConflict(
            UUID orgId,
            UUID userId,
            UUID eventId,
            UUID conflictId,
            Set<UUID> manageOccurrences,
            String decision,
            String note);
}
