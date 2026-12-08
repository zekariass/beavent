package com.beavent.backend.identity.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.time.Duration;
import java.time.Instant;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Server-issued, single-use nonces for Google/Apple sign-in (SEC-10). The app asks for a nonce, hands it to the
 * provider's sign-in, and sends the same value with the ID token; the provider writes it into the token, so a token
 * stolen later (or taken from another device's sign-in) carries a nonce that is already used up or was never issued.
 * Held in Redis as a hash, with a short life, so all API instances share it; it is bound to the provider and client
 * app it was issued for. Not bound to the IP address: a phone moves between Wi-Fi and mobile data during sign-in.
 */
@Component
public class OAuthNonces {

    public record Issued(String nonce, Instant expiresAt) {}

    static final Duration TTL = Duration.ofMinutes(5);
    private static final String PREFIX = "oauth:nonce:";

    private final StringRedisTemplate redis;
    private final Crypto crypto;

    OAuthNonces(StringRedisTemplate redis, Crypto crypto) {
        this.redis = redis;
        this.crypto = crypto;
    }

    public Issued issue(String provider, String clientApp) {
        String nonce = Crypto.randomToken();
        redis.opsForValue().set(key(nonce), binding(provider, clientApp), TTL);
        return new Issued(nonce, Instant.now().plus(TTL));
    }

    /** Uses the nonce up: it works once, for the provider and client app it was issued for, before it expires. */
    public void consume(String nonce, String provider, String clientApp) {
        String bound = nonce == null ? null : redis.opsForValue().getAndDelete(key(nonce));
        if (bound == null || !bound.equals(binding(provider, clientApp))) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED, "The sign-in token is not valid.");
        }
    }

    private String key(String nonce) {
        return PREFIX + crypto.tokenHash(nonce);
    }

    private static String binding(String provider, String clientApp) {
        return provider + "|" + clientApp;
    }
}
