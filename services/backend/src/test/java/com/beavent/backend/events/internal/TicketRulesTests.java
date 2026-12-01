package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.events.Tickets.PhaseInput;
import com.beavent.backend.events.internal.TicketRules.State;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Prices and whether a ticket can be bought now (plan 6.3); no database. */
class TicketRulesTests {

    static final Instant NOW = Instant.parse("2027-01-10T12:00:00Z");

    static PhaseInput phase(String name, long price, Instant from, Instant to, Integer limit) {
        return new PhaseInput(Map.of("en", name), price, from, to, limit);
    }

    @Test
    void anEarlyBirdPriceHoldsUntilItsDateOrItsQuantity() {
        List<PhaseInput> phases = List.of(
                phase("Early bird", 50_000, null, Instant.parse("2027-01-15T00:00:00Z"), 100),
                phase("Second", 70_000, null, Instant.parse("2027-01-25T00:00:00Z"), null));
        // Before the early bird ends and fewer than 100 sold: the early bird price.
        assertThat(TicketRules.currentPhase(phases, NOW, 0).name()).containsEntry("en", "Early bird");
        assertThat(TicketRules.currentPhase(phases, NOW, 99).name()).containsEntry("en", "Early bird");
        // 100 sold: the next phase takes over, though the early bird's date has not passed.
        assertThat(TicketRules.currentPhase(phases, NOW, 100).name()).containsEntry("en", "Second");
        // After the early bird's date, whatever was sold.
        assertThat(TicketRules.currentPhase(phases, Instant.parse("2027-01-16T00:00:00Z"), 3)
                        .name())
                .containsEntry("en", "Second");
        // After the last phase: the base price.
        assertThat(TicketRules.currentPhase(phases, Instant.parse("2027-02-01T00:00:00Z"), 3))
                .isNull();
        assertThat(TicketRules.currentPhase(List.of(), NOW, 0)).isNull();
    }

    @Test
    void aPhaseThatHasNotStartedYetDoesNotApply() {
        List<PhaseInput> phases = List.of(phase("Flash", 30_000, Instant.parse("2027-01-11T00:00:00Z"), null, null));
        assertThat(TicketRules.currentPhase(phases, NOW, 0)).isNull();
        assertThat(TicketRules.currentPhase(phases, Instant.parse("2027-01-11T00:00:00Z"), 0))
                .isNotNull();
    }

    @Test
    void quantitiesAddUpAcrossPhases() {
        List<PhaseInput> phases = List.of(
                phase("First 50", 10_000, null, null, 50),
                phase("Next 50", 15_000, null, null, 50),
                phase("Rest", 20_000, null, null, null));
        assertThat(TicketRules.currentPhase(phases, NOW, 49).name()).containsEntry("en", "First 50");
        assertThat(TicketRules.currentPhase(phases, NOW, 50).name()).containsEntry("en", "Next 50");
        assertThat(TicketRules.currentPhase(phases, NOW, 99).name()).containsEntry("en", "Next 50");
        assertThat(TicketRules.currentPhase(phases, NOW, 100).name()).containsEntry("en", "Rest");
    }

    @Test
    void aTicketIsOnSaleOrWaitingOrOverOrGone() {
        Instant later = NOW.plusSeconds(3600);
        Instant earlier = NOW.minusSeconds(3600);
        assertThat(TicketRules.state(NOW, false, null, null, null, true)).isEqualTo(State.ON_SALE);
        assertThat(TicketRules.state(NOW, false, earlier, later, 5, true)).isEqualTo(State.ON_SALE);
        assertThat(TicketRules.state(NOW, false, later, null, 5, true)).isEqualTo(State.NOT_YET);
        assertThat(TicketRules.state(NOW, false, null, earlier, 5, true)).isEqualTo(State.ENDED);
        assertThat(TicketRules.state(NOW, false, null, NOW, 5, true))
                .as("ends at the instant")
                .isEqualTo(State.ENDED);
        assertThat(TicketRules.state(NOW, false, null, null, 0, true)).isEqualTo(State.SOLD_OUT);
        assertThat(TicketRules.state(NOW, true, null, null, 5, true)).isEqualTo(State.PAUSED);
        // Waiting for another type to sell out or end.
        assertThat(TicketRules.state(NOW, false, null, null, 5, false)).isEqualTo(State.NOT_YET);
        // Over wins over sold out; paused wins over everything.
        assertThat(TicketRules.state(NOW, false, null, earlier, 0, true)).isEqualTo(State.ENDED);
        assertThat(TicketRules.state(NOW, true, null, earlier, 0, false)).isEqualTo(State.PAUSED);
    }

    @Test
    void whatIsLeftIsTheSmallestOfTheLimitsThatApply() {
        assertThat(TicketRules.left(100, 30)).isEqualTo(70);
        assertThat(TicketRules.left(100, 120)).isZero();
        assertThat(TicketRules.left(TicketRules.UNLIMITED, 500)).isNull();
        assertThat(TicketRules.least(Arrays.asList(70, 20, null))).isEqualTo(20);
        assertThat(TicketRules.least(Arrays.asList((Integer) null, null))).isNull();
        assertThat(TicketRules.least(List.of())).isNull();
    }
}
