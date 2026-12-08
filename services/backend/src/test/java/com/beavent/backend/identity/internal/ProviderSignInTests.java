package com.beavent.backend.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.SwitchableIdTokenVerifier;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Google/Apple sign-in account rules, with a stub verifier (token "subject|email"); real token verification is
 * covered by {@link IdTokenVerifierTest}.
 */
class ProviderSignInTests extends ApiTestSupport {

    @BeforeEach
    void stubTheVerifier() {
        SwitchableIdTokenVerifier.use((provider, idToken, nonce) -> {
            if (!"google".equals(provider)) {
                throw new ApiException(ProblemCode.NOT_FOUND);
            }
            String[] parts = idToken.split("\\|");
            return new IdTokenVerifier.VerifiedIdentity(provider, parts[0], parts[1], true);
        });
    }

    @AfterEach
    void restoreTheVerifier() {
        SwitchableIdTokenVerifier.use(null);
    }

    /** Asks the API for a nonce, as the app does before it opens the provider's sign-in. */
    String nonce(String provider, String clientApp) throws Exception {
        Call issued = call(post("/v1/auth/oauth/nonce"), Map.of("provider", provider, "clientApp", clientApp), null);
        assertThat(issued.status()).isEqualTo(201);
        return issued.text("nonce");
    }

    Call google(String subject, String email) throws Exception {
        return call(
                post("/v1/auth/oauth/google"),
                Map.of(
                        "idToken",
                        subject + "|" + email,
                        "nonce",
                        nonce("google", "MOBILE_APP"),
                        "clientApp",
                        "MOBILE_APP"),
                null);
    }

    @Test
    void theNonceIsIssuedByTheServerAndWorksOnceForTheProviderAndAppItWasIssuedFor() throws Exception {
        String subject = "g-" + UUID.randomUUID();
        String token = subject + "|" + subject + "@gmail.com";

        // Invented, empty or never-issued nonces are refused before the token is looked at.
        assertThat(call(
                                post("/v1/auth/oauth/google"),
                                Map.of("idToken", token, "nonce", "n", "clientApp", "MOBILE_APP"),
                                null)
                        .status())
                .isEqualTo(401);

        // A nonce belongs to the provider and the client app it was issued for.
        String forWeb = nonce("google", "WEB_MARKETPLACE");
        assertThat(call(
                                post("/v1/auth/oauth/google"),
                                Map.of("idToken", token, "nonce", forWeb, "clientApp", "MOBILE_APP"),
                                null)
                        .status())
                .as("wrong client app")
                .isEqualTo(401);
        String forApple = nonce("apple", "MOBILE_APP");
        assertThat(call(
                                post("/v1/auth/oauth/google"),
                                Map.of("idToken", token, "nonce", forApple, "clientApp", "MOBILE_APP"),
                                null)
                        .status())
                .as("wrong provider")
                .isEqualTo(401);

        // Single use: the same nonce (and so a replayed token) works once.
        String nonce = nonce("google", "MOBILE_APP");
        Map<String, Object> signIn = Map.of("idToken", token, "nonce", nonce, "clientApp", "MOBILE_APP");
        assertThat(call(post("/v1/auth/oauth/google"), signIn, null).status()).isEqualTo(200);
        assertThat(call(post("/v1/auth/oauth/google"), signIn, null).status())
                .as("replay of the same token and nonce")
                .isEqualTo(401);
        assertThat(nonce("google", "MOBILE_APP")).as("every nonce is new").isNotEqualTo(nonce);
    }

    @Test
    void googleSignInCreatesOrJoinsTheAccountWithThatVerifiedEmailButNeverAnUnverifiedOne() throws Exception {
        String address = "abebe." + UUID.randomUUID().toString().substring(0, 8) + "@gmail.com";
        Call first = google("g-" + address, address);
        assertThat(first.status()).isEqualTo(200);
        assertThat(first.body().get("isNewUser").asBoolean()).isTrue();
        assertThat(claims(json, first.text("accessToken")).get("aal").asString())
                .isEqualTo("PROVIDER");
        Call again = google("g-" + address, address);
        assertThat(again.body().get("isNewUser").asBoolean()).isFalse();
        assertThat(again.body().get("user").get("id").asString())
                .isEqualTo(first.body().get("user").get("id").asString());

        // A phone account that only typed this (other) address does not get opened by a Google sign-in.
        String typed = "typed." + UUID.randomUUID().toString().substring(0, 8) + "@gmail.com";
        String phoneUser = signInWithOtp(newPhone()).text("accessToken");
        call(patch("/v1/me"), Map.of("email", typed), phoneUser);
        Call other = google("g-" + typed, typed);
        assertThat(other.body().get("isNewUser").asBoolean()).isTrue();

        assertThat(call(
                                post("/v1/auth/oauth/apple"),
                                Map.of(
                                        "idToken",
                                        "x|y@z.com",
                                        "nonce",
                                        nonce("apple", "MOBILE_APP"),
                                        "clientApp",
                                        "MOBILE_APP"),
                                null)
                        .status())
                .isEqualTo(404);
    }
}
