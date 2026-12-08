package com.beavent.backend.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.platform.ApiException;
import org.junit.jupiter.api.Test;

/** How an email address is checked and written down before it can sign a person in. */
class EmailAddressesTest {

    @Test
    void goodAddressesAreTrimmedAndLowerCased() {
        assertThat(EmailAddresses.normalise("  Abebe.Kebede@Example.COM ")).isEqualTo("abebe.kebede@example.com");
        assertThat(EmailAddresses.normalise("a_b-c'd@sub.example.co.et")).isEqualTo("a_b-c'd@sub.example.co.et");
        assertThat(EmailAddresses.normalise("x@xn--80ak6aa92e.com")).isEqualTo("x@xn--80ak6aa92e.com");
    }

    @Test
    void oddAddressesAreRefused() {
        for (String bad : new String[] {
            null,
            "",
            "   ",
            "not-an-email",
            "two@@example.com",
            "a@b@example.com",
            "a@localhost",
            "a@example",
            "a@-example.com",
            "a@example-.com",
            "a@example.c",
            "a@[127.0.0.1]",
            "a@example..com",
            "tag+one@example.com",
            "+@example.com",
            "spaced name@example.com",
            "x@exa mple.com",
            ".dot@example.com",
            "dot.@example.com",
            "do..t@example.com",
            "\"quoted\"@example.com",
            "abе@example.com",
            "a@еxample.com",
            "a".repeat(65) + "@example.com",
            "a@" + "b".repeat(250) + ".com"
        }) {
            assertThatThrownBy(() -> EmailAddresses.normalise(bad))
                    .as(String.valueOf(bad))
                    .isInstanceOf(ApiException.class);
        }
    }
}
