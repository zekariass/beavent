package com.beavent.backend.admin;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * What support can do to a person's account (plan 9.2, SEC-11): find a person, sign them out of every device, suspend and
 * restore. Account takeover is the risk, so most of this is about who is refused.
 */
class AccountSupportApiTests extends ApiTestSupport {

    // --- helpers ----------------------------------------------------------------------------------------------

    UUID userId(String phone) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(phone))
                .fetchSingle(USERS.ID);
    }

    /** A staff member signed in to the admin console. */
    Person staff(String roleCode, String marketCode) throws Exception {
        Person person = newPerson();
        UUID market = marketCode == null
                ? null
                : system.select(MARKETS.ID)
                        .from(MARKETS)
                        .where(MARKETS.CODE.eq(marketCode))
                        .fetchSingle(MARKETS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(person.phone()))
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(USER_STAFF_ROLES.MARKET_ID, market)
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    int me(String access) throws Exception {
        return call(get("/v1/me"), null, access).status();
    }

    Map<String, Object> because(String reason) {
        return Map.of("reason", reason);
    }

    long audit(String action, UUID target, UUID actor) {
        return system.fetchCount(
                AUDIT_LOG,
                AUDIT_LOG.ACTION.eq(action),
                AUDIT_LOG.TARGET_ID.eq(target.toString()),
                AUDIT_LOG.ACTOR_USER_ID.eq(actor));
    }

    int notices(UUID user, String template) {
        return system.fetchCount(
                NOTIFICATIONS, NOTIFICATIONS.RECIPIENT_USER_ID.eq(user), NOTIFICATIONS.TEMPLATE_CODE.eq(template));
    }

    static void await(String what, BooleanSupplier condition) throws InterruptedException {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(60));
        while (!condition.getAsBoolean()) {
            if (Instant.now().isAfter(deadline)) {
                throw new AssertionError("timed out waiting for " + what);
            }
            Thread.sleep(100);
        }
    }

    // --- lookup -----------------------------------------------------------------------------------------------

    @Test
    void theLookupMasksContactDetailsNeedsFourCharactersAndIsAudited() throws Exception {
        Salon salon = newSalon("Lookup Salon");
        Person owner = salon.owner();
        UUID ownerId = userId(owner.phone());
        signInWithOtp(owner.phone()); // a second device
        Person agent = staff("SUPPORT_AGENT", null);
        UUID agentId = userId(agent.phone());

        Call found = call(get("/v1/admin/users?q=" + owner.phone()), null, agent.token());
        assertThat(found.status()).as(found.raw()).isEqualTo(200);
        assertThat(found.body().get("items")).hasSize(1);
        JsonNode person = found.body().get("items").get(0);
        assertThat(person.get("id").asString()).isEqualTo(ownerId.toString());
        assertThat(person.get("phone").asString())
                .isEqualTo(owner.phone().substring(0, 4) + "•••••"
                        + owner.phone().substring(owner.phone().length() - 4));
        assertThat(found.raw()).doesNotContain(owner.phone());
        assertThat(person.get("activeSessions").asInt()).isGreaterThanOrEqualTo(2);
        assertThat(person.get("organizations").get(0).get("displayName").asString())
                .isEqualTo("Lookup Salon");
        assertThat(person.get("organizations").get(0).get("isOwner").asBoolean())
                .isTrue();
        assertThat(audit("admin.user_viewed", ownerId, agentId)).isEqualTo(1);

        // The end of the number works too; short or empty searches do not.
        String tail = owner.phone().substring(owner.phone().length() - 7);
        assertThat(call(get("/v1/admin/users?q=" + tail), null, agent.token()).raw())
                .contains(ownerId.toString());
        assertThat(call(get("/v1/admin/users?q=abc"), null, agent.token()).status())
                .isEqualTo(400);
        assertThat(callInvalid(get("/v1/admin/users"), null, agent.token()).status())
                .isEqualTo(400);
        assertThat(callInvalid(get("/v1/admin/users").queryParam("q", "     "), null, agent.token())
                        .status())
                .isEqualTo(400);

        // Only staff who handle support or people may look.
        Person reader = staff("READ_ONLY", null);
        assertThat(call(get("/v1/admin/users?q=" + owner.phone()), null, reader.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/users?q=" + owner.phone()), null, owner.token())
                        .status())
                .as("a consumer token")
                .isEqualTo(403);
    }

    @Test
    void theLookupStaysInTheStaffMembersMarkets() throws Exception {
        Person person = newPerson();
        UUID id = userId(person.phone());
        Person etStaff = staff("SUPPORT_AGENT", "ET");
        assertThat(call(get("/v1/admin/users?q=" + person.phone()), null, etStaff.token())
                        .raw())
                .contains(id.toString());
        // Nobody knows this person's market: only staff who hold the permission everywhere see them.
        system.update(USERS).setNull(USERS.COUNTRY_CODE).where(USERS.ID.eq(id)).execute();
        Call hidden = call(get("/v1/admin/users?q=" + person.phone()), null, etStaff.token());
        assertThat(hidden.body().get("items")).isEmpty();
        Person global = staff("SUPPORT_AGENT", null);
        assertThat(call(get("/v1/admin/users?q=" + person.phone()), null, global.token())
                        .raw())
                .contains(id.toString());
    }

    // --- who may act --------------------------------------------------------------------------------------------

    @Test
    void actionsNeedThePermissionAFreshCodeAReasonAndNeverReachStaffOrSelf() throws Exception {
        Person victim = newPerson();
        UUID victimId = userId(victim.phone());
        String path = "/v1/admin/users/" + victimId + "/suspension";

        Person agent = staff("SUPPORT_AGENT", null);
        assertThat(call(post(path), because("Reported stolen phone"), stepUp(agent))
                        .status())
                .as("support agents look, they do not suspend")
                .isEqualTo(403);

        Person ops = staff("OPS_ADMIN", null);
        Call noCode = call(post(path), because("Reported stolen phone"), ops.token());
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(ops);
        assertThat(callInvalid(post(path), Map.of(), fresh).status()).isEqualTo(400);
        assertThat(callInvalid(post(path), because("no"), fresh).status()).isEqualTo(400);

        assertThat(call(
                                post("/v1/admin/users/" + userId(ops.phone()) + "/suspension"),
                                because("Testing myself"),
                                fresh)
                        .status())
                .as("never your own account")
                .isEqualTo(403);
        Call staffTarget = call(
                post("/v1/admin/users/" + userId(agent.phone()) + "/sessions/revoke"), because("Testing staff"), fresh);
        assertThat(staffTarget.status()).as("never another staff account").isEqualTo(403);
        assertThat(call(post("/v1/admin/users/" + UUID.randomUUID() + "/suspension"), because("Nobody there"), fresh)
                        .status())
                .isEqualTo(404);
        assertThat(me(victim.token())).as("nothing happened").isEqualTo(200);
        assertThat(audit("user.suspended", victimId, userId(ops.phone()))).isZero();
    }

    @Test
    void aMarketScopedAdminActsOnlyOnPeopleOfTheirMarket() throws Exception {
        Person local = newPerson();
        Person unknown = newPerson();
        system.update(USERS)
                .setNull(USERS.COUNTRY_CODE)
                .where(USERS.ID.eq(userId(unknown.phone())))
                .execute();
        Person etAdmin = staff("OPS_ADMIN", "ET");
        String fresh = stepUp(etAdmin);

        assertThat(call(
                                post("/v1/admin/users/" + userId(unknown.phone()) + "/sessions/revoke"),
                                because("Market unknown"),
                                fresh)
                        .status())
                .as("a person with no known market is for staff who hold the permission everywhere")
                .isEqualTo(404);
        Call done = call(
                post("/v1/admin/users/" + userId(local.phone()) + "/sessions/revoke"), because("Lost phone"), fresh);
        assertThat(done.status()).as(done.raw()).isEqualTo(200);

        Person global = staff("OPS_ADMIN", null);
        assertThat(call(
                                post("/v1/admin/users/" + userId(unknown.phone()) + "/sessions/revoke"),
                                because("Market unknown"),
                                stepUp(global))
                        .status())
                .isEqualTo(200);
    }

    // --- what they do -------------------------------------------------------------------------------------------

    @Test
    void endingSessionsKillsEveryAccessTokenAtOnceAndTellsThePerson() throws Exception {
        String phone = newPhone();
        Call phoneA = signInWithOtp(phone);
        Call phoneB = signInWithOtp(phone);
        String accessA = phoneA.text("accessToken");
        String accessB = phoneB.text("accessToken");
        UUID id = userId(phone);
        assertThat(me(accessA)).isEqualTo(200);
        assertThat(me(accessB)).isEqualTo(200);

        Person ops = staff("OPS_ADMIN", null);
        Call ended =
                call(post("/v1/admin/users/" + id + "/sessions/revoke"), because("Caller lost the phone"), stepUp(ops));
        assertThat(ended.status()).as(ended.raw()).isEqualTo(200);
        assertThat(ended.body().get("sessionsEnded").asInt()).isEqualTo(2);
        assertThat(ended.text("status")).isEqualTo("ACTIVE");

        assertThat(me(accessA)).isEqualTo(401);
        assertThat(me(accessB)).isEqualTo(401);
        assertThat(call(post("/v1/auth/refresh"), Map.of("refreshToken", phoneA.text("refreshToken")), null)
                        .status())
                .isEqualTo(401);
        assertThat(audit("user.sessions_ended_by_staff", id, userId(ops.phone())))
                .isEqualTo(1);
        assertThat(system.select(AUDIT_LOG.REASON)
                        .from(AUDIT_LOG)
                        .where(
                                AUDIT_LOG.ACTION.eq("user.sessions_ended_by_staff"),
                                AUDIT_LOG.TARGET_ID.eq(id.toString()))
                        .fetchSingle(AUDIT_LOG.REASON))
                .isEqualTo("Caller lost the phone");
        assertThat(notices(id, "SECURITY_SESSIONS_ENDED")).isEqualTo(1);

        // The account is untouched: the person signs in again.
        assertThat(signInWithOtp(phone).status()).isEqualTo(200);
        // The text reaches them (the dispatcher runs in the background).
        await("the notice text", () -> sms.messagesTo(phone).stream().anyMatch(m -> m.contains("signed you out")));
        assertThat(sms.messagesTo(phone).stream()
                        .filter(m -> m.contains("signed you out"))
                        .findFirst()
                        .orElseThrow())
                .doesNotContainPattern("\\d{6}");
    }

    @Test
    void aSuspendedAccountCannotSignInOrRefreshAndRestoringItWorks() throws Exception {
        String phone = newPhone();
        Call signedIn = signInWithOtp(phone);
        UUID id = userId(phone);
        assertThat(me(signedIn.text("accessToken"))).isEqualTo(200);
        Person ops = staff("OPS_ADMIN", null);
        UUID opsId = userId(ops.phone());
        String fresh = stepUp(ops);
        String path = "/v1/admin/users/" + id + "/suspension";

        Call suspended = call(post(path), because("Fraud report 17"), fresh);
        assertThat(suspended.status()).as(suspended.raw()).isEqualTo(200);
        assertThat(suspended.text("status")).isEqualTo("SUSPENDED");
        assertThat(suspended.body().get("sessionsEnded").asInt()).isEqualTo(1);
        assertThat(me(signedIn.text("accessToken"))).isEqualTo(401);
        assertThat(call(post("/v1/auth/refresh"), Map.of("refreshToken", signedIn.text("refreshToken")), null)
                        .status())
                .isEqualTo(401);
        String challenge = requestCode(phone, "SIGN_IN", null);
        assertThat(call(post("/v1/auth/otp/verify"), Map.of("challengeId", challenge, "code", lastCode(phone)), null)
                        .status())
                .as("a suspended account cannot sign in")
                .isEqualTo(403);
        assertThat(audit("user.suspended", id, opsId)).isEqualTo(1);
        assertThat(notices(id, "SECURITY_ACCOUNT_SUSPENDED")).isEqualTo(1);

        // Repeating it changes nothing and says nothing more.
        Call again = call(post(path), because("Fraud report 17"), fresh);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.text("status")).isEqualTo("SUSPENDED");
        assertThat(audit("user.suspended", id, opsId)).isEqualTo(1);
        assertThat(notices(id, "SECURITY_ACCOUNT_SUSPENDED")).isEqualTo(1);

        Call restored = call(delete(path), because("Cleared after the review"), fresh);
        assertThat(restored.status()).as(restored.raw()).isEqualTo(200);
        assertThat(restored.text("status")).isEqualTo("ACTIVE");
        assertThat(audit("user.restored", id, opsId)).isEqualTo(1);
        assertThat(notices(id, "SECURITY_ACCOUNT_RESTORED")).isEqualTo(1);
        assertThat(me(signedIn.text("accessToken")))
                .as("the old session stays ended")
                .isEqualTo(401);
        assertThat(signInWithOtp(phone).status()).isEqualTo(200);
        assertThat(call(delete(path), because("Cleared after the review"), fresh)
                        .text("status"))
                .isEqualTo("ACTIVE");

        // Only a suspended account is restored, and only a live one suspended.
        system.update(USERS).set(USERS.STATUS, "CLOSED").where(USERS.ID.eq(id)).execute();
        assertThat(call(post(path), because("Closed already"), fresh).status()).isEqualTo(409);
        assertThat(call(delete(path), because("Closed already"), fresh).status())
                .isEqualTo(409);
    }
}
