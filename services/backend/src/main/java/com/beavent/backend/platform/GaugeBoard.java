package com.beavent.backend.platform;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tag;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * Gauges whose values are read from the database on a schedule (see {@link GaugeSource}) rather than computed when
 * Prometheus scrapes. A scrape therefore never touches the database, costs nothing however often it happens, and
 * cannot hold a lock.
 *
 * <p>Tags are always low-cardinality words (a provider code, a status, a channel, a currency, an age bucket). Never a
 * user, organization, phone number, email address, token or id: a person must not be identifiable from a metric.
 */
@Component
public class GaugeBoard {

    /** Longest a gauge query may run (seconds); a slower query is cancelled instead of piling up. */
    public static final int QUERY_TIMEOUT_SECONDS = 5;

    private final MeterRegistry registry;

    GaugeBoard(MeterRegistry registry) {
        this.registry = registry;
    }

    /**
     * One metric name with a fixed set of tag keys.
     *
     * @param name dotted name, for example {@code beavent.outbox.backlog}
     * @param baseUnit {@code seconds} or {@code minor_units} and so on, or {@code null}; Prometheus appends it
     */
    public Series series(String name, String description, String baseUnit, String... tagKeys) {
        return new Series(registry, name, description, baseUnit, tagKeys);
    }

    /** Values that were seen once and are missing from the next reading fall back to zero (the thing went away). */
    public static final class Series {

        private static final class Cell {
            volatile double value;
        }

        private final MeterRegistry registry;
        private final String name;
        private final String description;
        private final String baseUnit;
        private final String[] tagKeys;
        private final Map<List<String>, Cell> cells = new ConcurrentHashMap<>();

        private Series(MeterRegistry registry, String name, String description, String baseUnit, String[] tagKeys) {
            this.registry = registry;
            this.name = name;
            this.description = description;
            this.baseUnit = baseUnit;
            this.tagKeys = tagKeys;
            if (tagKeys.length == 0) {
                cell(List.of()); // a gauge without tags exists from the start, at zero
            }
        }

        /** Sets the one value of a metric without tags. */
        public void set(Number value) {
            cell(List.of()).value = value.doubleValue();
        }

        /** Sets one value; the tag values are in the order of the tag keys. */
        public void set(Number value, String... tagValues) {
            cell(List.of(tagValues)).value = value.doubleValue();
        }

        /**
         * Sets every value of a reading at once; combinations seen earlier and missing now are set to zero.
         *
         * @param values tag values (in the order of the tag keys) to the value
         */
        public void replace(Map<List<String>, ? extends Number> values) {
            values.forEach((tagValues, value) -> cell(tagValues).value = value.doubleValue());
            cells.forEach((tagValues, cell) -> {
                if (!values.containsKey(tagValues)) {
                    cell.value = 0;
                }
            });
        }

        /** The value now, or {@code 0} when it was never set (for tests). */
        public double get(String... tagValues) {
            Cell cell = cells.get(List.of(tagValues));
            return cell == null ? 0 : cell.value;
        }

        private Cell cell(List<String> tagValues) {
            if (tagValues.size() != tagKeys.length) {
                throw new IllegalArgumentException(name + " takes " + tagKeys.length + " tag values");
            }
            return cells.computeIfAbsent(List.copyOf(tagValues), values -> {
                Cell cell = new Cell();
                List<Tag> tags = new ArrayList<>();
                for (int i = 0; i < tagKeys.length; i++) {
                    tags.add(Tag.of(tagKeys[i], values.get(i)));
                }
                Gauge.builder(name, cell, c -> c.value)
                        .description(description)
                        .baseUnit(baseUnit)
                        .tags(tags)
                        .strongReference(true)
                        .register(registry);
                return cell;
            });
        }
    }
}
