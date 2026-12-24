package com.beavent.backend.platform.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.platform.PushGateway;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The Expo adapter against a fake of the push service: fields, batches, retries, tickets and receipts. */
class ExpoPushGatewayTest {

    final JsonMapper json = JsonMapper.builder().build();
    FakeHttpService expo;

    @BeforeEach
    void start() {
        expo = new FakeHttpService();
    }

    @AfterEach
    void stop() {
        expo.close();
    }

    ExpoPushGateway gateway(String accessToken, int attempts) {
        return new ExpoPushGateway(
                json,
                expo.url("/--/api/v2/push/send"),
                expo.url("/--/api/v2/push/getReceipts"),
                accessToken,
                attempts,
                Duration.ofMillis(5));
    }

    static String token() {
        return "ExponentPushToken[" + java.util.UUID.randomUUID() + "]";
    }

    /** Answers a send with one ok ticket per message. */
    void okTickets() {
        expo.handler = r -> {
            JsonNode messages = parse(r.body());
            StringBuilder out = new StringBuilder("{\"data\":[");
            for (int i = 0; i < messages.size(); i++) {
                out.append(i == 0 ? "" : ",")
                        .append("{\"status\":\"ok\",\"id\":\"ticket-")
                        .append(messages.get(i).path("to").asString().hashCode())
                        .append("\"}");
            }
            return FakeHttpService.Answer.of(200, out.append("]}").toString());
        };
    }

    JsonNode parse(String body) {
        return json.readTree(body);
    }

    PushGateway.Message full() {
        return new PushGateway.Message(
                "Booking confirmed",
                "Haircut at Selam, Sat 10:00",
                Map.of("route", "/appointment/1"),
                PushGateway.Priority.HIGH,
                3600,
                3,
                "bookings",
                "time-sensitive",
                true);
    }

    @Test
    void sendsEveryFieldTheMessageCarries() {
        okTickets();
        String t = token();
        var result = gateway("", 1).send(List.of(t), full());

        assertThat(result.get(t).outcome()).isEqualTo(PushGateway.Outcome.SENT);
        assertThat(result.get(t).ticketId()).startsWith("ticket-");
        var request = expo.requests.get(0);
        assertThat(request.method()).isEqualTo("POST");
        assertThat(request.headers()).doesNotContainKey("Authorization");
        JsonNode m = parse(request.body()).get(0);
        assertThat(m.path("to").asString()).isEqualTo(t);
        assertThat(m.path("title").asString()).isEqualTo("Booking confirmed");
        assertThat(m.path("body").asString()).isEqualTo("Haircut at Selam, Sat 10:00");
        assertThat(m.path("data").path("route").asString()).isEqualTo("/appointment/1");
        assertThat(m.path("priority").asString()).isEqualTo("high");
        assertThat(m.path("ttl").asInt()).isEqualTo(3600);
        assertThat(m.path("badge").asInt()).isEqualTo(3);
        assertThat(m.path("channelId").asString()).isEqualTo("bookings");
        assertThat(m.path("interruptionLevel").asString()).isEqualTo("time-sensitive");
        assertThat(m.path("sound").asString()).isEqualTo("default");
    }

    @Test
    void aPlainMessageHasNoOptionalFields() {
        okTickets();
        gateway("", 1).send(List.of(token()), new PushGateway.Message("a", "b", Map.of()));
        JsonNode m = parse(expo.requests.get(0).body()).get(0);
        assertThat(m.has("ttl")).isFalse();
        assertThat(m.has("badge")).isFalse();
        assertThat(m.has("interruptionLevel")).isFalse();
        assertThat(m.path("priority").asString()).isEqualTo("normal");
    }

    @Test
    void theAccessTokenIsSentWhenSet() {
        okTickets();
        gateway("secret-expo-token", 1).send(List.of(token()), full());
        assertThat(expo.requests.get(0).headers().get("Authorization")).isEqualTo("Bearer secret-expo-token");
    }

    @Test
    void batchesOfAHundredAndInvalidTokensAreGoneWithoutBeingSent() {
        okTickets();
        List<String> tokens = new ArrayList<>();
        for (int i = 0; i < 250; i++) tokens.add(token());
        tokens.add("not-a-token");
        var result = gateway("", 1).send(tokens, full());
        assertThat(expo.requests).hasSize(3);
        assertThat(parse(expo.requests.get(0).body()).size()).isEqualTo(100);
        assertThat(result).hasSize(251);
        assertThat(result.get("not-a-token").outcome()).isEqualTo(PushGateway.Outcome.DEVICE_GONE);
    }

    @Test
    void aLargeRequestIsGzipped() {
        okTickets();
        String longBody = "x".repeat(3000);
        gateway("", 1).send(List.of(token()), new PushGateway.Message("t", longBody, Map.of()));
        assertThat(expo.requests.get(0).headers().get("Content-Encoding")).isEqualTo("gzip");
        // The fake unzips it before recording, so the body is the JSON.
        assertThat(parse(expo.requests.get(0).body()).get(0).path("body").asString())
                .hasSize(3000);
    }

