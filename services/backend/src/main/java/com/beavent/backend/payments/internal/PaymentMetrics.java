package com.beavent.backend.payments.internal;

import com.beavent.backend.payments.internal.provider.PaymentProviderAdapter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * What the payment code reports as it happens (the rest of the payment numbers are read from the database by
 * {@link PaymentGauges} and {@link FinanceGauges}). Tags are provider codes, operation names and statuses only.
 */
@Component
class PaymentMetrics {

    /** Calls that leave our network; local work such as checking a signature is not timed. */
    private static final Set<String> REMOTE_CALLS = Set.of(
            "createCollection",
            "queryCollection",
            "findCollection",
            "cancelCollection",
            "createSubAccount",
            "refund",
            "queryRefund");

    private static final Duration[] CALL_BUCKETS = {
        Duration.ofMillis(500),
        Duration.ofSeconds(1),
        Duration.ofMillis(2500),
        Duration.ofSeconds(5),
        Duration.ofSeconds(10)
    };
    private static final Duration[] LAG_BUCKETS = {
        Duration.ofSeconds(1),
        Duration.ofSeconds(5),
        Duration.ofSeconds(30),
        Duration.ofMinutes(2),
        Duration.ofMinutes(10),
        Duration.ofHours(1)
    };

    /** The codes in {@code payments.providers} that take payments. */
    private static final List<String> KNOWN_PROVIDERS = List.of("ARIFPAY", "CHAPA");

    private final MeterRegistry registry;

    PaymentMetrics(MeterRegistry registry) {
        this.registry = registry;
        preRegister();
    }

    /**
     * The meters of the providers we support exist from startup at zero, so a rate over a counter sees its first
     * increment and a dashboard shows an empty panel instead of a missing one.
     */
    private void preRegister() {
        for (String provider : KNOWN_PROVIDERS) {
            for (WebhookInbox.Outcome outcome : WebhookInbox.Outcome.values()) {
                if (outcome != WebhookInbox.Outcome.UNKNOWN_PROVIDER) received(provider, outcome);
            }
            for (boolean dead : new boolean[] {false, true}) {
                failures(provider, dead);
            }
            for (String status : new String[] {"PROCESSED", "IGNORED"}) {
                lagTimer(provider, status);
            }
            for (String operation : REMOTE_CALLS) {
                for (String outcome : new String[] {"ok", "error"}) {
                    callTimer(provider, operation, outcome);
                }
            }
        }
        received("unknown", WebhookInbox.Outcome.UNKNOWN_PROVIDER);
    }

    /**
     * A notification arrived from a provider.
     *
     * @param provider a provider code we know; anything else (it comes from the URL) is counted as {@code unknown}
     */
    void webhookReceived(String provider, boolean known, WebhookInbox.Outcome outcome) {
        received(known ? provider : "unknown", outcome).increment();
    }

    private io.micrometer.core.instrument.Counter received(String provider, WebhookInbox.Outcome outcome) {
        return registry.counter("beavent.webhook.received", "provider", provider, "outcome", outcome.name());
    }

    /** A stored notification was dealt with; the lag is from "received" to now. */
    void webhookProcessed(String provider, String status, Instant receivedAt, Instant now) {
        lagTimer(provider, status).record(Duration.between(receivedAt, now).abs());
    }

    private Timer lagTimer(String provider, String status) {
        return Timer.builder("beavent.webhook.processing.lag")
                .description("Time from receiving a provider notification to dealing with it")
                .tag("provider", provider)
                .tag("status", status)
                .serviceLevelObjectives(LAG_BUCKETS)
                .register(registry);
    }

    private Timer callTimer(String provider, String operation, String outcome) {
        return Timer.builder("beavent.payment.provider.call")
                .description("Calls to the payment provider's API")
                .tag("provider", provider)
                .tag("operation", operation)
                .tag("outcome", outcome)
                .serviceLevelObjectives(CALL_BUCKETS)
                .register(registry);
    }

    /** Processing a stored notification threw; {@code dead} means it was given up on. */
    void webhookFailed(String provider, boolean dead) {
        failures(provider, dead).increment();
    }

    private io.micrometer.core.instrument.Counter failures(String provider, boolean dead) {
        return registry.counter("beavent.webhook.failures", "provider", provider, "result", dead ? "dead" : "retry");
    }

    /** Every call to a provider's API is timed and counted as it is made; see {@link #instrument}. */
    PaymentProviderAdapter instrument(PaymentProviderAdapter adapter) {
        String provider = adapter.providerCode();
        InvocationHandler handler = (proxy, method, args) -> {
            if (!REMOTE_CALLS.contains(method.getName())) {
                return invoke(adapter, method, args);
            }
            long started = System.nanoTime();
            String outcome = "ok";
            try {
                return method.invoke(adapter, args);
            } catch (InvocationTargetException e) {
                // A method the provider does not have is a programming matter, not a provider failure.
                outcome = e.getCause() instanceof UnsupportedOperationException ? null : "error";
                throw e.getCause();
            } finally {
                if (outcome != null) {
                    callTimer(provider, method.getName(), outcome)
                            .record(Duration.ofNanos(System.nanoTime() - started));
                }
            }
        };
        return (PaymentProviderAdapter) Proxy.newProxyInstance(
                PaymentProviderAdapter.class.getClassLoader(), new Class<?>[] {PaymentProviderAdapter.class}, handler);
    }

    private static Object invoke(PaymentProviderAdapter adapter, java.lang.reflect.Method method, Object[] args)
            throws Throwable {
        try {
            return method.invoke(adapter, args);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
    }
}
