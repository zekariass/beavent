package com.beavent.backend.vendors.internal;

import com.beavent.backend.vendors.VendorSweeps;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Releases unpaid holds, completes bookings whose day ended and closes stale quotes and requests (every minute). */
@Component
class VendorWorker {

    private static final Logger log = LoggerFactory.getLogger(VendorWorker.class);

    private final VendorSweeps sweeps;

    VendorWorker(VendorSweeps sweeps) {
        this.sweeps = sweeps;
    }

    @Scheduled(
            fixedDelayString = "${beavent.vendors.worker-interval-ms:60000}",
            initialDelayString = "${beavent.vendors.worker-interval-ms:60000}")
    void run() {
        Instant now = Instant.now();
        try {
            int released = sweeps.expireHolds(now);
            int completed = sweeps.completeEnded(now);
            int closed = sweeps.expireStale(now);
            if (released + completed + closed > 0) {
                log.info(
                        "Vendors: released {} holds, completed {} bookings, closed {} quotes and requests",
                        released,
                        completed,
                        closed);
            }
        } catch (RuntimeException e) {
            log.warn("Vendor worker failed; it runs again shortly", e);
        }
    }
}
