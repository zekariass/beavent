package com.beavent.backend.platform;

import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * Sends push notifications to phones through the configured provider ({@code beavent.push.provider}): the Expo push
 * service in staging and production, which forwards to Apple and Google, or the {@code log} provider locally.
 *
 * <p>Expo answers a send at once with a "ticket" per token (accepted, or refused) and, some minutes later, a
 * "receipt" per accepted ticket that says whether Apple or Google took it. {@link #send} returns the tickets;
 * {@link #receipts} fetches the receipts.
 */
public interface PushGateway {

    /** How urgently the phone should show the message (Expo's {@code priority}). */
    enum Priority {
        /** Wakes the phone: booking changes, tickets, security. */
        HIGH,
        /** Delivered when convenient: reminders, reviews, campaigns. */
        NORMAL
    }

    /**
     * @param title the first line
     * @param body the text
     * @param data what the app needs when the notification is tapped, e.g. {@code route}
     * @param priority how urgent it is
     * @param ttlSeconds how long the provider keeps trying while the phone is off, or {@code null} for its default
     * @param badge the number on the app icon, or {@code null} to leave it
     * @param channelId the Android notification channel (the person's per-category settings), or {@code null}
     * @param interruptionLevel iOS: {@code time-sensitive} breaks through a Focus, {@code passive} stays quiet; or
     *     {@code null} for the default
     * @param sound whether the notification makes a sound
     */
    record Message(
            String title,
            String body,
            Map<String, String> data,
            Priority priority,
            Integer ttlSeconds,
            Integer badge,
            String channelId,
            String interruptionLevel,
            boolean sound) {

        public Message(String title, String body, Map<String, String> data) {
            this(title, body, data, Priority.NORMAL, null, null, "default", null, true);
        }
    }

    enum Outcome {
        /** The provider accepted the message. */
        SENT,
        /** The device can no longer receive pushes (uninstalled, or permission withdrawn): stop sending to its token. */
        DEVICE_GONE,
        /** The provider refused it for another reason ({@link Result#error()}): too big, rate exceeded, credentials. */
        REFUSED
    }

    /**
     * @param ticketId the provider's id of the accepted message, whose receipt is fetched later; {@code null} unless sent
     * @param error the provider's error code for {@link Outcome#REFUSED}, else {@code null}
     */
    record Result(Outcome outcome, String ticketId, String error) {

        public static Result sent(String ticketId) {
            return new Result(Outcome.SENT, ticketId, null);
        }

        public static Result gone() {
            return new Result(Outcome.DEVICE_GONE, null, "DeviceNotRegistered");
        }

        public static Result refused(String error) {
            return new Result(Outcome.REFUSED, null, error);
        }
    }

    /**
     * Sends one message to each token.
     *
     * @return the result per token
     * @throws IllegalStateException if the provider could not be reached or refused the request (try again later)
     */
    Map<String, Result> send(List<String> tokens, Message message);

    /**
     * What became of an accepted message.
     *
     * @param ok Apple or Google took it
     * @param error the provider's error code when not ({@code DeviceNotRegistered}, {@code InvalidCredentials},
     *     {@code MessageTooBig}, {@code MessageRateExceeded} ...)
     */
    record Receipt(boolean ok, String error) {}

    /**
     * Fetches receipts. A ticket with no entry in the answer has no receipt (yet).
     *
     * @throws IllegalStateException if the provider could not be reached (try again later)
     */
    Map<String, Receipt> receipts(Collection<String> ticketIds);
}
