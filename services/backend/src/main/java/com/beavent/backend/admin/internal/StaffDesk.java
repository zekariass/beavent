package com.beavent.backend.admin.internal;

import static com.beavent.db.iam.Tables.SESSIONS;
import static com.beavent.db.iam.Tables.STAFF_ROLES;
import static com.beavent.db.iam.Tables.STAFF_ROLE_PERMISSIONS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_PROFILES;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.identity.AccountControl;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import com.beavent.db.iam.tables.records.UserStaffRolesRecord;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Platform staff and their roles (admin console "Staff and roles"): who holds which staff role, in which market, and
 * granting, changing and taking roles away. A role is one row of {@code iam.user_staff_roles} (market {@code null} =
 * all markets); a change ends the row and starts a new one, so the history stays.
 *
 * <p>Rules: everything here needs {@code admin.staff.manage} for all markets (only {@code SUPER_ADMIN} holds it); every
 * change needs a fresh code, a reason and leaves an audit entry. {@code SUPER_ADMIN} is always for all markets. The
 * platform keeps at least one {@code SUPER_ADMIN}: nobody can take away their own last one, and changes are serialized
 * (one lock) and re-check the actor's own access inside the lock, so two super admins removing each other at the same
 * time cannot leave none. Taking a role away ends the person's admin-console sessions.
 */
@Component
public class StaffDesk {

    static final String MANAGE = "admin.staff.manage";
    static final String SUPER_ADMIN = "SUPER_ADMIN";

    private static final String LOCK = "admin:staff-roles";

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final RateLimiter limiter;
    private final AccountControl control;

    private final Limits limits;

    StaffDesk(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            RateLimiter limiter,
            AccountControl control,
            Limits limits) {
        this.limits = limits;
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.limiter = limiter;
        this.control = control;
    }

    // --- reading ------------------------------------------------------------------------------------------------

    /** Everyone with at least one active staff role, by name. Contact details are masked. */
    public List<AdminBodies.StaffMember> list(StaffAccess staff) {
        requireManage(staff);
        return members(active());
    }

    /** The staff roles that can be granted, with their permissions. */
    public List<AdminBodies.StaffRoleInfo> roles(StaffAccess staff) {
        requireManage(staff);
        Map<String, List<String>> permissions = system.select(
                        STAFF_ROLE_PERMISSIONS.ROLE_CODE, STAFF_ROLE_PERMISSIONS.PERMISSION_CODE)
                .from(STAFF_ROLE_PERMISSIONS)
                .orderBy(STAFF_ROLE_PERMISSIONS.PERMISSION_CODE)
                .fetchGroups(STAFF_ROLE_PERMISSIONS.ROLE_CODE, STAFF_ROLE_PERMISSIONS.PERMISSION_CODE);
        return system.selectFrom(STAFF_ROLES)
                .orderBy(STAFF_ROLES.CODE)
                .fetch(r -> new AdminBodies.StaffRoleInfo(
                        r.getCode(),
                        r.getName(),
                        r.getDescription(),
                        permissions.getOrDefault(r.getCode(), List.of())));
    }

    // --- changes ------------------------------------------------------------------------------------------------

    /** Gives an existing, active account a staff role. The person is found by verified phone, verified email or id. */
    public AdminBodies.StaffMember grant(StaffAccess staff, AdminBodies.StaffInvite invite) {
        authorizeChange(staff);
        UUID market = marketId(invite.roleCode(), invite.marketCode());
        String reason = invite.reason().strip();
        UUID userId = transactions.execute(status -> {
            lock();
            requireStillManager(staff.userId());
            UUID target = findPerson(invite);
            requireRole(invite.roleCode());
            UserStaffRolesRecord row = insert(target, invite.roleCode(), market, staff.userId());
            audit.record(entry(staff, "staff_role.granted", target, null, state(row, invite.marketCode()), reason));
            return target;
        });
        return member(userId);
    }

    /** Changes the role or the market of one grant: the old grant ends and a new one starts. */
    public AdminBodies.StaffMember change(StaffAccess staff, UUID grantId, AdminBodies.StaffGrantChange change) {
        authorizeChange(staff);
        UUID market = marketId(change.roleCode(), change.marketCode());
        String reason = change.reason().strip();
        UUID userId = transactions.execute(status -> {
            lock();
            requireStillManager(staff.userId());
            UserStaffRolesRecord current = activeGrant(grantId);
            requireRole(change.roleCode());
            boolean same = current.getRoleCode().equals(change.roleCode())
                    && java.util.Objects.equals(current.getMarketId(), market);
            if (same) {
                return current.getUserId();
            }
            if (SUPER_ADMIN.equals(current.getRoleCode()) && !SUPER_ADMIN.equals(change.roleCode())) {
                keepOneSuperAdmin(staff.userId(), current);
            }
            String beforeMarket = marketCode(current.getMarketId());
            end(current);
            UserStaffRolesRecord next = insert(current.getUserId(), change.roleCode(), market, staff.userId());
            audit.record(entry(
                    staff,
                    "staff_role.changed",
                    current.getUserId(),
                    state(current, beforeMarket),
                    state(next, change.marketCode()),
                    reason));
            return current.getUserId();
        });
        return member(userId);
    }

