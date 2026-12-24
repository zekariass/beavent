package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.PushGateway;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Sends pushes through the Expo push service ({@code beavent.push.provider=expo}), which delivers to Apple and Google
 * with the credentials kept in the Expo projects (no keys in this service). When a project turns on enhanced push
 * security, {@code EXPO_PUSH_ACCESS_TOKEN} is sent as a bearer token on every call.
 *
 * <p>Sends go out in batches of 100 (Expo's limit), gzipped when large. {@code 429}, {@code 5xx} and network errors are
 * tried again with exponential back-off (the {@code Retry-After} header wins when present) before the caller is told to
 * try later. A ticket error {@code DeviceNotRegistered} marks the device gone; {@code MessageTooBig},
 * {@code MessageRateExceeded} and {@code InvalidCredentials} are returned as refused with their code. Tokens of
 * different Expo projects (the consumer and business apps) cannot share a request: when Expo says so
 * ({@code PUSH_TOO_MANY_EXPERIENCE_IDS}) the batch is sent token by token. Receipts are fetched in chunks of 1000.
 */
@Component
@ConditionalOnProperty(name = "beavent.push.provider", havingValue = "expo")
public class ExpoPushGateway implements PushGateway {

    private static final Logger log = LoggerFactory.getLogger(ExpoPushGateway.class);
    private static final int BATCH = 100;
    private static final int RECEIPT_CHUNK = 1000;
    private static final int GZIP_ABOVE_BYTES = 1024;
    private static final Duration MAX_RETRY_AFTER = Duration.ofSeconds(30);

    private final HttpClient http =
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final JsonMapper json;
    private final URI sendUrl;
    private final URI receiptsUrl;
    private final String accessToken;
    private final int maxAttempts;
    private final Duration baseDelay;

    @Autowired
    ExpoPushGateway(
            JsonMapper json,
            @Value("${beavent.push.expo-url:https://exp.host/--/api/v2/push/send}") String url,
            @Value("${beavent.push.expo-receipts-url:https://exp.host/--/api/v2/push/getReceipts}") String receiptsUrl,
            @Value("${beavent.push.expo-access-token:}") String accessToken,
            @Value("${beavent.push.max-attempts:4}") int maxAttempts,
            @Value("${beavent.push.retry-base-delay:500ms}") Duration baseDelay) {
        this.json = json;
        this.sendUrl = URI.create(url);
        this.receiptsUrl = URI.create(receiptsUrl);
        this.accessToken = accessToken.strip();
        this.maxAttempts = Math.max(1, maxAttempts);
        this.baseDelay = baseDelay;
    }

    @Override
    public Map<String, Result> send(List<String> tokens, Message message) {
        Map<String, Result> result = new HashMap<>();
        List<String> valid = new ArrayList<>();
        for (String token : tokens) {
            if (token.startsWith("ExponentPushToken[") || token.startsWith("ExpoPushToken[")) {
                valid.add(token);
            } else {
                result.put(token, Result.gone());
            }
        }
        for (int from = 0; from < valid.size(); from += BATCH) {
            sendBatch(valid.subList(from, Math.min(from + BATCH, valid.size())), message, result);
        }
        return result;
    }

    private void sendBatch(List<String> batch, Message message, Map<String, Result> result) {
        List<Map<String, Object>> body = new ArrayList<>();
        for (String token : batch) {
            body.add(payload(token, message));
        }
        JsonNode response;
        try {
            response = post(sendUrl, body);
        } catch (MixedProjects e) {
            if (batch.size() == 1)
                throw new IllegalStateException("Expo refused a single push token: " + e.getMessage());
            for (String token : batch) sendBatch(List.of(token), message, result);
            return;
        }
        JsonNode tickets = response.path("data");
        if (!tickets.isArray()) {
            throw new IllegalStateException("Expo push service sent no tickets");
        }
        for (int i = 0; i < batch.size(); i++) {
            result.put(batch.get(i), ticket(tickets.get(i)));
        }
    }

    private static Result ticket(JsonNode ticket) {
        if (ticket == null || ticket.isNull()) return Result.refused("NoTicket");
        if (!"error".equals(ticket.path("status").asString())) {
            String id = ticket.path("id").asString("");
            return Result.sent(id.isEmpty() ? null : id);
        }
        String error = ticket.path("details").path("error").asString("");
        if ("DeviceNotRegistered".equals(error)) return Result.gone();
        return Result.refused(error.isEmpty() ? "Unknown" : error);
    }

    static Map<String, Object> payload(String token, Message message) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("to", token);
        m.put("title", message.title());
        m.put("body", message.body());
        m.put("data", message.data());
        if (message.sound()) m.put("sound", "default");
        m.put("priority", message.priority() == Priority.HIGH ? "high" : "normal");
        if (message.ttlSeconds() != null) m.put("ttl", message.ttlSeconds());
        if (message.badge() != null) m.put("badge", message.badge());
        if (message.channelId() != null) m.put("channelId", message.channelId());
        if (message.interruptionLevel() != null) m.put("interruptionLevel", message.interruptionLevel());
        return m;
    }

    @Override
    public Map<String, Receipt> receipts(Collection<String> ticketIds) {
        Map<String, Receipt> result = new HashMap<>();
        List<String> ids = new ArrayList<>(ticketIds);
        for (int from = 0; from < ids.size(); from += RECEIPT_CHUNK) {
            List<String> chunk = ids.subList(from, Math.min(from + RECEIPT_CHUNK, ids.size()));
            JsonNode data = post(receiptsUrl, Map.of("ids", chunk)).path("data");
            for (String id : chunk) {
                JsonNode r = data.path(id);
                if (r.isMissingNode() || r.isNull()) continue;
                if ("ok".equals(r.path("status").asString())) {
                    result.put(id, new Receipt(true, null));
                } else {
                    String error = r.path("details").path("error").asString("");
                    result.put(id, new Receipt(false, error.isEmpty() ? "Unknown" : error));
                }
            }
        }
        return result;
    }

    /** Expo cannot take tokens of different projects in one request. */
    private static final class MixedProjects extends RuntimeException {
        MixedProjects(String message) {
            super(message);
        }
    }

    private JsonNode post(URI url, Object body) {
        byte[] raw = json.writeValueAsString(body).getBytes(StandardCharsets.UTF_8);
        boolean gzip = raw.length > GZIP_ABOVE_BYTES;
        byte[] payload = gzip ? gzip(raw) : raw;
        String last = "no attempt";
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            Duration wait = backoff(attempt, null);
            try {
                HttpRequest.Builder request = HttpRequest.newBuilder(url)
                        .timeout(Duration.ofSeconds(15))
                        .header("Content-Type", "application/json")
                        .header("Accept", "application/json")
                        .header("Accept-Encoding", "gzip")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(payload));
                if (gzip) request.header("Content-Encoding", "gzip");
                if (!accessToken.isEmpty()) request.header("Authorization", "Bearer " + accessToken);
                HttpResponse<byte[]> response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
                int status = response.statusCode();
                if (status / 100 == 2) {
                    return json.readTree(text(response));
                }
                if (status == 429 || status / 100 == 5) {
                    last = "Expo push service answered " + status;
                    wait = backoff(
                            attempt,
                            response.headers().firstValue("Retry-After").orElse(null));
                } else {
                    String code = firstErrorCode(text(response));
                    if ("PUSH_TOO_MANY_EXPERIENCE_IDS".equals(code)) throw new MixedProjects(code);
                    // Not worth repeating: a wrong access token, a malformed request.
                    throw new IllegalStateException(
                            "Expo push service refused the request: " + status + (code.isEmpty() ? "" : " " + code));
                }
            } catch (java.io.IOException e) {
                last = "Expo push service unreachable: " + e.getClass().getSimpleName();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while sending a push", e);
            }
            if (attempt < maxAttempts) {
                log.warn("{}; attempt {} of {}, trying again in {} ms", last, attempt, maxAttempts, wait.toMillis());
                sleep(wait);
            }
        }
        throw new IllegalStateException(last);
    }

    /** Exponential: base, 2x, 4x ... plus a little jitter; the provider's {@code Retry-After} (seconds) wins, capped. */
    Duration backoff(int attempt, String retryAfter) {
        if (retryAfter != null) {
            try {
                Duration asked = Duration.ofSeconds(Long.parseLong(retryAfter.strip()));
                return asked.compareTo(MAX_RETRY_AFTER) > 0 ? MAX_RETRY_AFTER : asked;
            } catch (NumberFormatException e) {
                // an HTTP date, or garbage: use the back-off
            }
        }
        long millis = baseDelay.toMillis() * (1L << Math.min(attempt - 1, 6));
        return Duration.ofMillis(millis + ThreadLocalRandom.current().nextLong(millis / 4 + 1));
    }

    private static void sleep(Duration wait) {
        try {
            Thread.sleep(wait.toMillis());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while waiting to send a push", e);
        }
    }

    private String firstErrorCode(String body) {
        try {
            return json.readTree(body).path("errors").path(0).path("code").asString("");
        } catch (RuntimeException e) {
            return "";
        }
    }

    private static String text(HttpResponse<byte[]> response) throws java.io.IOException {
        byte[] bytes = response.body();
        if ("gzip"
                .equalsIgnoreCase(
                        response.headers().firstValue("Content-Encoding").orElse(""))) {
            try (GZIPInputStream in = new GZIPInputStream(new ByteArrayInputStream(bytes))) {
                bytes = in.readAllBytes();
            }
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static byte[] gzip(byte[] raw) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
                gz.write(raw);
            }
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
