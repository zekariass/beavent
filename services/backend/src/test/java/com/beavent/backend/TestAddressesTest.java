package com.beavent.backend;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;

class TestAddressesTest {

    @Test
    void everyAddressIsDifferentAndNeverEndsInZeroOrTwoFiftyFive() {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 100_000; i++) {
            String address = TestAddresses.next();
            assertThat(seen.add(address))
                    .as("address " + address + " at call " + i)
                    .isTrue();
            int last = Integer.parseInt(address.substring(address.lastIndexOf('.') + 1));
            assertThat(last).isBetween(1, 254);
        }
    }
}
