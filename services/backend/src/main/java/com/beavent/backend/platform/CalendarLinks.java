package com.beavent.backend.platform;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * "Add to calendar" links: a path on this API that answers an iCalendar file without signing in, because a phone's
 * calendar or a browser download carries no token. The link names one appointment or one event date and is signed
 * (HMAC-SHA256 with a key derived from {@code beavent.secrets.key}), so it cannot be made for anything else, and it
 * stops working after {@code beavent.calendar.link-life} (7 days); the apps ask for a fresh one each time they show
 * the appointment or the ticket. The file is read when it is opened, so a moved or cancelled appointment shows as it
 * is now.
 */
@Component
public class CalendarLinks {

    /** What a link names, and its path segment. */
    public enum Kind {
        APPOINTMENT("appointments"),
        EVENT_DATE("event-dates");

        private final String segment;

        Kind(String segment) {
            this.segment = segment;
        }

        public String segment() {
            return segment;
        }
    }

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    private final byte[] key;
    private final Duration life;

    CalendarLinks(
            @Value("${beavent.secrets.key}") String keyBase64,
            @Value("${beavent.calendar.link-life:7d}") Duration life) {
        // A key of its own, derived from the master key: a signature here can never be valid anywhere else.
        this.key = hmac(Base64.getDecoder().decode(keyBase64.strip()), "beavent calendar links v1");
        this.life = life;
    }

    /** The path (with its query) of a fresh link, relative to the API's address. */
    public String path(Kind kind, UUID id, Instant now) {
        long expires = now.plus(life).getEpochSecond();
        return "/v1/public/calendar/" + kind.segment() + "/" + id + ".ics?expires=" + expires + "&sig="
                + signature(kind, id, expires);
    }

    /** Whether a link is genuine and still in date. */
    public boolean valid(Kind kind, UUID id, long expires, String sig, Instant now) {
        if (sig == null || expires < now.getEpochSecond()) {
            return false;
        }
        // Nobody can sign a link that lives longer than links do (a tampered expiry fails the signature anyway).
        if (expires > now.plus(life).plusSeconds(60).getEpochSecond()) {
            return false;
        }
        return MessageDigest.isEqual(
                signature(kind, id, expires).getBytes(StandardCharsets.US_ASCII),
                sig.getBytes(StandardCharsets.US_ASCII));
    }

    private String signature(Kind kind, UUID id, long expires) {
        return B64.encodeToString(hmac(key, kind.name() + "\n" + id + "\n" + expires));
    }

    private static byte[] hmac(byte[] key, String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
