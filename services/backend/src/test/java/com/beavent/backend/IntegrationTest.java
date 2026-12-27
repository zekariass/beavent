package com.beavent.backend;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/**
 * Full application against real PostGIS, RabbitMQ and Redis containers (shared across test classes), with the
 * local profile so Flyway also creates the role logins (db/local).
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@SpringBootTest(
        properties = {
            // All test requests come from 127.0.0.1; per-phone limits stay as configured.
            "beavent.auth.otp.per-ip-per-hour=100000",
            "beavent.booking.holds-per-ip-per-hour=100000",
            // Production gives Redis 500 ms so that an outage does not hold requests (SEC-11). The test machine runs
            // the
            // containers, several application contexts and the build at once, and a healthy Redis can then answer later
            // than that. What an unreachable Redis does is tested on its own (RedisUnavailableTest,
            // SessionRevocationsTest).
            "spring.data.redis.timeout=10s",
            "spring.data.redis.connect-timeout=10s",
            // Every test class shares one application context (and one set of containers) where it can: the two
            // settings
            // below only matter to the email webhook and push receipt tests, and would each cost a context of their
            // own.
            "beavent.email.zeptomail.webhook-secret=" + IntegrationTest.ZEPTOMAIL_WEBHOOK_SECRET,
            // Push receipts are checked right away instead of 15 minutes after the push.
            "beavent.push.receipt-delay=0s",
            "beavent.push.receipts-interval-ms=500",
            // Messages and booking time-outs run often enough for tests to wait on them.
            "beavent.comms.dispatch-interval-ms=300",
            // Marketing is held 20:00 to 08:00 in real life; tests must not depend on the time of day, and start
            // campaigns
            // themselves.
            "beavent.marketing.quiet-from=03:00",
            "beavent.marketing.quiet-to=03:01",
            "beavent.marketing.worker-interval-ms=3600000",
            "beavent.marketing.automation-interval-ms=3600000",
            "beavent.scheduling.sweep-interval-ms=500",
            // Payments are looked up soon after a notification, and open ones polled often enough for tests to wait on
            // them.
            "beavent.payments.worker-interval-ms=300",
            // The local profile switches the seller gate off for development; tests run with it on, as in production.
            "beavent.payments.require-seller-readiness=true",
            // Search tests refresh the listings themselves; a background sweep would only add load.
            "beavent.discovery.sweep-interval-ms=3600000",
            "beavent.payouts.worker-interval-ms=3600000",
            "beavent.retention.worker-interval-ms=3600000",
            // Vendor tests run the sweeps themselves, with the time they need.
            "beavent.vendors.worker-interval-ms=3600000",
            // Privacy tests run the sweeps themselves.
            "beavent.privacy.worker-interval-ms=3600000"
        })
@Import(TestcontainersConfiguration.class)
@ActiveProfiles("local")
public @interface IntegrationTest {

    String ZEPTOMAIL_WEBHOOK_SECRET = "test-authentication-key";
}
