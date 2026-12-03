package com.beavent.backend.identity.internal;

import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.context.ApplicationContext;

/**
 * Test support: a step-up token the way the API would have signed it some minutes ago (the key is the application's own),
 * to show that a code that is too old is refused. Lives here because the signer is package-private.
 */
public final class StaleTokens {

    private StaleTokens() {}

    /** A step-up access token for the person behind {@code token}, issued {@code age} ago with its normal 5-minute life. */
    public static String stepUpIssuedAgo(ApplicationContext context, String token, Duration age) throws Exception {
        JWTClaimsSet claims = SignedJWT.parse(token).getJWTClaimsSet();
        Instant issued = Instant.now().minus(age);
        return context.getBean(JwtKeys.class)
                .sign(
                        UUID.fromString(claims.getSubject()),
                        UUID.fromString(claims.getStringClaim("sid")),
                        claims.getAudience().get(0),
                        com.beavent.backend.identity.Assurance.STEP_UP,
                        issued,
                        issued.plus(Duration.ofMinutes(5)));
    }
}
