package com.beavent.backend.admin.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.DayOfWeek;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.mock.env.MockEnvironment;

class SupportPropertiesTest {

    private SupportProperties bind(MockEnvironment env) {
        return Binder.get(env).bindOrCreate("beavent.support", SupportProperties.class);
    }

    @Test
    void withNothingSetTheRecommendedValuesApply() {
        SupportProperties p = bind(new MockEnvironment());
        assertThat(p.hours().eventDay()).isEqualTo("08:00-20:00");
        assertThat(p.hours().normal()).isEqualTo("08:00-18:00");
        assertThat(p.days().normal()).isEqualTo("MON-SAT");
        assertThat(p.timezone().getId()).isEqualTo("Africa/Addis_Ababa");
        assertThat(p.firstResponse().sev1()).isEqualTo(Duration.ofMinutes(5));
        assertThat(p.firstResponse().sev2()).isEqualTo(Duration.ofMinutes(30));
        assertThat(p.firstResponse().sev2EventDay()).isEqualTo(Duration.ofMinutes(15));
        assertThat(p.firstResponse().sev3()).isEqualTo(Duration.ofHours(18));
        assertThat(p.weeklyReviewDay()).isEqualTo(DayOfWeek.MONDAY);
        assertThat(p.pilotPace().businessesPerWeek()).isEqualTo(2);
        assertThat(p.pilotPace().organizersPerWeek()).isEqualTo(1);
        assertThat(p.pilotPace().pilotMinWeeks()).isEqualTo(4);
        assertThat(p.contact()).isEmpty();
    }

    @Test
    void aPropertyOverridesItsDefaultAndTheViewShowsIt() {
        SupportProperties p = bind(new MockEnvironment()
                .withProperty("beavent.support.first-response.sev1", "PT10M")
                .withProperty("beavent.support.hours.normal", "09:00-17:00")
                .withProperty("beavent.support.weekly-review-day", "TUESDAY")
                .withProperty("beavent.support.pilot-pace.pilot-min-weeks", "6"));
        assertThat(p.firstResponse().sev1()).isEqualTo(Duration.ofMinutes(10));
        assertThat(p.firstResponse().sev2()).as("others keep their default").isEqualTo(Duration.ofMinutes(30));
        AdminBodies.SupportSettings view = SupportSettings.of(p);
        assertThat(view.hours().normal()).isEqualTo("09:00-17:00");
        assertThat(view.firstResponse().sev1()).isEqualTo("PT10M");
        assertThat(view.weeklyReviewDay()).isEqualTo("TUESDAY");
        assertThat(view.pilotPace().pilotMinWeeks()).isEqualTo(6);
    }
}
