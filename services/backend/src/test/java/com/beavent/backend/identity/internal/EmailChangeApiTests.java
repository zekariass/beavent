package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.AUTH_CHALLENGES;
import static com.beavent.db.iam.Tables.IDENTIFIER_CHANGES;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestAddresses;
import com.beavent.backend.platform.messaging.LoggingEmailGateway;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * A person adds or changes the email address that signs them in (plan 9.2): a fresh code on the current phone or
 * email, a code to the new address, every other session ended, the old email and the phone told, sensitive actions
 * held for a day. The same pattern as {@link PhoneChangeApiTests}.
 */
class EmailChangeApiTests extends ApiTestSupport {

    @Autowired
    LoggingEmailGateway email;

    static String address() {
        return "ec." + UUID.randomUUID().toString().substring(0, 12) + "@example.com";
    }

    UUID userId(String phone) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(phone))
                .fetchSingle(USERS.ID);
    }

    /** Gives the person a verified email directly (a change would start the hold). */
    void giveVerifiedEmail(String phone, String address) {
        system.update(USERS)
                .set(USERS.EMAIL, address)
                .set(USERS.EMAIL_VERIFIED_AT, OffsetDateTime.now())
                .where(USERS.PHONE_E164.eq(phone))
                .execute();
    }

    Call requestChange(String token, String newEmail) throws Exception {
        return call(
                post("/v1/me/email-change").header("X-Forwarded-For", TestAddresses.next()),
                Map.of("email", newEmail),
                token);
    }

    Call confirmChange(String token, String challengeId, String code) throws Exception {
        return call(
                post("/v1/me/email-change/confirm").header("X-Forwarded-For", TestAddresses.next()),
                Map.of("challengeId", challengeId, "code", code),
                token);
    }

    int me(String access) throws Exception {
        return call(get("/v1/me"), null, access).status();
    }

    String codeTo(String address) {
        Matcher matcher = Pattern.compile("(?<!\\d)(\\d{6})(?!\\d)").matcher(email.lastMessageTo(address));
        assertThat(matcher.find()).as("a code was sent to " + address).isTrue();
        return matcher.group(1);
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
    void addingAnEmailEndsTheOtherSessionsKeepsThisOneNotifiesThePhoneAndHoldsSensitiveActions() throws Exception {
        String phone = newPhone();
        String added = address();
        Call here = signInWithOtp(phone);
        Call elsewhere = signInWithOtp(phone);
        Person person = new Person(phone, here.text("accessToken"));
        UUID id = userId(phone);

        Call asked = requestChange(stepUp(person), added.toUpperCase());
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        assertThat(asked.text("channel")).isEqualTo("EMAIL");
        assertThat(Duration.between(Instant.now(), Instant.parse(asked.text("expiresAt"))))
                .as("ten minutes")
                .isBetween(Duration.ofMinutes(9), Duration.ofMinutes(11));
        assertThat(call(get("/v1/me"), null, person.token()).body().has("email"))
                .as("nothing changes before the code")
                .isFalse();

        String sent = codeTo(added);
        Call done = confirmChange(person.token(), asked.text("challengeId"), sent);
        assertThat(done.status()).as(done.raw()).isEqualTo(200);
        assertThat(done.body().get("user").get("email").asString())
                .as("lower case")
                .isEqualTo(added);
        assertThat(done.body().get("user").get("emailVerified").asBoolean()).isTrue();
        assertThat(done.body().get("otherSessionsEnded").asInt()).isEqualTo(1);
        assertThat(Duration.between(Instant.now(), Instant.parse(done.text("sensitiveActionsHeldUntil"))))
                .isBetween(Duration.ofHours(23), Duration.ofHours(25));
        assertThat(me(elsewhere.text("accessToken")))
                .as("the other device is signed out at once")
                .isEqualTo(401);
        assertThat(call(post("/v1/auth/refresh"), Map.of("refreshToken", elsewhere.text("refreshToken")), null)
                        .status())
                .isEqualTo(401);
        assertThat(me(person.token())).as("this session is kept").isEqualTo(200);

        // The new address now signs in to the same account.
        ageChallenges(added);
        Call challenge = call(
                post("/v1/auth/otp/request"),
                Map.of("email", added, "purpose", "SIGN_IN", "clientApp", "WEB_MARKETPLACE"),
                null);
        assertThat(challenge.status()).isEqualTo(202);
        Call viaEmail = call(
                post("/v1/auth/otp/verify"),
                Map.of("challengeId", challenge.text("challengeId"), "code", codeTo(added)),
                null);
        assertThat(viaEmail.body().get("user").get("id").asString()).isEqualTo(id.toString());

        var change = system.selectFrom(IDENTIFIER_CHANGES)
                .where(IDENTIFIER_CHANGES.USER_ID.eq(id))
                .fetchSingle();
        assertThat(change.getKind()).isEqualTo("EMAIL");
        assertThat(change.getOldValue()).isNull();
        assertThat(change.getNewValue()).isEqualTo(added);
        var audit = system.selectFrom(AUDIT_LOG)
                .where(AUDIT_LOG.ACTION.eq("user.email_changed"), AUDIT_LOG.TARGET_ID.eq(id.toString()))
                .fetchSingle();
        assertThat(audit.getAfterState().data()).doesNotContain(added).contains("otherSessionsEnded");

        // The verified phone is told, with the new address masked, and the text carries no code.
        await(
                "the notice to the phone",
                () -> sms.messagesTo(phone).stream().anyMatch(m -> m.contains("email address")));
        String notice = sms.messagesTo(phone).stream()
                .filter(m -> m.contains("email address"))
                .findFirst()
                .orElseThrow();
        assertThat(notice)
                .contains(added.charAt(0) + "•••@example.com")
                .contains("not you")
                .doesNotContain(added)
                .doesNotContainPattern("\\d{6}");

        // The hold: no fresh codes for a day (so no second change either), and a replay changes nothing.
        int before = sms.messagesTo(phone).size();
        Call hold = call(
                post("/v1/auth/otp/request"),
                Map.of("phone", phone, "purpose", "STEP_UP", "clientApp", "MOBILE_APP"),
                person.token());
        assertThat(hold.status()).as(hold.raw()).isEqualTo(403);
        assertThat(sms.messagesTo(phone)).hasSize(before);
        assertThat(confirmChange(person.token(), asked.text("challengeId"), sent)
                        .status())
                .isEqualTo(401);
        assertThat(system.fetchCount(IDENTIFIER_CHANGES, IDENTIFIER_CHANGES.USER_ID.eq(id)))
                .isEqualTo(1);
    }

    @Test
    void changingAVerifiedEmailTellsTheOldAddressAndThePhone() throws Exception {
        String phone = newPhone();
        String oldEmail = address();
        String newEmail = address();
        Person person = new Person(phone, signInWithOtp(phone).text("accessToken"));
        giveVerifiedEmail(phone, oldEmail);
        UUID id = userId(phone);

        Call asked = requestChange(stepUp(person), newEmail);
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        Call done = confirmChange(person.token(), asked.text("challengeId"), codeTo(newEmail));
        assertThat(done.status()).as(done.raw()).isEqualTo(200);
        assertThat(done.body().get("user").get("email").asString()).isEqualTo(newEmail);

        var change = system.selectFrom(IDENTIFIER_CHANGES)
                .where(IDENTIFIER_CHANGES.USER_ID.eq(id))
                .fetchSingle();
        assertThat(change.getOldValue()).isEqualTo(oldEmail);
        assertThat(change.getNewValue()).isEqualTo(newEmail);

        await("the notice to the old address", () -> {
            String last = email.lastMessageTo(oldEmail);
            return last != null && last.contains("changed to");
        });
        assertThat(email.lastMessageTo(oldEmail))
                .contains(newEmail.charAt(0) + "•••@example.com")
                .contains("not you")
                .doesNotContain(newEmail);
        await(
                "the notice to the phone",
                () -> sms.messagesTo(phone).stream().anyMatch(m -> m.contains("email address")));
    }

    @Test
    void wrongCodesUseTheChallengeUpAndOnlyTheSessionThatAskedCanConfirm() throws Exception {
        String phone = newPhone();
        String target = address();
        Person person = new Person(phone, signInWithOtp(phone).text("accessToken"));
        String otherDevice = signInWithOtp(phone).text("accessToken");
        Person stranger = newPerson();

        String fresh = stepUp(person);
        String challenge = requestChange(fresh, target).text("challengeId");
        assertThat(confirmChange(otherDevice, challenge, codeTo(target)).status())
                .as("another session of the same person")
                .isEqualTo(401);

        // That attempt used the code up (single use, whoever tries it). A new challenge: another person cannot use it.
        ageChallenges(target);
        String second = requestChange(fresh, target).text("challengeId");
        assertThat(confirmChange(stranger.token(), second, codeTo(target)).status())
                .as("another person")
                .isEqualTo(401);

        // Five wrong tries kill a challenge, even for the right code afterwards.
        ageChallenges(target);
        String third = requestChange(fresh, target).text("challengeId");
        String thirdCode = codeTo(target);
        for (int i = 0; i < 5; i++) {
            assertThat(confirmChange(person.token(), third, wrong(thirdCode)).status())
                    .isEqualTo(401);
        }
        assertThat(confirmChange(person.token(), third, thirdCode).status()).isEqualTo(401);

        // A code asked for another purpose (sign-in to the same address) never confirms a change.
        ageChallenges(target);
        Call signIn = call(
                post("/v1/auth/otp/request"),
                Map.of("email", target, "purpose", "SIGN_IN", "clientApp", "WEB_MARKETPLACE"),
                null);
        assertThat(confirmChange(person.token(), signIn.text("challengeId"), codeTo(target))
                        .status())
                .isEqualTo(401);

        // An expired code is refused too.
        ageChallenges(target);
        String fourth = requestChange(fresh, target).text("challengeId");
        String fourthCode = codeTo(target);
        system.update(AUTH_CHALLENGES)
                .set(AUTH_CHALLENGES.EXPIRES_AT, OffsetDateTime.now().minusMinutes(1))
                .where(AUTH_CHALLENGES.ID.eq(UUID.fromString(fourth)))
                .execute();
        assertThat(confirmChange(person.token(), fourth, fourthCode).status()).isEqualTo(401);

        assertThat(call(get("/v1/me"), null, person.token()).body().has("email"))
                .isFalse();
        assertThat(system.fetchCount(IDENTIFIER_CHANGES, IDENTIFIER_CHANGES.USER_ID.eq(userId(phone))))
                .isZero();
        assertThat(me(otherDevice)).as("no session was ended").isEqualTo(200);
    }

    @Test
    void theRulesOfTheRequest() throws Exception {
        String phone = newPhone();
        String own = address();
        Person person = new Person(phone, signInWithOtp(phone).text("accessToken"));
        giveVerifiedEmail(phone, own);

        assertThat(requestChange(person.token(), address()).text("code"))
                .as("a fresh code is needed")
                .isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(person);
        assertThat(requestChange(fresh, own.toUpperCase()).status())
                .as("the verified address it already has")
                .isEqualTo(400);
        assertThat(callInvalid(post("/v1/me/email-change"), Map.of("email", "tag+one@example.com"), fresh)
                        .status())
                .as("a plus-tag is refused")
                .isEqualTo(400);

        // Someone else's verified address, in any case, or with a +tag on their side: taken, and no code is sent.
        String taken = address();
        String tagged = "tagged." + UUID.randomUUID().toString().substring(0, 8);
        Person other = newPerson();
        giveVerifiedEmail(other.phone(), taken);
        Person third = newPerson();
        giveVerifiedEmail(third.phone(), tagged + "+shop@example.com");
        assertThat(requestChange(fresh, taken.toUpperCase()).status()).isEqualTo(409);
        assertThat(requestChange(fresh, tagged + "@example.com").status()).isEqualTo(409);
        assertThat(email.lastMessageTo(taken))
                .as("no code to someone else's address")
                .isNull();

        // The address is taken between the two steps.
        String contested = address();
        Call asked = requestChange(fresh, contested);
        assertThat(asked.status()).isEqualTo(202);
        String code = codeTo(contested);
        ageChallenges(contested);
        Call signUp = call(
                post("/v1/auth/otp/request"),
                Map.of("email", contested, "purpose", "SIGN_IN", "clientApp", "WEB_MARKETPLACE"),
                null);
        assertThat(call(
                                post("/v1/auth/otp/verify"),
                                Map.of("challengeId", signUp.text("challengeId"), "code", codeTo(contested)),
                                null)
                        .status())
                .isEqualTo(200);
        assertThat(confirmChange(person.token(), asked.text("challengeId"), code)
                        .status())
                .isEqualTo(409);
        assertThat(call(get("/v1/me"), null, person.token()).text("email")).isEqualTo(own);

        // A staff account does not change its email here.
        Person staff = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(staff.phone()))
                .set(USER_STAFF_ROLES.ROLE_CODE, "SUPPORT_AGENT")
                .execute();
        assertThat(requestChange(stepUp(staff), address()).status()).isEqualTo(403);
    }

    @Test
    void anUnverifiedCopyOnAnotherAccountIsReleasedWhenTheInboxIsProven() throws Exception {
        String typed = address();
        Person typist = newPerson();
        assertThat(call(patch("/v1/me"), Map.of("email", typed), typist.token()).status())
                .isEqualTo(200);
        Person owner = newPerson();
        Call asked = requestChange(stepUp(owner), typed);
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        Call done = confirmChange(owner.token(), asked.text("challengeId"), codeTo(typed));
        assertThat(done.status()).as(done.raw()).isEqualTo(200);
        assertThat(done.body().get("user").get("email").asString()).isEqualTo(typed);
        assertThat(call(get("/v1/me"), null, typist.token()).body().has("email"))
                .as("the unproven copy is gone")
                .isFalse();
        assertThat(system.fetchCount(
                        AUDIT_LOG,
                        AUDIT_LOG.ACTION.eq("user.unverified_email_released"),
                        AUDIT_LOG.TARGET_ID.eq(userId(typist.phone()).toString())))
                .isEqualTo(1);
    }

    @Test
    void askingForCodesToNewAddressesIsLimitedPerPerson() throws Exception {
        Person person = newPerson();
        String fresh = stepUp(person);
        for (int i = 0; i < 5; i++) {
            assertThat(requestChange(fresh, address()).status()).isEqualTo(202);
        }
        assertThat(requestChange(fresh, address()).status()).isEqualTo(429);
    }
}
