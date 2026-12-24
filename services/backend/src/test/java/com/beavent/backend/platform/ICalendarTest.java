package com.beavent.backend.platform;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** The calendar file and its signed link. */
class ICalendarTest {

    @Test
    void aFileHasCrlfLinesEscapedTextAndFoldsLongLinesWithoutSplittingACharacter() {
        String title = "ቡና ሥነ ሥርዓት; ጥበብ, ሙዚቃ እና ግጥም — ".repeat(4).strip();
        String file = ICalendar.of(
                new ICalendar.Event(
                        "id@events.beavent",
                        Instant.parse("2027-01-16T15:00:00Z"),
                        Instant.parse("2027-01-16T18:30:00Z"),
                        title,
                        "Behind Edna Mall, Bole",
                        "line one\nline two",
                        null,
                        "CONFIRMED"),
                Instant.parse("2026-12-24T10:00:00.123Z"));
        assertThat(file).startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n").endsWith("END:VCALENDAR\r\n");
        assertThat(file)
                .contains("DTSTART:20270116T150000Z\r\n", "DTEND:20270116T183000Z\r\n", "DTSTAMP:20261224T100000Z\r\n")
                .contains("LOCATION:Behind Edna Mall\\, Bole\r\n")
                .contains("DESCRIPTION:line one\\nline two\r\n")
                .doesNotContain("URL:");
        for (String line : file.split("\r\n")) {
            assertThat(line.getBytes(StandardCharsets.UTF_8).length).as(line).isLessThanOrEqualTo(75);
        }
        // Unfolded, the title is whole again (with ; and , escaped).
        String unfolded = file.replace("\r\n ", "");
        assertThat(unfolded).contains("SUMMARY:" + title.replace(";", "\\;").replace(",", "\\,") + "\r\n");
    }

    @Test
    void aLinkWorksOnlyForWhatItNamesAndUntilItExpires() {
        String key = Base64.getEncoder().encodeToString(new byte[32]);
        CalendarLinks links = new CalendarLinks(key, java.time.Duration.ofDays(7));
        Instant now = Instant.parse("2026-12-24T10:00:00Z");
        UUID id = UUID.randomUUID();
        String path = links.path(CalendarLinks.Kind.APPOINTMENT, id, now);
        long expires = Long.parseLong(path.replaceAll(".*expires=(\\d+).*", "$1"));
        String sig = path.replaceAll(".*sig=", "");
        assertThat(links.valid(CalendarLinks.Kind.APPOINTMENT, id, expires, sig, now))
                .isTrue();
        assertThat(links.valid(CalendarLinks.Kind.EVENT_DATE, id, expires, sig, now))
                .as("other kind")
                .isFalse();
        assertThat(links.valid(CalendarLinks.Kind.APPOINTMENT, UUID.randomUUID(), expires, sig, now))
                .as("other id")
                .isFalse();
        assertThat(links.valid(CalendarLinks.Kind.APPOINTMENT, id, expires + 1, sig, now))
                .as("changed expiry")
                .isFalse();
        assertThat(links.valid(CalendarLinks.Kind.APPOINTMENT, id, expires, sig, now.plusSeconds(7 * 86400 + 1)))
                .as("expired")
                .isFalse();
        CalendarLinks otherKey = new CalendarLinks(
                Base64.getEncoder().encodeToString(new byte[] {
                    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
                    28, 29, 30, 31, 32
                }),
                java.time.Duration.ofDays(7));
        assertThat(otherKey.valid(CalendarLinks.Kind.APPOINTMENT, id, expires, sig, now))
                .as("another server's key")
                .isFalse();
    }
}
