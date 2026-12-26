package com.beavent.backend.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

/** What is left of the resend delay is rounded up and is never below one second. */
class OtpSecondsLeftTest {

    private static final Instant SENT = Instant.parse("2026-12-26T10:00:00Z");
    private static final Duration DELAY = Duration.ofSeconds(30);

    @Test
    void justSentIsTheWholeDelay() {
        assertThat(Otps.secondsLeft(SENT, SENT, DELAY)).isEqualTo(30);
    }

    @Test
    void itShrinksWithTheTimeThatPassed() {
        assertThat(Otps.secondsLeft(SENT, SENT.plusSeconds(25), DELAY)).isEqualTo(5);
    }

    @Test
    void partOfASecondRoundsUp() {
        assertThat(Otps.secondsLeft(SENT, SENT.plusMillis(25_200), DELAY)).isEqualTo(5);
        assertThat(Otps.secondsLeft(SENT, SENT.plusMillis(29_999), DELAY)).isEqualTo(1);
    }

    @Test
    void itIsAtLeastOneSecond() {
        assertThat(Otps.secondsLeft(SENT, SENT.plusSeconds(30), DELAY)).isEqualTo(1);
        assertThat(Otps.secondsLeft(SENT, SENT.plusSeconds(45), DELAY)).isEqualTo(1);
    }
}
