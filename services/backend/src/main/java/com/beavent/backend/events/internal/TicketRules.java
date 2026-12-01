package com.beavent.backend.events.internal;

import com.beavent.backend.events.Tickets.PhaseInput;
import java.time.Instant;
import java.util.List;

/** The price a buyer pays and whether a ticket type can be bought now (plan 6.3). Pure: no database. */
final class TicketRules {

    /** A bucket this large is "no limit": a limit that was taken away after tickets had moved through it. */
    static final int UNLIMITED = 100_000_000;

    private TicketRules() {}

    enum State {
        ON_SALE,
        NOT_YET,
        ENDED,
        SOLD_OUT,
        PAUSED
    }

    /**
     * The phase that sets the price now, or {@code null} for the base price. Phases are tried in order: one applies
     * when now is inside its dates and, if it has a quantity, fewer than the quantities of the phases so far
     * (itself included) have been sold.
     */
    static PhaseInput currentPhase(List<PhaseInput> phases, Instant now, int sold) {
        long cumulative = 0;
        for (PhaseInput phase : phases) {
            if (phase.quantityLimit() != null) {
                cumulative += phase.quantityLimit();
            }
            boolean started = phase.startsAt() == null || !now.isBefore(phase.startsAt());
            boolean notEnded = phase.endsAt() == null || now.isBefore(phase.endsAt());
            boolean left = phase.quantityLimit() == null || sold < cumulative;
            if (started && notEnded && left) {
                return phase;
            }
        }
        return null;
    }

    /**
     * Can it be bought now?
     *
     * @param salesStart the latest of the type's and the date's start of sales; {@code null} = already started
     * @param salesEnd the earliest of the type's end, the date's end of sales and the end of the date itself
     * @param left what is left on this date; {@code null} = no limit
     * @param parentDone sequential release: the type it waits for has sold out or ended (true when it waits for none)
     */
    static State state(
            Instant now, boolean paused, Instant salesStart, Instant salesEnd, Integer left, boolean parentDone) {
        if (paused) {
            return State.PAUSED;
        }
        if (salesEnd != null && !now.isBefore(salesEnd)) {
            return State.ENDED;
        }
        if ((salesStart != null && now.isBefore(salesStart)) || !parentDone) {
            return State.NOT_YET;
        }
        if (left != null && left <= 0) {
            return State.SOLD_OUT;
        }
        return State.ON_SALE;
    }

    /** What is left of a bucket, or {@code null} when it has no real limit. */
    static Integer left(int capacity, int used) {
        return capacity >= UNLIMITED ? null : Math.max(0, capacity - used);
    }

    /** The smallest of what is left in several buckets ({@code null} entries have no limit). */
    static Integer least(List<Integer> lefts) {
        Integer least = null;
        for (Integer left : lefts) {
            if (left != null && (least == null || left < least)) {
                least = left;
            }
        }
        return least;
    }
}
