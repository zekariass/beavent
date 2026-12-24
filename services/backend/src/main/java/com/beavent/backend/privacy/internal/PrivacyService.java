package com.beavent.backend.privacy.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.platform.Tables.DATA_SUBJECT_REQUESTS;

import com.beavent.backend.files.FileAccess;
import com.beavent.backend.identity.AccountControl;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SecurityNotices;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.privacy.PrivacyRequests;
import com.beavent.backend.privacy.PrivacySweeps;
import com.beavent.db.platform.tables.records.DataSubjectRequestsRecord;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person's privacy requests (docs/security/data-protection.md): download, deletion, pause. Every call is the
 * person's own: each query is filtered by their account id, so nobody can read, download, cancel or delete another
 * person's request (a request of someone else answers NOT_FOUND). Download and deletion need a fresh code (the
 * controller checks the step-up token); cancelling and pausing do not, as they only protect the person.
 */
@Component
public class PrivacyService implements PrivacyRequests, PrivacySweeps {

    private static final Logger log = LoggerFactory.getLogger(PrivacyService.class);

    /** How long a background try may hold a request before another instance may take it over. */
    private static final Duration LEASE = Duration.ofMinutes(15);

    private static final int BATCH = 5;

    // --- views ------------------------------------------------------------------------------------------------

    public record Blocker(String kind, int count, Instant until, List<String> names) {}

    public record ExportView(UUID id, String status, Instant requestedAt, Instant readyAt, Instant expiresAt) {}

    public record DeletionView(
            UUID id, String status, Instant requestedAt, Instant scheduledFor, List<Blocker> blockers) {}

    public record Overview(
            boolean paused,
            Instant pausedAt,
            List<ExportView> exports,
            int exportsLeft,
            Instant nextExportAt,
            DeletionView deletion,
            List<Blocker> blockers,
            int gracePeriodDays,
            int exportRetentionDays) {}

    public record DownloadLink(String url, Instant expiresAt) {}

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final PrivacyProperties properties;
    private final OpenObligations obligations;
    private final PersonalDataExport export;
    private final Erasure erasure;
    private final FileAccess files;
    private final AccountControl accounts;
    private final SecurityNotices notices;
    private final Audit audit;
    private final JsonMapper json;

