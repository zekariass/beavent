package com.beavent.backend.admin.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.platform.Tables.DATA_SUBJECT_REQUESTS;
import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.privacy.PrivacyRequests;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Privacy requests for staff: downloads and deletions people asked for, and their state (read only), and trying a
 * failed one again. Listing needs {@code admin.users.manage} or {@code admin.support} (in the person's market, every
 * market otherwise), retrying {@code admin.users.manage}. The list carries masked contact details only and never the
 * download itself; showing it and retrying are audited.
 */
@Component
public class PrivacyRequestDesk {

    private static final Set<String> KINDS = Set.of("ACCESS", "ERASURE");
    private static final Set<String> STATUSES = Set.of(
            "RECEIVED",
            "IN_PROGRESS",
            "COMPLETED",
            "REJECTED",
            "SCHEDULED",
            "POSTPONED",
            "CANCELLED",
            "FAILED",
            "EXPIRED");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final PrivacyRequests requests;
    private final Audit audit;

    PrivacyRequestDesk(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            PrivacyRequests requests,
            Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.requests = requests;
        this.audit = audit;
    }

    public AdminBodies.Page<AdminBodies.PrivacyRequestSummary> list(
            StaffAccess staff, String kind, String status, String cursor, int limit) {
        if (!staff.can(UserDesk.MANAGE) && !staff.can(UserDesk.SUPPORT)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your staff role does not allow seeing privacy requests.");
        }
        List<Condition> where = new ArrayList<>();
        where.add(scope(staff));
        if (kind != null && !kind.isBlank()) {
            if (!KINDS.contains(kind)) throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown kind.");
            where.add(DATA_SUBJECT_REQUESTS.KIND.eq(kind));
        }
        if (status != null && !status.isBlank()) {
            if (!STATUSES.contains(status)) throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown status.");
            where.add(DATA_SUBJECT_REQUESTS.STATUS.eq(status));
        }
        if (cursor != null) {
            where.add(DATA_SUBJECT_REQUESTS.ID.lt(Directory.cursorId(cursor)));
        }
        return transactions.execute(s -> {
            List<AdminBodies.PrivacyRequestSummary> rows = system.select(
                            DATA_SUBJECT_REQUESTS.ID,
                            DATA_SUBJECT_REQUESTS.USER_ID,
                            DATA_SUBJECT_REQUESTS.KIND,
                            DATA_SUBJECT_REQUESTS.STATUS,
                            DATA_SUBJECT_REQUESTS.CREATED_AT,
                            DATA_SUBJECT_REQUESTS.DUE_AT,
                            DATA_SUBJECT_REQUESTS.SCHEDULED_FOR,
                            DATA_SUBJECT_REQUESTS.COMPLETED_AT,
                            DATA_SUBJECT_REQUESTS.ATTEMPTS,
                            DATA_SUBJECT_REQUESTS.LAST_ERROR,
                            DATA_SUBJECT_REQUESTS.BLOCKERS,
                            USERS.PHONE_E164,
                            USERS.EMAIL,
                            USERS.STATUS,
                            USERS.COUNTRY_CODE)
                    .from(DATA_SUBJECT_REQUESTS)
                    .join(USERS)
                    .on(USERS.ID.eq(DATA_SUBJECT_REQUESTS.USER_ID))
                    .where(where)
                    .orderBy(DATA_SUBJECT_REQUESTS.ID.desc())
                    .limit(limit + 1)
                    .fetch(r -> new AdminBodies.PrivacyRequestSummary(
                            r.get(DATA_SUBJECT_REQUESTS.ID),
                            r.get(DATA_SUBJECT_REQUESTS.USER_ID),
                            Masks.phone(r.get(USERS.PHONE_E164)),
                            Masks.email(r.get(USERS.EMAIL)),
                            r.get(USERS.STATUS),
                            r.get(USERS.COUNTRY_CODE),
                            r.get(DATA_SUBJECT_REQUESTS.KIND),
                            r.get(DATA_SUBJECT_REQUESTS.STATUS),
                            r.get(DATA_SUBJECT_REQUESTS.CREATED_AT).toInstant(),
                            r.get(DATA_SUBJECT_REQUESTS.DUE_AT).toInstant(),
                            instant(r.get(DATA_SUBJECT_REQUESTS.SCHEDULED_FOR)),
                            instant(r.get(DATA_SUBJECT_REQUESTS.COMPLETED_AT)),
                            r.get(DATA_SUBJECT_REQUESTS.ATTEMPTS),
                            r.get(DATA_SUBJECT_REQUESTS.LAST_ERROR),
                            blockerKinds(r.get(DATA_SUBJECT_REQUESTS.BLOCKERS))));
            AdminBodies.Page<AdminBodies.PrivacyRequestSummary> page =
                    Directory.page(rows, limit, AdminBodies.PrivacyRequestSummary::id);
            // Masked contact details are still personal data: one entry per request shown, like a person lookup.
            for (AdminBodies.PrivacyRequestSummary item : page.items()) {
                audit.record(new Audit.Entry(
                        Audit.Actor.PLATFORM_STAFF,
                        staff.userId(),
                        null,
                        "privacy_request.viewed",
                        "platform.data_subject_request",
                        item.id().toString(),
                        null,
                        null,
                        null));
            }
            return page;
        });
    }

    public void retry(StaffAccess staff, UUID requestId, String reason) {
        staff.require(UserDesk.MANAGE);
        boolean visible = system.fetchExists(DSL.selectOne()
                .from(DATA_SUBJECT_REQUESTS)
                .join(USERS)
                .on(USERS.ID.eq(DATA_SUBJECT_REQUESTS.USER_ID))
                .where(DATA_SUBJECT_REQUESTS.ID.eq(requestId), scope(staff)));
        if (!visible) throw new ApiException(ProblemCode.NOT_FOUND);
        requests.retry(requestId, staff.userId(), reason);
    }

    /** The person's market, through the country of the account (people without one: staff of every market only). */
    private static Condition scope(StaffAccess staff) {
        List<Condition> any = new ArrayList<>();
        for (String permission : List.of(UserDesk.MANAGE, UserDesk.SUPPORT)) {
            if (!staff.can(permission)) continue;
            if (staff.global(permission)) return DSL.trueCondition();
            any.add(USERS.COUNTRY_CODE.in(
                    DSL.select(MARKETS.COUNTRY_CODE).from(MARKETS).where(staff.marketFilter(permission, MARKETS.ID))));
        }
        return any.isEmpty() ? DSL.falseCondition() : DSL.or(any);
    }

    private static java.time.Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }

    private static List<String> blockerKinds(org.jooq.JSONB blockers) {
        if (blockers == null) return null;
        List<String> kinds = new ArrayList<>();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"kind\"\\s*:\\s*\"([A-Z_]+)\"")
                .matcher(blockers.data());
        while (m.find()) kinds.add(m.group(1));
        return kinds;
    }
}
