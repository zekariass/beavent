package com.beavent.backend.payments.internal;

import static com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS;
import static com.beavent.db.payments.Tables.WEBHOOK_EVENTS;

import com.beavent.backend.payments.internal.provider.NormalizedEvent;
import com.beavent.backend.payments.internal.provider.PaymentProviderAdapter;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Provider notifications land here first (docs/04 §7): the raw body is checked, stored in
 * {@code payments.webhook_events} and deduplicated before anything acts on it. Signed providers (Chapa) with a wrong
 * signature are refused; unsigned ones (ArifPay) are stored as hints that the processing step confirms by a lookup.
 *
 * <p>What the endpoint will not store (load-test finding F4): an unsigned notification that names no payment attempt of
 * ours (it cannot be a notification for us, and it would only cost a lookup), a second hint for an attempt that already
 * has one waiting (the lookup that deals with the first sees whatever the second would have said), anything above the
 * rate limits, and anything while too many are waiting. All of them leave the payment to the polling path, which does
 * not depend on notifications.
 */
@Component
public class WebhookInbox {

    private static final Logger log = LoggerFactory.getLogger(WebhookInbox.class);

    public enum Outcome {
        STORED,
        DUPLICATE,
        REJECTED,
        UNKNOWN_PROVIDER,
        NOT_JSON,
        /** An unsigned notification that names no payment attempt of ours: acknowledged, not stored. */
        UNKNOWN_PAYMENT,
        /** Over the per-address or the global request limit. */
        RATE_LIMITED,
        /** Too many notifications are waiting to be dealt with. */
        BACKLOG_FULL
    }

    /** Headers kept with the event; signature values are replaced by "present". */
    private static final Set<String> KEPT = Set.of("content-type", "user-agent", "x-forwarded-for");

    private static final Set<String> SIGNATURES = Set.of("x-chapa-signature", "chapa-signature");

    private final DSLContext system;
    private final ActiveProvider providers;
    private final ProviderAccounts accounts;
    private final JsonMapper json;
    private final PaymentMetrics metrics;
    private final RateLimiter limiter;
    private final PaymentWorker worker;
    private final PaymentsProperties.Hooks limits;
    private volatile long waitingCheckedAt;
    private volatile boolean waitingTooMany;

    WebhookInbox(
            @SystemDb DSLContext system,
            ActiveProvider providers,
            ProviderAccounts accounts,
            JsonMapper json,
            PaymentMetrics metrics,
            RateLimiter limiter,
            PaymentWorker worker,
            PaymentsProperties properties) {
        this.system = system;
        this.providers = providers;
        this.accounts = accounts;
        this.json = json;
        this.metrics = metrics;
        this.limiter = limiter;
        this.worker = worker;
        this.limits = properties.hooks();
    }

    /**
     * @param clientAddress the address the request came from, for the per-address limit ({@code null} skips it)
     */
    public Outcome receive(String providerCode, byte[] rawBody, Map<String, String> headers, String clientAddress) {
        Outcome outcome = limited(clientAddress) ? Outcome.RATE_LIMITED : store(providerCode, rawBody, headers);
        metrics.webhookReceived(providerCode, outcome != Outcome.UNKNOWN_PROVIDER, outcome);
        if (outcome == Outcome.STORED) worker.wake();
        return outcome;
    }

    /** Counts the request against the address and the whole endpoint; a limiter that cannot be reached lets it through. */
    private boolean limited(String clientAddress) {
        try {
            limiter.hit("hooks:all", limits.globalPerMinute(), Duration.ofMinutes(1));
            if (clientAddress != null) {
                limiter.hit("hooks:ip:" + clientAddress, limits.perAddressPerMinute(), Duration.ofMinutes(1));
            }
            return false;
        } catch (ApiException e) {
            return true;
        } catch (RuntimeException e) {
            log.warn("The notification rate limiter is not available; the request is let through: {}", e.getMessage());
            return false;
        }
    }

    /** Whether the notifications waiting for the worker are at the limit (checked at most twice a second). */
    private boolean tooManyWaiting() {
        long now = System.nanoTime();
        if (now - waitingCheckedAt > 500_000_000L || waitingCheckedAt == 0) {
            Integer waiting = system.selectCount()
                    .from(system.selectOne()
                            .from(WEBHOOK_EVENTS)
                            .where(WEBHOOK_EVENTS.STATUS.in("RECEIVED", "FAILED"))
                            .limit(limits.maxWaiting())
                            .asTable("waiting"))
                    .fetchOne(0, Integer.class);
            waitingTooMany = waiting != null && waiting >= limits.maxWaiting();
            waitingCheckedAt = now;
        }
        return waitingTooMany;
    }

