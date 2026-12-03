package com.beavent.backend.payments;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/**
 * When a refund the business starts asks for a fresh one-time code (SEC-06, plan 9.2): above {@code
 * beavent.refunds.step-up-threshold-minor} (Br 5,000) of ETB in one action, always in another currency, never at or
 * below the threshold. The API tests ({@code OrderRefundApiTests}, {@code BoxOfficeTests}) show it through the endpoints;
 * this one pins the rule itself.
 */
class RefundStepUpTests extends ApiTestSupport {

    @Autowired
    Refunds refunds;

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    private static void signedInWith(Assurance level) {
        Jwt jwt = Jwt.withTokenValue("t")
                .header("alg", "ES256")
                .subject(UUID.randomUUID().toString())
                .claim(Assurance.CLAIM, level.name())
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300))
                .build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt));
    }

    @Test
    void theThresholdIsBr5000AndOnlyWhatIsAboveItAsksForACode() {
        signedInWith(Assurance.OTP);
        assertThatCode(() -> refunds.requireStepUpIfLarge("ETB", 1, "k-" + UUID.randomUUID()))
                .doesNotThrowAnyException();
        assertThatCode(() -> refunds.requireStepUpIfLarge("ETB", 500_000, "k-" + UUID.randomUUID()))
                .as("at the threshold")
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> refunds.requireStepUpIfLarge("ETB", 500_001, "k-" + UUID.randomUUID()))
                .as("one unit above")
                .isInstanceOfSatisfying(
                        ApiException.class, e -> assertThat(e.code()).isEqualTo(ProblemCode.STEP_UP_REQUIRED));
    }

    @Test
    void aFreshCodeCoversAnyAmount() {
        signedInWith(Assurance.STEP_UP);
        assertThatCode(() -> refunds.requireStepUpIfLarge("ETB", 90_000_000, "k-" + UUID.randomUUID()))
                .doesNotThrowAnyException();
    }

    @Test
    void everyRefundInAnotherCurrencyAsksForACode() {
        signedInWith(Assurance.OTP);
        assertThatThrownBy(() -> refunds.requireStepUpIfLarge("USD", 1, "k-" + UUID.randomUUID()))
                .isInstanceOfSatisfying(
                        ApiException.class, e -> assertThat(e.code()).isEqualTo(ProblemCode.STEP_UP_REQUIRED));
        signedInWith(Assurance.STEP_UP);
        assertThatCode(() -> refunds.requireStepUpIfLarge("USD", 1, "k-" + UUID.randomUUID()))
                .doesNotThrowAnyException();
    }

    @Test
    void nobodyIsSignedInIsTreatedAsNoCode() {
        assertThatThrownBy(() -> refunds.requireStepUpIfLarge("ETB", 500_001, "k-" + UUID.randomUUID()))
                .isInstanceOf(ApiException.class);
    }
}
