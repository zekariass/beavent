package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class StaffNamesTests {

    @Test
    void aGivenNameAndTheInitialOfTheFathersName() {
        assertThat(StaffNames.shortName("Abel", "Tesfaye", "Abel Tesfaye")).isEqualTo("Abel T.");
        assertThat(StaffNames.shortName("  Selam ", " gebre ", null)).isEqualTo("Selam G.");
        assertThat(StaffNames.shortName("አበበ", "ከበደ", null)).isEqualTo("አበበ ከ.");
    }

    @Test
    void withoutAFathersNameTheGivenNameAloneAndWithoutAGivenNameTheDisplayName() {
        assertThat(StaffNames.shortName("Abel", null, null)).isEqualTo("Abel");
        assertThat(StaffNames.shortName(" ", "Tesfaye", "Abel the Gatekeeper")).isEqualTo("Abel the Gatekeeper");
        assertThat(StaffNames.shortName(null, null, null)).isNull();
    }

    @Test
    void contactDetailsAreNeverUsedAsAName() {
        assertThat(StaffNames.shortName(null, null, "abel@example.com")).isNull();
        assertThat(StaffNames.shortName(null, null, "+251911223344")).isNull();
    }
}
