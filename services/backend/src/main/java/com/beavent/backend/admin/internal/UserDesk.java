package com.beavent.backend.admin.internal;

import static com.beavent.db.iam.Tables.IDENTIFIER_CHANGES;
import static com.beavent.db.iam.Tables.SESSIONS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_PROFILES;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.ref.Tables.MARKETS;
import static com.beavent.db.tenant.Tables.MEMBERS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.identity.AccountControl;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * People, for support: finding a person (masked, audited, limited) and acting on their account (ending sessions,
 * suspending, restoring). Looking people up needs {@code admin.users.manage} or {@code admin.support}; acting needs
 * {@code admin.users.manage} (operations admin and super admin) and a fresh code, in the person's market when it is
 * known (every market otherwise). Staff accounts and the actor's own are never acted on
 * ({@link AccountControl}). Account takeover is the risk: every lookup and every action leaves an audit entry, the
 * answers carry masked contact details only, and nothing here can be used to read a code or a token.
 */
@Component
public class UserDesk {

    static final String MANAGE = "admin.users.manage";
    static final String SUPPORT = "admin.support";
    /** What a lookup needs at least: enough to find one person, not enough to list the platform. */
    static final int MIN_QUERY = 4;

    static final int LOOKUP_PAGE_MAX = 25;

    private static final Pattern PHONE_QUERY = Pattern.compile("^\\+?[0-9][0-9\\s()-]*$");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final AccountControl control;
    private final Audit audit;
    private final RateLimiter limiter;

    private final Limits limits;

    UserDesk(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            AccountControl control,
            Audit audit,
            RateLimiter limiter,
            Limits limits) {
        this.limits = limits;
        this.system = system;
        this.transactions = transactions;
        this.control = control;
        this.audit = audit;
        this.limiter = limiter;
    }

    // --- lookup -------------------------------------------------------------------------------------------------

