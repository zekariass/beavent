package com.beavent.backend.platform;

/**
 * Sends a message through a chat app: WhatsApp or Telegram. One implementation per app, chosen by
 * {@code beavent.whatsapp.provider} and {@code beavent.telegram.provider} ({@code off} by default: no provider, no
 * bean, and a delivery on that channel fails with a clear error). Real adapters wait for the owner's decisions and
 * accounts (plan dependency D4); until then the {@code log} provider writes messages to the log and the {@code meta}
 * and {@code bot} providers are stubs that refuse to send.
 */
public interface ChatGateway {

    enum App {
        WHATSAPP,
        TELEGRAM
    }

    /** Which app this gateway sends through. */
    App app();

    /**
     * Sends {@code text} to {@code to}. WhatsApp only allows a business to start a conversation with a message from a
     * template Meta approved, so {@code templateRef} names the approved template (the {@code provider_template_ref}
     * of {@code comms.templates}) and the text fills its variables; Telegram ignores it.
     *
     * @param to for WhatsApp the E.164 phone number; for Telegram the chat id the person's bot conversation has
     * @param templateRef the approved WhatsApp template name, or {@code null}
     * @throws IllegalStateException if the provider could not accept the message
     */
    void send(String to, String text, String templateRef);
}
