package com.beavent.backend.events.internal;

import java.time.Duration;
import java.time.Instant;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * When a ticket may be given to someone else, in one place for the wallet (which says why not) and for the transfer
 * itself (which refuses).
 */
@Component
class TransferPolicy {

    /** What stops a ticket from being given away, or {@code null}. These are also what the wallet shows. */
    static final String NOT_VALID = "NOT_VALID";

    static final String USED = "USED";
    static final String STARTED = "STARTED";
    static final String EVENT_OFF = "TRANSFERS_OFF";
    static final String TYPE_OFF = "TYPE_NOT_TRANSFERABLE";
    static final String LIMIT = "LIMIT";

    private final int maxPerTicket;
    private final Duration offerLife;

    TransferPolicy(
            @Value("${beavent.events.max-transfers-per-ticket:3}") int maxPerTicket,
            @Value("${beavent.events.transfer-offer-hours:72}") int offerHours) {
        this.maxPerTicket = maxPerTicket;
        this.offerLife = Duration.ofHours(offerHours);
    }

    int maxPerTicket() {
        return maxPerTicket;
    }

    /** When a new offer runs out: after the usual time, and never later than the start of the date. */
    Instant expiry(Instant now, Instant startsAt) {
        Instant by = now.plus(offerLife);
        return startsAt.isBefore(by) ? startsAt : by;
    }

    String blocked(
            String status,
            boolean used,
            Instant startsAt,
            boolean eventAllows,
            boolean typeAllows,
            int accepted,
            Instant now) {
        if (!"VALID".equals(status)) return NOT_VALID;
        if (used) return USED;
        if (!startsAt.isAfter(now)) return STARTED;
        if (!eventAllows) return EVENT_OFF;
        if (!typeAllows) return TYPE_OFF;
        if (accepted >= maxPerTicket) return LIMIT;
        return null;
    }

    /** The sentence for a refusal. */
    static String sentence(String reason) {
        return switch (reason) {
            case NOT_VALID -> "This ticket is no longer valid, so it cannot be given to someone else.";
            case USED -> "This ticket was already used to come in.";
            case STARTED -> "The event has started, so tickets can no longer be transferred.";
            case EVENT_OFF -> "The organizer does not allow transfers for this event.";
            case TYPE_OFF -> "This kind of ticket cannot be transferred.";
            default -> "This ticket has been transferred as many times as is allowed.";
        };
    }
}
