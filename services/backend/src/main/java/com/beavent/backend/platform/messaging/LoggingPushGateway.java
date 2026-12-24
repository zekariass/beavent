package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.PushGateway;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Development provider ({@code beavent.push.provider=log}): writes pushes to the log instead of sending them and keeps
 * them per token for tests. Tokens that start with {@code gone:} are devices that can no longer receive pushes,
 * {@code refuse:<Code>:} are refused with that error code, and {@code receipt-gone:} are accepted but reported as gone
 * in the receipt (the way Expo mostly reports them). Never enable in staging or production.
 */
@Component
@ConditionalOnProperty(name = "beavent.push.provider", havingValue = "log")
public class LoggingPushGateway implements PushGateway {

    private static final Logger log = LoggerFactory.getLogger(LoggingPushGateway.class);
    private final Map<String, List<Message>> all = new ConcurrentHashMap<>();
    private final Map<String, String> tickets = new ConcurrentHashMap<>();

    @Override
    public Map<String, Result> send(List<String> tokens, Message message) {
        Map<String, Result> result = new HashMap<>();
        for (String token : tokens) {
            if (token.startsWith("gone:")) {
                result.put(token, Result.gone());
                continue;
            }
            if (token.startsWith("refuse:")) {
                result.put(token, Result.refused(token.split(":", 3)[1]));
                continue;
            }
            all.computeIfAbsent(token, k -> new java.util.concurrent.CopyOnWriteArrayList<>())
                    .add(message);
            log.info("[PUSH to {}] {} — {} {}", token, message.title(), message.body(), message.data());
            String ticket = "log-" + UUID.randomUUID();
            tickets.put(ticket, token);
            result.put(token, Result.sent(ticket));
        }
        return result;
    }

    @Override
    public Map<String, Receipt> receipts(Collection<String> ticketIds) {
        Map<String, Receipt> result = new HashMap<>();
        for (String id : ticketIds) {
            String token = tickets.get(id);
            if (token == null) continue;
            result.put(
                    id,
                    token.startsWith("receipt-gone:")
                            ? new Receipt(false, "DeviceNotRegistered")
                            : new Receipt(true, null));
        }
        return result;
    }

    /** Every push sent to {@code token}, oldest first. */
    public List<Message> messagesTo(String token) {
        return List.copyOf(all.getOrDefault(token, List.of()));
    }
}
