package com.beavent.backend.privacy.internal;

import com.beavent.backend.privacy.PrivacySweeps;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Builds downloads, deletes expired ones and carries out deletions that are due (every minute by default). */
@Component
class PrivacyWorker {

    private static final Logger log = LoggerFactory.getLogger(PrivacyWorker.class);

    private final PrivacySweeps sweeps;

    PrivacyWorker(PrivacySweeps sweeps) {
        this.sweeps = sweeps;
    }

    @Scheduled(
            fixedDelayString = "${beavent.privacy.worker-interval-ms:60000}",
            initialDelayString = "${beavent.privacy.worker-interval-ms:60000}")
    void run() {
        Instant now = Instant.now();
        try {
            int built = sweeps.buildExports(now);
            int expired = sweeps.expireExports(now);
            int erased = sweeps.runErasures(now);
            if (built + expired + erased > 0) {
                log.info("Privacy: {} downloads ready, {} expired, {} accounts erased", built, expired, erased);
            }
        } catch (RuntimeException e) {
            log.warn("Privacy worker failed; it runs again shortly", e);
        }
    }
}
