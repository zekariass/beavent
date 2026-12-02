package com.beavent.backend.platform;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Runs every {@link GaugeSource} on its own schedule, on one daemon thread that is not the application's scheduler. A
 * source that fails is counted ({@code beavent.metrics.refresh.failures}) and tried again at its next time; how old
 * its last good reading is shows in {@code beavent.metrics.refresh.age}, so an alert can tell "the number is zero"
 * from "nobody has read the number for ten minutes".
 */
@Component
class GaugeRefresher {

    private static final Logger log = LoggerFactory.getLogger(GaugeRefresher.class);

    private final List<GaugeSource> sources;
    private final MeterRegistry registry;
    private final boolean enabled;
    private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "gauge-refresher");
        thread.setDaemon(true);
        return thread;
    });

    GaugeRefresher(
            List<GaugeSource> sources,
            MeterRegistry registry,
            @Value("${beavent.metrics.refresh-enabled:true}") boolean enabled) {
        this.sources = sources;
        this.registry = registry;
        this.enabled = enabled;
    }

    @EventListener(ApplicationReadyEvent.class)
    void start() {
        if (!enabled) {
            return;
        }
        for (GaugeSource source : sources) {
            AtomicLong lastGood = new AtomicLong(System.currentTimeMillis());
            Gauge.builder(
                            "beavent.metrics.refresh.age",
                            lastGood,
                            last -> (System.currentTimeMillis() - last.get()) / 1000.0)
                    .description("Seconds since a metrics source last read the database successfully")
                    .baseUnit("seconds")
                    .tag("source", source.name())
                    .strongReference(true)
                    .register(registry);
            Counter failures = Counter.builder("beavent.metrics.refresh.failures")
                    .description("Reads of a metrics source that failed")
                    .tag("source", source.name())
                    .register(registry);
            Duration every = source.interval();
            executor.scheduleWithFixedDelay(
                    () -> {
                        try {
                            source.refresh();
                            lastGood.set(System.currentTimeMillis());
                        } catch (RuntimeException e) {
                            failures.increment();
                            log.warn("Metrics source {} could not read: {}", source.name(), e.getMessage());
                        }
                    },
                    5_000,
                    every.toMillis(),
                    TimeUnit.MILLISECONDS);
        }
    }

    @PreDestroy
    void stop() {
        executor.shutdownNow();
    }
}
