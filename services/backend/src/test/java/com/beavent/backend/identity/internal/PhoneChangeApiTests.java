package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.AUTH_CHALLENGES;
import static com.beavent.db.iam.Tables.IDENTIFIER_CHANGES;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestAddresses;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

/**
 * A person changes the phone number that signs them in (plan 9.2): a fresh code on the current number, a code to the
 * new one, every other session ended, the old number told, sensitive actions held for a day.
 */
class PhoneChangeApiTests extends ApiTestSupport {

    UUID userId(String phone) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(phone))
                .fetchSingle(USERS.ID);
    }

    Call requestChange(String token, String newPhone) throws Exception {
        return call(
                post("/v1/me/phone-change").header("X-Forwarded-For", TestAddresses.next()),
                Map.of("phone", newPhone),
                token);
    }

    Call confirmChange(String token, String challengeId, String code) throws Exception {
        return call(
                post("/v1/me/phone-change/confirm").header("X-Forwarded-For", TestAddresses.next()),
                Map.of("challengeId", challengeId, "code", code),
                token);
    }

    int me(String access) throws Exception {
        return call(get("/v1/me"), null, access).status();
    }

    String mePhone(String access) throws Exception {
        return call(get("/v1/me"), null, access).text("phone");
    }

    String wrong(String code) {
        return code.equals("111111") ? "222222" : "111111";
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

    @Test
    void theNumberChangesEndsTheOtherSessionsKeepsThisOneAndHoldsSensitiveActions() throws Exception {
        String oldPhone = newPhone();
        String newPhone = newPhone();
        Call here = signInWithOtp(oldPhone);
        Call elsewhere = signInWithOtp(oldPhone);
        Person person = new Person(oldPhone, here.text("accessToken"));
        UUID id = userId(oldPhone);
        assertThat(me(elsewhere.text("accessToken"))).isEqualTo(200);

        Call asked = requestChange(stepUp(person), newPhone);
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        Instant expires = Instant.parse(asked.text("expiresAt"));
        assertThat(Duration.between(Instant.now(), expires))
                .as("ten minutes")
                .isBetween(Duration.ofMinutes(9), Duration.ofMinutes(11));
        assertThat(mePhone(person.token()))
                .as("nothing changes before the code")
                .isEqualTo(oldPhone);

        // Confirming needs the session that asked, not another step-up.
        Call done = confirmChange(person.token(), asked.text("challengeId"), lastCode(newPhone));
        assertThat(done.status()).as(done.raw()).isEqualTo(200);
        assertThat(done.body().get("user").get("phone").asString()).isEqualTo(newPhone);
        assertThat(done.body().get("otherSessionsEnded").asInt()).isEqualTo(1);
        assertThat(Duration.between(Instant.now(), Instant.parse(done.text("sensitiveActionsHeldUntil"))))
                .isBetween(Duration.ofHours(23), Duration.ofHours(25));

        assertThat(me(elsewhere.text("accessToken")))
                .as("the other phone is signed out at once")
                .isEqualTo(401);
        assertThat(call(post("/v1/auth/refresh"), Map.of("refreshToken", elsewhere.text("refreshToken")), null)
                        .status())
                .isEqualTo(401);
        assertThat(mePhone(person.token())).as("this session is kept").isEqualTo(newPhone);
        // The new number now signs in to the same account.
        Call viaNew = signInWithOtp(newPhone);
        assertThat(viaNew.body().get("user").get("id").asString()).isEqualTo(id.toString());

        // Recorded, with both numbers, and audited with masked ones.
        var change = system.selectFrom(IDENTIFIER_CHANGES)
                .where(IDENTIFIER_CHANGES.USER_ID.eq(id))
                .fetchSingle();
        assertThat(change.getOldValue()).isEqualTo(oldPhone);
        assertThat(change.getNewValue()).isEqualTo(newPhone);
        var audit = system.selectFrom(AUDIT_LOG)
                .where(AUDIT_LOG.ACTION.eq("user.phone_changed"), AUDIT_LOG.TARGET_ID.eq(id.toString()))
                .fetchSingle();
        assertThat(audit.getAfterState().data()).doesNotContain(newPhone).contains("otherSessionsEnded");

        // The old number is told, with the new one masked.
        await(
                "the notice to the old number",
                () -> sms.messagesTo(oldPhone).stream().anyMatch(m -> m.contains("changed to")));
        String notice = sms.messagesTo(oldPhone).stream()
                .filter(m -> m.contains("changed to"))
                .findFirst()
                .orElseThrow();
        assertThat(notice)
                .contains(newPhone.substring(0, 4) + "•••••" + newPhone.substring(newPhone.length() - 4))
                .contains("not you")
                .doesNotContain(newPhone)
                .doesNotContainPattern("\\d{6}");

        // The hold: no fresh codes for a day (no text is sent either), so no second change and no sensitive action.
        int before = sms.messagesTo(newPhone).size();
        Call hold = call(
                post("/v1/auth/otp/request"),
                Map.of("phone", newPhone, "purpose", "STEP_UP", "clientApp", "MOBILE_APP"),
                person.token());
        assertThat(hold.status()).as(hold.raw()).isEqualTo(403);
        // The answer says it is the hold, until when (UTC) and for how long, without parsing the sentence.
        assertThat(hold.body().get("reason").asString()).isEqualTo("STEP_UP_HOLD");
        assertThat(java.time.Instant.parse(hold.body().get("holdUntil").asString()))
                .isAfter(java.time.Instant.now().plus(java.time.Duration.ofHours(23)));
        assertThat(hold.body().get("retryAfterSeconds").asLong()).isGreaterThan(23 * 3600L);
        assertThat(sms.messagesTo(newPhone)).hasSize(before);

        // A replay of the confirmation changes nothing.
        Call replay = confirmChange(person.token(), asked.text("challengeId"), lastCode(newPhone));
        assertThat(replay.status()).isEqualTo(401);
        assertThat(system.fetchCount(IDENTIFIER_CHANGES, IDENTIFIER_CHANGES.USER_ID.eq(id)))
                .isEqualTo(1);
    }

    @Test
    void wrongCodesUseTheChallengeUpAndOnlyTheSessionThatAskedCanConfirm() throws Exception {
        String oldPhone = newPhone();
        String newPhone = newPhone();
        Person person = new Person(oldPhone, signInWithOtp(oldPhone).text("accessToken"));
        String otherDevice = signInWithOtp(oldPhone).text("accessToken");
        Person stranger = newPerson();

        String fresh = stepUp(person);
        String challenge = requestChange(fresh, newPhone).text("challengeId");
        String code = lastCode(newPhone);
        assertThat(confirmChange(otherDevice, challenge, code).status())
                .as("another session of the same person")
                .isEqualTo(401);

        // That attempt used the code up (single use, whoever tries it). A new challenge: five wrong tries kill it.
        ageChallenges(newPhone);
        String second = requestChange(fresh, newPhone).text("challengeId");
        String secondCode = lastCode(newPhone);
        assertThat(confirmChange(stranger.token(), second, secondCode).status())
                .as("another person")
                .isEqualTo(401);
        ageChallenges(newPhone);
        String third = requestChange(fresh, newPhone).text("challengeId");
        String thirdCode = lastCode(newPhone);
        for (int i = 0; i < 5; i++) {
            assertThat(confirmChange(person.token(), third, wrong(thirdCode)).status())
                    .isEqualTo(401);
        }
        assertThat(confirmChange(person.token(), third, thirdCode).status())
                .as("five wrong tries kill the challenge")
                .isEqualTo(401);

        // An expired code is refused too.
        ageChallenges(newPhone);
        String fourth = requestChange(fresh, newPhone).text("challengeId");
        String fourthCode = lastCode(newPhone);
        system.update(AUTH_CHALLENGES)
                .set(AUTH_CHALLENGES.EXPIRES_AT, OffsetDateTime.now().minusMinutes(1))
                .where(AUTH_CHALLENGES.ID.eq(UUID.fromString(fourth)))
                .execute();
        assertThat(confirmChange(person.token(), fourth, fourthCode).status()).isEqualTo(401);

        assertThat(mePhone(person.token())).as("never changed").isEqualTo(oldPhone);
        assertThat(system.fetchCount(IDENTIFIER_CHANGES, IDENTIFIER_CHANGES.USER_ID.eq(userId(oldPhone))))
                .isZero();
        assertThat(me(otherDevice)).as("no session was ended").isEqualTo(200);
    }

    @Test
    void theRulesOfTheRequest() throws Exception {
        String oldPhone = newPhone();
        Person person = new Person(oldPhone, signInWithOtp(oldPhone).text("accessToken"));
        Person other = newPerson();

        assertThat(requestChange(person.token(), newPhone()).text("code"))
                .as("a fresh code is needed")
                .isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(person);
        assertThat(requestChange(fresh, oldPhone).status())
                .as("the number it already has")
                .isEqualTo(400);
        assertThat(callInvalid(post("/v1/me/phone-change"), Map.of("phone", "0911"), stepUp(person))
                        .status())
                .isEqualTo(400);

        int sent = sms.messagesTo(other.phone()).size();
        Call taken = requestChange(fresh, other.phone());
        assertThat(taken.status()).as(taken.raw()).isEqualTo(409);
        assertThat(sms.messagesTo(other.phone()))
                .as("no code goes to someone else's number")
                .hasSize(sent);

        // The number is taken between the two steps.
        String contested = newPhone();
        Call asked = requestChange(fresh, contested);
        assertThat(asked.status()).isEqualTo(202);
        String code = lastCode(contested);
        assertThat(signInWithOtp(contested).status()).isEqualTo(200);
        assertThat(confirmChange(person.token(), asked.text("challengeId"), code)
                        .status())
                .isEqualTo(409);
        assertThat(mePhone(person.token())).isEqualTo(oldPhone);

        // A staff account does not change its number here.
        Person staff = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(staff.phone()))
                .set(USER_STAFF_ROLES.ROLE_CODE, "SUPPORT_AGENT")
                .execute();
        assertThat(requestChange(stepUp(staff), newPhone()).status()).isEqualTo(403);
    }

    @Test
    void askingForCodesToNewNumbersIsLimitedPerPerson() throws Exception {
        String oldPhone = newPhone();
        Person person = new Person(oldPhone, signInWithOtp(oldPhone).text("accessToken"));
        String fresh = stepUp(person);
        for (int i = 0; i < 5; i++) {
            assertThat(requestChange(fresh, newPhone()).status()).isEqualTo(202);
        }
        assertThat(requestChange(fresh, newPhone()).status()).isEqualTo(429);
    }
}
