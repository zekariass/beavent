package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.ChatGateway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Where the real WhatsApp and Telegram adapters will go. They hold the configuration the real providers need and
 * refuse to send: no accounts exist yet and the owner has not decided on providers (plan dependency D4), so nothing is
 * ever sent through them by accident. Replace {@code send} with the provider's call when the accounts exist.
 *
 * <p><b>WhatsApp (Meta WhatsApp Business Cloud API)</b> needs: a Meta business account with a verified business, a
 * phone number registered to the WhatsApp Business platform ({@code phone-number-id}), a permanent system-user access
 * token ({@code access-token}), message templates approved by Meta in Amharic and English (a business may only start
 * a conversation with an approved template; the template name goes in {@code comms.templates.provider_template_ref}),
 * a webhook ({@code /v1/public/webhooks/whatsapp}, to be built) for delivery receipts and for the person's replies
 * including STOP, and a recorded opt-in per person: the {@code MARKETING_WHATSAPP} consent and the
 * {@code WHATSAPP} channel preference already exist in the schema.
 *
 * <p><b>Telegram (Bot API)</b> needs: a bot made with BotFather ({@code bot-token}), and the person to start the bot
 * first (a bot cannot message someone who did not), which gives the chat id to store with their notification
 * preferences; {@code /stop} in the bot is the unsubscribe. Messages are plain text; no template approval.
 */
public final class StubChatGateways {

    private StubChatGateways() {}

    /** {@code beavent.whatsapp.provider=meta}: the WhatsApp Business Cloud API (not connected). */
    @Component
    @ConditionalOnProperty(name = "beavent.whatsapp.provider", havingValue = "meta")
    public static class MetaWhatsApp implements ChatGateway {

        private final String phoneNumberId;
        private final String apiVersion;

        MetaWhatsApp(
                @Value("${beavent.whatsapp.meta.phone-number-id:}") String phoneNumberId,
                @Value("${beavent.whatsapp.meta.api-version:v21.0}") String apiVersion) {
            this.phoneNumberId = phoneNumberId;
            this.apiVersion = apiVersion;
        }

        @Override
        public App app() {
            return App.WHATSAPP;
        }

        @Override
        public void send(String to, String text, String templateRef) {
            throw new IllegalStateException("WhatsApp is not connected yet (phone number '" + phoneNumberId + "', API "
                    + apiVersion + "): the provider decision and accounts are pending (plan D4).");
        }
    }

    /** {@code beavent.telegram.provider=bot}: the Telegram Bot API (not connected). */
    @Component
    @ConditionalOnProperty(name = "beavent.telegram.provider", havingValue = "bot")
    public static class TelegramBot implements ChatGateway {

        private final String botUsername;

        TelegramBot(@Value("${beavent.telegram.bot.username:}") String botUsername) {
            this.botUsername = botUsername;
        }

        @Override
        public App app() {
            return App.TELEGRAM;
        }

        @Override
        public void send(String to, String text, String templateRef) {
            throw new IllegalStateException("Telegram is not connected yet (bot '" + botUsername
                    + "'): the bot and the provider decision are pending (plan D4).");
        }
    }
}
