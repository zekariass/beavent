package com.beavent.backend.security;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Security review (docs/security/asvs-l2-review.md): how long a sign-in may last, and who may keep refreshing it. */
class SessionLifetimeTests extends ApiTestSupport {

    private Call refresh(String refreshToken) throws Exception {
        return call(post("/v1/auth/refresh"), Map.of("refreshToken", refreshToken), null);
    }

    private void startedHoursAgo(String accessToken, int hours) {
        UUID family = UUID.fromString(claims(json, accessToken).get("sid").asString());
        system.execute(
                "update iam.sessions set created_at = created_at - make_interval(hours => ?) where family_id = ?",
                hours,
                family);
    }

    private Call signInAsStaff(Person person) throws Exception {
        system.insertInto(USER_STAFF_ROLES)
                .set(
                        USER_STAFF_ROLES.USER_ID,
                        system.select(USERS.ID)
                                .from(USERS)
                                .where(USERS.PHONE_E164.eq(person.phone()))
                                .fetchSingle(USERS.ID))
                .set(USER_STAFF_ROLES.ROLE_CODE, "SUPER_ADMIN")
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).isEqualTo(200);
        return signedIn;
    }

    @Test
    void anAdminSessionEndsTwelveHoursAfterSignInHoweverOftenItIsRefreshed() throws Exception {
        Call signedIn = signInAsStaff(newPerson());
        Instant signInTime = Instant.now();
        String refresh = signedIn.text("refreshToken");

        // Refreshing inside the twelve hours works, but never hands out a token that outlives the sign-in's limit.
        Call early = refresh(refresh);
        assertThat(early.status()).isEqualTo(200);
        assertThat(Instant.parse(early.text("refreshTokenExpiresAt")))
                .isBeforeOrEqualTo(signInTime.plusSeconds(12 * 3600 + 5));

        // Eleven hours in, the new tokens are cut at the limit, not given a fresh twelve hours.
        startedHoursAgo(early.text("accessToken"), 11);
        Call late = refresh(early.text("refreshToken"));
        assertThat(late.status()).isEqualTo(200);
        assertThat(Instant.parse(late.text("refreshTokenExpiresAt")))
                .isBeforeOrEqualTo(signInTime.plusSeconds(3600 + 5));
        assertThat(Instant.parse(late.text("accessTokenExpiresAt")))
                .isBeforeOrEqualTo(signInTime.plusSeconds(3600 + 5));

        // Past twelve hours the refresh token is refused and the whole session is gone.
        startedHoursAgo(late.text("accessToken"), 2);
        assertThat(refresh(late.text("refreshToken")).status()).isEqualTo(401);
    }

    @Test
    void sessionsOfOtherClientsStillSlide() throws Exception {
        Call signedIn = signInWithOtp(newPhone());
        startedHoursAgo(signedIn.text("accessToken"), 13);
        assertThat(refresh(signedIn.text("refreshToken")).status()).isEqualTo(200);
    }

    @Test
    void aSuspendedAccountCannotRefreshItsSession() throws Exception {
        String phone = newPhone();
        Call signedIn = signInWithOtp(phone);
        assertThat(call(post("/v1/auth/refresh"), Map.of("refreshToken", "not-a-token"), null)
                        .status())
                .isEqualTo(401);
        system.update(USERS)
                .set(USERS.STATUS, "SUSPENDED")
                .where(USERS.PHONE_E164.eq(phone))
                .execute();
        assertThat(refresh(signedIn.text("refreshToken")).status()).isEqualTo(401);
    }
}
