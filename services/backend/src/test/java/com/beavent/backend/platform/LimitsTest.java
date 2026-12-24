package com.beavent.backend.platform;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** The tunable limits and times: today's numbers when nothing is set, and each one can be changed by name. */
class LimitsTest {

    private static <T> T bind(String prefix, Class<T> type, Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values)).bindOrCreate(prefix, type);
    }

    @Test
    void withNothingSetTheLimitsAreTodaysNumbers() {
        Limits limits = bind("beavent.limits", Limits.class, Map.of());
        assertThat(limits.accounts().organizationsPerUserPerDay()).isEqualTo(5);
        assertThat(limits.admin().userLookupsPerStaffPer10Minutes()).isEqualTo(60);
        assertThat(limits.pages().embedPerIpPerMinute()).isEqualTo(600);
        assertThat(limits.reviews().reportsPerUserPerHour()).isEqualTo(30);
        assertThat(limits.events().accessCodesPerEventPerHour()).isEqualTo(600);
        assertThat(limits.transfers().offersToOneAddressPerDay()).isEqualTo(5);
        assertThat(limits.marketing().testSendsPerUserPerDay()).isEqualTo(10);
        assertThat(limits.uploads().perOrgPerHour()).isEqualTo(300);

        Timings timings = bind("beavent.scheduling", Timings.class, Map.of());
        assertThat(timings.holdTime()).isEqualTo(Duration.ofMinutes(10));
        assertThat(timings.waitlistOfferTime()).isEqualTo(Duration.ofMinutes(15));
        assertThat(timings.giftCardPaymentWindow()).isEqualTo(Duration.ofMinutes(30));
        assertThat(timings.reviewRequestDelay()).isEqualTo(Duration.ofHours(2));
        assertThat(timings.firstReminder()).isEqualTo(Duration.ofHours(24));
        assertThat(timings.secondReminder()).isEqualTo(Duration.ofHours(2));
    }

    @Test
    void oneValueChangesAndTheOthersKeepTheirDefaults() {
        Limits limits = bind(
                "beavent.limits",
                Limits.class,
                Map.of(
                        "beavent.limits.uploads.per-org-per-hour", "500",
                        "beavent.limits.admin.user-lookups-per-staff-per-10-minutes", "90"));
        assertThat(limits.uploads().perOrgPerHour()).isEqualTo(500);
        assertThat(limits.uploads().perUserPerHour()).isEqualTo(30);
        assertThat(limits.admin().userLookupsPerStaffPer10Minutes()).isEqualTo(90);

        Timings timings = bind(
                "beavent.scheduling",
                Timings.class,
                Map.of("beavent.scheduling.hold-time", "12m", "beavent.scheduling.sweep-interval-ms", "30000"));
        assertThat(timings.holdTime()).isEqualTo(Duration.ofMinutes(12));
        assertThat(timings.secondReminder()).isEqualTo(Duration.ofHours(2));
    }
}
