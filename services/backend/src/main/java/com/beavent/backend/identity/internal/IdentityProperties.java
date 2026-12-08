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
        @DefaultValue OAuth oauth) {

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

    public record OAuth(
            @DefaultValue Provider google, @DefaultValue Provider apple) {}

    public record Provider(@DefaultValue List<String> clientIds) {}
}