    @Test
    void ticketErrorsAreMappedToGoneOrRefused() {
        expo.handler = r -> FakeHttpService.Answer.of(
                200,
                "{\"data\":[{\"status\":\"error\",\"message\":\"x\",\"details\":{\"error\":\"DeviceNotRegistered\"}},"
                        + "{\"status\":\"error\",\"details\":{\"error\":\"MessageTooBig\"}},"
                        + "{\"status\":\"error\",\"details\":{\"error\":\"MessageRateExceeded\"}},"
                        + "{\"status\":\"error\",\"details\":{\"error\":\"InvalidCredentials\"}}]}");
        String a = token(), b = token(), c = token(), d = token();
        var result = gateway("", 1).send(List.of(a, b, c, d), full());
        assertThat(result.get(a).outcome()).isEqualTo(PushGateway.Outcome.DEVICE_GONE);
        assertThat(result.get(b)).isEqualTo(PushGateway.Result.refused("MessageTooBig"));
        assertThat(result.get(c)).isEqualTo(PushGateway.Result.refused("MessageRateExceeded"));
        assertThat(result.get(d)).isEqualTo(PushGateway.Result.refused("InvalidCredentials"));
    }

    @Test
    void tooManyRequestsAndServerErrorsAreTriedAgainWithBackOffThenSucceed() {
        AtomicInteger n = new AtomicInteger();
        expo.handler = r -> {
            int call = n.incrementAndGet();
            if (call == 1) return FakeHttpService.Answer.of(429, "{\"errors\":[{\"code\":\"TOO_MANY_REQUESTS\"}]}");
            if (call == 2) return FakeHttpService.Answer.of(503, "");
            return FakeHttpService.Answer.of(200, "{\"data\":[{\"status\":\"ok\",\"id\":\"t1\"}]}");
        };
        String t = token();
        var result = gateway("", 4).send(List.of(t), full());
        assertThat(expo.calls.get()).isEqualTo(3);
        assertThat(result.get(t).ticketId()).isEqualTo("t1");
    }

    @Test
    void givesUpAfterTheLastAttemptSoTheCallerCanTryLater() {
        expo.handler = r -> FakeHttpService.Answer.of(500, "");
        assertThatThrownBy(() -> gateway("", 3).send(List.of(token()), full()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("500");
        assertThat(expo.calls.get()).isEqualTo(3);
    }

    @Test
    void aRefusedRequestIsNotRepeated() {
        expo.handler = r -> FakeHttpService.Answer.of(401, "{\"errors\":[{\"code\":\"UNAUTHORIZED\"}]}");
        assertThatThrownBy(() -> gateway("wrong", 4).send(List.of(token()), full()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("401")
                .hasMessageNotContaining("wrong");
        assertThat(expo.calls.get()).isEqualTo(1);
    }

    @Test
    void retryAfterWinsOverTheBackOff() {
        var g = gateway("", 2);
        assertThat(g.backoff(1, "7")).isEqualTo(Duration.ofSeconds(7));
        assertThat(g.backoff(1, "9999")).isEqualTo(Duration.ofSeconds(30));
        assertThat(g.backoff(1, null)).isBetween(Duration.ofMillis(5), Duration.ofMillis(7));
        assertThat(g.backoff(3, null)).isBetween(Duration.ofMillis(20), Duration.ofMillis(26));
    }

    @Test
    void tokensOfTwoExpoProjectsAreSentOneByOneWhenExpoSaysTheyCannotShareARequest() {
        expo.handler = r -> {
            JsonNode messages = parse(r.body());
            if (messages.size() > 1) {
                return FakeHttpService.Answer.of(409, "{\"errors\":[{\"code\":\"PUSH_TOO_MANY_EXPERIENCE_IDS\"}]}");
            }
            return FakeHttpService.Answer.of(200, "{\"data\":[{\"status\":\"ok\",\"id\":\"one\"}]}");
        };
        String a = token(), b = token();
        var result = gateway("", 1).send(List.of(a, b), full());
        assertThat(result.get(a).outcome()).isEqualTo(PushGateway.Outcome.SENT);
        assertThat(result.get(b).outcome()).isEqualTo(PushGateway.Outcome.SENT);
        assertThat(expo.calls.get()).isEqualTo(3);
    }

    @Test
    void receiptsAreFetchedByIdAndErrorsCarryTheirCode() {
        expo.handler = r -> FakeHttpService.Answer.of(
                200,
                "{\"data\":{\"t-ok\":{\"status\":\"ok\"},\"t-gone\":{\"status\":\"error\",\"message\":\"x\","
                        + "\"details\":{\"error\":\"DeviceNotRegistered\"}},"
                        + "\"t-cred\":{\"status\":\"error\",\"details\":{\"error\":\"InvalidCredentials\"}}}}");
        var result = gateway("tok", 1).receipts(List.of("t-ok", "t-gone", "t-cred", "t-missing"));
        assertThat(expo.requests.get(0).path()).isEqualTo("/--/api/v2/push/getReceipts");
        assertThat(expo.requests.get(0).headers().get("Authorization")).isEqualTo("Bearer tok");
        assertThat(parse(expo.requests.get(0).body()).path("ids")).hasSize(4);
        assertThat(result.get("t-ok").ok()).isTrue();
        assertThat(result.get("t-gone")).isEqualTo(new PushGateway.Receipt(false, "DeviceNotRegistered"));
        assertThat(result.get("t-cred")).isEqualTo(new PushGateway.Receipt(false, "InvalidCredentials"));
        assertThat(result).doesNotContainKey("t-missing");
    }

    @Test
    void receiptsOverAThousandAreFetchedInChunks() {
        expo.handler = r -> FakeHttpService.Answer.of(200, "{\"data\":{}}");
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 2300; i++) ids.add("t" + i);
        gateway("", 1).receipts(ids);
        assertThat(expo.requests).hasSize(3);
    }
}
