package com.beavent.backend.events.internal;

import com.beavent.backend.platform.Outbox;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.core.AnonymousQueue;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import tools.jackson.databind.json.JsonMapper;

/**
 * Live door counters over the platform's one-way channel (plan 7.4; the same design as {@code CalendarStream}, plan 2.5):
 * a screen keeps a server-sent-events stream open for an event, and whenever scans are synced or tickets are issued or
 * taken back for it the stream gets a small {@code changed} message, on which the screen asks for the numbers again
 * (refetch-on-notify: a message never carries a count, a name or a ticket).
 *
 * <p>Each API instance listens on its own short-lived queue bound to the door and ticket announcements of the outbox, so a
 * change made through one instance reaches screens connected to another. A burst of changes (a gate emptying a queue, a
 * bulk cancel) is sent as one message at most every 300 ms. Streams send a heartbeat every 25 seconds and close after 30
 * minutes; clients reconnect, or fall back to polling the snapshot.
 */
@Component
public class DoorStream {

    static final Duration LIFETIME = Duration.ofMinutes(30);
    private static final Duration MIN_GAP = Duration.ofMillis(300);
    private static final Logger log = LoggerFactory.getLogger(DoorStream.class);

    private final Map<UUID, Set<SseEmitter>> byEvent = new ConcurrentHashMap<>();
    /** Events with a change not sent yet, and when each last went out. */
    private final Map<UUID, String> dirty = new ConcurrentHashMap<>();

    private final Map<UUID, Instant> lastSent = new ConcurrentHashMap<>();
    private final JsonMapper json;

    DoorStream(JsonMapper json) {
        this.json = json;
    }

    /** A stream for one event's counters. The caller checked the person may see them. */
    public SseEmitter subscribe(UUID eventId) {
        SseEmitter emitter = new SseEmitter(LIFETIME.toMillis());
        Set<SseEmitter> set = byEvent.computeIfAbsent(eventId, k -> new CopyOnWriteArraySet<>());
        set.add(emitter);
        Runnable remove = () -> set.remove(emitter);
        emitter.onCompletion(remove);
        emitter.onTimeout(remove);
        emitter.onError(e -> remove.run());
        send(emitter, "ready", Map.of("eventId", eventId));
        return emitter;
    }

    /** How many screens watch an event (for tests and metrics). */
    public int watchers(UUID eventId) {
        return byEvent.getOrDefault(eventId, Set.of()).size();
    }

    @RabbitListener(queues = "#{doorStreamQueue.name}")
    void onEvent(Message message) {
        try {
            var body = json.readTree(message.getBody());
            if (body.has("eventId")) {
                changed(
                        UUID.fromString(body.get("eventId").asString()),
                        message.getMessageProperties().getReceivedRoutingKey());
            }
        } catch (RuntimeException e) {
            // Live updates are a convenience: a lost one is covered by the next change, a reload or polling.
            log.debug("Door stream event ignored: {}", e.getMessage());
        }
    }

    /** Something changed for the event: tell its screens now, or in a moment when one was told just before. */
    void changed(UUID eventId, String what) {
        if (!byEvent.containsKey(eventId) || byEvent.get(eventId).isEmpty()) {
            return;
        }
        Instant last = lastSent.get(eventId);
        if (last != null && Instant.now().isBefore(last.plus(MIN_GAP))) {
            dirty.put(eventId, what);
            return;
        }
        notifyScreens(eventId, what);
    }

    private void notifyScreens(UUID eventId, String what) {
        lastSent.put(eventId, Instant.now());
        dirty.remove(eventId);
        for (SseEmitter emitter : byEvent.getOrDefault(eventId, Set.of())) {
            send(
                    emitter,
                    "changed",
                    Map.of("eventId", eventId, "what", what, "at", Instant.now().toString()));
        }
    }

    /** The changes that were held back to keep the gap. */
    @Scheduled(fixedDelay = 300)
    void flush() {
        for (Map.Entry<UUID, String> held : Map.copyOf(dirty).entrySet()) {
            Instant last = lastSent.get(held.getKey());
            if (last == null || !Instant.now().isBefore(last.plus(MIN_GAP))) {
                notifyScreens(held.getKey(), held.getValue());
            }
        }
    }

    @Scheduled(fixedDelay = 25_000)
    void heartbeat() {
        byEvent.values()
                .forEach(set -> set.forEach(emitter -> {
                    try {
                        emitter.send(SseEmitter.event().comment("keep-alive"));
                    } catch (IOException | IllegalStateException e) {
                        set.remove(emitter);
                    }
                }));
    }

    private void send(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(json.writeValueAsString(data)));
        } catch (IOException | IllegalStateException e) {
            byEvent.values().forEach(set -> set.remove(emitter));
        }
    }

    @Configuration(proxyBeanMethods = false)
    static class Topology {

        /** One queue per API instance, deleted when the instance stops. */
        @Bean
        Queue doorStreamQueue() {
            return new AnonymousQueue();
        }

        @Bean
        Declarables doorStreamBindings(Queue doorStreamQueue) {
            TopicExchange events = new TopicExchange(Outbox.EXCHANGE);
            return new Declarables(
                    BindingBuilder.bind(doorStreamQueue).to(events).with("door.counters_changed"),
                    BindingBuilder.bind(doorStreamQueue).to(events).with("ticket.issued"),
                    BindingBuilder.bind(doorStreamQueue).to(events).with("ticket.voided"));
        }
    }
}