    public AdminBodies.Page<AdminBodies.UserSummary> search(StaffAccess staff, String query, String cursor, int limit) {
        if (!staff.can(MANAGE) && !staff.can(SUPPORT)) {
            throw new ApiException(ProblemCode.FORBIDDEN, "Your staff role does not allow searching people.");
        }
        limiter.hit(
                "admin:user-lookup:" + staff.userId(),
                limits.admin().userLookupsPerStaffPer10Minutes(),
                Duration.ofMinutes(10));
        String q = query == null ? "" : query.strip();
        if (q.length() < MIN_QUERY) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED,
                    "Type at least " + MIN_QUERY
                            + " characters: the end of a phone number, the start of an email, a name or an id.");
        }
        String kind;
        Condition match;
        String digits = q.replaceAll("[^0-9]", "");
        UUID id = parseUuid(q);
        if (id != null) {
            kind = "id";
            match = USERS.ID.eq(id);
        } else if (PHONE_QUERY.matcher(q).matches() && digits.length() >= MIN_QUERY) {
            // Phone numbers are matched on their last nine digits at most (local formats: 09..., +2519...).
            kind = "phone_tail";
            match = USERS.PHONE_E164.endsWith(digits.substring(Math.max(0, digits.length() - 9)));
        } else {
            String like = escape(q) + "%";
            String contains = "%" + escape(q) + "%";
            if (q.contains("@")) {
                kind = "email_prefix";
                match = USERS.EMAIL.likeIgnoreCase(like);
            } else {
                kind = "name_or_email_prefix";
                match = USER_PROFILES
                        .DISPLAY_NAME
                        .likeIgnoreCase(contains)
                        .or(DSL.concat(USER_PROFILES.FIRST_NAME, DSL.val(" "), USER_PROFILES.LAST_NAME)
                                .likeIgnoreCase(contains))
                        .or(USERS.EMAIL.likeIgnoreCase(like));
            }
        }
        Condition condition = match.and(scope(staff));
        if (cursor != null) {
            condition = condition.and(USERS.ID.lt(Directory.cursorId(cursor)));
        }
        int size = Math.min(limit, LOOKUP_PAGE_MAX);
        var staffRoles = DSL.exists(DSL.selectOne()
                .from(USER_STAFF_ROLES)
                .where(USER_STAFF_ROLES.USER_ID.eq(USERS.ID), USER_STAFF_ROLES.REVOKED_AT.isNull()));
        var memberships = DSL.selectCount()
                .from(MEMBERS)
                .where(MEMBERS.USER_ID.eq(USERS.ID), MEMBERS.STATUS.eq("ACTIVE"))
                .asField("memberships");
        var sessions = DSL.selectCount()
                .from(SESSIONS)
                .where(
                        SESSIONS.USER_ID.eq(USERS.ID),
                        SESSIONS.REVOKED_AT.isNull(),
                        SESSIONS.EXPIRES_AT.gt(OffsetDateTime.now()))
                .asField("sessions");
        var phoneChanged = DSL.select(DSL.max(IDENTIFIER_CHANGES.CHANGED_AT))
                .from(IDENTIFIER_CHANGES)
                .where(IDENTIFIER_CHANGES.USER_ID.eq(USERS.ID))
                .asField("phone_changed_at");
        List<AdminBodies.UserSummary> rows = system.select(
                        USERS.ID,
                        USERS.PHONE_E164,
                        USERS.EMAIL,
                        USERS.STATUS,
                        USERS.COUNTRY_CODE,
                        USERS.CREATED_AT,
                        USERS.LAST_LOGIN_AT,
                        USER_PROFILES.DISPLAY_NAME,
                        USER_PROFILES.FIRST_NAME,
                        USER_PROFILES.LAST_NAME,
                        DSL.field(staffRoles).as("is_staff"),
                        memberships,
                        sessions,
                        phoneChanged)
                .from(USERS)
                .leftJoin(USER_PROFILES)
                .on(USER_PROFILES.USER_ID.eq(USERS.ID))
                .where(condition)
                .orderBy(USERS.ID.desc())
                .limit(size + 1)
                .fetch(r -> new AdminBodies.UserSummary(
                        r.get(USERS.ID),
                        Masks.phone(r.get(USERS.PHONE_E164)),
                        Masks.email(r.get(USERS.EMAIL)),
                        Directory.name(
                                r.get(USER_PROFILES.DISPLAY_NAME),
                                r.get(USER_PROFILES.FIRST_NAME),
                                r.get(USER_PROFILES.LAST_NAME)),
                        r.get(USERS.STATUS),
                        r.get(USERS.COUNTRY_CODE),
                        r.get(USERS.CREATED_AT).toInstant(),
                        r.get(USERS.LAST_LOGIN_AT) == null
                                ? null
                                : r.get(USERS.LAST_LOGIN_AT).toInstant(),
                        r.get("is_staff", Boolean.class),
                        r.get("memberships", Integer.class),
                        r.get("sessions", Integer.class),
                        List.of(),
                        r.get("phone_changed_at", OffsetDateTime.class) == null
                                ? null
                                : r.get("phone_changed_at", OffsetDateTime.class)
                                        .toInstant()));
        AdminBodies.Page<AdminBodies.UserSummary> page = Directory.page(rows, size, AdminBodies.UserSummary::id);
        List<UUID> ids = page.items().stream().map(AdminBodies.UserSummary::id).toList();
        Map<UUID, List<AdminBodies.UserOrg>> organizations = organizationsOf(ids);
        List<AdminBodies.UserSummary> items = page.items().stream()
                .map(u -> new AdminBodies.UserSummary(
                        u.id(),
                        u.phone(),
                        u.email(),
                        u.displayName(),
                        u.status(),
                        u.countryCode(),
                        u.createdAt(),
                        u.lastLoginAt(),
                        u.isStaff(),
                        u.membershipCount(),
                        u.activeSessions(),
                        organizations.getOrDefault(u.id(), List.of()),
                        u.phoneChangedAt()))
                .toList();
        // Reading a person's record is an access to personal data: one audit entry per person shown. The search text
        // itself is not kept (it is usually a phone number); only what kind of search it was.
        if (!items.isEmpty()) {
            transactions.executeWithoutResult(s -> {
                for (AdminBodies.UserSummary u : items) {
                    audit.record(new Audit.Entry(
                            Audit.Actor.PLATFORM_STAFF,
                            staff.userId(),
                            null,
                            "admin.user_viewed",
                            "iam.user",
                            u.id().toString(),
                            null,
                            Map.of("search", kind, "resultCount", items.size()),
                            null));
                }
            });
        }
        return new AdminBodies.Page<>(items, page.page());
    }

    // --- actions ------------------------------------------------------------------------------------------------

    public AdminBodies.AccountAction endSessions(StaffAccess staff, UUID userId, String reason) {
        authorize(staff, userId);
        return result(control.endSessions(userId, staff.userId(), reason.strip()));
    }

    public AdminBodies.AccountAction suspend(StaffAccess staff, UUID userId, String reason) {
        authorize(staff, userId);
        return result(control.suspend(userId, staff.userId(), reason.strip()));
    }

    public AdminBodies.AccountAction restore(StaffAccess staff, UUID userId, String reason) {
        authorize(staff, userId);
        return result(control.restore(userId, staff.userId(), reason.strip()));
    }

    /** Permission, fresh code, rate limit, then the person's market. Staff and self are refused by the identity module. */
    private void authorize(StaffAccess staff, UUID userId) {
        staff.require(MANAGE);
        Assurance.requireStepUp();
        limiter.hit(
                "admin:account-action:" + staff.userId(),
                limits.admin().accountActionsPerStaffPerHour(),
                Duration.ofHours(1));
        String country = system.select(USERS.COUNTRY_CODE)
                .from(USERS)
                .where(USERS.ID.eq(userId))
                .fetchOptional()
                .map(r -> r.get(USERS.COUNTRY_CODE) == null ? "" : r.get(USERS.COUNTRY_CODE))
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND));
        UUID market = country.isEmpty()
                ? null
                : system.select(MARKETS.ID)
                        .from(MARKETS)
                        .where(MARKETS.COUNTRY_CODE.eq(country))
                        .fetchOne(MARKETS.ID);
        if (market != null) {
            staff.requireInMarket(MANAGE, market);
        } else if (!staff.global(MANAGE)) {
            // A person with no known market is for staff who hold the permission for every market.
            throw new ApiException(ProblemCode.NOT_FOUND);
        }
    }

    private static AdminBodies.AccountAction result(AccountControl.Outcome outcome) {
        return new AdminBodies.AccountAction(outcome.userId(), outcome.status(), outcome.sessionsEnded());
    }

    // --- internals ----------------------------------------------------------------------------------------------

    /**
     * Who the staff member may see: people in the markets where they hold the permission, and (only for staff who
     * hold it everywhere) people whose market is not known.
     */
    private static Condition scope(StaffAccess staff) {
        List<Condition> any = new ArrayList<>();
        for (String permission : List.of(MANAGE, SUPPORT)) {
            if (!staff.can(permission)) {
                continue;
            }
            if (staff.global(permission)) {
                return DSL.trueCondition();
            }
            any.add(USERS.COUNTRY_CODE.in(
                    DSL.select(MARKETS.COUNTRY_CODE).from(MARKETS).where(staff.marketFilter(permission, MARKETS.ID))));
        }
        return any.isEmpty() ? DSL.falseCondition() : DSL.or(any);
    }

    private Map<UUID, List<AdminBodies.UserOrg>> organizationsOf(List<UUID> userIds) {
        Map<UUID, List<AdminBodies.UserOrg>> byUser = new LinkedHashMap<>();
        if (userIds.isEmpty()) {
            return byUser;
        }
        system.select(MEMBERS.USER_ID, ORGANIZATIONS.ID, ORGANIZATIONS.DISPLAY_NAME, MEMBERS.IS_OWNER)
                .from(MEMBERS)
                .join(ORGANIZATIONS)
                .on(ORGANIZATIONS.ID.eq(MEMBERS.ORG_ID))
                .where(MEMBERS.USER_ID.in(userIds), MEMBERS.STATUS.eq("ACTIVE"))
                .orderBy(MEMBERS.IS_OWNER.desc(), ORGANIZATIONS.DISPLAY_NAME)
                .forEach(r -> {
                    List<AdminBodies.UserOrg> list = byUser.computeIfAbsent(r.value1(), k -> new ArrayList<>());
                    if (list.size() < 10) {
                        list.add(new AdminBodies.UserOrg(r.value2(), r.value3(), r.value4()));
                    }
                });
        return byUser;
    }

    private static String escape(String q) {
        return q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static UUID parseUuid(String value) {
        try {
            return value.length() == 36 ? UUID.fromString(value) : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
