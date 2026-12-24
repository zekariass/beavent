package com.beavent.backend.privacy.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class PrivacyDaysTest {

    @Test
    void periodsReadAsWholeDaysRoundedUpAndNeverZero() {
        assertThat(PrivacyService.days(Duration.ofDays(14))).isEqualTo(14);
        assertThat(PrivacyService.days(Duration.ofDays(14).plusHours(1))).isEqualTo(15);
        assertThat(PrivacyService.days(Duration.ofMinutes(3))).isEqualTo(1);
    }
}
