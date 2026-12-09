package com.beavent.backend.identity.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;

/**
 * The limits on asking for one-time codes (SEC-14). Each check counts one request and refuses with 429 when its
 * ceiling is passed; the hourly limits keep one number or one address from being flooded, the daily ones bound what
 * codes can cost: per destination, per address, per foreign country prefix and for all codes together.
 * A refused request is counted by reason in {@code beavent.otp.requests.refused}, and every code that was sent in
 * {@code beavent.otp.codes.requested} (the SMS-volume alert reads these); the configured ceilings are the gauge
 * {@code beavent.otp.ceiling} by {@code limit} (same names as the refusal reasons).
 */
final class OtpCaps {

    private static final Duration HOUR = Duration.ofHours(1);
    private static final Duration DAY = Duration.ofDays(1);

    private final IdentityProperties.Otp config;
    private final RateLimiter limiter;
    private final MeterRegistry meters;

    OtpCaps(IdentityProperties.Otp config, RateLimiter limiter, MeterRegistry meters) {
        this.config = config;
        this.limiter = limiter;
        this.meters = meters;
        // The configured ceilings, so alerts are ratios of the configuration instead of hard-coded numbers.
        ceiling("destination_hour", config.perPhonePerHour());
        ceiling("destination_day", config.perPhonePerDay());
        ceiling("ip_hour", config.perIpPerHour());
        ceiling("ip_day", config.perIpPerDay());
        ceiling("foreign_prefix_day", config.perForeignPrefixPerDay());
        ceiling("total_day", config.totalPerDay());
    }

    private void ceiling(String limit, int value) {
        io.micrometer.core.instrument.Gauge.builder("beavent.otp.ceiling", () -> value)
                .tag("limit", limit)
                .register(meters);
    }

    /**
     * @param destination HMAC of the phone number or email address
     * @param phone E.164 number, or {@code null} for an email address
     * @param ipAddress the client address, or {@code null}
     */
    void check(String destination, String phone, String ipAddress) {
        hit("destination_hour", "otp:destination:" + destination, config.perPhonePerHour(), HOUR);
        hit("destination_day", "otp:destination-day:" + destination, config.perPhonePerDay(), DAY);
        if (ipAddress != null) {
            hit("ip_hour", "otp:ip:" + ipAddress, config.perIpPerHour(), HOUR);
            hit("ip_day", "otp:ip-day:" + ipAddress, config.perIpPerDay(), DAY);
        }
        if (phone != null && !phone.startsWith(config.homePrefix())) {
            hit("foreign_prefix_day", "otp:prefix-day:" + prefix(phone), config.perForeignPrefixPerDay(), DAY);
        }
        hit("total_day", "otp:total-day", config.totalPerDay(), DAY);
    }

    /** A code was sent: feeds the volume metric and alert. */
    void sent(String channel, boolean foreign) {
        meters.counter("beavent.otp.codes.requested", "channel", channel, "origin", foreign ? "foreign" : "home")
                .increment();
    }

    boolean isForeign(String phone) {
        return phone != null && !phone.startsWith(config.homePrefix());
    }

    /** The plus sign and the first three digits: a country code, or a little more than one for the short ones. */
    static String prefix(String phone) {
        return phone.substring(0, Math.min(4, phone.length()));
    }

    /** The {@code reason} member of the 429 answer for a refused limit (an open set: apps keep a fallback). */
    static String answerReason(String limit) {
        return switch (limit) {
            case "destination_hour" -> "TOO_MANY_REQUESTS_DESTINATION";
            case "ip_hour" -> "TOO_MANY_REQUESTS_IP";
            case "foreign_prefix_day" -> "FOREIGN_PREFIX_CEILING";
            default -> "DAILY_CEILING";
        };
    }

    private void hit(String reason, String key, int limit, Duration window) {
        try {
            limiter.hit(key, limit, window);
        } catch (ApiException e) {
            if (e.code() == ProblemCode.RATE_LIMITED) {
                meters.counter("beavent.otp.requests.refused", "reason", reason).increment();
                // Which ceiling it was, so an app can word "wait a moment" apart from "today's limit is used" (open
                // set).
                java.util.Map<String, Object> extensions = new java.util.HashMap<>(e.extensions());
                extensions.put("reason", answerReason(reason));
                throw new ApiException(e.code(), e.getMessage(), extensions);
            }
            throw e;
        }
    }
}
