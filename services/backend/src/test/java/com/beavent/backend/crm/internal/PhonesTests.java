package com.beavent.backend.crm.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** The same numbers the apps and the web platform accept (packages/i18n/src/phone.ts), and the same refusals. */
class PhonesTests {

    @Test
    void ethiopianNumbersInTheWaysPeopleWriteThemBecomeInternational() {
        for (String typed : java.util.List.of(
                "0911234567",
                "0911 23 45 67",
                "0911-234-567",
                "0911.234.567",
                "(0911) 234 567",
                "251911234567",
                "+251911234567",
                "+251 91 123 4567",
                "00251911234567",
                "911234567",
                "91 123 4567")) {
            assertThat(Phones.normalize(typed)).as(typed).isEqualTo("+251911234567");
        }
        assertThat(Phones.normalize("0711234567")).isEqualTo("+251711234567");
        assertThat(Phones.normalize("711234567")).isEqualTo("+251711234567");
        assertThat(Phones.normalize("+1 (202) 555-0143")).isEqualTo("+12025550143");
    }

    @Test
    void blankIsNothingAndAnythingElseIsRefusedNeverCleanedUp() {
        assertThat(Phones.normalize(null)).isNull();
        assertThat(Phones.normalize("  ")).isNull();
        for (String typed : java.util.List.of(
                "=251911234567",
                "+251911234567=",
                "0911abc567",
                "tel:0911234567",
                "0911#234567",
                "+251+911234567",
                "++251911234567",
                "0911",
                "09112345678",
                "811234567",
                "91123456",
                "9112345678",
                "+0911234567",
                "+1234567890123456")) {
            assertThatThrownBy(() -> Phones.normalize(typed)).as(typed).isInstanceOf(IllegalArgumentException.class);
        }
    }
}
