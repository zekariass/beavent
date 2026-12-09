package com.beavent.backend.identity.internal;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** {@code beavent.auth.*} — secrets come from the secret manager outside local development. */
@ConfigurationProperties("beavent.auth")
public record IdentityProperties(
        @DefaultValue("beavent") String issuer,
        @DefaultValue("10m") Duration accessTokenTtl,
        @DefaultValue("5m") Duration stepUpTokenTtl,
        @DefaultValue("30d") Duration refreshTokenTtl,
        /** Admin-console sessions end sooner (no second factor; sensitive actions need a fresh code). */
        @DefaultValue("12h") Duration adminRefreshTokenTtl,
        /** Base64, ≥ 32 bytes. Keys OTP/destination HMACs and the authenticator-secret cipher. */
        String secretKey,
        @DefaultValue Jwt jwt,
        @DefaultValue Otp otp,
        @DefaultValue OAuth oauth,
        @DefaultValue Revocation revocation,
        @DefaultValue PhoneChange phoneChange,
        @DefaultValue EmailChange emailChange) {

    public record Jwt(
            /** Private EC P-256 signing key as a JWK (JSON). */
            String signingJwk,
            /** Retired public JWKs still accepted (key rotation). */
            List<String> previousPublicJwks,
            /** Local development only: generate a throwaway key when none is configured. */
            @DefaultValue("false") boolean allowEphemeralKey) {}

    public record Otp(
            @DefaultValue("6") int codeLength,
            @DefaultValue("5m") Duration ttl,
            @DefaultValue("5") int maxAttempts,
            @DefaultValue("30s") Duration resendAfter,
            @DefaultValue("5") int perPhonePerHour,
            @DefaultValue("30") int perIpPerHour,
            /*
             * Daily ceilings (SEC-14). Sending a code costs money (SMS, WhatsApp, voice), so on top of the hourly
             * limits there is a cap per destination, per address, per foreign country prefix and for all codes
             * together. The numbers are conservative starting values for the pilot; the owner sets them from the SMS
             * price list and the budget (they are properties, not constants).
             */
            @DefaultValue("10") int perPhonePerDay,
            @DefaultValue("100") int perIpPerDay,
            /** Numbers starting with this prefix are home numbers; they only count towards the global ceiling. */
            @DefaultValue("+251") String homePrefix,
            /** Codes per day to numbers outside the home prefix, grouped by their first three digits. */
            @DefaultValue("100") int perForeignPrefixPerDay,
            /** All codes of every channel in one day; the most the platform spends on codes before it stops. */
            @DefaultValue("5000") int totalPerDay) {}

    /**
     * How quickly a signed-out or revoked session's access tokens stop working (SEC-11, {@link SessionRevocations}).
     * Revocations made through {@link Sessions} take effect on the next request; these durations only bound the cases
     * where that signal is lost (Redis down when it was written, an account status changed in the database by hand).
     */
    public record Revocation(
            /* How long Redis may say "live" for a session before the database is asked again. */
            @DefaultValue("15s") Duration liveFor,
            /* While Redis cannot be reached: how long this instance trusts its own last answer before asking again. */
            @DefaultValue("5s") Duration localFor,
            /* After a Redis failure, how long to go straight to the database before trying Redis again. */
            @DefaultValue("5s") Duration redisRetryAfter,
            /*
             * When neither Redis nor the database answers: a read (GET or HEAD, not the admin console, not a step-up
             * token) still goes ahead if this instance saw the session live within this time. Everything else is
             * refused with 503 (fail closed).
             */
            @DefaultValue("60s") Duration readGrace) {}

    /**
     * Changing the number that signs a person in (the biggest account takeover lever there is). The code to the new
     * number counts towards the sign-in code limits ({@link Otp}) as well as these.
     */
    public record PhoneChange(
            /* How long the code sent to the new number works. */
            @DefaultValue("10m") Duration codeTtl,
            /*
             * After a change, sensitive actions (everything that asks for a fresh code: payout accounts, refunds above
             * the threshold, exports, member and role changes) stay refused for this long, so the real owner has time
             * to notice and report a takeover. Zero switches the hold off.
             */
            @DefaultValue("24h") Duration hold,
            /* Codes to new numbers one person may ask for. */
            @DefaultValue("5") int requestsPerUserPerHour,
            @DefaultValue("10") int requestsPerUserPerDay,
            @DefaultValue("20") int requestsPerIpPerHour,
            /* Confirmations (right or wrong) per person and per address; a code also dies after its wrong tries. */
            @DefaultValue("10") int confirmsPerUserPerHour,
            @DefaultValue("30") int confirmsPerIpPerHour) {}

    /**
     * Adding or changing the email address that signs a person in: the same pattern as {@link PhoneChange}, and the
     * same hold ({@code phone-change.hold}: one hold for a change of either identifier, so there is no way to
     * configure one change shorter than the other). The code to the new address also counts towards the sign-in code
     * limits ({@link Otp}).
     */
    public record EmailChange(
            /* How long the code sent to the new address works. */
            @DefaultValue("10m") Duration codeTtl,
            /* Codes to new addresses one person may ask for. */
            @DefaultValue("5") int requestsPerUserPerHour,
            @DefaultValue("10") int requestsPerUserPerDay,
            @DefaultValue("20") int requestsPerIpPerHour,
            /* Confirmations (right or wrong) per person and per address; a code also dies after its wrong tries. */
            @DefaultValue("10") int confirmsPerUserPerHour,
            @DefaultValue("30") int confirmsPerIpPerHour,
            /*
             * Whether the account must have a VERIFIED PHONE to change its email. Off: an account that signs in with
             * email only could then never change it. The owner decides (plan 9.2); off until then.
             */
            @DefaultValue("false") boolean requireVerifiedPhone) {}

    public record OAuth(
            @DefaultValue Provider google, @DefaultValue Provider apple) {}

    public record Provider(@DefaultValue List<String> clientIds) {}
}
