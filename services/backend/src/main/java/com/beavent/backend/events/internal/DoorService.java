package com.beavent.backend.events.internal;

import com.beavent.backend.events.Doors;
import com.beavent.backend.identity.People;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.tenancy.EventRole;
import com.beavent.backend.tenancy.OrgAccess;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Scanner devices and event staff (plan 7.1). A device row is registered with the hash of a one-time pairing code;
 * pairing swaps that for the hash of a credential. Both exchanges happen before (or without) an organization context,
 * so this runs on the system role and always filters by organization itself. Nothing secret is stored or logged:
 * the code and the credential are returned once and only their SHA-256 hashes are kept.
 */
@Component
class DoorService implements Doors {

    /** No 0, O, 1, I or L: a code is read aloud or typed from a screen at a gate. */
    private static final String CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    private static final int CODE_LENGTH = 8;
    private static final String CREDENTIAL_PREFIX = "bvd_";
    private static final Set<String> OVER = Set.of("CANCELLED", "COMPLETED", "ARCHIVED");
    private static final Set<EventRole> ASSIGNABLE =
            EnumSet.of(EventRole.EVENT_MANAGER, EventRole.CHECK_IN, EventRole.BOX_OFFICE);
    private static final int MAX_DEVICES_PER_EVENT = 50;
    private static final int MAX_STAFF_PER_EVENT = 200;
    private static final Duration SEEN_EVERY = Duration.ofMinutes(1);
    private static final SecureRandom RANDOM = new SecureRandom();

    private static final String DEVICE_COLUMNS = """
            d.id, d.name, d.event_id, d.occurrence_id, d.status, d.offline_enabled, d.platform, d.app_version,
            d.pairing_code_hash, d.pairing_expires_at, d.paired_at, d.credential_expires_at, d.last_seen_at,
            d.revoked_at, d.revoke_reason, d.registered_by, d.created_at, d.gate_name, d.staff_name
            """;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final Outbox outbox;
    private final People people;
    private final Duration pairingWindow;
    private final Duration credentialGrace;
    private final Duration credentialMaxLife;
    private final Duration retryWindow;

