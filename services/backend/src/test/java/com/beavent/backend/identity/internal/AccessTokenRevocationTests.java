package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.platform.IdentityDb;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * SEC-11 end to end: an access token stops working on the next request once its session ends, not when it expires
 * (real Redis and database; the outage cases are in {@link SessionRevocationsTest}).
 */
class AccessTokenRevocationTests extends ApiTestSupport {

    @Autowired
    Sessions sessions;

    @Autowired
    @IdentityDb
    TransactionTemplate identity;

    private int me(String access) throws Exception {
        return call(get("/v1/me"), null, access).status();
    }

    private Call refresh(String refreshToken) throws Exception {
        return call(post("/v1/auth/refresh"), Map.of("refreshToken", refreshToken), null);
    }

    private UUID sid(String access) {
        return UUID.fromString(claims(json, access).get("sid").asString());
    }

    @Test
    void signingOutKillsTheAccessTokenAtOnceAndNoOtherSession() throws Exception {
        String phone = newPhone();
        Call phoneA = signInWithOtp(phone);
        Call phoneB = signInWithOtp(phone);
        String accessA = phoneA.text("accessToken");
        String accessB = phoneB.text("accessToken");
        // Both used first, so Redis holds "live" for both.
        assertThat(me(accessA)).isEqualTo(200);
        assertThat(me(accessB)).isEqualTo(200);

        assertThat(call(post("/v1/auth/logout"), Map.of(), accessA).status()).isEqualTo(204);

        Call refused = call(get("/v1/me"), null, accessA);
        assertThat(refused.status()).isEqualTo(401);
        assertThat(refused.text("code")).isEqualTo("UNAUTHENTICATED");
        assertThat(refresh(phoneA.text("refreshToken")).status()).isEqualTo(401);
        // The person's other phone is not signed out.
        assertThat(me(accessB)).isEqualTo(200);
    }

    @Test
    void revokingAnotherSessionKillsItsAccessTokenAndKeepsThisOne() throws Exception {
        String phone = newPhone();
        Call phoneA = signInWithOtp(phone);
        Call phoneB = signInWithOtp(phone);
        String accessA = phoneA.text("accessToken");
        String accessB = phoneB.text("accessToken");
        assertThat(me(accessB)).isEqualTo(200);

        assertThat(call(delete("/v1/me/sessions/" + sid(accessB)), null, accessA)
                        .status())
                .isEqualTo(204);

        assertThat(me(accessB)).isEqualTo(401);
        assertThat(refresh(phoneB.text("refreshToken")).status()).isEqualTo(401);
        assertThat(me(accessA)).isEqualTo(200);
    }

    @Test
    void signingOutEverywhereKillsEveryAccessTokenOfThePerson() throws Exception {
        String phone = newPhone();
        String accessA = signInWithOtp(phone).text("accessToken");
        String accessB = signInWithOtp(phone).text("accessToken");
        String someoneElse = newPerson().token();
        assertThat(me(accessA)).isEqualTo(200);
        assertThat(me(accessB)).isEqualTo(200);

        assertThat(call(post("/v1/auth/logout"), Map.of("allSessions", true), accessA)
                        .status())
                .isEqualTo(204);

        assertThat(me(accessA)).isEqualTo(401);
        assertThat(me(accessB)).isEqualTo(401);
        assertThat(me(someoneElse)).isEqualTo(200);
    }

    @Test
    void anAdminEndingThePersonsSessionsKillsTheirAccessTokens() throws Exception {
        // No admin screen ends a person's sessions yet; this is the call it (and an account suspension) will make.
        Person person = newPerson();
        assertThat(me(person.token())).isEqualTo(200);
        UUID userId = UUID.fromString(claims(json, person.token()).get("sub").asString());

        identity.executeWithoutResult(s -> sessions.revokeAll(userId, null, "ADMIN"));

        assertThat(me(person.token())).isEqualTo(401);
    }

    @Test
    void aSuspendedAccountsAccessTokenIsRefusedAndItCannotRefresh() throws Exception {
        String phone = newPhone();
        Call signedIn = signInWithOtp(phone);
        system.update(USERS)
                .set(USERS.STATUS, "SUSPENDED")
                .where(USERS.PHONE_E164.eq(phone))
                .execute();

        assertThat(me(signedIn.text("accessToken"))).isEqualTo(401);
        assertThat(refresh(signedIn.text("refreshToken")).status()).isEqualTo(401);
    }

    @Test
    void reusingAnOldRefreshTokenKillsTheAccessTokensOfTheWholeSession() throws Exception {
        Call signedIn = signInWithOtp(newPhone());
        Call rotated = refresh(signedIn.text("refreshToken"));
        assertThat(rotated.status()).isEqualTo(200);
        String access = rotated.text("accessToken");
        // Refreshing keeps the session: the token from before the refresh still works too.
        assertThat(me(signedIn.text("accessToken"))).isEqualTo(200);
        assertThat(me(access)).isEqualTo(200);

        assertThat(refresh(signedIn.text("refreshToken")).status()).isEqualTo(401);

        assertThat(me(access)).isEqualTo(401);
        assertThat(me(signedIn.text("accessToken"))).isEqualTo(401);
    }

    @Test
    void aStepUpTokenEndsWithItsSession() throws Exception {
        Person person = newPerson();
        String stepUp = stepUp(person);
        assertThat(me(stepUp)).isEqualTo(200);
        assertThat(me(person.token())).isEqualTo(200);

        assertThat(call(post("/v1/auth/logout"), Map.of(), person.token()).status())
                .isEqualTo(204);

        assertThat(me(stepUp)).isEqualTo(401);
    }
}
