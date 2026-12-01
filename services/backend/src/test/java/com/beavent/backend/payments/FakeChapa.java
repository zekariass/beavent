package com.beavent.backend.payments;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Chapa inside the integration tests, in the shapes of Chapa's documentation (initialize with a flat split to a
 * subaccount, verify, refund and refund verify, subaccount): the real adapter talks to it over HTTP. Tests decide what
 * the payer did ({@link #pay}) and when a refund is done ({@link #finishRefunds}).
 */
public class FakeChapa implements AutoCloseable {

    public static final String KEY = "CHASECK_TEST-fake";

    public static final class Payment {
        public final String txRef;
        public final BigDecimal amount;
        public final String subAccount;
        public final BigDecimal splitValue; // what the platform keeps of it
        public volatile String status = "pending";

        Payment(String txRef, BigDecimal amount, String subAccount, BigDecimal splitValue) {
            this.txRef = txRef;
            this.amount = amount;
            this.subAccount = subAccount;
            this.splitValue = splitValue;
        }

        public long amountMinor() {
            return amount.movePointRight(2).longValueExact();
        }

        public long platformKeepsMinor() {
            return splitValue.movePointRight(2).longValueExact();
        }
    }

    public static final class Refund {
        public final String refId = "RF-" + UUID.randomUUID();
        public final String txRef;
        public final String reference;
        public final BigDecimal amount;
        public volatile String status = "processing";

        Refund(String txRef, String reference, BigDecimal amount) {
            this.txRef = txRef;
            this.reference = reference;
            this.amount = amount;
        }

        public long amountMinor() {
            return amount.movePointRight(2).longValueExact();
        }
    }

    private final JsonMapper json = JsonMapper.builder().build();
    private final HttpServer server;
    private final Map<String, Payment> payments = new ConcurrentHashMap<>();
    private final Map<String, Refund> refunds = new ConcurrentHashMap<>();
    public final List<String> subaccounts = new CopyOnWriteArrayList<>();
    public final List<String> calls = new CopyOnWriteArrayList<>();

    public FakeChapa() {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.createContext("/", this::handle);
        server.start();
    }

    public String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    public Payment payment(String txRef) {
        return payments.get(txRef);
    }

    public List<Refund> refunds() {
        return new ArrayList<>(refunds.values());
    }

    /** The payer approves on Chapa's page. */
    public void pay(String txRef) {
        Payment p = payments.get(txRef);
        if (p != null && p.status.equals("pending")) p.status = "success";
    }

    /** Chapa has paid out every refund it was working on. */
    public void finishRefunds() {
        refunds.values().forEach(r -> r.status = "refunded");
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        String path = exchange.getRequestURI().getPath();
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        calls.add(method + " " + path);
        if (!("Bearer " + KEY).equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
            send(exchange, 401, "{\"status\":\"failed\",\"message\":\"Invalid API Key\"}");
            return;
        }
        if (method.equals("POST") && path.equals("/v1/subaccount")) {
            String id = "ACCT_" + UUID.randomUUID().toString().substring(0, 8);
            subaccounts.add(id);
            send(
                    exchange,
                    200,
                    "{\"message\":\"Subaccount created successfully\",\"status\":\"success\",\"data\":"
                            + "{\"subaccount_id\":\"" + id + "\"}}");
            return;
        }
        if (method.equals("POST") && path.equals("/v1/transaction/initialize")) {
            JsonNode in = json.readTree(body);
            String txRef = in.path("tx_ref").asString();
            if (payments.containsKey(txRef)) {
                send(
                        exchange,
                        400,
                        "{\"message\":\"Transaction reference has been used before\",\"status\":\"failed\"}");
                return;
            }
            JsonNode split = in.path("subaccounts");
            payments.put(
                    txRef,
                    new Payment(
                            txRef,
                            new BigDecimal(in.path("amount").asString()),
                            split.path("id").asString(null),
                            split.isMissingNode()
                                    ? BigDecimal.ZERO
                                    : new BigDecimal(split.path("split_value").asString("0"))));
            send(
                    exchange,
                    200,
                    "{\"message\":\"Hosted Link\",\"status\":\"success\",\"data\":{\"checkout_url\":\"" + url()
                            + "/pay/" + txRef + "\"}}");
            return;
        }
        if (method.equals("GET") && path.startsWith("/v1/transaction/verify/")) {
            Payment p = payments.get(path.substring("/v1/transaction/verify/".length()));
            if (p == null) {
                send(exchange, 404, "{\"message\":\"Transaction not found\",\"status\":\"failed\",\"data\":null}");
                return;
            }
            send(
                    exchange,
                    200,
                    "{\"message\":\"Payment details\",\"status\":\"success\",\"data\":{\"status\":\""
                            + p.status + "\",\"amount\":\"" + p.amount.toPlainString()
                            + "\",\"currency\":\"ETB\",\"tx_ref\":\""
                            + p.txRef + "\"}}");
            return;
        }
        if (method.equals("POST") && path.startsWith("/v1/refund/")) {
            String txRef = path.substring("/v1/refund/".length());
            Payment p = payments.get(txRef);
            JsonNode in = json.readTree(body);
            if (p == null || !p.status.equals("success")) {
                send(exchange, 400, "{\"message\":\"Transaction not found or not paid\",\"status\":\"failed\"}");
                return;
            }
            Refund r = new Refund(
                    txRef,
                    in.path("reference").asString(),
                    new BigDecimal(in.path("amount").asString()));
            refunds.put(r.refId, r);
            send(
                    exchange,
                    200,
                    "{\"message\":\"Refund initiated\",\"status\":\"success\",\"data\":{\"ref_id\":\"" + r.refId
                            + "\"}}");
            return;
        }
        if (method.equals("GET") && path.startsWith("/v1/refund/") && path.endsWith("/verify")) {
            String id = path.substring("/v1/refund/".length(), path.length() - "/verify".length());
            Refund r = refunds.get(id);
            if (r == null) {
                send(exchange, 404, "{\"message\":\"Refund not found\",\"status\":\"failed\",\"data\":null}");
                return;
            }
            send(
                    exchange,
                    200,
                    "{\"message\":\"Refund\",\"status\":\"success\",\"data\":{\"status\":\"" + r.status
                            + "\",\"amount\":\"" + r.amount.toPlainString()
                            + "\",\"currency\":\"ETB\",\"merchant_reference\":\""
                            + r.reference + "\"}}");
            return;
        }
        send(exchange, 404, "{\"message\":\"Not found\",\"status\":\"failed\"}");
    }

    private static void send(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}
