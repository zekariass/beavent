package com.beavent.backend.events.internal;

import com.beavent.backend.events.Doors;
import com.beavent.backend.events.Scanning;
import com.beavent.backend.identity.People;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The offline manifest and scanning (plan 7.2, 7.3). Runs on the system role, as the door devices do (a device has no
 * person's session), and filters by the organization and event of the device itself in every query.
 *
 * <p>The rules, in the order they are applied to a scan: the ticket must exist in this event ({@code NOT_FOUND}), be
 * {@code VALID} ({@code VOID}), be for the date being worked ({@code WRONG_OCCURRENCE}), and the date must be open
 * ({@code NOT_YET_OPEN}; after the end plus a grace, {@code WRONG_OCCURRENCE} with detail {@code DATE_OVER}). Then
 * {@code events.admissions} decides: no entry yet is {@code ADMITTED}; inside already is {@code ALREADY_INSIDE}, or
 * {@code CONFLICT} when the device was offline, believed it was the first entry, and another device had admitted the
 * ticket; outside after leaving is {@code READMITTED} when the date allows re-entry, else {@code ALREADY_INSIDE}.
 * A person is never taken out because of a conflict: both scans are kept and the pair is listed for the door manager.
 * Each ticket is locked while its scan is judged, so two devices scanning at once get one first entry.
 */
@Component
class ScanningService implements Scanning {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final String FORMAT = "BVM1";
    private static final int MAX_BATCH = 500;
    private static final Set<String> SCAN_RESULTS = Set.of(
            "ADMITTED",
            "READMITTED",
            "EXITED",
            "ALREADY_INSIDE",
            "NOT_FOUND",
            "WRONG_OCCURRENCE",
            "VOID",
            "NOT_YET_OPEN",
            "CONFLICT");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final ManifestSigner signer;
    private final Outbox outbox;
    private final Audit audit;
    private final People people;
    private final JsonMapper json;
    private final Duration opensBeforeStart;
    private final Duration closesAfterEnd;

    ScanningService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            ManifestSigner signer,
            Outbox outbox,
            Audit audit,
            People people,
            JsonMapper json,
            @Value("${beavent.events.door-opens-before-start:2h}") Duration opensBeforeStart,
            @Value("${beavent.events.door-closes-after-end:6h}") Duration closesAfterEnd) {
        this.system = system;
        this.transactions = transactions;
        this.signer = signer;
        this.outbox = outbox;
        this.audit = audit;
        this.people = people;
        this.json = json;
        this.opensBeforeStart = opensBeforeStart;
        this.closesAfterEnd = closesAfterEnd;
    }

    private static ApiException noEvent() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    private static String text(Record r, String field) {
        Instant at = instant(r, field);
        return at == null ? null : at.toString();
    }

    private static UUID eventOf(Doors.DeviceSession session) {
        if (session.eventId() == null) {
            throw new ApiException(ProblemCode.FORBIDDEN, "This device is not set up for an event.");
        }
        return session.eventId();
    }

    // --- 7.2 manifest -------------------------------------------------------------------------------------------

    @Override
    public ManifestKey manifestKey() {
        return new ManifestKey(signer.keyId(), "Ed25519", signer.publicKeyBase64());
    }

    @Override
    public Manifest manifest(Doors.DeviceSession session, long since, int limit) {
        UUID eventId = eventOf(session);
        if (!session.offlineEnabled()) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Offline use is not turned on for this device.");
        }
        long asked = Math.max(0, since);
        Long latest = system.resultQuery("SELECT seq FROM events.manifest_counters WHERE event_id = ?", eventId)
                .fetchOne(0, Long.class);
        long newest = latest == null ? 0 : latest;
        // A device that is ahead of the server (a restored database, a wrong cursor) starts again.
        boolean full = asked == 0 || asked > newest;
        long from = full ? 0 : asked;

        List<ManifestOccurrence> occurrences = occurrencesOf(session.orgId(), eventId).values().stream()
                .filter(o -> session.occurrenceId() == null || o.id().equals(session.occurrenceId()))
                .map(o -> new ManifestOccurrence(
                        o.id(),
                        o.startsAt().toString(),
                        o.endsAt().toString(),
                        o.doorsOpenAt() == null ? null : o.doorsOpenAt().toString(),
                        o.allowReentry(),
                        o.status(),
                        o.timezone()))
                .toList();
        List<Object> binds = new ArrayList<>(List.of(session.orgId(), eventId, from));
        String scope = "";
        if (session.occurrenceId() != null) {
            scope = " AND (occurrence_id = ? OR occurrence_id IS NULL)";
            binds.add(session.occurrenceId());
        }
        binds.add(limit + 1);
        List<ManifestEntry> rows = system.resultQuery(
                        "SELECT id, credential_hash, serial, status, occurrence_id, credential_version, manifest_seq"
                                + " FROM events.tickets WHERE org_id = ? AND event_id = ? AND manifest_seq > ?" + scope
                                + " ORDER BY manifest_seq LIMIT ?",
                        binds.toArray())
                .fetch(r -> new ManifestEntry(
                        r.get("id", UUID.class),
                        r.get("credential_hash", String.class),
                        r.get("serial", String.class),
                        r.get("status", String.class),
                        r.get("occurrence_id", UUID.class),
                        r.get("credential_version", Integer.class),
                        r.get("manifest_seq", Long.class)));
        boolean more = rows.size() > limit;
        List<ManifestEntry> entries = more ? rows.subList(0, limit) : rows;
        // Numbers of one event commit in the order they were given, so what was read up to the last number is complete.
        long last = entries.isEmpty() ? from : entries.get(entries.size() - 1).seq();
        // Cut short: continue from the last entry. Complete: everything up to the newest number is covered, including
        // tickets of other dates that this device does not list.
        long version = more ? last : Math.max(Math.max(from, newest), last);

        StringBuilder lines = new StringBuilder();
        for (ManifestOccurrence o : occurrences) {
            lines.append(occurrenceLine(o)).append('\n');
        }
        for (ManifestEntry e : entries) {
            lines.append(entryLine(e)).append('\n');
        }
        String digest = ManifestSigner.sha256Hex(lines.toString());
        String generatedAt = Instant.now().toString();
        String header = headerText(
                signer.keyId(),
                session.deviceId(),
                eventId,
                session.occurrenceId(),
                from,
                version,
                full,
                more,
                generatedAt,
                digest);
        system.execute(
                "UPDATE events.checkin_devices SET manifest_version = ?, last_sync_at = now() WHERE id = ?",
                (int) Math.min(version, Integer.MAX_VALUE),
                session.deviceId());
        return new Manifest(
                FORMAT,
                signer.keyId(),
                session.deviceId(),
                eventId,
                session.occurrenceId(),
                from,
                version,
                full,
                more,
                generatedAt,
                occurrences,
                entries,
                digest,
                signer.sign(header));
    }

    static String occurrenceLine(ManifestOccurrence o) {
        return "O|" + o.id() + "|" + o.startsAt() + "|" + o.endsAt() + "|"
                + (o.doorsOpenAt() == null ? "*" : o.doorsOpenAt()) + "|" + o.allowReentry() + "|" + o.status();
    }

    static String entryLine(ManifestEntry e) {
        return "T|" + e.ticketId() + "|" + e.hash() + "|" + e.serial() + "|" + e.status() + "|"
                + (e.occurrenceId() == null ? "*" : e.occurrenceId()) + "|" + e.credentialVersion() + "|" + e.seq();
    }

    static String headerText(
            String keyId,
            UUID deviceId,
            UUID eventId,
            UUID occurrenceId,
            long since,
            long version,
            boolean full,
            boolean more,
            String generatedAt,
            String digest) {
        return String.join(
                "\n",
                FORMAT,
                "key=" + keyId,
                "device=" + deviceId,
                "event=" + eventId,
                "occurrence=" + (occurrenceId == null ? "*" : occurrenceId),
                "since=" + since,
                "version=" + version,
                "full=" + full,
                "more=" + more,
                "generated=" + generatedAt,
                "digest=" + digest);
    }

    // --- 7.3 scans ------------------------------------------------------------------------------------------------

    private record Occ(
            UUID id,
            Instant startsAt,
            Instant endsAt,
            Instant doorsOpenAt,
            boolean allowReentry,
            String status,
            String timezone) {}

    private Map<UUID, Occ> occurrencesOf(UUID orgId, UUID eventId) {
        Map<UUID, Occ> found = new LinkedHashMap<>();
        for (Record r : system.resultQuery(
                        "SELECT id, starts_at, ends_at, doors_open_at, allow_reentry, status, timezone FROM events.occurrences"
                                + " WHERE org_id = ? AND event_id = ? ORDER BY starts_at, id",
                        orgId,
                        eventId)
                .fetch()) {
            Occ o = new Occ(
                    r.get("id", UUID.class),
                    instant(r, "starts_at"),
                    instant(r, "ends_at"),
                    instant(r, "doors_open_at"),
                    r.get("allow_reentry", Boolean.class),
                    r.get("status", String.class),
                    r.get("timezone", String.class));
            found.put(o.id(), o);
        }
        return found;
    }

    private Instant opensAt(Occ o) {
        return o.doorsOpenAt() != null ? o.doorsOpenAt() : o.startsAt().minus(opensBeforeStart);
    }

    private Instant closesAt(Occ o) {
        return o.endsAt().plus(closesAfterEnd);
    }

    /** The date being worked: the device's own, the one it names, the only one, or the one open at the time. */
    private Occ worked(Doors.DeviceSession session, ScanInput in, Map<UUID, Occ> occurrences, Instant at) {
        UUID wanted = session.occurrenceId() != null ? session.occurrenceId() : in.occurrenceId();
        if (wanted != null) {
            return occurrences.get(wanted);
        }
        if (occurrences.size() == 1) {
            return occurrences.values().iterator().next();
        }
        // Nearest to the scan: 0 when the date is open then, else the distance to its opening or closing.
        return occurrences.values().stream()
                .filter(o -> !"CANCELLED".equals(o.status()))
                .min(Comparator.comparing((Occ o) -> distance(o, at)).thenComparing(Occ::startsAt))
                .orElse(null);
    }

    private Duration distance(Occ o, Instant at) {
        if (at.isBefore(opensAt(o))) return Duration.between(at, opensAt(o));
        if (at.isAfter(closesAt(o))) return Duration.between(closesAt(o), at);
        return Duration.ZERO;
    }

    @Override
    public ScanReport scan(Doors.DeviceSession session, List<ScanInput> scans) {
        UUID eventId = eventOf(session);
        if (scans.size() > MAX_BATCH) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Send at most " + MAX_BATCH + " scans at a time.");
        }
        Instant now = Instant.now();
        for (ScanInput in : scans) {
            int named =
                    (in.credentialHash() != null ? 1 : 0) + (in.qr() != null ? 1 : 0) + (in.serial() != null ? 1 : 0);
            if (named != 1) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED,
                        "A scan names its ticket by exactly one of hash, qr and serial.");
            }
            if (in.scannedAt().isAfter(now.plus(Duration.ofDays(1)))) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "A scan cannot be from the future.");
            }
        }
        Map<UUID, Occ> occurrences = occurrencesOf(session.orgId(), eventId);
        // Judged in the order they happened (a device that was offline sends them together), answered in the order
        // sent.
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < scans.size(); i++) order.add(i);
        order.sort(Comparator.comparing((Integer i) -> scans.get(i).scannedAt()).thenComparing(i -> i));
        ScanResult[] results = new ScanResult[scans.size()];
        // The gate every scan of this device is counted at (plan 7.4): the name given to the gate, else the device's
        // own.
        Record device = system.resultQuery(
                        "SELECT coalesce(gate_name, name) AS gate, staff_name FROM events.checkin_devices"
                                + " WHERE id = ?",
                        session.deviceId())
                .fetchOne();
        String deviceGate = device.get("gate", String.class);
        String deviceStaff = device.get("staff_name", String.class);
        Set<UUID> changed = new LinkedHashSet<>();
        for (int i : order) {
            ScanInput in = scans.get(i);
            results[i] = transactions.execute(
                    status -> judge(session, eventId, occurrences, in, deviceGate, deviceStaff, changed));
        }
        system.execute("UPDATE events.checkin_devices SET last_sync_at = now() WHERE id = ?", session.deviceId());
        if (!changed.isEmpty()) {
            // Screens showing the counters are told that something moved (they ask for the numbers themselves).
            transactions.executeWithoutResult(status -> outbox.publish(new DomainEvent(
                    "events.door",
                    eventId,
                    "door.counters_changed",
                    1,
                    session.orgId(),
                    Map.of("eventId", eventId, "occurrenceIds", List.copyOf(changed)))));
        }
        return new ScanReport(List.of(results), Instant.now());
    }

    private ScanResult judge(
            Doors.DeviceSession session,
            UUID eventId,
            Map<UUID, Occ> occurrences,
            ScanInput in,
            String deviceGate,
            String deviceStaff,
            Set<UUID> changed) {
        UUID orgId = session.orgId();
        ScanResult earlier = stored(session, in.clientScanId());
        if (earlier != null) {
            return earlier;
        }
        Instant received = Instant.now();
        Instant effective = in.offline() ? in.scannedAt() : received;
        Occ occ = worked(session, in, occurrences, effective);
        if (occ == null) {
            return new ScanResult(
                    in.clientScanId(), null, null, null, false, "OCCURRENCE_UNKNOWN", null, null, 0, null);
        }

        String hash = in.credentialHash();
        if (in.qr() != null) {
            hash = in.qr().startsWith("BV1.") ? ManifestSigner.sha256Hex(in.qr()) : null;
        }
        String serial = in.serial() == null ? null : TicketIssuance.normalizeSerial(in.serial());
        Record ticket = null;
        if (hash != null || serial != null) {
            ticket = system.resultQuery(
                            "SELECT t.id, t.serial, t.status, t.occurrence_id, t.holder_name, t.admission_index,"
                                    + " tt.id AS type_id, tt.name_i18n::text AS type_name"
                                    + " FROM events.tickets t JOIN events.ticket_types tt ON tt.id = t.ticket_type_id"
                                    + " WHERE t.org_id = ? AND t.event_id = ? AND "
                                    + (hash != null ? "t.credential_hash = ?" : "t.serial = ?")
                                    + " FOR UPDATE OF t",
                            orgId,
                            eventId,
                            hash != null ? hash : serial)
                    .fetchOne();
        }

        UUID ticketId = ticket == null ? null : ticket.get("id", UUID.class);
        Record admission = null;
        if (ticketId != null) {
            admission = system.resultQuery(
                            "SELECT a.id, a.state, a.entry_count, a.first_admitted_at, a.last_scan_id,"
                                    + " fs.device_id AS first_device, fs.gate AS first_gate,"
                                    + " fs.staff_name AS first_staff,"
                                    + " coalesce(a.first_scan_id, a.last_scan_id) AS first_scan"
                                    + " FROM events.admissions a"
                                    + " LEFT JOIN events.scans fs ON fs.id = coalesce(a.first_scan_id, a.last_scan_id)"
                                    + " WHERE a.ticket_id = ? AND a.occurrence_id = ?"
                                    + " AND a.session_id IS NULL",
                            ticketId,
                            occ.id())
                    .fetchOne();
        }

        String direction = in.direction() == null ? "IN" : in.direction();
        String result;
        String detail = null;
        if (ticket == null) {
            result = "NOT_FOUND";
        } else if (!"VALID".equals(ticket.get("status", String.class))) {
            result = "VOID";
            detail = ticket.get("status", String.class);
        } else if ("CANCELLED".equals(occ.status())) {
            result = "VOID";
            detail = "DATE_CANCELLED";
        } else if (ticket.get("occurrence_id", UUID.class) != null
                && !ticket.get("occurrence_id", UUID.class).equals(occ.id())) {
            result = "WRONG_OCCURRENCE";
        } else if ("IN".equals(direction) && effective.isBefore(opensAt(occ))) {
            result = "NOT_YET_OPEN";
        } else if ("IN".equals(direction) && effective.isAfter(closesAt(occ))) {
            result = "WRONG_OCCURRENCE";
            detail = "DATE_OVER";
        } else if ("OUT".equals(direction)) {
            if (admission == null) {
                result = "CONFLICT";
                detail = "EXIT_WITHOUT_ENTRY";
            } else {
                result = "EXITED";
                if ("OUTSIDE".equals(admission.get("state", String.class))) detail = "ALREADY_OUTSIDE";
            }
        } else if (admission == null) {
            result = "ADMITTED";
        } else if (in.offline()
                && "ADMITTED".equals(in.deviceResult())
                && !session.deviceId().equals(admission.get("first_device", UUID.class))) {
            result = "CONFLICT";
            detail = "OFFLINE_DOUBLE_ADMISSION";
        } else if ("INSIDE".equals(admission.get("state", String.class))) {
            result = "ALREADY_INSIDE";
        } else if (occ.allowReentry()) {
            result = "READMITTED";
        } else {
            result = "ALREADY_INSIDE";
            detail = "REENTRY_NOT_ALLOWED";
        }
        if (!SCAN_RESULTS.contains(result)) {
            throw new IllegalStateException("Unknown scan result " + result);
        }

        UUID scanId = system.resultQuery(
                        "INSERT INTO events.scans (org_id, device_id, client_scan_id, occurrence_id, ticket_id, direction,"
                                + " gate, scanned_at, received_at, was_offline, result, device_result, detail, lookup,"
                                + " staff_name)"
                                + " VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?::timestamptz, ?::timestamptz,"
                                + " ?::boolean, ?, ?, ?, ?, ?)"
                                + " ON CONFLICT (device_id, client_scan_id) DO NOTHING RETURNING id",
                        orgId,
                        session.deviceId(),
                        in.clientScanId(),
                        occ.id(),
                        ticketId,
                        direction,
                        in.gate() == null || in.gate().isBlank()
                                ? deviceGate
                                : in.gate().strip(),
                        in.scannedAt().atOffset(java.time.ZoneOffset.UTC),
                        received.atOffset(java.time.ZoneOffset.UTC),
                        in.offline(),
                        result,
                        in.deviceResult(),
                        detail,
                        serial != null ? "SERIAL" : "HASH",
                        deviceStaff)
                .fetchOne(0, UUID.class);
        if (scanId == null) {
            // The same scan arrived at the same moment from the same device: the first answer stands.
            ScanResult first = stored(session, in.clientScanId());
            return first;
        }

        if (Set.of("ADMITTED", "READMITTED", "EXITED").contains(result) && !"ALREADY_OUTSIDE".equals(detail)) {
            changed.add(occ.id());
        }
        int entries = admission == null ? 0 : admission.get("entry_count", Integer.class);
        Instant firstAdmitted = admission == null ? null : instant(admission, "first_admitted_at");
        switch (result) {
            case "ADMITTED" -> {
                system.execute(
                        "INSERT INTO events.admissions (org_id, ticket_id, occurrence_id, state, first_admitted_at,"
                                + " last_scan_id, first_scan_id, entry_count)"
                                + " VALUES (?::uuid, ?::uuid, ?::uuid, 'INSIDE', ?::timestamptz, ?::uuid, ?::uuid, 1)",
                        orgId,
                        ticketId,
                        occ.id(),
                        in.scannedAt().atOffset(java.time.ZoneOffset.UTC),
                        scanId,
                        scanId);
                entries = 1;
                firstAdmitted = in.scannedAt();
            }
            case "READMITTED" -> {
                system.execute(
                        "UPDATE events.admissions SET state = 'INSIDE', entry_count = entry_count + 1, last_scan_id = ?,"
                                + " exited_at = NULL, updated_at = now() WHERE id = ?",
                        scanId,
                        admission.get("id", UUID.class));
                entries++;
            }
            case "EXITED" -> {
                if (!"ALREADY_OUTSIDE".equals(detail)) {
                    system.execute(
                            "UPDATE events.admissions SET state = 'OUTSIDE', last_scan_id = ?, exited_at = ?::timestamptz,"
                                    + " updated_at = now() WHERE id = ?",
                            scanId,
                            in.scannedAt().atOffset(java.time.ZoneOffset.UTC),
                            admission.get("id", UUID.class));
                }
            }
            case "CONFLICT" -> {
                if (admission != null) {
                    system.execute(
                            "INSERT INTO events.scan_conflicts (org_id, event_id, occurrence_id, ticket_id, first_scan_id,"
                                    + " second_scan_id) VALUES (?, ?, ?, ?, ?, ?)",
                            orgId,
                            eventId,
                            occ.id(),
                            ticketId,
                            admission.get("first_scan", UUID.class),
                            scanId);
                }
            }
            default -> {}
        }
        return new ScanResult(
                in.clientScanId(),
                scanId,
                result,
                detail,
                false,
                null,
                ticket == null ? null : ticketView(ticket),
                firstAdmitted,
                entries,
                admission != null && ("ALREADY_INSIDE".equals(result) || "CONFLICT".equals(result))
                        ? earlier(admission, occ.timezone())
                        : null);
    }

    /** When, where and by whom the ticket first came in, from the admission row read with {@code first_*} columns. */
    private static EarlierAdmission earlier(Record admission, String timezone) {
        Instant at = instant(admission, "first_admitted_at");
        return at == null
                ? null
                : new EarlierAdmission(
                        at,
                        timezone,
                        admission.get("first_gate", String.class),
                        admission.get("first_staff", String.class));
    }

    private ScannedTicket ticketView(Record t) {
        return new ScannedTicket(
                t.get("id", UUID.class),
                t.get("serial", String.class),
                t.get("status", String.class),
                t.get("holder_name", String.class),
                json.readValue(t.get("type_name", String.class), TEXTS),
                t.get("occurrence_id", UUID.class),
                t.get("admission_index", Integer.class));
    }

    /** What was answered when the device's scan was first received, or null. */
    private ScanResult stored(Doors.DeviceSession session, UUID clientScanId) {
        Record s = system.resultQuery(
                        "SELECT s.id, s.result, s.detail, s.ticket_id, s.occurrence_id,"
                                + " t.serial, t.status, t.holder_name, t.admission_index, t.occurrence_id AS ticket_occ,"
                                + " tt.name_i18n::text AS type_name,"
                                + " a.entry_count, a.first_admitted_at, fs.gate AS first_gate,"
                                + " fs.staff_name AS first_staff, so.timezone AS tz"
                                + " FROM events.scans s"
                                + " LEFT JOIN events.tickets t ON t.id = s.ticket_id"
                                + " LEFT JOIN events.ticket_types tt ON tt.id = t.ticket_type_id"
                                + " LEFT JOIN events.admissions a ON a.ticket_id = s.ticket_id"
                                + "   AND a.occurrence_id = s.occurrence_id AND a.session_id IS NULL"
                                + " LEFT JOIN events.scans fs ON fs.id = coalesce(a.first_scan_id, a.last_scan_id)"
                                + " LEFT JOIN events.occurrences so ON so.id = s.occurrence_id"
                                + " WHERE s.org_id = ? AND s.device_id = ? AND s.client_scan_id = ?",
                        session.orgId(),
                        session.deviceId(),
                        clientScanId)
                .fetchOne();
        if (s == null) {
            return null;
        }
        ScannedTicket ticket = null;
        if (s.get("ticket_id", UUID.class) != null) {
            ticket = new ScannedTicket(
                    s.get("ticket_id", UUID.class),
                    s.get("serial", String.class),
                    s.get("status", String.class),
                    s.get("holder_name", String.class),
                    json.readValue(s.get("type_name", String.class), TEXTS),
                    s.get("ticket_occ", UUID.class),
                    s.get("admission_index", Integer.class));
        }
        Integer entries = s.get("entry_count", Integer.class);
        String result = s.get("result", String.class);
        return new ScanResult(
                clientScanId,
                s.get("id", UUID.class),
                s.get("result", String.class),
                s.get("detail", String.class),
                true,
                null,
                ticket,
                instant(s, "first_admitted_at"),
                entries == null ? 0 : entries,
                "ALREADY_INSIDE".equals(result) || "CONFLICT".equals(result)
                        ? earlier(s, s.get("tz", String.class))
                        : null);
    }

    // --- 7.3 manual lookup and conflicts --------------------------------------------------------------------------

    @Override
    public List<TicketHit> search(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences, String query, int limit) {
        requireEvent(orgId, eventId);
        String q = query == null ? "" : query.strip();
        List<String> clauses = new ArrayList<>();
        List<Object> binds = new ArrayList<>(List.of(orgId, eventId));
        String digits = q.replaceAll("\\D", "");
        boolean phoneLike = q.matches("[+()\\d\\s-]+");
        if (phoneLike) {
            if (digits.length() < 4) {
                return List.of();
            }
            String tail = digits.replaceFirst("^0+", "");
            clauses.add("t.holder_phone_e164 LIKE ?");
            binds.add("%" + (tail.isEmpty() ? digits : tail));
        } else {
            if (q.codePointCount(0, q.length()) < 2) {
                return List.of();
            }
            clauses.add("lower(t.holder_name) LIKE ? ESCAPE '\\'");
            binds.add("%"
                    + q.toLowerCase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%");
            String serial = TicketIssuance.normalizeSerial(q);
            if (serial != null) {
                clauses.add("t.serial = ?");
                binds.add(serial);
            }
        }
        // A serial is eight characters that may also be all digits ("1234 5678"): take it as a serial too.
        if (phoneLike && TicketIssuance.normalizeSerial(q) != null) {
            clauses.add("t.serial = ?");
            binds.add(TicketIssuance.normalizeSerial(q));
        }
        StringBuilder sql = new StringBuilder("""
                SELECT t.id, t.serial, t.status, t.holder_name, t.holder_phone_e164, t.occurrence_id,
                       tt.name_i18n::text AS type_name, a.state, a.entry_count, a.first_admitted_at,
                       a.first_gate, a.first_staff, a.tz
                  FROM events.tickets t
                  JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
                  LEFT JOIN LATERAL (SELECT x.state, x.entry_count, x.first_admitted_at, fs.gate AS first_gate,
                                            fs.staff_name AS first_staff, xo.timezone AS tz
                                       FROM events.admissions x
                                       LEFT JOIN events.scans fs ON fs.id = coalesce(x.first_scan_id, x.last_scan_id)
                                       LEFT JOIN events.occurrences xo ON xo.id = x.occurrence_id
                                      WHERE x.ticket_id = t.id ORDER BY x.updated_at DESC LIMIT 1) a ON true
                 WHERE t.org_id = ? AND t.event_id = ? AND (""");
        sql.append(String.join(" OR ", clauses)).append(")");
        if (onlyOccurrences != null) {
            if (onlyOccurrences.isEmpty()) return List.of();
            sql.append(" AND (t.occurrence_id IS NULL OR t.occurrence_id IN (");
            sql.append(String.join(",", onlyOccurrences.stream().map(x -> "?").toList()))
                    .append("))");
            binds.addAll(onlyOccurrences);
        }
        sql.append(" ORDER BY t.holder_name, t.serial LIMIT ?");
        binds.add(Math.max(1, Math.min(limit, 50)));
        return system.resultQuery(sql.toString(), binds.toArray()).fetch(r -> {
            String phone = r.get("holder_phone_e164", String.class);
            String state = r.get("state", String.class);
            Integer entries = r.get("entry_count", Integer.class);
            return new TicketHit(
                    r.get("id", UUID.class),
                    r.get("serial", String.class),
                    r.get("status", String.class),
                    r.get("holder_name", String.class),
                    phone == null || phone.length() < 4 ? null : "••• " + phone.substring(phone.length() - 3),
                    json.readValue(r.get("type_name", String.class), TEXTS),
                    r.get("occurrence_id", UUID.class),
                    state == null ? "NONE" : state,
                    entries == null ? 0 : entries,
                    instant(r, "first_admitted_at"),
                    earlier(r, r.get("tz", String.class)));
        });
    }

    private void requireEvent(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw noEvent();
        }
    }

    private static final Set<String> DECISIONS = Set.of("FIRST_STANDS", "SECOND_STANDS");

    private static final String CONFLICT_SELECT = """
            SELECT c.id, c.ticket_id, c.occurrence_id, c.detected_at, t.serial, t.holder_name,
                   coalesce((SELECT o.timezone FROM events.occurrences o WHERE o.id = c.occurrence_id),
                            (SELECT o.timezone FROM events.occurrences o WHERE o.event_id = c.event_id
                              ORDER BY o.starts_at LIMIT 1)) AS tz,
                   f.id AS f_id, f.device_id AS f_device, fd.name AS f_name, f.scanned_at AS f_at, f.received_at AS f_rec,
                   f.gate AS f_gate, f.staff_name AS f_staff,
                   s.id AS s_id, s.device_id AS s_device, sd.name AS s_name, s.scanned_at AS s_at, s.received_at AS s_rec,
                   s.gate AS s_gate, s.staff_name AS s_staff,
                   r.decision AS r_decision, r.note AS r_note, r.resolved_at AS r_at, r.resolved_by AS r_by
              FROM events.scan_conflicts c
              JOIN events.tickets t ON t.id = c.ticket_id
              JOIN events.scans f ON f.id = c.first_scan_id
              JOIN events.checkin_devices fd ON fd.id = f.device_id
              JOIN events.scans s ON s.id = c.second_scan_id
              JOIN events.checkin_devices sd ON sd.id = s.device_id
              LEFT JOIN events.scan_conflict_resolutions r ON r.conflict_id = c.id
             WHERE c.org_id = ? AND c.event_id = ?""";

    private Conflict conflict(Record r) {
        UUID by = r.get("r_by", UUID.class);
        return new Conflict(
                r.get("id", UUID.class),
                r.get("ticket_id", UUID.class),
                r.get("serial", String.class),
                r.get("holder_name", String.class),
                r.get("occurrence_id", UUID.class),
                r.get("tz", String.class),
                instant(r, "detected_at"),
                new ConflictScan(
                        r.get("f_id", UUID.class),
                        r.get("f_device", UUID.class),
                        r.get("f_name", String.class),
                        instant(r, "f_at"),
                        instant(r, "f_rec"),
                        r.get("f_gate", String.class),
                        r.get("f_staff", String.class)),
                new ConflictScan(
                        r.get("s_id", UUID.class),
                        r.get("s_device", UUID.class),
                        r.get("s_name", String.class),
                        instant(r, "s_at"),
                        instant(r, "s_rec"),
                        r.get("s_gate", String.class),
                        r.get("s_staff", String.class)),
                by == null
                        ? null
                        : new ConflictResolution(
                                r.get("r_decision", String.class),
                                r.get("r_note", String.class),
                                instant(r, "r_at"),
                                people.find(by).map(People.Person::displayName).orElse("Team member")));
    }

    @Override
    public List<Conflict> conflicts(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences, String state) {
        requireEvent(orgId, eventId);
        if (onlyOccurrences != null && onlyOccurrences.isEmpty()) {
            return List.of();
        }
        if (state != null && !Set.of("OPEN", "RESOLVED").contains(state)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "state is OPEN or RESOLVED.");
        }
        StringBuilder sql = new StringBuilder(CONFLICT_SELECT);
        List<Object> binds = new ArrayList<>(List.of(orgId, eventId));
        if (state != null) {
            sql.append(state.equals("OPEN") ? " AND r.id IS NULL" : " AND r.id IS NOT NULL");
        }
        if (onlyOccurrences != null) {
            sql.append(" AND c.occurrence_id IN (")
                    .append(String.join(
                            ",", onlyOccurrences.stream().map(x -> "?").toList()))
                    .append(")");
            binds.addAll(onlyOccurrences);
        }
        sql.append(" ORDER BY c.detected_at DESC, c.id LIMIT 200");
        return system.resultQuery(sql.toString(), binds.toArray()).fetch(this::conflict);
    }

    @Override
    public Conflict resolveConflict(
            UUID orgId,
            UUID userId,
            UUID eventId,
            UUID conflictId,
            Set<UUID> manageOccurrences,
            String decision,
            String note) {
        if (decision == null || !DECISIONS.contains(decision)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "decision is FIRST_STANDS or SECOND_STANDS.");
        }
        String why = note == null ? "" : note.strip();
        if (why.length() < 3 || why.length() > 500) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say why, in 3 to 500 characters.");
        }
        return transactions.execute(status -> {
            // The conflict row is locked, so two managers deciding at once get one decision and one answer.
            Record found = system.resultQuery(
                            "SELECT id, occurrence_id FROM events.scan_conflicts WHERE org_id = ? AND event_id = ?"
                                    + " AND id = ? FOR UPDATE",
                            orgId,
                            eventId,
                            conflictId)
                    .fetchOne();
            if (found == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such double entry.");
            }
            if (manageOccurrences != null && !manageOccurrences.contains(found.get("occurrence_id", UUID.class))) {
                throw new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (events.manage).");
            }
            Record earlier = system.resultQuery(
                            "SELECT decision FROM events.scan_conflict_resolutions WHERE conflict_id = ?", conflictId)
                    .fetchOne();
            if (earlier != null && !earlier.get("decision", String.class).equals(decision)) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "This double entry was decided already: " + earlier.get("decision", String.class) + ".");
            }
            if (earlier == null) {
                system.execute(
                        "INSERT INTO events.scan_conflict_resolutions (org_id, event_id, conflict_id, decision, note,"
                                + " resolved_by) VALUES (?, ?, ?, ?, ?, ?)",
                        orgId,
                        eventId,
                        conflictId,
                        decision,
                        why,
                        userId);
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "door.conflict_resolved",
                        "events.scan_conflict",
                        conflictId.toString(),
                        null,
                        Map.of("eventId", eventId, "decision", decision),
                        why));
            }
            return system.resultQuery(CONFLICT_SELECT + " AND c.id = ?", orgId, eventId, conflictId)
                    .fetchOne(this::conflict);
        });
    }
}
