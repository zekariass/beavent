package com.beavent.backend.admin;

import static com.beavent.db.iam.Tables.SESSIONS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Staff and roles (admin console A-22): only a super admin manages staff, every change needs a fresh code, a reason and
 * an audit entry, taking a role away ends the person's admin-console sessions, and Beavent keeps a super admin.
 */
class StaffApiTests extends ApiTestSupport {

    // --- helpers ----------------------------------------------------------------------------------------------

    UUID userId(String phone) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(phone))
                .fetchSingle(USERS.ID);
    }

    UUID grant(String phone, String roleCode, String marketCode) {
        UUID market = marketCode == null
                ? null
                : system.select(MARKETS.ID)
                        .from(MARKETS)
                        .where(MARKETS.CODE.eq(marketCode))
                        .fetchSingle(MARKETS.ID);
        return system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(phone))
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(USER_STAFF_ROLES.MARKET_ID, market)
                .returning(USER_STAFF_ROLES.ID)
                .fetchSingle(USER_STAFF_ROLES.ID);
    }

    /** A staff member signed in to the admin console. */
    Person staff(String roleCode, String marketCode) throws Exception {
        Person person = newPerson();
        grant(person.phone(), roleCode, marketCode);
        return adminSignIn(person.phone());
    }

    Person adminSignIn(String phone) throws Exception {
        Call signedIn = signInWithOtp(phone, "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(phone, signedIn.text("accessToken"));
    }

    long audit(String action, UUID target, UUID actor) {
        return system.fetchCount(
                AUDIT_LOG,
                AUDIT_LOG.ACTION.eq(action),
                AUDIT_LOG.TARGET_ID.eq(target.toString()),
                AUDIT_LOG.ACTOR_USER_ID.eq(actor));
    }

    static Map<String, Object> invite(String phone, String role, String market, String reason) {
        Map<String, Object> body = new HashMap<>();
        body.put("phone", phone);
        body.put("roleCode", role);
        if (market != null) body.put("marketCode", market);
        body.put("reason", reason);
        return body;
    }

    static JsonNode member(Call list, UUID userId) {
        for (JsonNode m : list.body().get("items")) {
            if (m.get("userId").asString().equals(userId.toString())) return m;
        }
        return null;
    }

    static String grantId(JsonNode member, String roleCode) {
        for (JsonNode r : member.get("roles")) {
            if (r.get("roleCode").asString().equals(roleCode))
                return r.get("id").asString();
        }
        throw new AssertionError("no " + roleCode + " role in " + member);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void onlyASuperAdminSeesOrManagesStaff() throws Exception {
        Person ops = staff("OPS_ADMIN", null);
        Person newcomer = newPerson();
        assertThat(call(get("/v1/admin/staff"), null, ops.token()).status()).isEqualTo(403);
        assertThat(call(get("/v1/admin/staff-roles"), null, ops.token()).status())
                .isEqualTo(403);
        assertThat(call(
                                post("/v1/admin/staff"),
                                invite(newcomer.phone(), "READ_ONLY", null, "Needs dashboards"),
                                stepUp(ops))
                        .status())
                .isEqualTo(403);
        // A super admin for one market is not enough: staff are managed for all markets.
        Person etSuper = staff("SUPER_ADMIN", "ET");
        assertThat(call(get("/v1/admin/staff"), null, etSuper.token()).status()).isEqualTo(403);
        // A consumer token never gets in.
        assertThat(call(get("/v1/admin/staff"), null, newcomer.token()).status())
                .isEqualTo(403);
    }

    @Test
    void aSuperAdminInvitesChangesAndRevokesWithACodeAReasonAndAnAuditEntry() throws Exception {
        Person root = staff("SUPER_ADMIN", null);
        UUID rootId = userId(root.phone());
        Person newcomer = newPerson();
        UUID newcomerId = userId(newcomer.phone());

        // The list shows the super admin, masked, with where their codes go and when they were last in the console.
        Call list = call(get("/v1/admin/staff"), null, root.token());
        assertThat(list.status()).as(list.raw()).isEqualTo(200);
        JsonNode me = member(list, rootId);
        assertThat(me).isNotNull();
        assertThat(me.get("signInWith").get(0).asString()).isEqualTo("PHONE");
        assertThat(me.get("lastActiveAt")).isNotNull();
        assertThat(me.get("roles").get(0).get("roleCode").asString()).isEqualTo("SUPER_ADMIN");
        assertThat(me.get("roles").get(0).has("marketCode")).isFalse();
        assertThat(list.raw()).doesNotContain(root.phone());
        assertThat(member(list, newcomerId)).isNull();
        Call roles = call(get("/v1/admin/staff-roles"), null, root.token());
        assertThat(roles.status()).isEqualTo(200);
        assertThat(roles.raw()).contains("SUPPORT_AGENT").contains("admin.support");

        // Changes need a fresh code and a reason.
        Map<String, Object> body = invite(newcomer.phone(), "SUPPORT_AGENT", "ET", "Joins the Addis support team");
        Call noCode = call(post("/v1/admin/staff"), body, root.token());
        assertThat(noCode.status()).isEqualTo(403);
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(root);
        assertThat(callInvalid(post("/v1/admin/staff"), invite(newcomer.phone(), "SUPPORT_AGENT", "ET", "no"), fresh)
                        .status())
                .isEqualTo(400);
        Map<String, Object> both = invite(newcomer.phone(), "SUPPORT_AGENT", "ET", "Joins the Addis support team");
        both.put("userId", newcomerId);
        assertThat(call(post("/v1/admin/staff"), both, fresh).status()).isEqualTo(400);
        assertThat(call(
                                post("/v1/admin/staff"),
                                invite(newcomer.phone(), "SUPER_ADMIN", "ET", "Market break-glass"),
                                fresh)
                        .status())
                .as("a super admin is for all markets")
                .isEqualTo(400);
        assertThat(call(
                                post("/v1/admin/staff"),
                                invite(newPhone(), "SUPPORT_AGENT", "ET", "Nobody signs in with this"),
                                fresh)
                        .status())
                .as("the person must have signed in once")
                .isEqualTo(404);
        assertThat(call(
                                post("/v1/admin/staff"),
                                invite(newcomer.phone(), "NOT_A_ROLE", "ET", "Joins the Addis support team"),
                                fresh)
                        .status())
                .isEqualTo(422);

        Call granted = call(post("/v1/admin/staff"), body, fresh);
        assertThat(granted.status()).as(granted.raw()).isEqualTo(201);
        assertThat(granted.body().get("userId").asString()).isEqualTo(newcomerId.toString());
        assertThat(granted.body().get("roles").get(0).get("marketCode").asString())
                .isEqualTo("ET");
        assertThat(audit("staff_role.granted", newcomerId, rootId)).isEqualTo(1);
        assertThat(system.select(AUDIT_LOG.REASON)
                        .from(AUDIT_LOG)
                        .where(AUDIT_LOG.ACTION.eq("staff_role.granted"), AUDIT_LOG.TARGET_ID.eq(newcomerId.toString()))
                        .fetchSingle(AUDIT_LOG.REASON))
                .isEqualTo("Joins the Addis support team");
        assertThat(call(post("/v1/admin/staff"), body, fresh).status())
                .as("the same role in the same market twice")
                .isEqualTo(409);

        // The newcomer can now sign in to the console with exactly that role.
        Person agent = adminSignIn(newcomer.phone());
        Call agentMe = call(get("/v1/admin/me"), null, agent.token());
        assertThat(agentMe.status()).isEqualTo(200);
        assertThat(agentMe.raw()).contains("SUPPORT_AGENT").contains("admin.support");
        assertThat(call(get("/v1/admin/staff"), null, agent.token()).status()).isEqualTo(403);

        // Change: the old role ends, a new one starts.
        String grant = grantId(granted.body(), "SUPPORT_AGENT");
        Call changed = call(
                put("/v1/admin/staff/grants/" + grant),
                Map.of("roleCode", "MODERATOR", "reason", "Moves to moderation"),
                fresh);
        assertThat(changed.status()).as(changed.raw()).isEqualTo(200);
        assertThat(changed.body().get("roles")).hasSize(1);
        assertThat(changed.body().get("roles").get(0).get("roleCode").asString())
                .isEqualTo("MODERATOR");
        assertThat(changed.body().get("roles").get(0).has("marketCode")).isFalse();
        assertThat(audit("staff_role.changed", newcomerId, rootId)).isEqualTo(1);
        assertThat(call(get("/v1/admin/me"), null, agent.token()).raw())
                .contains("MODERATOR")
                .doesNotContain("SUPPORT_AGENT");
        assertThat(call(
                                put("/v1/admin/staff/grants/" + grant),
                                Map.of("roleCode", "READ_ONLY", "reason", "The old grant is gone"),
                                fresh)
                        .status())
                .isEqualTo(404);

        // Revoke: the role stops and the person's admin-console sessions end; their app stays signed in.
        String moderator = grantId(changed.body(), "MODERATOR");
        assertThat(callInvalid(post("/v1/admin/staff/grants/" + moderator + "/revoke"), Map.of("reason", "Left"), fresh)
                        .status())
                .as("reason too short")
                .isEqualTo(400);
        Call revoked = call(
                post("/v1/admin/staff/grants/" + moderator + "/revoke"), Map.of("reason", "Left the company"), fresh);
        assertThat(revoked.status()).as(revoked.raw()).isEqualTo(200);
        assertThat(revoked.body().get("sessionsEnded").asInt()).isGreaterThanOrEqualTo(1);
        assertThat(audit("staff_role.revoked", newcomerId, rootId)).isEqualTo(1);
        assertThat(audit("user.admin_sessions_ended", newcomerId, rootId)).isEqualTo(1);
        assertThat(call(get("/v1/admin/me"), null, agent.token()).status()).isIn(401, 403);
        assertThat(system.fetchCount(
                        SESSIONS,
                        SESSIONS.USER_ID.eq(newcomerId),
                        SESSIONS.CLIENT_APP.eq("ADMIN_CONSOLE"),
                        SESSIONS.REVOKED_AT.isNull()))
                .isZero();
        assertThat(call(get("/v1/me"), null, newcomer.token()).status())
                .as("the consumer app session is not touched")
                .isEqualTo(200);
        assertThat(member(call(get("/v1/admin/staff"), null, root.token()), newcomerId))
                .isNull();
    }

    @Test
    void beaventKeepsASuperAdminAndNobodyRemovesTheirOwnLastOne() throws Exception {
        Person first = staff("SUPER_ADMIN", null);
        UUID firstId = userId(first.phone());
        String fresh = stepUp(first);
        String own = grantId(member(call(get("/v1/admin/staff"), null, first.token()), firstId), "SUPER_ADMIN");

        Call selfRevoke =
                call(post("/v1/admin/staff/grants/" + own + "/revoke"), Map.of("reason", "Stepping down"), fresh);
        assertThat(selfRevoke.status()).isEqualTo(409);
        Call selfDowngrade = call(
                put("/v1/admin/staff/grants/" + own),
                Map.of("roleCode", "READ_ONLY", "reason", "Stepping down"),
                fresh);
        assertThat(selfDowngrade.status()).isEqualTo(409);

        // An extra role of your own can go, and you stay signed in.
        Call extra = call(
                post("/v1/admin/staff"),
                Map.of("userId", firstId, "roleCode", "READ_ONLY", "reason", "Trying the read-only view"),
                fresh);
        assertThat(extra.status()).as(extra.raw()).isEqualTo(201);
        Call dropped = call(
                post("/v1/admin/staff/grants/" + grantId(extra.body(), "READ_ONLY") + "/revoke"),
                Map.of("reason", "Done with the read-only view"),
                fresh);
        assertThat(dropped.status()).as(dropped.raw()).isEqualTo(200);
        assertThat(dropped.body().get("sessionsEnded").asInt()).isZero();
        assertThat(call(get("/v1/admin/me"), null, first.token()).status()).isEqualTo(200);

        // A second super admin can take the first one's role away; the first is then out of the console.
        Person second = newPerson();
        Call promoted = call(
                post("/v1/admin/staff"),
                invite(second.phone(), "SUPER_ADMIN", null, "Second break-glass holder"),
                fresh);
        assertThat(promoted.status()).as(promoted.raw()).isEqualTo(201);
        Person secondAdmin = adminSignIn(second.phone());
        Call removed = call(
                post("/v1/admin/staff/grants/" + own + "/revoke"),
                Map.of("reason", "Handover finished"),
                stepUp(secondAdmin));
        assertThat(removed.status()).as(removed.raw()).isEqualTo(200);
        assertThat(removed.body().get("sessionsEnded").asInt()).isGreaterThanOrEqualTo(1);
        assertThat(call(get("/v1/admin/staff"), null, first.token()).status()).isIn(401, 403);
        assertThat(call(get("/v1/admin/staff"), null, secondAdmin.token()).status())
                .isEqualTo(200);
    }
}