    PrivacyService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            PrivacyProperties properties,
            OpenObligations obligations,
            PersonalDataExport export,
            Erasure erasure,
            FileAccess files,
            AccountControl accounts,
            SecurityNotices notices,
            Audit audit,
            JsonMapper json) {
        this.system = system;
        this.transactions = transactions;
        this.properties = properties;
        this.obligations = obligations;
        this.export = export;
        this.erasure = erasure;
        this.files = files;
        this.accounts = accounts;
        this.notices = notices;
        this.audit = audit;
        this.json = json;
    }

    // --- the person's view -------------------------------------------------------------------------------------

    public Overview overview(UUID userId) {
        return transactions.execute(s -> overviewIn(userId, Instant.now()));
    }

    private Overview overviewIn(UUID userId, Instant now) {
        OffsetDateTime pausedAt = system.select(USERS.PAUSED_AT)
                .from(USERS)
                .where(USERS.ID.eq(userId))
                .fetchOne(USERS.PAUSED_AT);
        List<ExportView> exports = system.selectFrom(DATA_SUBJECT_REQUESTS)
                .where(DATA_SUBJECT_REQUESTS.USER_ID.eq(userId), DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"))
                .orderBy(DATA_SUBJECT_REQUESTS.CREATED_AT.desc(), DATA_SUBJECT_REQUESTS.ID.desc())
                .limit(5)
                .fetch(PrivacyService::exportView);
        List<OffsetDateTime> recent = recentExports(userId, now);
        int left = Math.max(0, properties.exportsPerWindow() - recent.size());
        Instant next = left > 0 || recent.isEmpty()
                ? null
                : recent.getFirst().toInstant().plus(properties.exportWindow());
        DataSubjectRequestsRecord open = openErasure(userId, false);
        List<Blocker> blockers = blockers(userId);
        return new Overview(
                pausedAt != null,
                instant(pausedAt),
                exports,
                left,
                next,
                open == null ? null : deletionView(open),
                blockers,
                days(properties.deletionGracePeriod()),
                days(properties.exportRetention()));
    }

    /** Downloads asked for within the window, oldest first. */
    private List<OffsetDateTime> recentExports(UUID userId, Instant now) {
        return system.select(DATA_SUBJECT_REQUESTS.CREATED_AT)
                .from(DATA_SUBJECT_REQUESTS)
                .where(
                        DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                        DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"),
                        DATA_SUBJECT_REQUESTS.CREATED_AT.gt(
                                now.minus(properties.exportWindow()).atOffset(ZoneOffset.UTC)))
                .orderBy(DATA_SUBJECT_REQUESTS.CREATED_AT.asc())
                .fetch(DATA_SUBJECT_REQUESTS.CREATED_AT);
    }

    List<Blocker> blockers(UUID userId) {
        return obligations.of(userId).stream()
                .map(b -> new Blocker(b.kind().name(), b.count(), b.until(), b.names()))
                .toList();
    }

    // --- download ----------------------------------------------------------------------------------------------

    /** Queues a download (the caller checked the fresh code). One at a time; a few per day. */
    public ExportView requestExport(UUID userId, String language) {
        Instant now = Instant.now();
        try {
            return transactions.execute(s -> {
                lockPerson(userId);
                DataSubjectRequestsRecord building = system.selectFrom(DATA_SUBJECT_REQUESTS)
                        .where(
                                DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                                DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"),
                                DATA_SUBJECT_REQUESTS.STATUS.in("RECEIVED", "IN_PROGRESS"))
                        .fetchOne();
                if (building != null) {
                    // Asking again while one is being made is the same request.
                    return exportView(building);
                }
                List<OffsetDateTime> recent = recentExports(userId, now);
                if (recent.size() >= properties.exportsPerWindow()) {
                    Instant next = recent.getFirst().toInstant().plus(properties.exportWindow());
                    long seconds = Math.max(1, Duration.between(now, next).toSeconds());
                    throw new ApiException(
                            ProblemCode.RATE_LIMITED,
                            "You have asked for your data " + recent.size()
                                    + " times recently. You can ask again later.",
                            Map.of("retryAfterSeconds", seconds));
                }
                DataSubjectRequestsRecord row = system.newRecord(DATA_SUBJECT_REQUESTS);
                row.setUserId(userId);
                row.setKind("ACCESS");
                row.setStatus("RECEIVED");
                row.setLanguage(language(language));
                row.setDueAt(now.plus(properties.responseDeadline()).atOffset(ZoneOffset.UTC));
                row.store();
                row.refresh();
                audit.userAction(
                        userId,
                        "privacy.export_requested",
                        "platform.data_subject_request",
                        row.getId().toString());
                return exportView(row);
            });
        } catch (DuplicateKeyException e) {
            // Two taps at once: the other one made it.
            return transactions.execute(s -> exportView(system.selectFrom(DATA_SUBJECT_REQUESTS)
                    .where(
                            DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                            DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"),
                            DATA_SUBJECT_REQUESTS.STATUS.in("RECEIVED", "IN_PROGRESS"))
                    .fetchOne()));
        }
    }

    /** A short-lived link to a ready download of the person's own (the caller checked the fresh code). */
    public DownloadLink downloadLink(UUID userId, UUID exportId) {
        return transactions.execute(s -> {
            DataSubjectRequestsRecord row = system.selectFrom(DATA_SUBJECT_REQUESTS)
                    .where(
                            DATA_SUBJECT_REQUESTS.ID.eq(exportId),
                            DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                            DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"))
                    .fetchOne();
            if (row == null) {
                throw new ApiException(ProblemCode.NOT_FOUND);
            }
            boolean ready = "COMPLETED".equals(row.getStatus())
                    && row.getResultFileId() != null
                    && (row.getExpiresAt() == null || row.getExpiresAt().isAfter(OffsetDateTime.now()));
            if (!ready) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "EXPIRED".equals(row.getStatus())
                                ? "This download has expired. Ask for a new one."
                                : "This download is not ready yet.");
            }
            FileAccess.SignedUrl url = files.signedUrl(row.getResultFileId(), properties.exportLinkTtl());
            audit.userAction(userId, "privacy.export_downloaded", "platform.data_subject_request", exportId.toString());
            return new DownloadLink(url.url().toString(), url.expiresAt());
        });
    }

    // --- deletion ----------------------------------------------------------------------------------------------

    /**
     * Asks for the account to be deleted after the grace period (the caller checked the fresh code). Refused with the
     * open items while there are any. Until it happens the account is paused; the person can cancel at any time.
     */
    public DeletionView requestDeletion(UUID userId, String language) {
        try {
            return transactions.execute(s -> {
                UUID locked = lockPerson(userId);
                if (locked == null) throw new ApiException(ProblemCode.NOT_FOUND);
                DataSubjectRequestsRecord open = openErasure(userId, true);
                if (open != null) {
                    return deletionView(open);
                }
                List<Blocker> blockers = blockers(userId);
                if (!blockers.isEmpty()) {
                    throw refused(blockers);
                }
                Instant now = Instant.now();
                Instant at = now.plus(properties.deletionGracePeriod());
                OffsetDateTime pausedAt = system.select(USERS.PAUSED_AT)
                        .from(USERS)
                        .where(USERS.ID.eq(userId))
                        .fetchOne(USERS.PAUSED_AT);
                if (pausedAt == null) {
                    system.update(USERS)
                            .set(USERS.PAUSED_AT, now.atOffset(ZoneOffset.UTC))
                            .where(USERS.ID.eq(userId))
                            .execute();
                }
                DataSubjectRequestsRecord row = system.newRecord(DATA_SUBJECT_REQUESTS);
                row.setUserId(userId);
                row.setKind("ERASURE");
                row.setStatus("SCHEDULED");
                row.setLanguage(language(language));
                row.setScheduledFor(at.atOffset(ZoneOffset.UTC));
                row.setDueAt(at.atOffset(ZoneOffset.UTC));
                row.setPausedByRequest(pausedAt == null);
                row.store();
                row.refresh();
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        null,
                        "privacy.deletion_requested",
                        "platform.data_subject_request",
                        row.getId().toString(),
                        null,
                        Map.of("scheduledFor", at.toString()),
                        null));
                notices.toPerson(
                        userId,
                        SecurityNotices.Kind.DELETION_SCHEDULED,
                        Map.of("days", days(properties.deletionGracePeriod())));
                return deletionView(row);
            });
        } catch (DuplicateKeyException e) {
            return transactions.execute(s -> deletionView(openErasure(userId, false)));
        }
    }

    /** Keeps the account: the deletion asked for is cancelled (not once it has started). */
    public Overview cancelDeletion(UUID userId) {
        return transactions.execute(s -> {
            DataSubjectRequestsRecord open = openErasure(userId, true);
            if (open == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "No deletion of your account is waiting.");
            }
            if ("IN_PROGRESS".equals(open.getStatus())) {
                throw new ApiException(ProblemCode.CONFLICT, "The deletion of your account has already started.");
            }
            open.setStatus("CANCELLED");
            open.setCancelledAt(OffsetDateTime.now());
            open.store();
            if (Boolean.TRUE.equals(open.getPausedByRequest())) {
                system.update(USERS)
                        .set(USERS.PAUSED_AT, (OffsetDateTime) null)
                        .where(USERS.ID.eq(userId))
                        .execute();
            }
            audit.userAction(
                    userId,
                    "privacy.deletion_cancelled",
                    "platform.data_subject_request",
                    open.getId().toString());
            notices.toPerson(userId, SecurityNotices.Kind.DELETION_CANCELLED, Map.of());
            return overviewIn(userId, Instant.now());
        });
    }

    // --- pause -------------------------------------------------------------------------------------------------

    public Overview pause(UUID userId, boolean paused) {
        return transactions.execute(s -> {
            lockPerson(userId);
            OffsetDateTime current = system.select(USERS.PAUSED_AT)
                    .from(USERS)
                    .where(USERS.ID.eq(userId))
                    .fetchOne(USERS.PAUSED_AT);
            if (paused && current == null) {
                system.update(USERS)
                        .set(USERS.PAUSED_AT, OffsetDateTime.now())
                        .where(USERS.ID.eq(userId))
                        .execute();
                audit.userAction(userId, "privacy.paused", "iam.user", userId.toString());
            } else if (!paused && current != null) {
                system.update(USERS)
                        .set(USERS.PAUSED_AT, (OffsetDateTime) null)
                        .where(USERS.ID.eq(userId))
                        .execute();
                // The person chose: a deletion they later cancel leaves the account as it is now.
                system.update(DATA_SUBJECT_REQUESTS)
                        .set(DATA_SUBJECT_REQUESTS.PAUSED_BY_REQUEST, false)
                        .where(
                                DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                                DATA_SUBJECT_REQUESTS.KIND.eq("ERASURE"),
                                DATA_SUBJECT_REQUESTS.STATUS.in("SCHEDULED", "POSTPONED"))
                        .execute();
                audit.userAction(userId, "privacy.unpaused", "iam.user", userId.toString());
            }
            return overviewIn(userId, Instant.now());
        });
    }

    // --- staff -------------------------------------------------------------------------------------------------

    @Override
    public void retry(UUID requestId, UUID actorUserId, String reason) {
        transactions.executeWithoutResult(s -> {
            DataSubjectRequestsRecord row = system.selectFrom(DATA_SUBJECT_REQUESTS)
                    .where(DATA_SUBJECT_REQUESTS.ID.eq(requestId))
                    .forUpdate()
                    .fetchOne();
            if (row == null) throw new ApiException(ProblemCode.NOT_FOUND);
            if (!"FAILED".equals(row.getStatus())) {
                throw new ApiException(ProblemCode.CONFLICT, "Only a failed request can be tried again.");
            }
            String before = row.getStatus();
            row.setStatus("ACCESS".equals(row.getKind()) ? "RECEIVED" : "SCHEDULED");
            if ("ERASURE".equals(row.getKind())) row.setScheduledFor(OffsetDateTime.now());
            row.setAttempts(0);
            row.setNextAttemptAt(null);
            row.setLastError(null);
            row.setHandledBy(actorUserId);
            row.store();
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    actorUserId,
                    null,
                    "privacy_request.retried",
                    "platform.data_subject_request",
                    requestId.toString(),
                    Map.of("status", before),
                    Map.of("status", row.getStatus()),
                    reason));
        });
    }

    // --- background --------------------------------------------------------------------------------------------

    @Override
    public int buildExports(Instant now) {
        int ready = 0;
        for (int i = 0; i < BATCH; i++) {
            DataSubjectRequestsRecord claimed = claim("ACCESS", List.of("RECEIVED", "IN_PROGRESS"), now);
            if (claimed == null) break;
            try {
                byte[] zip = export.build(claimed.getUserId(), claimed.getLanguage(), now);
                Instant expires = now.plus(properties.exportRetention());
                UUID fileId = files.storeGenerated(
                        claimed.getUserId(), "EXPORT", "beavent-data.zip", "application/zip", zip, expires);
                transactions.executeWithoutResult(s -> {
                    system.update(DATA_SUBJECT_REQUESTS)
                            .set(DATA_SUBJECT_REQUESTS.STATUS, "COMPLETED")
                            .set(DATA_SUBJECT_REQUESTS.RESULT_FILE_ID, fileId)
                            .set(DATA_SUBJECT_REQUESTS.COMPLETED_AT, now.atOffset(ZoneOffset.UTC))
                            .set(DATA_SUBJECT_REQUESTS.EXPIRES_AT, expires.atOffset(ZoneOffset.UTC))
                            .set(DATA_SUBJECT_REQUESTS.NEXT_ATTEMPT_AT, (OffsetDateTime) null)
                            .set(DATA_SUBJECT_REQUESTS.LAST_ERROR, (String) null)
                            .where(DATA_SUBJECT_REQUESTS.ID.eq(claimed.getId()))
                            .execute();
                    notices.toPerson(
                            claimed.getUserId(),
                            SecurityNotices.Kind.DATA_EXPORT_READY,
                            Map.of("days", days(properties.exportRetention())));
                });
                ready++;
            } catch (RuntimeException e) {
                failed(claimed, e, now);
            }
        }
        return ready;
    }

    @Override
    public int expireExports(Instant now) {
        List<DataSubjectRequestsRecord> due = system.selectFrom(DATA_SUBJECT_REQUESTS)
                .where(
                        DATA_SUBJECT_REQUESTS.KIND.eq("ACCESS"),
                        DATA_SUBJECT_REQUESTS.STATUS.eq("COMPLETED"),
                        DATA_SUBJECT_REQUESTS.EXPIRES_AT.le(now.atOffset(ZoneOffset.UTC)))
                .limit(50)
                .fetch();
        for (DataSubjectRequestsRecord row : due) {
            if (row.getResultFileId() != null) files.delete(row.getResultFileId());
            system.update(DATA_SUBJECT_REQUESTS)
                    .set(DATA_SUBJECT_REQUESTS.STATUS, "EXPIRED")
                    .where(DATA_SUBJECT_REQUESTS.ID.eq(row.getId()), DATA_SUBJECT_REQUESTS.STATUS.eq("COMPLETED"))
                    .execute();
        }
        return due.size();
    }

    @Override
    public int runErasures(Instant now) {
        int erased = 0;
        for (int i = 0; i < BATCH; i++) {
            DataSubjectRequestsRecord claimed = claimErasure(now);
            if (claimed == null) break;
            if (!"IN_PROGRESS".equals(claimed.getStatus())) continue; // postponed: looked at again later
            try {
                AccountControl.Closed closed = accounts.closeForErasure(claimed.getUserId());
                transactions.executeWithoutResult(s -> {
                    Map<String, Integer> changed = erasure.run(claimed.getUserId());
                    system.update(DATA_SUBJECT_REQUESTS)
                            .set(DATA_SUBJECT_REQUESTS.STATUS, "COMPLETED")
                            .set(DATA_SUBJECT_REQUESTS.COMPLETED_AT, now.atOffset(ZoneOffset.UTC))
                            .set(DATA_SUBJECT_REQUESTS.NEXT_ATTEMPT_AT, (OffsetDateTime) null)
                            .set(DATA_SUBJECT_REQUESTS.LAST_ERROR, (String) null)
                            .set(DATA_SUBJECT_REQUESTS.BLOCKERS, (JSONB) null)
                            .where(DATA_SUBJECT_REQUESTS.ID.eq(claimed.getId()))
                            .execute();
                    Map<String, Object> after = new LinkedHashMap<>(changed);
                    after.put("sessionsEnded", closed.sessionsEnded());
                    audit.record(new Audit.Entry(
                            Audit.Actor.SYSTEM,
                            null,
                            null,
                            "privacy.account_erased",
                            "platform.data_subject_request",
                            claimed.getId().toString(),
                            null,
                            after,
                            "Deletion asked for by the person; grace period over."));
                });
                erased++;
            } catch (RuntimeException e) {
                failed(claimed, e, now);
            }
        }
        return erased;
    }

    /**
     * Takes the next due deletion: postponed (and the person told, the first time) while something is open, otherwise
     * marked in progress with a lease. A closed account (an earlier try got that far) has nothing open any more.
     */
    private DataSubjectRequestsRecord claimErasure(Instant now) {
        OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
        return transactions.execute(s -> {
            DataSubjectRequestsRecord row = system.selectFrom(DATA_SUBJECT_REQUESTS)
                    .where(
                            DATA_SUBJECT_REQUESTS.KIND.eq("ERASURE"),
                            DATA_SUBJECT_REQUESTS
                                    .STATUS
                                    .in("SCHEDULED", "POSTPONED")
                                    .and(DATA_SUBJECT_REQUESTS.SCHEDULED_FOR.le(at))
                                    .or(DATA_SUBJECT_REQUESTS
                                            .STATUS
                                            .eq("IN_PROGRESS")
                                            .and(DATA_SUBJECT_REQUESTS
                                                    .NEXT_ATTEMPT_AT
                                                    .isNull()
                                                    .or(DATA_SUBJECT_REQUESTS.NEXT_ATTEMPT_AT.le(at)))))
                    .orderBy(DATA_SUBJECT_REQUESTS.SCHEDULED_FOR.asc().nullsFirst())
                    .limit(1)
                    .forUpdate()
                    .skipLocked()
                    .fetchOne();
            if (row == null) return null;
            String status = system.select(USERS.STATUS)
                    .from(USERS)
                    .where(USERS.ID.eq(row.getUserId()))
                    .fetchOne(USERS.STATUS);
            List<Blocker> blockers = "CLOSED".equals(status) ? List.of() : blockers(row.getUserId());
            if (!blockers.isEmpty()) {
                boolean first = !"POSTPONED".equals(row.getStatus());
                row.setStatus("POSTPONED");
                row.setBlockers(JSONB.valueOf(json.writeValueAsString(blockers)));
                row.setScheduledFor(now.plus(properties.postponeRecheck()).atOffset(ZoneOffset.UTC));
                row.store();
                if (first) {
                    notices.toPerson(row.getUserId(), SecurityNotices.Kind.DELETION_POSTPONED, Map.of());
                    audit.record(new Audit.Entry(
                            Audit.Actor.SYSTEM,
                            null,
                            null,
                            "privacy.deletion_postponed",
                            "platform.data_subject_request",
                            row.getId().toString(),
                            null,
                            Map.of(
                                    "blockers",
                                    blockers.stream().map(Blocker::kind).toList()),
                            null));
                }
                return row;
            }
            row.setStatus("IN_PROGRESS");
            row.setBlockers(null);
            row.setAttempts(row.getAttempts() + 1);
            row.setNextAttemptAt(now.plus(LEASE).atOffset(ZoneOffset.UTC));
            row.store();
            return row;
        });
    }

    /** Takes the next due request of a kind and marks it in progress with a lease. */
    private DataSubjectRequestsRecord claim(String kind, List<String> statuses, Instant now) {
        OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
        return transactions.execute(s -> {
            DataSubjectRequestsRecord row = system.selectFrom(DATA_SUBJECT_REQUESTS)
                    .where(
                            DATA_SUBJECT_REQUESTS.KIND.eq(kind),
                            DATA_SUBJECT_REQUESTS.STATUS.in(statuses),
                            DATA_SUBJECT_REQUESTS
                                    .NEXT_ATTEMPT_AT
                                    .isNull()
                                    .or(DATA_SUBJECT_REQUESTS.NEXT_ATTEMPT_AT.le(at)))
                    .orderBy(DATA_SUBJECT_REQUESTS.CREATED_AT.asc())
                    .limit(1)
                    .forUpdate()
                    .skipLocked()
                    .fetchOne();
            if (row == null) return null;
            row.setStatus("IN_PROGRESS");
            row.setAttempts(row.getAttempts() + 1);
            row.setNextAttemptAt(now.plus(LEASE).atOffset(ZoneOffset.UTC));
            row.store();
            return row;
        });
    }

    /** A try failed: wait and try again, or after the last try mark it failed for staff (no personal data kept). */
    private void failed(DataSubjectRequestsRecord row, RuntimeException e, Instant now) {
        log.warn("Privacy request {} ({}) failed on try {}", row.getId(), row.getKind(), row.getAttempts(), e);
        boolean last = row.getAttempts() >= properties.maxAttempts();
        long factor = 1L << Math.min(10, Math.max(0, row.getAttempts() - 1));
        Instant next = now.plus(properties.retryBackoff().multipliedBy(factor));
        String error = e.getClass().getSimpleName()
                + (e instanceof ApiException api ? " " + api.code() : "")
                + (e instanceof org.springframework.dao.DataAccessException dae
                                && dae.getMostSpecificCause() instanceof java.sql.SQLException sql
                        ? " SQLState " + sql.getSQLState()
                        : "");
        transactions.executeWithoutResult(s -> system.update(DATA_SUBJECT_REQUESTS)
                .set(DATA_SUBJECT_REQUESTS.STATUS, last ? "FAILED" : row.getStatus())
                .set(DATA_SUBJECT_REQUESTS.NEXT_ATTEMPT_AT, last ? null : next.atOffset(ZoneOffset.UTC))
                .set(DATA_SUBJECT_REQUESTS.LAST_ERROR, error)
                .where(DATA_SUBJECT_REQUESTS.ID.eq(row.getId()))
                .execute());
    }

    // --- helpers -----------------------------------------------------------------------------------------------

    /** Serialises the person's own requests (two taps at once) without blocking anyone else. */
    private UUID lockPerson(UUID userId) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.ID.eq(userId), USERS.STATUS.ne("CLOSED"))
                .forUpdate()
                .fetchOne(USERS.ID);
    }

    /** Whole days for people to read, rounded up and at least one (a setting shorter than a day is for testing). */
    static int days(java.time.Duration d) {
        long whole = d.toDays();
        return (int) Math.max(1, d.minusDays(whole).isZero() ? whole : whole + 1);
    }

    private DataSubjectRequestsRecord openErasure(UUID userId, boolean lock) {
        var query = system.selectFrom(DATA_SUBJECT_REQUESTS)
                .where(
                        DATA_SUBJECT_REQUESTS.USER_ID.eq(userId),
                        DATA_SUBJECT_REQUESTS.KIND.eq("ERASURE"),
                        DATA_SUBJECT_REQUESTS.STATUS.in("SCHEDULED", "POSTPONED", "IN_PROGRESS"));
        return lock ? query.forUpdate().fetchOne() : query.fetchOne();
    }

    private ApiException refused(List<Blocker> blockers) {
        List<Map<String, Object>> items = new ArrayList<>();
        for (Blocker b : blockers) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("kind", b.kind());
            item.put("count", b.count());
            if (b.until() != null) item.put("until", b.until().toString());
            if (!b.names().isEmpty()) item.put("names", b.names());
            items.add(item);
        }
        return new ApiException(
                ProblemCode.CONFLICT,
                "Your account cannot be deleted while something is still open: "
                        + String.join(", ", blockers.stream().map(Blocker::kind).toList()) + ".",
                Map.of("reason", "OPEN_OBLIGATIONS", "blockers", items));
    }

    private static ExportView exportView(DataSubjectRequestsRecord r) {
        String status = switch (r.getStatus()) {
            case "RECEIVED" -> "QUEUED";
            case "IN_PROGRESS" -> "BUILDING";
            case "COMPLETED" -> "READY";
            case "EXPIRED", "REJECTED" -> "EXPIRED";
            default -> r.getStatus();
        };
        return new ExportView(
                r.getId(),
                status,
                r.getCreatedAt().toInstant(),
                "READY".equals(status) ? instant(r.getCompletedAt()) : null,
                "READY".equals(status) ? instant(r.getExpiresAt()) : null);
    }

    private DeletionView deletionView(DataSubjectRequestsRecord r) {
        List<Blocker> blockers = r.getBlockers() == null
                ? null
                : List.of(json.readValue(r.getBlockers().data(), Blocker[].class));
        return new DeletionView(
                r.getId(),
                r.getStatus(),
                r.getCreatedAt().toInstant(),
                instant(r.getScheduledFor()),
                "POSTPONED".equals(r.getStatus()) ? blockers : null);
    }

    private static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }

    private static String language(String language) {
        return "am".equals(language) ? "am" : "en";
    }
}