    /**
     * Takes one role away. The person's admin-console sessions end (theirs, not the actor's own: someone removing one of
     * their own extra roles stays signed in); their other roles, if any, stay.
     */
    public AdminBodies.StaffRevocation revoke(StaffAccess staff, UUID grantId, String reason) {
        authorizeChange(staff);
        String why = reason.strip();
        UserStaffRolesRecord revoked = transactions.execute(status -> {
            lock();
            requireStillManager(staff.userId());
            UserStaffRolesRecord current = activeGrant(grantId);
            if (SUPER_ADMIN.equals(current.getRoleCode())) {
                keepOneSuperAdmin(staff.userId(), current);
            }
            String market = marketCode(current.getMarketId());
            end(current);
            audit.record(entry(staff, "staff_role.revoked", current.getUserId(), state(current, market), null, why));
            return current;
        });
        int ended = revoked.getUserId().equals(staff.userId())
                ? 0
                : control.endAdminConsoleSessions(revoked.getUserId(), staff.userId(), why);
        return new AdminBodies.StaffRevocation(revoked.getUserId(), grantId, ended);
    }

    // --- rules --------------------------------------------------------------------------------------------------

    private static void requireManage(StaffAccess staff) {
        if (!staff.global(MANAGE)) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "Managing staff needs " + MANAGE + " for all markets (super admin).");
        }
    }

    private void authorizeChange(StaffAccess staff) {
        requireManage(staff);
        Assurance.requireStepUp();
        limiter.hit(
                "admin:staff-change:" + staff.userId(),
                limits.admin().staffChangesPerStaffPerHour(),
                Duration.ofHours(1));
    }

    /** One staff change at a time, so the "at least one super admin" check cannot race. */
    private void lock() {
        system.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", LOCK);
    }

    /** The actor's access was read before the lock: someone else may have just taken it away. */
    private void requireStillManager(UUID actor) {
        boolean still = system.fetchExists(DSL.selectOne()
                .from(USER_STAFF_ROLES)
                .join(STAFF_ROLE_PERMISSIONS)
                .on(STAFF_ROLE_PERMISSIONS.ROLE_CODE.eq(USER_STAFF_ROLES.ROLE_CODE))
                .where(
                        USER_STAFF_ROLES.USER_ID.eq(actor),
                        USER_STAFF_ROLES.MARKET_ID.isNull(),
                        STAFF_ROLE_PERMISSIONS.PERMISSION_CODE.eq(MANAGE))
                .and(active()));
        if (!still) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your staff role no longer allows this.");
        }
    }

    /** Refuses to end {@code grant} when it is the actor's own last super admin role or the platform's last one. */
    private void keepOneSuperAdmin(UUID actor, UserStaffRolesRecord grant) {
        Condition otherSuperAdmins = USER_STAFF_ROLES
                .ROLE_CODE
                .eq(SUPER_ADMIN)
                .and(USER_STAFF_ROLES.MARKET_ID.isNull())
                .and(USER_STAFF_ROLES.ID.ne(grant.getId()))
                .and(active());
        if (grant.getUserId().equals(actor)
                && !system.fetchExists(USER_STAFF_ROLES, otherSuperAdmins.and(USER_STAFF_ROLES.USER_ID.eq(actor)))) {
            throw new ApiException(
                    ProblemCode.CONFLICT,
                    "This is your last super admin role: you cannot remove it yourself. Another super admin can.");
        }
        if (!system.fetchExists(USER_STAFF_ROLES, otherSuperAdmins)) {
            throw new ApiException(ProblemCode.CONFLICT, "Beavent needs at least one super admin.");
        }
    }

    /** {@code SUPER_ADMIN} is for all markets; other roles may be for one market or all. */
    private UUID marketId(String roleCode, String marketCode) {
        if (marketCode == null || marketCode.isBlank()) {
            return null;
        }
        if (SUPER_ADMIN.equals(roleCode)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "A super admin role is always for all markets.");
        }
        return system.select(MARKETS.ID)
                .from(MARKETS)
                .where(MARKETS.CODE.eq(marketCode.strip()), MARKETS.STATUS.ne("RETIRED"))
                .fetchOptional(MARKETS.ID)
                .orElseThrow(() -> new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "No such market: " + marketCode));
    }

    private void requireRole(String roleCode) {
        if (!system.fetchExists(STAFF_ROLES, STAFF_ROLES.CODE.eq(roleCode))) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "No such staff role: " + roleCode);
        }
    }

    /** Exactly one of phone, email or id; the phone or email must be verified (it is how the person signs in). */
    private UUID findPerson(AdminBodies.StaffInvite invite) {
        int given =
                (invite.phone() == null ? 0 : 1) + (invite.email() == null ? 0 : 1) + (invite.userId() == null ? 0 : 1);
        if (given != 1) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give exactly one of phone, email or userId.");
        }
        Condition match = invite.userId() != null
                ? USERS.ID.eq(invite.userId())
                : invite.phone() != null
                        ? USERS.PHONE_E164.eq(invite.phone().strip()).and(USERS.PHONE_VERIFIED_AT.isNotNull())
                        : USERS.EMAIL.equalIgnoreCase(invite.email().strip()).and(USERS.EMAIL_VERIFIED_AT.isNotNull());
        var user =
                system.select(USERS.ID, USERS.STATUS).from(USERS).where(match).fetchOne();
        if (user == null) {
            throw new ApiException(
                    ProblemCode.NOT_FOUND,
                    "No account signs in with this. Ask the person to sign in to Beavent once, then invite them.");
        }
        if (!"ACTIVE".equals(user.value2())) {
            throw new ApiException(
                    ProblemCode.CONFLICT,
                    "This account is " + user.value2() + ": only an active account can be staff.");
        }
        return user.value1();
    }

    private UserStaffRolesRecord activeGrant(UUID grantId) {
        UserStaffRolesRecord row = system.selectFrom(USER_STAFF_ROLES)
                .where(USER_STAFF_ROLES.ID.eq(grantId))
                .and(active())
                .forUpdate()
                .fetchOne();
        if (row == null) {
            throw new ApiException(ProblemCode.NOT_FOUND);
        }
        return row;
    }

    private UserStaffRolesRecord insert(UUID userId, String roleCode, UUID marketId, UUID actor) {
        boolean exists = system.fetchExists(
                USER_STAFF_ROLES,
                USER_STAFF_ROLES
                        .USER_ID
                        .eq(userId)
                        .and(USER_STAFF_ROLES.ROLE_CODE.eq(roleCode))
                        .and(
                                marketId == null
                                        ? USER_STAFF_ROLES.MARKET_ID.isNull()
                                        : USER_STAFF_ROLES.MARKET_ID.eq(marketId))
                        .and(active()));
        if (exists) {
            throw new ApiException(ProblemCode.CONFLICT, "This person already has this role in this market.");
        }
        try {
            // An expired grant still counts for the unique index: end it before starting the same one again.
            system.update(USER_STAFF_ROLES)
                    .set(USER_STAFF_ROLES.REVOKED_AT, OffsetDateTime.now())
                    .where(
                            USER_STAFF_ROLES.USER_ID.eq(userId),
                            USER_STAFF_ROLES.ROLE_CODE.eq(roleCode),
                            marketId == null
                                    ? USER_STAFF_ROLES.MARKET_ID.isNull()
                                    : USER_STAFF_ROLES.MARKET_ID.eq(marketId),
                            USER_STAFF_ROLES.REVOKED_AT.isNull())
                    .execute();
            return system.insertInto(USER_STAFF_ROLES)
                    .set(USER_STAFF_ROLES.USER_ID, userId)
                    .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                    .set(USER_STAFF_ROLES.MARKET_ID, marketId)
                    .set(USER_STAFF_ROLES.GRANTED_BY, actor)
                    .returning()
                    .fetchSingle();
        } catch (DuplicateKeyException e) {
            throw new ApiException(ProblemCode.CONFLICT, "This person already has this role in this market.");
        }
    }

    private void end(UserStaffRolesRecord grant) {
        grant.setRevokedAt(OffsetDateTime.now());
        grant.store();
    }

    /** Active = not revoked and not expired. */
    private static Condition active() {
        return USER_STAFF_ROLES
                .REVOKED_AT
                .isNull()
                .and(USER_STAFF_ROLES.EXPIRES_AT.isNull().or(USER_STAFF_ROLES.EXPIRES_AT.gt(OffsetDateTime.now())));
    }

    private String marketCode(UUID marketId) {
        return marketId == null
                ? null
                : system.select(MARKETS.CODE)
                        .from(MARKETS)
                        .where(MARKETS.ID.eq(marketId))
                        .fetchOne(MARKETS.CODE);
    }

    private static Map<String, Object> state(UserStaffRolesRecord grant, String marketCode) {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put("grantId", grant.getId().toString());
        state.put("roleCode", grant.getRoleCode());
        state.put("marketCode", marketCode == null || marketCode.isBlank() ? "ALL" : marketCode);
        return state;
    }

    private static Audit.Entry entry(
            StaffAccess staff,
            String action,
            UUID target,
            Map<String, Object> before,
            Map<String, Object> after,
            String reason) {
        return new Audit.Entry(
                Audit.Actor.PLATFORM_STAFF,
                staff.userId(),
                null,
                action,
                "iam.user",
                target.toString(),
                before,
                after,
                reason);
    }

    // --- views --------------------------------------------------------------------------------------------------

    private AdminBodies.StaffMember member(UUID userId) {
        return members(USER_STAFF_ROLES.USER_ID.eq(userId).and(active())).stream()
                .findFirst()
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND));
    }

    private List<AdminBodies.StaffMember> members(Condition grants) {
        Map<UUID, List<AdminBodies.StaffGrant>> byUser = new LinkedHashMap<>();
        system.select(
                        USER_STAFF_ROLES.ID,
                        USER_STAFF_ROLES.USER_ID,
                        USER_STAFF_ROLES.ROLE_CODE,
                        USER_STAFF_ROLES.MARKET_ID,
                        MARKETS.CODE,
                        USER_STAFF_ROLES.GRANTED_AT,
                        USER_STAFF_ROLES.EXPIRES_AT)
                .from(USER_STAFF_ROLES)
                .leftJoin(MARKETS)
                .on(MARKETS.ID.eq(USER_STAFF_ROLES.MARKET_ID))
                .where(grants)
                .orderBy(USER_STAFF_ROLES.ROLE_CODE, MARKETS.CODE.nullsFirst())
                .forEach(r -> byUser.computeIfAbsent(r.get(USER_STAFF_ROLES.USER_ID), k -> new ArrayList<>())
                        .add(new AdminBodies.StaffGrant(
                                r.get(USER_STAFF_ROLES.ID),
                                r.get(USER_STAFF_ROLES.ROLE_CODE),
                                r.get(USER_STAFF_ROLES.MARKET_ID),
                                r.get(MARKETS.CODE),
                                r.get(USER_STAFF_ROLES.GRANTED_AT).toInstant(),
                                r.get(USER_STAFF_ROLES.EXPIRES_AT) == null
                                        ? null
                                        : r.get(USER_STAFF_ROLES.EXPIRES_AT).toInstant())));
        if (byUser.isEmpty()) {
            return List.of();
        }
        // Last active in the admin console: the latest sign-in or refresh of an admin-console session.
        var lastActive = DSL.select(DSL.max(DSL.coalesce(SESSIONS.LAST_USED_AT, SESSIONS.CREATED_AT)))
                .from(SESSIONS)
                .where(SESSIONS.USER_ID.eq(USERS.ID), SESSIONS.CLIENT_APP.eq("ADMIN_CONSOLE"))
                .asField("last_active");
        List<AdminBodies.StaffMember> people = system.select(
                        USERS.ID,
                        USERS.PHONE_E164,
                        USERS.EMAIL,
                        USERS.STATUS,
                        USERS.PHONE_VERIFIED_AT,
                        USERS.EMAIL_VERIFIED_AT,
                        USER_PROFILES.DISPLAY_NAME,
                        USER_PROFILES.FIRST_NAME,
                        USER_PROFILES.LAST_NAME,
                        lastActive)
                .from(USERS)
                .leftJoin(USER_PROFILES)
                .on(USER_PROFILES.USER_ID.eq(USERS.ID))
                .where(USERS.ID.in(byUser.keySet()))
                .fetch(r -> {
                    List<String> signIn = new ArrayList<>();
                    if (r.get(USERS.PHONE_VERIFIED_AT) != null) signIn.add("PHONE");
                    if (r.get(USERS.EMAIL_VERIFIED_AT) != null) signIn.add("EMAIL");
                    OffsetDateTime active = r.get("last_active", OffsetDateTime.class);
                    return new AdminBodies.StaffMember(
                            r.get(USERS.ID),
                            Directory.name(
                                    r.get(USER_PROFILES.DISPLAY_NAME),
                                    r.get(USER_PROFILES.FIRST_NAME),
                                    r.get(USER_PROFILES.LAST_NAME)),
                            Masks.phone(r.get(USERS.PHONE_E164)),
                            Masks.email(r.get(USERS.EMAIL)),
                            r.get(USERS.STATUS),
                            signIn,
                            active == null ? null : active.toInstant(),
                            byUser.get(r.get(USERS.ID)));
                });
        // By name (people without one last), then id, so the list reads the same every time.
        people = new ArrayList<>(people);
        people.sort(java.util.Comparator.comparing(
                        (AdminBodies.StaffMember m) -> m.displayName() == null ? "\uffff" : m.displayName(),
                        String.CASE_INSENSITIVE_ORDER)
                .thenComparing(AdminBodies.StaffMember::userId));
        return people;
    }
}
