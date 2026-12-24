package com.beavent.backend.comms.internal;

import com.beavent.backend.comms.EmailEvents;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.jooq.DSLContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The ZeptoMail mail agent's webhook ({@code POST /v1/hooks/zeptomail}). Authenticated by the agent's Authentication
 * Key: the {@code producer-signature} header ({@code ts=<ms>;s=<url-encoded base64>;s-algorithm=HmacSHA256}) holds
 * an HMAC-SHA256 of the raw body, compared in constant time, and the timestamp must be recent. A hard bounce adds the
 * address to {@code comms.suppressions} (reason HARD_BOUNCE, all of Beavent) so no transactional or campaign mail goes
 * to it again; a feedback-loop (spam) complaint adds it as COMPLAINT, which stops campaigns. The delivery named by
 * {@code client_reference} is marked BOUNCED. Every change is audited without the address (a masked form only).
 * The event names are matched loosely ({@code hardbounce}, {@code hard_bounce} ...) because the provider's pages show
 * them in different spellings; a notice that matches nothing is ignored.
 */
@Component
class EmailWebhook implements EmailEvents {

    private static final Logger log = LoggerFactory.getLogger(EmailWebhook.class);

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final JsonMapper json;
    private final byte[] secret;
    private final Duration tolerance;

    EmailWebhook(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            JsonMapper json,
            @Value("${beavent.email.zeptomail.webhook-secret:}") String secret,
            @Value("${beavent.email.zeptomail.webhook-tolerance:24h}") Duration tolerance) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.json = json;
        this.secret = secret.strip().getBytes(StandardCharsets.UTF_8);
        this.tolerance = tolerance;
    }

    @Override
    public Outcome receive(byte[] body, String signature) {
        if (secret.length == 0) return Outcome.DISABLED;
        if (!authentic(body, signature, Instant.now())) return Outcome.REJECTED;
        JsonNode root;
        try {
            root = json.readTree(body);
        } catch (RuntimeException e) {
            return Outcome.MALFORMED;
        }
        String reason = reason(root.path("event_name"));
        if (reason == null) return Outcome.IGNORED;

        JsonNode message = first(root.path("event_message"));
        JsonNode info = first(message.path("email_info"));
        List<String> addresses = new ArrayList<>();
        collect(info.path("to"), addresses);
        String reference = info.path("client_reference").asString("");
        if (addresses.isEmpty()) return Outcome.IGNORED;

        transactions.executeWithoutResult(status -> {
            for (String address : addresses) {
                String normal = address.strip().toLowerCase(Locale.ROOT);
                int added = system.execute(
                        "INSERT INTO comms.suppressions (channel, destination_hash, org_id, reason)"
                                + " VALUES ('EMAIL', encode(sha256(convert_to(?, 'UTF8')), 'hex'), NULL, ?)"
                                + " ON CONFLICT DO NOTHING",
                        normal,
                        reason);
                if (added > 0) {
                    audit.record(new Audit.Entry(
                            Audit.Actor.PROVIDER,
                            null,
                            null,
                            "email.suppressed",
                            "comms.suppression",
                            Masks.email(normal),
                            null,
                            Map.of("reason", reason),
                            "ZeptoMail webhook"));
                }
            }
            UUID delivery = uuid(reference);
            if (delivery != null && "HARD_BOUNCE".equals(reason)) {
                system.execute(
                        "UPDATE comms.deliveries SET status = 'BOUNCED', error = 'hard bounce'"
                                + " WHERE id = ? AND channel = 'EMAIL' AND status IN ('SENT','DELIVERED')",
                        delivery);
            }
        });
        log.info("Email {} recorded for {} address(es)", reason, addresses.size());
        return Outcome.RECORDED;
    }

    /** HARD_BOUNCE, COMPLAINT, or {@code null} for an event that needs no action. */
    static String reason(JsonNode eventName) {
        JsonNode name = first(eventName);
        String normal = name.asString("").toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "");
        if (normal.contains("hardbounce")) return "HARD_BOUNCE";
        if (normal.contains("feedbackloop") || normal.contains("complaint") || normal.contains("spam")) {
            return "COMPLAINT";
        }
        return null;
    }

    boolean authentic(byte[] body, String header, Instant now) {
        if (header == null) return false;
        Map<String, String> parts = new HashMap<>();
        for (String part : header.split(";")) {
            int eq = part.indexOf('=');
            if (eq > 0)
                parts.put(
                        part.substring(0, eq).strip().toLowerCase(Locale.ROOT),
                        part.substring(eq + 1).strip());
        }
        if (!"HmacSHA256".equalsIgnoreCase(parts.getOrDefault("s-algorithm", ""))) return false;
        try {
            long ts = Long.parseLong(parts.getOrDefault("ts", ""));
            if (Math.abs(now.toEpochMilli() - ts) > tolerance.toMillis()) return false;
            byte[] given = Base64.getDecoder()
                    .decode(java.net.URLDecoder.decode(parts.getOrDefault("s", ""), StandardCharsets.UTF_8));
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            return MessageDigest.isEqual(mac.doFinal(body), given);
        } catch (RuntimeException | java.security.GeneralSecurityException e) {
            return false;
        }
    }

    /** The node itself, or its first element when it is an array (the provider's pages show both). */
    private static JsonNode first(JsonNode node) {
        return node.isArray() && node.size() > 0 ? node.get(0) : node;
    }

    /** Every {@code address} text below the node, whatever the nesting. */
    private static void collect(JsonNode node, List<String> out) {
        if (node.isObject()) {
            for (var field : node.properties()) {
                if (field.getKey().equals("address") && field.getValue().isString()) {
                    out.add(field.getValue().asString());
                } else {
                    collect(field.getValue(), out);
                }
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) collect(child, out);
        }
    }

    private static UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
