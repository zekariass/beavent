package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.MarketingAutomations;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Runs the automations of the businesses that turned them on, every quarter of an hour by default. */
@Component
class AutomationWorker {

    private static final Logger log = LoggerFactory.getLogger(AutomationWorker.class);
    private final MarketingAutomations automations;

    AutomationWorker(MarketingAutomations automations) {
        this.automations = automations;
    }

    @Scheduled(
            initialDelayString = "${beavent.marketing.automation-interval-ms:900000}",
            fixedDelayString = "${beavent.marketing.automation-interval-ms:900000}")
    void run() {
        try {
            automations.sweep(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Automation sweep failed; it runs again shortly", e);
        }
    }
}
