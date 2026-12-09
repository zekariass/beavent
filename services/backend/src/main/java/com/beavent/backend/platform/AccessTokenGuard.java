package com.beavent.backend.platform;

import org.springframework.security.oauth2.jwt.Jwt;

/**
 * A check of a person's access token on every request, after its signature, issuer, audience and expiry were accepted
 * (security review SEC-11): the token's sign-in session must still be live. Implemented by the identity module; the
 * platform's security filter chain calls it and answers {@code 401} for {@link Verdict#REVOKED} and {@code 503} for
 * {@link Verdict#UNAVAILABLE}. Door devices ({@code Authorization: Device}) do not pass through it: their credential
 * is looked up in the database on every call.
 */
public interface AccessTokenGuard {

    enum Verdict {
        /** The session is live (or, for a read during an outage, was live a moment ago). */
        ALLOW,
        /** The session was signed out or revoked, or the account is no longer active. */
        REVOKED,
        /** Neither the shared signal nor the database could answer, and this request may not go ahead without it. */
        UNAVAILABLE
    }

    Verdict check(Jwt token, String method, String path);
}
