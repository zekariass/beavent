package com.beavent.backend.events.internal;

import com.beavent.backend.events.Events;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Publishes events whose chosen publishing time has come. */
@Component
class EventPublisher {

    private static final Logger log = LoggerFactory.getLogger(EventPublisher.class);
    private final Events events;

    EventPublisher(Events events) {
        this.events = events;
    }

    @Scheduled(fixedDelayString = "${beavent.events.publish-interval-ms:30000}")
    void run() {
        try {
            events.publishDue(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Publishing due events failed; it runs again shortly", e);
        }
    }
}
