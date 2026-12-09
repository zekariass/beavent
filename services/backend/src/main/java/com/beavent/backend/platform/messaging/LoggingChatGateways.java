package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.ChatGateway;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/** The development providers of the chat apps: write messages to the log and keep them for tests. Never in production. */
public final class LoggingChatGateways {

    private LoggingChatGateways() {}

    /** What the log providers share: the messages per destination. */
    abstract static class Base implements ChatGateway {
        private final Logger log = LoggerFactory.getLogger(getClass());
        private final Map<String, List<String>> all = new ConcurrentHashMap<>();

        @Override
        public void send(String to, String text, String templateRef) {
            all.computeIfAbsent(to, k -> new CopyOnWriteArrayList<>()).add(text);
            log.info("[{} to {}] {}{}", app(), to, text, templateRef == null ? "" : " (template " + templateRef + ")");
        }

        /** Every message sent to {@code destination}, oldest first. */
        public List<String> messagesTo(String destination) {
            return List.copyOf(all.getOrDefault(destination, List.of()));
        }
    }

    /** {@code beavent.whatsapp.provider=log} */
    @Component
    @ConditionalOnProperty(name = "beavent.whatsapp.provider", havingValue = "log")
    public static class WhatsApp extends Base {
        @Override
        public App app() {
            return App.WHATSAPP;
        }
    }

    /** {@code beavent.telegram.provider=log} */
    @Component
    @ConditionalOnProperty(name = "beavent.telegram.provider", havingValue = "log")
    public static class Telegram extends Base {
        @Override
        public App app() {
            return App.TELEGRAM;
        }
    }
}
