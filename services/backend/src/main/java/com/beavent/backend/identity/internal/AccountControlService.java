package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;

import com.beavent.backend.identity.AccountControl;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.IdentityDb;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SecurityNotices;
import com.beavent.db.iam.tables.records.UsersRecord;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
class AccountControlService implements AccountControl {

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Sessions sessions;
    private final Audit audit;
    private final SecurityNotices notices;

    AccountControlService(
            @IdentityDb DSLContext dsl,
            @IdentityDb TransactionTemplate transactions,
            Sessions sessions,
            Audit audit,
            SecurityNotices notices) {
        this.dsl = dsl;
        this.transactions = transactions;
        this.sessions = sessions;
        this.audit = audit;
        this.notices = notices;
    }

    @Override
    public Outcome endSessions(UUID userId, UUID actorUserId, String reason) {
        return transactions.execute(status -> {
            UsersRecord user = lockedTarget(userId, actorUserId);
            int ended = sessions.revokeAll(userId, null, "ADMIN");
            audit.record(entry(
                    actorUserId,
                    "user.sessions_ended_by_staff",
                    userId,
                    Map.of("status", user.getStatus()),
                    Map.of("status", user.getStatus(), "sessionsEnded", ended),
                    reason));
            // Said even when no session was open: the person learns that support acted on their account.
            notices.toPerson(userId, SecurityNotices.Kind.SESSIONS_ENDED, Map.of());
            return new Outcome(userId, user.getStatus(), ended);
        });
    }

    @Override
    public Outcome suspend(UUID userId, UUID actorUserId, String reason) {
        return transactions.execute(status -> {
            UsersRecord user = lockedTarget(userId, actorUserId);
            String before = user.getStatus();
            if ("SUSPENDED".equals(before)) {
                // Repeating it changes nothing, but anything still open is closed.
                return new Outcome(userId, before, sessions.revokeAll(userId, null, "ADMIN"));
            }
            if (!"ACTIVE".equals(before) && !"LOCKED".equals(before)) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "Only an active or locked account can be suspended (it is " + before + ").");
            }
            user.setStatus("SUSPENDED");
            user.store();
            int ended = sessions.revokeAll(userId, null, "ADMIN");
            audit.record(entry(
                    actorUserId,
                    "user.suspended",
                    userId,
                    Map.of("status", before),
                    Map.of("status", "SUSPENDED", "sessionsEnded", ended),
                    reason));
            notices.toPerson(userId, SecurityNotices.Kind.ACCOUNT_SUSPENDED, Map.of());
            return new Outcome(userId, "SUSPENDED", ended);
        });
    }

    @Override
    public Outcome restore(UUID userId, UUID actorUserId, String reason) {
        return transactions.execute(status -> {
            UsersRecord user = lockedTarget(userId, actorUserId);
            String before = user.getStatus();
            if ("ACTIVE".equals(before)) {
                return new Outcome(userId, before, 0);
            }
            if (!"SUSPENDED".equals(before)) {
                throw new ApiException(
                        ProblemCode.CONFLICT, "Only a suspended account can be restored (it is " + before + ").");
            }
            user.setStatus("ACTIVE");
            user.store();
            audit.record(entry(
                    actorUserId,
                    "user.restored",
                    userId,
                    Map.of("status", before),
                    Map.of("status", "ACTIVE"),
                    reason));
            notices.toPerson(userId, SecurityNotices.Kind.ACCOUNT_RESTORED, Map.of());
            return new Outcome(userId, "ACTIVE", 0);
        });
    }

    @Override
    public int endAdminConsoleSessions(UUID userId, UUID actorUserId, String reason) {
        Integer ended = transactions.execute(status -> {
            int count = sessions.revokeAllOfClient(userId, "ADMIN_CONSOLE", "ADMIN");
            audit.record(entry(
                    actorUserId,
                    "user.admin_sessions_ended",
                    userId,
                    null,
                    Map.of("clientApp", "ADMIN_CONSOLE", "sessionsEnded", count),
                    reason));
            return count;
        });
        return ended == null ? 0 : ended;
    }

    /** The account, locked for this transaction, after the rules that hold for every action. */
    private UsersRecord lockedTarget(UUID userId, UUID actorUserId) {
        if (userId.equals(actorUserId)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "You cannot do this to your own account.");
        }
        UsersRecord user =
                dsl.selectFrom(USERS).where(USERS.ID.eq(userId)).forUpdate().fetchOne();
        if (user == null) {
            throw new ApiException(ProblemCode.NOT_FOUND);
        }
        boolean staff = dsl.fetchExists(
                USER_STAFF_ROLES,
                USER_STAFF_ROLES
                        .USER_ID
                        .eq(userId)
                        .and(USER_STAFF_ROLES.REVOKED_AT.isNull())
                        .and(USER_STAFF_ROLES
                                .EXPIRES_AT
                                .isNull()
                                .or(USER_STAFF_ROLES.EXPIRES_AT.gt(OffsetDateTime.now()))));
        if (staff) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "Staff accounts are managed by the staff administrators, not from here.");
        }
        return user;
    }

    private static Audit.Entry entry(
            UUID actor,
            String action,
            UUID userId,
            Map<String, Object> before,
            Map<String, Object> after,
            String reason) {
        return new Audit.Entry(
                Audit.Actor.PLATFORM_STAFF, actor, null, action, "iam.user", userId.toString(), before, after, reason);
    }
}
