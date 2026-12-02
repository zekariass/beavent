package com.beavent.backend.payments.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.payments.internal.provider.FailureCode;
import com.beavent.backend.payments.internal.provider.PaymentProviderAdapter;
import com.beavent.backend.payments.internal.provider.ProviderException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.lang.reflect.Proxy;
import java.time.Instant;
import org.junit.jupiter.api.Test;

/** The numbers the payment code reports as it works: provider calls, notifications received and dealt with. */
class PaymentMetricsTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final PaymentMetrics metrics = new PaymentMetrics(registry);

    /** An adapter that answers or fails as told; every method not listed here is not called. */
    private static PaymentProviderAdapter adapter(String code, boolean failing) {
        return (PaymentProviderAdapter) Proxy.newProxyInstance(
                PaymentProviderAdapter.class.getClassLoader(),
                new Class<?>[] {PaymentProviderAdapter.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "providerCode" -> code;
                    case "queryCollection" -> {
                        if (failing) throw new ProviderException(FailureCode.PROVIDER_UNAVAILABLE, "down", true);
                        yield null;
                    }
                    case "createSubAccount" -> throw new UnsupportedOperationException(code + " has no subaccounts");
                    case "verifySignature" -> true;
                    default -> throw new IllegalStateException("not expected: " + method.getName());
                });
    }

    @Test
    void aSuccessfulProviderCallIsTimedAsOk() {
        PaymentProviderAdapter wrapped = metrics.instrument(adapter("ARIFPAY", false));

        wrapped.queryCollection("ref");

        assertThat(registry.get("beavent.payment.provider.call")
                        .tags("provider", "ARIFPAY", "operation", "queryCollection", "outcome", "ok")
                        .timer()
                        .count())
                .isEqualTo(1);
    }

    @Test
    void aFailingProviderCallIsTimedAsAnErrorAndTheSameExceptionReachesTheCaller() {
        PaymentProviderAdapter wrapped = metrics.instrument(adapter("CHAPA", true));

        assertThatThrownBy(() -> wrapped.queryCollection("ref"))
                .isInstanceOf(ProviderException.class)
                .hasMessage("down");

        assertThat(registry.get("beavent.payment.provider.call")
                        .tags("provider", "CHAPA", "operation", "queryCollection", "outcome", "error")
                        .timer()
                        .count())
                .isEqualTo(1);
    }

    @Test
    void localWorkAndMissingFeaturesAreNotCountedAsProviderCalls() {
        PaymentProviderAdapter wrapped = metrics.instrument(adapter("ARIFPAY", false));

        assertThat(wrapped.verifySignature(new byte[0], java.util.Map.of())).isTrue();
        assertThatThrownBy(() -> wrapped.createSubAccount("a", "b", "c", "d"))
                .isInstanceOf(UnsupportedOperationException.class);

        assertThat(registry.find("beavent.payment.provider.call").timers().stream()
                        .mapToLong(timer -> timer.count())
                        .sum())
                .isZero();
    }

    @Test
    void anUnknownProviderNameFromTheUrlIsOneTagValueNotAnUnboundedOne() {
        metrics.webhookReceived("whatever-an-attacker-sends", false, WebhookInbox.Outcome.UNKNOWN_PROVIDER);
        metrics.webhookReceived("another-one", false, WebhookInbox.Outcome.UNKNOWN_PROVIDER);
        metrics.webhookReceived("ARIFPAY", true, WebhookInbox.Outcome.STORED);

        assertThat(registry.get("beavent.webhook.received")
                        .tags("provider", "unknown", "outcome", "UNKNOWN_PROVIDER")
                        .counter()
                        .count())
                .isEqualTo(2);
        assertThat(registry.get("beavent.webhook.received")
                        .tags("provider", "ARIFPAY", "outcome", "STORED")
                        .counter()
                        .count())
                .isEqualTo(1);
        // Whatever name arrives in the URL, "unknown" is the only extra tag value there can ever be.
        assertThat(registry.find("beavent.webhook.received").counters().stream()
                        .map(counter -> counter.getId().getTag("provider"))
                        .distinct())
                .containsExactlyInAnyOrder("ARIFPAY", "CHAPA", "unknown");
    }

    @Test
    void theLagOfADealtWithNotificationIsRecordedInSeconds() {
        Instant received = Instant.parse("2026-12-02T10:00:00Z");

        metrics.webhookProcessed("ARIFPAY", "PROCESSED", received, received.plusSeconds(42));

        var timer = registry.get("beavent.webhook.processing.lag")
                .tags("provider", "ARIFPAY", "status", "PROCESSED")
                .timer();
        assertThat(timer.count()).isEqualTo(1);
        assertThat(timer.totalTime(java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(42.0);
    }

    @Test
    void aGivenUpNotificationIsCountedSeparatelyFromARetry() {
        metrics.webhookFailed("ARIFPAY", false);
        metrics.webhookFailed("ARIFPAY", true);

        assertThat(registry.get("beavent.webhook.failures")
                        .tags("provider", "ARIFPAY", "result", "dead")
                        .counter()
                        .count())
                .isEqualTo(1);
    }
}
