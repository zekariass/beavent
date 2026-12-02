package com.beavent.backend.platform;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** The gauge helper that every module's database reading goes through. */
class GaugeBoardTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final GaugeBoard board = new GaugeBoard(registry);

    @Test
    void aSeriesWithoutTagsExistsFromTheStartAtZero() {
        board.series("beavent.test.plain", "Plain", null);

        assertThat(registry.get("beavent.test.plain").gauge().value()).isZero();
    }

    @Test
    void valuesAreRegisteredOnceAndUpdatedInPlace() {
        GaugeBoard.Series series = board.series("beavent.test.tagged", "Tagged", null, "provider", "outcome");

        series.replace(Map.of(List.of("ARIFPAY", "SUCCEEDED"), 7L));
        series.replace(Map.of(List.of("ARIFPAY", "SUCCEEDED"), 9L));

        assertThat(registry.get("beavent.test.tagged")
                        .tags("provider", "ARIFPAY", "outcome", "SUCCEEDED")
                        .gauge()
                        .value())
                .isEqualTo(9);
        assertThat(registry.find("beavent.test.tagged").gauges()).hasSize(1);
    }

    @Test
    void aCombinationThatDisappearsFromTheReadingFallsBackToZero() {
        GaugeBoard.Series series = board.series("beavent.test.gone", "Gone", null, "status");
        series.replace(Map.of(List.of("FAILED"), 3L, List.of("RECEIVED"), 5L));

        series.replace(Map.of(List.of("RECEIVED"), 2L));

        assertThat(series.get("FAILED")).isZero();
        assertThat(series.get("RECEIVED")).isEqualTo(2);
    }

    @Test
    void theNumberOfTagValuesMustMatchTheTagKeys() {
        GaugeBoard.Series series = board.series("beavent.test.arity", "Arity", null, "a", "b");

        assertThatThrownBy(() -> series.set(1, "only-one")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anIdMadeAtATimeIsNeverBelowTheLowestIdOfThatTime() {
        Instant before = Instant.now();
        UUID id = Ids.newId();

        UUID lowest = Ids.lowestAt(before);

        // Compared as the database does: byte by byte, unsigned.
        assertThat(Long.compareUnsigned(id.getMostSignificantBits(), lowest.getMostSignificantBits()))
                .isGreaterThanOrEqualTo(0);
        assertThat(Long.compareUnsigned(
                        id.getMostSignificantBits(),
                        Ids.lowestAt(Instant.now().plusSeconds(60)).getMostSignificantBits()))
                .isLessThan(0);
    }
}
