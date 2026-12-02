package com.beavent.backend.events.internal;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.NamedParameterSpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Signs the offline manifest (plan 7.2) with Ed25519, so a phone that holds only the public key can check that a
 * manifest came from the platform and was not changed, and nothing on the phone can forge one.
 *
 * <p>Key management: the private key is never in the code or the repository. It comes from the environment's secret
 * handling. {@code beavent.events.manifest-signing-seed} (env {@code DOOR_MANIFEST_SIGNING_SEED}, base64, 32 bytes)
 * names it directly when an environment wants a key of its own (and a way to rotate it without touching the sealing key);
 * when it is not set the seed is derived with HMAC-SHA256 from {@code beavent.secrets.key} (the per-environment secret
 * that already seals payout accounts) and a fixed label, so every environment has its own key with no new secret to
 * keep, and the derived key is unrelated to the sealing key. The public key is published to devices; its id (the first
 * 8 bytes of its SHA-256, hex) is in every manifest, so a device can tell the key changed.
 */
@Component
public class ManifestSigner {

    private static final String LABEL = "beavent/door-manifest/ed25519/v1";

    private final KeyPair keys;
    private final byte[] publicKey;
    private final String keyId;

    ManifestSigner(
            @Value("${beavent.secrets.key}") String secretsKey,
            @Value("${beavent.events.manifest-signing-seed:}") String configuredSeed) {
        try {
            byte[] seed;
            if (configuredSeed != null && !configuredSeed.isBlank()) {
                seed = Base64.getDecoder().decode(configuredSeed.strip());
                if (seed.length != 32) {
                    throw new IllegalStateException(
                            "beavent.events.manifest-signing-seed must be 32 bytes (base64), e.g. `openssl rand -base64 32`");
                }
            } else {
                Mac mac = Mac.getInstance("HmacSHA256");
                mac.init(new SecretKeySpec(Base64.getDecoder().decode(secretsKey.strip()), "HmacSHA256"));
                seed = mac.doFinal(LABEL.getBytes(StandardCharsets.UTF_8));
            }
            // The JDK draws the 32-byte private seed of an Ed25519 key from the generator's random source; handing it
            // the seed gives the same key pair on every start.
            byte[] fixed = seed;
            SecureRandom source = new SecureRandom() {
                @Override
                public void nextBytes(byte[] bytes) {
                    System.arraycopy(fixed, 0, bytes, 0, Math.min(bytes.length, fixed.length));
                }
            };
            KeyPairGenerator generator = KeyPairGenerator.getInstance("Ed25519");
            generator.initialize(NamedParameterSpec.ED25519, source);
            this.keys = generator.generateKeyPair();
            this.publicKey = rawPublicKey(keys.getPublic());
            this.keyId = HexFormat.of()
                    .formatHex(
                            Arrays.copyOf(MessageDigest.getInstance("SHA-256").digest(publicKey), 8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not set up the manifest signing key", e);
        }
    }

    /** The 32 bytes of the key (the last 32 of its X.509 encoding). */
    private static byte[] rawPublicKey(PublicKey key) {
        byte[] encoded = key.getEncoded();
        return Arrays.copyOfRange(encoded, encoded.length - 32, encoded.length);
    }

    public String keyId() {
        return keyId;
    }

    /** The public key a device verifies with: 32 raw bytes, base64. */
    public String publicKeyBase64() {
        return Base64.getEncoder().encodeToString(publicKey);
    }

    /** Base64 Ed25519 signature of the text (UTF-8). */
    public String sign(String text) {
        try {
            Signature signature = Signature.getInstance("Ed25519");
            signature.initSign(keys.getPrivate());
            signature.update(text.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(signature.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not sign the manifest", e);
        }
    }

    static String sha256Hex(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