    private Outcome store(String providerCode, byte[] rawBody, Map<String, String> headers) {
        PaymentProviderAdapter adapter = providers.byCode(providerCode).orElse(null);
        if (adapter == null) return Outcome.UNKNOWN_PROVIDER;
        JsonNode payload;
        try {
            payload = json.readTree(new String(rawBody, StandardCharsets.UTF_8));
        } catch (RuntimeException e) {
            return Outcome.NOT_JSON;
        }
        if (!payload.isObject()) return Outcome.NOT_JSON;
        boolean signed = adapter.verifySignature(rawBody, headers);
        if (adapter.notificationsAreAuthoritative() && !signed) return Outcome.REJECTED;
        List<NormalizedEvent> events;
        try {
            events = adapter.parseNotification(rawBody);
        } catch (RuntimeException e) {
            events = List.of();
        }
        UUID attempt = events.stream()
                .filter(e -> e.kind().equals("COLLECTION"))
                .map(this::attemptOf)
                .filter(Objects::nonNull)
                .findFirst()
                .orElse(null);
        if (!adapter.notificationsAreAuthoritative()) {
            // An unsigned notification is a hint about one of our payments. One that names none (or names a payment
            // we never made) is not for us and is not stored; polling covers every payment we do have.
            if (attempt == null) return Outcome.UNKNOWN_PAYMENT;
            // The lookup that deals with a waiting hint sees whatever a later one says, so one waiting hint per payment
            // is enough; a hint that arrives while the first is being looked up is stored (its lease has begun).
            if (hintWaiting(attempt)) return Outcome.DUPLICATE;
        }
        if (tooManyWaiting()) return Outcome.BACKLOG_FULL;
        UUID account = accounts.platformAccount(providerCode).orElse(null);
        int inserted = system.insertInto(WEBHOOK_EVENTS)
                .set(WEBHOOK_EVENTS.PROVIDER_CODE, providerCode)
                .set(WEBHOOK_EVENTS.ATTEMPT_ID, attempt)
                .set(WEBHOOK_EVENTS.PROVIDER_ACCOUNT_ID, account)
                .set(WEBHOOK_EVENTS.DEDUPE_KEY, sha256(rawBody))
                .set(
                        WEBHOOK_EVENTS.EVENT_TYPE,
                        events.isEmpty() ? null : events.getFirst().eventType())
                .set(WEBHOOK_EVENTS.SIGNATURE_VALID, signed)
                .set(WEBHOOK_EVENTS.PAYLOAD, JSONB.valueOf(json.writeValueAsString(payload)))
                .set(WEBHOOK_EVENTS.HEADERS, JSONB.valueOf(json.writeValueAsString(redact(headers))))
                .set(WEBHOOK_EVENTS.STATUS, events.isEmpty() ? "IGNORED" : "RECEIVED")
                .onConflictDoNothing()
                .execute();
        return inserted == 1 ? Outcome.STORED : Outcome.DUPLICATE;
    }

    /** The payment attempt a notification names: our reference is the attempt's id; the provider's id is stored on it. */
    private UUID attemptOf(NormalizedEvent event) {
        if (event.reference() != null) {
            try {
                UUID id = UUID.fromString(event.reference());
                if (system.fetchExists(PAYMENT_ATTEMPTS, PAYMENT_ATTEMPTS.ID.eq(id))) return id;
            } catch (IllegalArgumentException ignored) {
                // not ours
            }
        }
        if (event.providerReference() != null) {
            return system.select(PAYMENT_ATTEMPTS.ID)
                    .from(PAYMENT_ATTEMPTS)
                    .where(PAYMENT_ATTEMPTS.PROVIDER_REFERENCE.eq(event.providerReference()))
                    .limit(1)
                    .fetchOne(PAYMENT_ATTEMPTS.ID);
        }
        return null;
    }

    /** A hint for the attempt is stored and no worker has claimed it yet. */
    private boolean hintWaiting(UUID attempt) {
        return system.fetchExists(
                WEBHOOK_EVENTS,
                WEBHOOK_EVENTS
                        .ATTEMPT_ID
                        .eq(attempt)
                        .and(WEBHOOK_EVENTS.STATUS.in("RECEIVED", "FAILED"))
                        .and(WEBHOOK_EVENTS
                                .LOCKED_UNTIL
                                .isNull()
                                .or(WEBHOOK_EVENTS.LOCKED_UNTIL.le(Instant.now().atOffset(ZoneOffset.UTC)))));
    }

    /** Providers without event ids: the body's hash identifies a delivery, so an exact replay is stored once. */
    static String sha256(byte[] body) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Map<String, String> redact(Map<String, String> headers) {
        Map<String, String> kept = new LinkedHashMap<>();
        headers.forEach((name, value) -> {
            String key = name.toLowerCase(Locale.ROOT);
            if (KEPT.contains(key)) kept.put(key, value);
            else if (SIGNATURES.contains(key)) kept.put(key, "present");
        });
        return kept;
    }
}
