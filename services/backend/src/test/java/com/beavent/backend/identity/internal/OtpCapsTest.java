package com.beavent.backend.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The daily and cost ceilings on code requests (SEC-14), with an in-memory counter and small limits. */
class OtpCapsTest {

    /** Counts per key like the Redis limiter does, ignoring the window (a test lives inside one window). */
    static final class Counting implements RateLimiter {
        final Map<String, Integer> counts = new HashMap<>();

        @Override
        public void hit(String key, int limit, Duration window) {
            if (counts.merge(key, 1, Integer::sum) > limit) {
                throw new ApiException(ProblemCode.RATE_LIMITED);
            }
        }
    }

    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();

    private OtpCaps caps(int perPhoneDay, int perIpDay, int perForeignDay, int totalDay) {
        return caps(perPhoneDay, perIpDay, perForeignDay, totalDay, 100, 100);
    }

    private OtpCaps caps(
            int perPhoneDay, int perIpDay, int perForeignDay, int totalDay, int perPhoneHour, int perIpHour) {
        return new OtpCaps(
                new IdentityProperties.Otp(
                        6,
                        Duration.ofMinutes(5),
                        5,
                        Duration.ofSeconds(30),
                        perPhoneHour,
                        perIpHour,
                        perPhoneDay,
                        perIpDay,
                        "+251",
                        perForeignDay,
                        totalDay),
                new Counting(),
                meters);
    }

    private double refused(String reason) {
        var counter = meters.find("beavent.otp.requests.refused")
                .tag("reason", reason)
                .counter();
        return counter == null ? 0 : counter.count();
    }

    @Test
    void theConfiguredCeilingsArePublishedAsGauges() {
        caps(3, 4, 5, 7777);
        assertThat(meters.get("beavent.otp.ceiling")
                        .tag("limit", "total_day")
                        .gauge()
                        .value())
                .isEqualTo(7777);
        assertThat(meters.get("beavent.otp.ceiling")
                        .tag("limit", "destination_day")
                        .gauge()
                        .value())
                .isEqualTo(3);
        assertThat(meters.get("beavent.otp.ceiling")
                        .tag("limit", "foreign_prefix_day")
                        .gauge()
                        .value())
                .isEqualTo(5);
    }

    @Test
    void aNumberGetsOnlyItsDailyShareOfCodesAndTheRefusalIsCounted() {
        OtpCaps caps = caps(3, 100, 100, 100);
        for (int i = 0; i < 3; i++) {
            caps.check("dest-a", "+251911000001", "10.0.0.1");
        }
        assertThatThrownBy(() -> caps.check("dest-a", "+251911000001", "10.0.0.1"))
                .isInstanceOfSatisfying(
                        ApiException.class, e -> assertThat(e.code()).isEqualTo(ProblemCode.RATE_LIMITED));
        assertThat(refused("destination_day")).isEqualTo(1);
        assertThatCode(() -> caps.check("dest-b", "+251911000002", "10.0.0.1")).doesNotThrowAnyException();
    }

    @Test
    void anAddressHasADailyCeilingToo() {
        OtpCaps caps = caps(100, 2, 100, 100);
        caps.check("a", "+251911000001", "10.0.0.2");
        caps.check("b", "+251911000002", "10.0.0.2");
        assertThatThrownBy(() -> caps.check("c", "+251911000003", "10.0.0.2")).isInstanceOf(ApiException.class);
        assertThat(refused("ip_day")).isEqualTo(1);
    }

    @Test
    void numbersOutsideTheHomePrefixShareASmallerBudgetPerCountryPrefix() {
        OtpCaps caps = caps(100, 100, 2, 100);
        caps.check("a", "+447700900001", "10.0.0.3");
        caps.check("b", "+447700900002", "10.0.0.4");
        assertThatThrownBy(() -> caps.check("c", "+447700900003", "10.0.0.5")).isInstanceOf(ApiException.class);
        assertThat(refused("foreign_prefix_day")).isEqualTo(1);
        // Another country has its own budget, and home numbers are not in the foreign budget at all.
        assertThatCode(() -> caps.check("d", "+491700900001", "10.0.0.6")).doesNotThrowAnyException();
        for (int i = 0; i < 5; i++) {
            caps.check("home" + i, "+25191100010" + i, "10.0.1." + i);
        }
        assertThat(caps.isForeign("+447700900001")).isTrue();
        assertThat(caps.isForeign("+251911000001")).isFalse();
        assertThat(caps.isForeign(null)).as("an email address").isFalse();
    }

    @Test
    void thereIsOneCeilingForAllCodesTogether() {
        OtpCaps caps = caps(100, 100, 100, 3);
        caps.check("a", "+251911000001", "10.0.0.7");
        caps.check("b", "+251911000002", "10.0.0.8");
        caps.check("c", null, null);
        assertThatThrownBy(() -> caps.check("d", "+251911000004", "10.0.0.9")).isInstanceOf(ApiException.class);
        assertThat(refused("total_day")).isEqualTo(1);
    }

    @Test
    void aRefusalSaysWhichLimitWasReachedSoAppsCanWordItApart() {
        assertThat(reasonOf(caps(100, 100, 100, 100, 1, 100), "a", "+251911000001", "10.1.0.1", 2))
                .isEqualTo("TOO_MANY_REQUESTS_DESTINATION");
        assertThat(reasonOf(caps(100, 100, 100, 100, 100, 1), "b", "+251911000002", "10.1.0.2", 2))
                .isEqualTo("TOO_MANY_REQUESTS_IP");
        assertThat(reasonOf(caps(1, 100, 100, 100), "c", "+251911000003", "10.1.0.3", 2))
                .isEqualTo("DAILY_CEILING");
        assertThat(reasonOf(caps(100, 1, 100, 100), "d", "+251911000004", "10.1.0.4", 2))
                .isEqualTo("DAILY_CEILING");
        assertThat(reasonOf(caps(100, 100, 100, 1), "e", "+251911000005", "10.1.0.5", 2))
                .isEqualTo("DAILY_CEILING");
        assertThat(reasonOf(caps(100, 100, 1, 100), "f", "+447700900006", "10.1.0.6", 2))
                .isEqualTo("FOREIGN_PREFIX_CEILING");
    }

    private static String reasonOf(OtpCaps caps, String destination, String phone, String ip, int times) {
        try {
            for (int i = 0; i < times; i++) {
                caps.check(destination, phone, ip);
            }
        } catch (ApiException e) {
            return (String) e.extensions().get("reason");
        }
        return null;
    }

    @Test
    void sentCodesAreCountedByChannelAndOrigin() {
        OtpCaps caps = caps(10, 10, 10, 10);
        caps.sent("SMS", false);
        caps.sent("SMS", false);
        caps.sent("WHATSAPP", true);
        assertThat(meters.get("beavent.otp.codes.requested")
                        .tag("channel", "SMS")
                        .tag("origin", "home")
                        .counter()
                        .count())
                .isEqualTo(2);
        assertThat(meters.get("beavent.otp.codes.requested")
                        .tag("channel", "WHATSAPP")
                        .tag("origin", "foreign")
                        .counter()
                        .count())
                .isEqualTo(1);
    }
}