    DoorService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            Outbox outbox,
            People people,
            @Value("${beavent.events.device-pairing-window:15m}") Duration pairingWindow,
            @Value("${beavent.events.device-credential-grace:24h}") Duration credentialGrace,
            @Value("${beavent.events.device-credential-max-life:90d}") Duration credentialMaxLife,
            @Value("${beavent.events.device-pairing-retry-window:10m}") Duration retryWindow) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.outbox = outbox;
        this.people = people;
        this.pairingWindow = pairingWindow;
        this.credentialGrace = credentialGrace;
        this.credentialMaxLife = credentialMaxLife;
        this.retryWindow = retryWindow;
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static ApiException noEvent() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static ApiException noDevice() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such device.");
    }

    private static String stamp(Instant at) {
        return at.atOffset(ZoneOffset.UTC).toString();
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    static String hash(String secret) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(secret.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String newCode() {
        StringBuilder code = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) {
            code.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
        }
        return code.substring(0, 4) + "-" + code.substring(4);
    }

    /** A code as typed: any case, with or without the dash or spaces. */
    private static String normalized(String code) {
        return code == null ? "" : code.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
    }

    private static String newCredential() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return CREDENTIAL_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** The event of the organization, locked when a count of its devices or staff is about to be checked. */
    private Record lockEvent(UUID orgId, UUID eventId) {
        return event(orgId, eventId, true);
    }

    /** The event of the organization, which must not be over. */
    private Record event(UUID orgId, UUID eventId, boolean lock) {
        Record e = system.resultQuery(
                        "SELECT id, status, source_language FROM events.events WHERE org_id = ? AND id = ?"
                                + (lock ? " FOR UPDATE" : ""),
                        orgId,
                        eventId)
                .fetchOne();
        if (e == null) {
            throw noEvent();
        }
        if (OVER.contains(e.get("status", String.class))) {
            throw conflict("This event is over.");
        }
        return e;
    }

    private void requireOccurrence(UUID orgId, UUID eventId, UUID occurrenceId) {
        if (occurrenceId != null
                && !system.resultQuery(
                                "SELECT EXISTS (SELECT 1 FROM events.occurrences WHERE org_id = ? AND event_id = ?"
                                        + " AND id = ?)",
                                orgId,
                                eventId,
                                occurrenceId)
                        .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That date does not belong to this event.");
        }
    }

    private void audited(
            Audit.Actor actor,
            UUID userId,
            UUID orgId,
            String action,
            String targetType,
            UUID target,
            Map<String, Object> after,
            String reason) {
        audit.record(new Audit.Entry(actor, userId, orgId, action, targetType, target.toString(), null, after, reason));
    }

    // --- devices ----------------------------------------------------------------------------------------------

    private Device view(Record r, Instant now) {
        String status = r.get("status", String.class);
        Instant pairingExpires = instant(r, "pairing_expires_at");
        Instant credentialExpires = instant(r, "credential_expires_at");
        String shown = switch (status) {
            case "PENDING" -> pairingExpires != null && !pairingExpires.isAfter(now) ? "PAIRING_EXPIRED" : "PENDING";
            case "ACTIVE" -> credentialExpires != null && !credentialExpires.isAfter(now) ? "EXPIRED" : "ACTIVE";
            default -> status;
        };
        return new Device(
                r.get("id", UUID.class),
                r.get("name", String.class),
                r.get("event_id", UUID.class),
                r.get("occurrence_id", UUID.class),
                shown,
                r.get("offline_enabled", Boolean.class),
                r.get("platform", String.class),
                r.get("app_version", String.class),
                "PENDING".equals(status) ? pairingExpires : null,
                instant(r, "paired_at"),
                credentialExpires,
                instant(r, "last_seen_at"),
                instant(r, "revoked_at"),
                r.get("revoke_reason", String.class),
                r.get("registered_by", UUID.class),
                instant(r, "created_at"),
                r.get("gate_name", String.class),
                r.get("staff_name", String.class));
    }

    /** A staff name as typed, or {@code null} when none was given. */
    private static String staff(String typed) {
        if (typed == null || typed.isBlank()) return null;
        String name = typed.strip();
        if (name.length() > 60) {
            throw invalid("A staff name has up to 60 characters.");
        }
        return name;
    }

    /** A gate name as typed, or {@code null} when none was given. */
    private static String gate(String typed) {
        if (typed == null || typed.isBlank()) return null;
        String gate = typed.strip();
        if (gate.length() > 40) {
            throw invalid("A gate name has up to 40 characters.");
        }
        return gate;
    }

    /** The staff member of a new device: the name typed, else the registering person's when the phone is theirs. */
    private String staffOf(NewDevice input, UUID userId) {
        String typed = staff(input.staffName());
        if (typed != null || !Boolean.TRUE.equals(input.forMe())) return typed;
        return people.find(userId)
                .map(p -> StaffNames.shortName(p.firstName(), p.lastName(), p.displayName()))
                .orElse(null);
    }

    private Record row(UUID orgId, UUID eventId, UUID deviceId, boolean lock) {
        Record r = system.resultQuery(
                        "SELECT " + DEVICE_COLUMNS
                                + " FROM events.checkin_devices d WHERE d.org_id = ? AND d.event_id = ?"
                                + " AND d.id = ?" + (lock ? " FOR UPDATE" : ""),
                        orgId,
                        eventId,
                        deviceId)
                .fetchOne();
        if (r == null) {
            throw noDevice();
        }
        return r;
    }

    @Override
    public List<Device> devices(UUID orgId, UUID eventId, Set<UUID> onlyOccurrences) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw noEvent();
        }
        Instant now = Instant.now();
        return system
                .resultQuery(
                        "SELECT " + DEVICE_COLUMNS
                                + " FROM events.checkin_devices d WHERE d.org_id = ? AND d.event_id = ?"
                                + " ORDER BY d.created_at DESC, d.id",
                        orgId,
                        eventId)
                .fetch()
                .stream()
                .filter(r -> onlyOccurrences == null || onlyOccurrences.contains(r.get("occurrence_id", UUID.class)))
                .map(r -> view(r, now))
                .toList();
    }

    @Override
    public Device device(UUID orgId, UUID eventId, UUID deviceId) {
        return view(row(orgId, eventId, deviceId, false), Instant.now());
    }

    @Override
    public Registration register(UUID orgId, UUID userId, UUID eventId, NewDevice input) {
        String name = input.name() == null ? "" : input.name().strip();
        if (name.isEmpty() || name.length() > 80) {
            throw invalid("Give the device a name of 1 to 80 characters.");
        }
        return transactions.execute(status -> {
            lockEvent(orgId, eventId);
            requireOccurrence(orgId, eventId, input.occurrenceId());
            int inUse = system.resultQuery(
                            "SELECT count(*) FROM events.checkin_devices WHERE org_id = ? AND event_id = ?"
                                    + " AND status <> 'REVOKED'",
                            orgId,
                            eventId)
                    .fetchOne(0, Integer.class);
            if (inUse >= MAX_DEVICES_PER_EVENT) {
                throw conflict("An event can have " + MAX_DEVICES_PER_EVENT + " devices. Revoke one that is not used.");
            }
            Instant now = Instant.now();
            String code = newCode();
            Instant expires = now.plus(pairingWindow);
            UUID id = system.resultQuery(
                            "INSERT INTO events.checkin_devices (org_id, name, event_id, occurrence_id, registered_by,"
                                    + " offline_enabled, pairing_code_hash, pairing_expires_at, gate_name, staff_name)"
                                    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?, ?) RETURNING id",
                            orgId,
                            name,
                            eventId,
                            input.occurrenceId(),
                            userId,
                            input.offlineEnabled() == null || input.offlineEnabled(),
                            hash(normalized(code)),
                            stamp(expires),
                            gate(input.gateName()),
                            staffOf(input, userId))
                    .fetchOne(0, UUID.class);
            audited(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "door.device_registered",
                    "events.checkin_device",
                    id,
                    scopeOf(name, eventId, input.occurrenceId()),
                    null);
            outbox.publish(new DomainEvent(
                    "events.device",
                    id,
                    "door.device_registered",
                    1,
                    orgId,
                    scopeOf(name, eventId, input.occurrenceId())));
            return new Registration(view(row(orgId, eventId, id, false), now), code, expires);
        });
    }

    private static Map<String, Object> scopeOf(String name, UUID eventId, UUID occurrenceId) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("name", name);
        scope.put("eventId", eventId);
        scope.put("occurrenceId", occurrenceId);
        return scope;
    }

    @Override
    public Registration newPairingCode(UUID orgId, UUID userId, UUID eventId, UUID deviceId) {
        return transactions.execute(status -> {
            event(orgId, eventId, false);
            Record d = row(orgId, eventId, deviceId, true);
            if (!"PENDING".equals(d.get("status", String.class))) {
                throw conflict("This device is already paired or was revoked. Register it again to pair it.");
            }
            Instant now = Instant.now();
            String code = newCode();
            Instant expires = now.plus(pairingWindow);
            system.execute(
                    "UPDATE events.checkin_devices SET pairing_code_hash = ?, pairing_expires_at = ?::timestamptz,"
                            + " updated_at = now() WHERE org_id = ? AND id = ?",
                    hash(normalized(code)),
                    stamp(expires),
                    orgId,
                    deviceId);
            audited(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "door.device_pairing_code_issued",
                    "events.checkin_device",
                    deviceId,
                    Map.of("eventId", eventId),
                    null);
            return new Registration(view(row(orgId, eventId, deviceId, false), now), code, expires);
        });
    }

    @Override
    public Device revoke(UUID orgId, UUID userId, UUID eventId, UUID deviceId, String reason) {
        String why = reason == null || reason.isBlank() ? null : reason.strip();
        if (why != null && why.length() > 200) {
            throw invalid("Say why in 200 characters or fewer.");
        }
        return transactions.execute(status -> {
            Record d = row(orgId, eventId, deviceId, true);
            if (!"REVOKED".equals(d.get("status", String.class))) {
                system.execute(
                        "UPDATE events.checkin_devices SET status = 'REVOKED', revoked_at = now(), revoked_by = ?,"
                                + " revoke_reason = ?, pairing_code_hash = NULL, pairing_expires_at = NULL,"
                                + " retry_code_hash = NULL, retry_until = NULL,"
                                + " updated_at = now() WHERE org_id = ? AND id = ?",
                        userId,
                        why,
                        orgId,
                        deviceId);
                Map<String, Object> after = new LinkedHashMap<>();
                after.put("eventId", eventId);
                after.put("wasPaired", d.get("paired_at") != null);
                audited(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "door.device_revoked",
                        "events.checkin_device",
                        deviceId,
                        after,
                        why);
                outbox.publish(new DomainEvent("events.device", deviceId, "door.device_revoked", 1, orgId, after));
            }
            return view(row(orgId, eventId, deviceId, false), Instant.now());
        });
    }

    // --- pairing and the device's own requests ------------------------------------------------------------------

    /**
     * Pairs a phone with a one-time code. The code works once; but the phone may never have seen the answer (the
     * network dropped after the server paired it), so for {@code retryWindow} the same installation can send the same
     * code again: it gets a fresh credential and the first one stops working (only hashes are kept, so the first
     * cannot be sent again). Any other installation is refused with the same answer as a wrong code, and the refusal
     * is audited. Attempts are rate-limited per address by the caller.
     */
    @Override
    public Paired pair(Pairing pairing) {
        String code = normalized(pairing.code());
        ApiException wrong = new ApiException(
                ProblemCode.NOT_FOUND, "That code is not valid, was used already or has expired. Ask for a new one.");
        if (code.length() != CODE_LENGTH) {
            throw wrong;
        }
        // A refusal returns nothing, so what it audited is kept; the caller then gets the same answer as a wrong code.
        Paired paired = transactions.execute(status -> {
            Instant now = Instant.now();
            Record d = system.resultQuery(
                            "SELECT id, org_id, event_id, occurrence_id, status, pairing_expires_at"
                                    + " FROM events.checkin_devices WHERE pairing_code_hash = ? FOR UPDATE",
                            hash(code))
                    .fetchOne();
            if (d == null) {
                return again(pairing, hash(code), now);
            }
            if (!"PENDING".equals(d.get("status", String.class))
                    || !instant(d, "pairing_expires_at").isAfter(now)) {
                return null;
            }
            return first(pairing, code, d, now);
        });
        if (paired == null) {
            throw wrong;
        }
        return paired;
    }

    /** The first use of a code: the device becomes active with a new credential. */
    private Paired first(Pairing pairing, String code, Record d, Instant now) {
        UUID orgId = d.get("org_id", UUID.class);
        UUID eventId = d.get("event_id", UUID.class);
        UUID occurrenceId = d.get("occurrence_id", UUID.class);
        UUID id = d.get("id", UUID.class);
        Record event = event(orgId, eventId, false);

        // One credential per installation: pairing a phone again replaces what it held before.
        for (Record old : system.resultQuery(
                        "SELECT id FROM events.checkin_devices WHERE org_id = ? AND installation_id = ?"
                                + " AND status = 'ACTIVE' FOR UPDATE",
                        orgId,
                        pairing.installationId())
                .fetch()) {
            UUID oldId = old.get("id", UUID.class);
            system.execute(
                    "UPDATE events.checkin_devices SET status = 'REVOKED', revoked_at = now(),"
                            + " revoke_reason = 'REPLACED', retry_code_hash = NULL, retry_until = NULL,"
                            + " updated_at = now() WHERE id = ?",
                    oldId);
            audited(
                    Audit.Actor.API_CLIENT,
                    null,
                    orgId,
                    "door.device_revoked",
                    "events.checkin_device",
                    oldId,
                    Map.of("eventId", eventId, "replacedBy", id),
                    "REPLACED");
        }

        Instant expires = credentialExpiry(orgId, eventId, occurrenceId, now);
        String credential = newCredential();
        system.execute(
                "UPDATE events.checkin_devices SET status = 'ACTIVE', installation_id = ?, platform = ?,"
                        + " app_version = ?, credential_hash = ?, credential_expires_at = ?::timestamptz,"
                        + " paired_at = now(), last_seen_at = now(), pairing_code_hash = NULL,"
                        + " pairing_expires_at = NULL, retry_code_hash = ?, retry_until = ?::timestamptz,"
                        + " gate_name = coalesce(gate_name, ?), staff_name = coalesce(staff_name, ?),"
                        + " updated_at = now() WHERE id = ?",
                pairing.installationId(),
                pairing.platform(),
                pairing.appVersion(),
                hash(credential),
                stamp(expires),
                hash(code),
                stamp(now.plus(retryWindow)),
                gate(pairing.gateName()),
                staff(pairing.staffName()),
                id);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("eventId", eventId);
        after.put("occurrenceId", occurrenceId);
        after.put("platform", pairing.platform());
        after.put("credentialExpiresAt", expires);
        audited(Audit.Actor.API_CLIENT, null, orgId, "door.device_paired", "events.checkin_device", id, after, null);
        outbox.publish(new DomainEvent("events.device", id, "door.device_paired", 1, orgId, after));
        return new Paired(
                view(row(orgId, eventId, id, false), now),
                credential,
                expires,
                summary(orgId, eventId, occurrenceId, event.get("source_language", String.class)));
    }

    /**
     * A code that was used already: the same installation inside the retry window gets a fresh credential (the one it
     * may never have received stops working); anyone else gets nothing, and the business's audit trail shows the try.
     */
    private Paired again(Pairing pairing, String codeHash, Instant now) {
        Record d = system.resultQuery(
                        "SELECT id, org_id, event_id, occurrence_id, status, installation_id, retry_until"
                                + " FROM events.checkin_devices WHERE retry_code_hash = ? FOR UPDATE",
                        codeHash)
                .fetchOne();
        if (d == null) {
            return null;
        }
        UUID orgId = d.get("org_id", UUID.class);
        UUID eventId = d.get("event_id", UUID.class);
        UUID occurrenceId = d.get("occurrence_id", UUID.class);
        UUID id = d.get("id", UUID.class);
        boolean sameInstallation = pairing.installationId() != null
                && pairing.installationId().equals(d.get("installation_id", String.class));
        boolean inTime = "ACTIVE".equals(d.get("status", String.class))
                && instant(d, "retry_until").isAfter(now);
        if (!sameInstallation || !inTime) {
            audited(
                    Audit.Actor.API_CLIENT,
                    null,
                    orgId,
                    "door.device_pairing_refused",
                    "events.checkin_device",
                    id,
                    Map.of("eventId", eventId, "reason", sameInstallation ? "RETRY_WINDOW_OVER" : "OTHER_INSTALLATION"),
                    "CODE_ALREADY_USED");
            return null;
        }
        Record event = event(orgId, eventId, false);
        Instant expires = credentialExpiry(orgId, eventId, occurrenceId, now);
        String credential = newCredential();
        system.execute(
                "UPDATE events.checkin_devices SET credential_hash = ?, credential_expires_at = ?::timestamptz,"
                        + " platform = ?, app_version = ?, last_seen_at = now(), updated_at = now() WHERE id = ?",
                hash(credential),
                stamp(expires),
                pairing.platform(),
                pairing.appVersion(),
                id);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("eventId", eventId);
        after.put("occurrenceId", occurrenceId);
        after.put("credentialExpiresAt", expires);
        after.put("earlierCredentialRevoked", true);
        audited(
                Audit.Actor.API_CLIENT,
                null,
                orgId,
                "door.device_pairing_repeated",
                "events.checkin_device",
                id,
                after,
                "ANSWER_LOST");
        return new Paired(
                view(row(orgId, eventId, id, false), now),
                credential,
                expires,
                summary(orgId, eventId, occurrenceId, event.get("source_language", String.class)));
    }

    /** Valid until a day after the last date ends (offline scans still sync), but never longer than the cap. */
    private Instant credentialExpiry(UUID orgId, UUID eventId, UUID occurrenceId, Instant now) {
        Instant lastEnd = instant(
                system.resultQuery(
                                "SELECT max(ends_at) AS ends FROM events.occurrences WHERE org_id = ?"
                                        + " AND event_id = ?"
                                        + (occurrenceId == null ? "" : " AND id = ?"),
                                occurrenceId == null
                                        ? new Object[] {orgId, eventId}
                                        : new Object[] {orgId, eventId, occurrenceId})
                        .fetchOne(),
                "ends");
        Instant until = (lastEnd == null || lastEnd.isBefore(now) ? now : lastEnd).plus(credentialGrace);
        Instant cap = now.plus(credentialMaxLife);
        return until.isAfter(cap) ? cap : until;
    }

    private EventSummary summary(UUID orgId, UUID eventId, UUID occurrenceId, String sourceLanguage) {
        Record t = system.resultQuery(
                        "SELECT title FROM events.event_translations WHERE event_id = ?"
                                + " ORDER BY (language_code = ?) DESC LIMIT 1",
                        eventId,
                        sourceLanguage)
                .fetchOne();
        String zone = system.resultQuery(
                        "SELECT timezone FROM events.occurrences WHERE org_id = ? AND event_id = ?"
                                + " ORDER BY (id = ?::uuid) DESC NULLS LAST, (ends_at > now()) DESC, starts_at LIMIT 1",
                        orgId,
                        eventId,
                        occurrenceId == null ? null : occurrenceId.toString())
                .fetchOne(0, String.class);
        return new EventSummary(eventId, t == null ? null : t.get("title", String.class), zone);
    }

    @Override
    public DeviceSession authenticate(String credential) {
        ApiException unknown = new ApiException(ProblemCode.UNAUTHENTICATED, "This device is not signed in. Pair it.");
        if (credential == null || !credential.startsWith(CREDENTIAL_PREFIX) || credential.length() > 100) {
            throw unknown;
        }
        Record d = system.resultQuery(
                        "SELECT id, org_id, event_id, occurrence_id, offline_enabled, status, credential_expires_at,"
                                + " (last_seen_at IS NULL OR last_seen_at < now() - ?::interval) AS stale"
                                + " FROM events.checkin_devices WHERE credential_hash = ?",
                        SEEN_EVERY.toString(),
                        hash(credential))
                .fetchOne();
        if (d == null) {
            throw unknown;
        }
        if ("REVOKED".equals(d.get("status", String.class))) {
            throw new ApiException(
                    ProblemCode.UNAUTHENTICATED, "This device was taken out of use. Pair it again with a new code.");
        }
        Instant expires = instant(d, "credential_expires_at");
        if (!expires.isAfter(Instant.now())) {
            throw new ApiException(
                    ProblemCode.UNAUTHENTICATED, "This device's access has expired. Pair it again with a new code.");
        }
        UUID id = d.get("id", UUID.class);
        if (d.get("stale", Boolean.class)) {
            system.execute("UPDATE events.checkin_devices SET last_seen_at = now() WHERE id = ?", id);
        }
        return new DeviceSession(
                id,
                d.get("org_id", UUID.class),
                d.get("event_id", UUID.class),
                d.get("occurrence_id", UUID.class),
                d.get("offline_enabled", Boolean.class),
                expires);
    }

    @Override
    public DeviceSelf self(DeviceSession session) {
        Record e = system.resultQuery(
                        "SELECT source_language FROM events.events WHERE org_id = ? AND id = ?",
                        session.orgId(),
                        session.eventId())
                .fetchOne();
        return new DeviceSelf(
                view(row(session.orgId(), session.eventId(), session.deviceId(), false), Instant.now()),
                summary(
                        session.orgId(),
                        session.eventId(),
                        session.occurrenceId(),
                        e == null ? "en" : e.get("source_language", String.class)),
                Instant.now());
    }

    // --- staff ----------------------------------------------------------------------------------------------

    private Assignment assignment(Record r, Instant now) {
        Instant from = instant(r, "valid_from");
        Instant until = instant(r, "valid_until");
        return new Assignment(
                r.get("id", UUID.class),
                r.get("member_id", UUID.class),
                r.get("user_id", UUID.class),
                people.find(r.get("user_id", UUID.class))
                        .map(People.Person::displayName)
                        .orElse("Team member"),
                r.get("role", String.class),
                r.get("event_id", UUID.class),
                r.get("occurrence_id", UUID.class),
                from,
                until,
                (from == null || !from.isAfter(now)) && (until == null || until.isAfter(now)),
                instant(r, "created_at"));
    }

    private static final int MY_ASSIGNMENTS_MAX = 50;
    private static final int MY_DATES_MAX = 14;

    @Override
    public List<MyAssignment> myAssignments(UUID userId, Instant now) {
        List<MyAssignment> found = new ArrayList<>();
        for (Record a : system.resultQuery("""
                        SELECT a.id, a.org_id, o.display_name AS org_name, a.event_id, a.occurrence_id, a.role,
                               lower(a.valid_during) AS valid_from, upper(a.valid_during) AS valid_until, e.status AS event_status,
                               (SELECT tr.title FROM events.event_translations tr WHERE tr.event_id = e.id
                                 ORDER BY (tr.language_code = e.source_language) DESC LIMIT 1) AS title
                          FROM events.staff_assignments a
                          JOIN tenant.members m ON m.org_id = a.org_id AND m.id = a.member_id
                          JOIN tenant.organizations o ON o.id = a.org_id
                          JOIN events.events e ON e.org_id = a.org_id AND e.id = a.event_id
                         WHERE m.user_id = ? AND m.status = 'ACTIVE' AND o.status <> 'CLOSED'
                           AND (a.valid_during IS NULL OR a.valid_during @> ?::timestamptz)
                           AND e.status NOT IN ('CANCELLED', 'COMPLETED', 'ARCHIVED')
                         LIMIT ?
                        """, userId, now.toString(), MY_ASSIGNMENTS_MAX)
                .fetch()) {
            UUID occurrenceId = a.get("occurrence_id", UUID.class);
            List<MyDate> dates = system.resultQuery(
                            """
                            SELECT id, starts_at, ends_at, timezone, status FROM events.occurrences
                             WHERE org_id = ? AND event_id = ?""" + (occurrenceId == null ? "" : " AND id = ?") + """

                               AND status <> 'CANCELLED' AND ends_at > ?::timestamptz - interval '1 day'
                             ORDER BY starts_at LIMIT ?
                            """,
                            occurrenceId == null
                                    ? new Object[] {
                                        a.get("org_id", UUID.class),
                                        a.get("event_id", UUID.class),
                                        now.toString(),
                                        MY_DATES_MAX
                                    }
                                    : new Object[] {
                                        a.get("org_id", UUID.class),
                                        a.get("event_id", UUID.class),
                                        occurrenceId,
                                        now.toString(),
                                        MY_DATES_MAX
                                    })
                    .fetch(d -> new MyDate(
                            d.get("id", UUID.class),
                            instant(d, "starts_at"),
                            instant(d, "ends_at"),
                            d.get("timezone", String.class),
                            d.get("status", String.class)));
            if (dates.isEmpty()) {
                continue;
            }
            String role = a.get("role", String.class);
            List<String> permissions;
            try {
                permissions =
                        EventRole.valueOf(role).permissions().stream().sorted().toList();
            } catch (IllegalArgumentException unknownRole) {
                continue; // A role this version does not know grants nothing, so it is not offered.
            }
            found.add(new MyAssignment(
                    a.get("id", UUID.class),
                    a.get("org_id", UUID.class),
                    a.get("org_name", String.class),
                    a.get("event_id", UUID.class),
                    a.get("title", String.class),
                    a.get("event_status", String.class),
                    occurrenceId,
                    role,
                    permissions,
                    instant(a, "valid_from"),
                    instant(a, "valid_until"),
                    dates));
        }
        found.sort(java.util.Comparator.comparing(m -> m.dates().get(0).startsAt()));
        return found;
    }

    /** The permissions that make a person a door worker. */
    static final List<String> DOOR_PERMISSIONS =
            List.of("events.manage", "events.checkin", "pos.sell", "pos.cash_drawer");

    @Override
    public DoorEventPage doorEvents(OrgAccess access, Instant now, int limit, String cursor) {
        int size = Math.max(1, Math.min(limit, 100));
        UUID orgId = access.orgId();
        Set<String> orgWide = new java.util.TreeSet<>();
        for (String p : DOOR_PERMISSIONS) {
            if (access.can(p)) orgWide.add(p);
        }
        boolean everything = !orgWide.isEmpty();
        // What the assignments give: per event the permissions for the whole event, per date those for the date.
        Map<UUID, Set<String>> whole = new LinkedHashMap<>();
        Map<UUID, Set<String>> byDate = new LinkedHashMap<>();
        Map<UUID, UUID> dateEvent = new LinkedHashMap<>();
        for (OrgAccess.EventGrant g : access.eventGrants()) {
            Set<String> door = new java.util.TreeSet<>(g.permissions());
            door.retainAll(DOOR_PERMISSIONS);
            if (door.isEmpty()) continue;
            if (g.occurrenceId() == null) {
                whole.computeIfAbsent(g.eventId(), k -> new java.util.TreeSet<>())
                        .addAll(door);
            } else {
                byDate.computeIfAbsent(g.occurrenceId(), k -> new java.util.TreeSet<>())
                        .addAll(door);
                dateEvent.put(g.occurrenceId(), g.eventId());
            }
        }
        if (!everything && whole.isEmpty() && byDate.isEmpty()) {
            return new DoorEventPage(List.of(), null);
        }
        String wholeIds = "{"
                + String.join(",", whole.keySet().stream().map(UUID::toString).toList()) + "}";
        String dateIds = "{"
                + String.join(",", byDate.keySet().stream().map(UUID::toString).toList()) + "}";
        // A date the person may work and that is still to work: not cancelled, not over (a day's grace); of an event
        // that is not on sale any more only when it is within the window.
        String live = """
                o.org_id = e.org_id AND o.event_id = e.id AND o.status <> 'CANCELLED'
                AND o.ends_at > ?::timestamptz - interval '1 day'
                AND (e.status IN ('PUBLISHED', 'SALES_PAUSED') OR o.starts_at < ?::timestamptz + interval '1 day')
                AND (?::boolean OR e.id = ANY(?::uuid[]) OR o.id = ANY(?::uuid[]))""";
        List<Object> binds = new ArrayList<>();
        StringBuilder sql = new StringBuilder("SELECT * FROM (SELECT e.id, e.status,"
                + " (SELECT tr.title FROM events.event_translations tr WHERE tr.event_id = e.id"
                + "   ORDER BY (tr.language_code = e.source_language) DESC LIMIT 1) AS title,"
                + " (SELECT min(o.starts_at) FROM events.occurrences o WHERE ");
        sql.append(live)
                .append(") AS next_start FROM events.events e WHERE e.org_id = ?")
                .append(" AND e.status IN ('PUBLISHED', 'SALES_PAUSED', 'COMPLETED')")
                .append(") x WHERE x.next_start IS NOT NULL");
        String stamp = now.toString();
        binds.addAll(List.of(stamp, stamp, everything, wholeIds, dateIds, orgId));
        if (cursor != null) {
            List<String> after = Cursors.decode(cursor, 2);
            try {
                binds.add(Instant.parse(after.get(0)).toString());
                binds.add(UUID.fromString(after.get(1)));
            } catch (RuntimeException bad) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Invalid cursor.");
            }
            sql.append(" AND (x.next_start, x.id) > (?::timestamptz, ?)");
        }
        sql.append(" ORDER BY x.next_start, x.id LIMIT ?");
        binds.add(size + 1);
        List<Record> rows = system.resultQuery(sql.toString(), binds.toArray()).fetch();
        boolean more = rows.size() > size;
        List<DoorEvent> items = new ArrayList<>();
        for (Record r : rows.subList(0, more ? size : rows.size())) {
            UUID eventId = r.get("id", UUID.class);
            List<MyDate> dates = new ArrayList<>();
            Set<String> held = new java.util.TreeSet<>(orgWide);
            held.addAll(whole.getOrDefault(eventId, Set.of()));
            for (Record d : system.resultQuery(
                            "SELECT o.id, o.starts_at, o.ends_at, o.timezone, o.status FROM events.occurrences o"
                                    + " JOIN events.events e ON e.org_id = o.org_id AND e.id = o.event_id WHERE e.org_id = ? AND e.id = ? AND "
                                    + live + " ORDER BY o.starts_at, o.id LIMIT ?",
                            orgId,
                            eventId,
                            stamp,
                            stamp,
                            everything,
                            wholeIds,
                            dateIds,
                            MY_DATES_MAX)
                    .fetch()) {
                UUID occurrenceId = d.get("id", UUID.class);
                if (!everything && !whole.containsKey(eventId)) {
                    held.addAll(byDate.getOrDefault(occurrenceId, Set.of()));
                }
                dates.add(new MyDate(
                        occurrenceId,
                        instant(d, "starts_at"),
                        instant(d, "ends_at"),
                        d.get("timezone", String.class),
                        d.get("status", String.class)));
            }
            String scope = everything ? "ORGANIZATION" : whole.containsKey(eventId) ? "EVENT" : "DATES";
            items.add(new DoorEvent(
                    eventId,
                    r.get("title", String.class),
                    r.get("status", String.class),
                    dates.isEmpty() ? null : dates.get(0).timezone(),
                    scope,
                    List.copyOf(held),
                    dates));
        }
        String next = null;
        if (more) {
            Record last = rows.get(size - 1);
            next = Cursors.encode(
                    instant(last, "next_start").toString(),
                    last.get("id", UUID.class).toString());
        }
        return new DoorEventPage(items, next);
    }

    private static final String ASSIGNMENT_SELECT = """
            SELECT a.id, a.member_id, m.user_id, a.role, a.event_id, a.occurrence_id, lower(a.valid_during) AS valid_from,
                   upper(a.valid_during) AS valid_until, a.created_at
              FROM events.staff_assignments a JOIN tenant.members m ON m.org_id = a.org_id AND m.id = a.member_id
            """;

    @Override
    public List<Assignment> staff(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw noEvent();
        }
        Instant now = Instant.now();
        List<Assignment> out = new ArrayList<>();
        for (Record r : system.resultQuery(
                        ASSIGNMENT_SELECT + " WHERE a.org_id = ? AND a.event_id = ? ORDER BY a.created_at, a.id",
                        orgId,
                        eventId)
                .fetch()) {
            out.add(assignment(r, now));
        }
        return out;
    }

    @Override
    public Assignment assign(UUID orgId, UUID userId, UUID eventId, NewAssignment input) {
        EventRole role;
        try {
            role = EventRole.valueOf(input.role() == null ? "" : input.role());
        } catch (IllegalArgumentException e) {
            throw invalid("The role must be EVENT_MANAGER, CHECK_IN or BOX_OFFICE.");
        }
        if (!ASSIGNABLE.contains(role)) {
            throw invalid("The role must be EVENT_MANAGER, CHECK_IN or BOX_OFFICE.");
        }
        Instant here = Instant.now();
        if (input.validUntil() != null
                && !input.validUntil().isAfter(input.validFrom() == null ? here : input.validFrom())) {
            throw invalid("The assignment has to end after it starts.");
        }
        if (input.validUntil() != null && !input.validUntil().isAfter(here)) {
            throw invalid("The assignment has to end in the future.");
        }
        return transactions.execute(status -> {
            lockEvent(orgId, eventId);
            requireOccurrence(orgId, eventId, input.occurrenceId());
            // Access is checked against the database's now() (tenancy Memberships), so an assignment that starts "now"
            // starts at the database's now(), the start of this transaction: taken from this machine's clock, a
            // database clock a few milliseconds behind would answer "not yet" to a person who has just been added.
            // PostgreSQL keeps microseconds, as does the value it returns.
            Instant now = system.resultQuery("SELECT now()")
                    .fetchOne(0, OffsetDateTime.class)
                    .toInstant();
            Instant from = input.validFrom() == null ? now : input.validFrom();
            if (input.validUntil() != null && !input.validUntil().isAfter(from)) {
                throw invalid("The assignment has to end after it starts.");
            }
            Record member = system.resultQuery(
                            "SELECT id, status FROM tenant.members WHERE org_id = ? AND id = ?",
                            orgId,
                            input.memberId())
                    .fetchOne();
            if (member == null) {
                throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "There is no such team member.");
            }
            if (!"ACTIVE".equals(member.get("status", String.class))) {
                throw conflict("That team member is not active.");
            }
            if (system.resultQuery(
                                    "SELECT count(*) FROM events.staff_assignments WHERE org_id = ? AND event_id = ?",
                                    orgId,
                                    eventId)
                            .fetchOne(0, Integer.class)
                    >= MAX_STAFF_PER_EVENT) {
                throw conflict("An event can have " + MAX_STAFF_PER_EVENT + " assignments.");
            }
            boolean duplicate = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.staff_assignments WHERE org_id = ? AND event_id = ?"
                                    + " AND member_id = ? AND role = ? AND occurrence_id IS NOT DISTINCT FROM ?)",
                            orgId,
                            eventId,
                            input.memberId(),
                            role.name(),
                            input.occurrenceId())
                    .fetchOne(0, Boolean.class);
            if (duplicate) {
                throw conflict("That person already has this role here. Remove it to change the time it holds.");
            }
            UUID id = system.resultQuery(
                            "INSERT INTO events.staff_assignments (org_id, event_id, occurrence_id, member_id, role,"
                                    + " valid_during, granted_by) VALUES (?, ?, ?, ?, ?,"
                                    + " tstzrange(?::timestamptz, ?::timestamptz), ?) RETURNING id",
                            orgId,
                            eventId,
                            input.occurrenceId(),
                            input.memberId(),
                            role.name(),
                            stamp(from),
                            input.validUntil() == null ? null : stamp(input.validUntil()),
                            userId)
                    .fetchOne(0, UUID.class);
            Map<String, Object> after = new LinkedHashMap<>();
            after.put("eventId", eventId);
            after.put("occurrenceId", input.occurrenceId());
            after.put("memberId", input.memberId());
            after.put("role", role.name());
            audited(Audit.Actor.USER, userId, orgId, "door.staff_assigned", "events.staff_assignment", id, after, null);
            return assignment(
                    system.resultQuery(ASSIGNMENT_SELECT + " WHERE a.org_id = ? AND a.id = ?", orgId, id)
                            .fetchSingle(),
                    now);
        });
    }

    @Override
    public void unassign(UUID orgId, UUID userId, UUID eventId, UUID assignmentId) {
        transactions.executeWithoutResult(status -> {
            Record a = system.resultQuery(
                            "SELECT member_id, role, occurrence_id FROM events.staff_assignments WHERE org_id = ?"
                                    + " AND event_id = ? AND id = ? FOR UPDATE",
                            orgId,
                            eventId,
                            assignmentId)
                    .fetchOne();
            if (a == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such assignment.");
            }
            system.execute("DELETE FROM events.staff_assignments WHERE org_id = ? AND id = ?", orgId, assignmentId);
            Map<String, Object> before = new LinkedHashMap<>();
            before.put("eventId", eventId);
            before.put("occurrenceId", a.get("occurrence_id", UUID.class));
            before.put("memberId", a.get("member_id", UUID.class));
            before.put("role", a.get("role", String.class));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "door.staff_unassigned",
                    "events.staff_assignment",
                    assignmentId.toString(),
                    before,
                    null,
                    null));
        });
    }
}
