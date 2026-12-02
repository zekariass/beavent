package com.beavent.backend.platform;

import java.time.Duration;

/**
 * A module's read of what the platform is doing right now (a backlog, an oldest age, a balance), published through
 * {@link GaugeBoard} gauges. {@link GaugeRefresher} calls {@link #refresh()} on its own thread, so a slow read never
 * delays the sweeps and workers that share the application's scheduler. The read is plain, indexed {@code SELECT}s:
 * no locks, no writes, no row-by-row work.
 */
public interface GaugeSource {

    /** A short, stable word that tags the refresh gauges (for example {@code outbox}, {@code payments}). */
    String name();

    /** How often to read; money and ledger reads are slower-moving and use a longer time. */
    default Duration interval() {
        return Duration.ofSeconds(15);
    }

    /** Reads and publishes. May throw: the failure is counted and the previous values stay until the next try. */
    void refresh();
}
