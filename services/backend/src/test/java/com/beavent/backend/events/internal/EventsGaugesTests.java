package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The event and door readings run against the real schema and give sensible shapes. */
class EventsGaugesTests extends ApiTestSupport {

    @Test
    void cancellationsWaitingAreReadByStateAndCurrency() {
        Map<List<String>, Long> open = new HashMap<>();
        Map<List<String>, Long> shortfall = new HashMap<>();
        Map<List<String>, Double> age = new HashMap<>();

        EventsGauges.cancellations(system, open, shortfall, age);

        assertThat(open.keySet()).isEqualTo(shortfall.keySet());
        open.keySet()
                .forEach(key ->
                        assertThat(List.of("REFUNDING", "AWAITING_PREFUND")).contains(key.get(0)));
        age.keySet().forEach(key -> assertThat(age.get(key)).isGreaterThanOrEqualTo(0));
    }

    @Test
    void scannerDevicesAtALiveDoorCannotBeMoreSilentThanLive() {
        EventsGauges.Devices devices = EventsGauges.devices(system);

        assertThat(devices.silent()).isBetween(0L, devices.live());
        assertThat(devices.manifestOld()).isBetween(0L, devices.live());
    }

    @Test
    void scansAndConflictsOfTheLastMinutesReadWithoutError() {
        EventsGauges.Scans scans = EventsGauges.scans(system, Instant.now());

        assertThat(scans.maxSyncLagSeconds()).isGreaterThanOrEqualTo(0);
        scans.byResult()
                .keySet()
                .forEach(key -> assertThat(List.of("online", "offline")).contains(key.get(1)));
        assertThat(EventsGauges.recentConflicts(system, Instant.now())).isGreaterThanOrEqualTo(0);
    }
}
