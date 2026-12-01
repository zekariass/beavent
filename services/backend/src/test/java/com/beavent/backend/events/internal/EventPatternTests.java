package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.events.Events.Kind;
import com.beavent.backend.events.Events.Pattern;
import com.beavent.backend.platform.ApiException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The dates a recurring or timed-entry pattern makes (plan 6.2); no database. */
class EventPatternTests {

    static final LocalDate TODAY = LocalDate.of(2026, 12, 1);

    /** 2027-01-05 is a Tuesday. */
    static Pattern weekly(List<String> days, Integer interval, Integer count, LocalDate until) {
        return new Pattern(
                "WEEKLY",
                interval,
                days,
                LocalDate.of(2027, 1, 5),
                until,
                count,
                List.of(),
                "Africa/Addis_Ababa",
                LocalTime.of(19, 0),
                150,
                null,
                null,
                null);
    }

    static Pattern with(Pattern p, String frequency, LocalDate startsOn) {
        return new Pattern(
                frequency,
                p.interval(),
                List.of(),
                startsOn,
                p.until(),
                p.count(),
                p.skip(),
                p.timezone(),
                p.startTime(),
                p.durationMinutes(),
                p.closesAt(),
                p.slotMinutes(),
                p.doorsBeforeMinutes());
    }

    static List<LocalDate> dates(Pattern p) {
        return EventPattern.dates(EventPattern.check(Kind.RECURRING, p, TODAY));
    }

    static LocalDate d(String iso) {
        return LocalDate.parse(iso);
    }

    @Test
    void aWeeklyPatternHitsItsWeekdays() {
        assertThat(dates(weekly(List.of("TU", "TH"), 1, 6, null)))
                .containsExactly(
                        d("2027-01-05"),
                        d("2027-01-07"),
                        d("2027-01-12"),
                        d("2027-01-14"),
                        d("2027-01-19"),
                        d("2027-01-21"));
        // No weekday given: the weekday of the first date.
        assertThat(dates(weekly(List.of(), 1, 3, null)))
                .containsExactly(d("2027-01-05"), d("2027-01-12"), d("2027-01-19"));
        // Every second week.
        assertThat(dates(weekly(List.of("TU"), 2, 3, null)))
                .containsExactly(d("2027-01-05"), d("2027-01-19"), d("2027-02-02"));
        // A last date instead of a count.
        assertThat(dates(weekly(List.of("TU"), 1, null, d("2027-01-20"))))
                .containsExactly(d("2027-01-05"), d("2027-01-12"), d("2027-01-19"));
    }

    @Test
    void dailyAndMonthlyPatternsKeepTheirRhythm() {
        Pattern base = weekly(List.of(), 3, null, d("2027-01-12"));
        assertThat(dates(with(base, "DAILY", d("2027-01-01"))))
                .containsExactly(d("2027-01-01"), d("2027-01-04"), d("2027-01-07"), d("2027-01-10"));
        // The 31st: months without one are passed by, as RFC 5545 says.
        Pattern monthly = new Pattern(
                "MONTHLY",
                1,
                List.of(),
                d("2027-01-31"),
                null,
                4,
                List.of(),
                "Africa/Addis_Ababa",
                LocalTime.of(10, 0),
                60,
                null,
                null,
                null);
        assertThat(dates(monthly)).containsExactly(d("2027-01-31"), d("2027-03-31"), d("2027-05-31"), d("2027-07-31"));
        Pattern everyOtherMonth = new Pattern(
                "MONTHLY",
                2,
                List.of(),
                d("2027-01-15"),
                null,
                3,
                List.of(),
                "Africa/Addis_Ababa",
                LocalTime.of(10, 0),
                60,
                null,
                null,
                null);
        assertThat(dates(everyOtherMonth)).containsExactly(d("2027-01-15"), d("2027-03-15"), d("2027-05-15"));
    }

    @Test
    void skippedDatesAreTakenAwayAfterCounting() {
        Pattern p = weekly(List.of("TU"), 1, 4, null);
        Pattern skipped = new Pattern(
                p.frequency(),
                p.interval(),
                p.weekdays(),
                p.startsOn(),
                null,
                4,
                List.of(d("2027-01-12")),
                p.timezone(),
                p.startTime(),
                p.durationMinutes(),
                null,
                null,
                null);
        assertThat(dates(skipped)).containsExactly(d("2027-01-05"), d("2027-01-19"), d("2027-01-26"));
    }

    @Test
    void theRuleIsWrittenAsAnRrule() {
        assertThat(EventPattern.rrule(
                        EventPattern.check(Kind.RECURRING, weekly(List.of("TU", "TH"), 2, 6, null), TODAY)))
                .isEqualTo("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=6");
        assertThat(EventPattern.rrule(
                        EventPattern.check(Kind.RECURRING, weekly(List.of("TU"), 1, null, d("2027-03-30")), TODAY)))
                .isEqualTo("FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;UNTIL=20270330");
    }

    @Test
    void everyDateIsAnInstantInTheEventsZone() {
        Pattern p = weekly(List.of("TU"), 1, 2, null);
        Pattern withDoors = new Pattern(
                p.frequency(),
                1,
                p.weekdays(),
                p.startsOn(),
                null,
                2,
                List.of(),
                p.timezone(),
                p.startTime(),
                150,
                null,
                null,
                60);
        List<EventPattern.Slot> slots = EventPattern.expand(EventPattern.check(Kind.RECURRING, withDoors, TODAY));
        assertThat(slots).hasSize(2);
        // 19:00 in Addis Ababa (UTC+3) is 16:00 UTC; it lasts 2½ hours; doors an hour before.
        assertThat(slots.getFirst().startsAt()).isEqualTo(Instant.parse("2027-01-05T16:00:00Z"));
        assertThat(slots.getFirst().endsAt()).isEqualTo(Instant.parse("2027-01-05T18:30:00Z"));
        assertThat(slots.getFirst().doorsOpenAt()).isEqualTo(Instant.parse("2027-01-05T15:00:00Z"));
        assertThat(slots.getFirst().label()).isNull();
    }

    static Pattern timed(LocalTime opens, LocalTime closes, int minutes, int count) {
        return new Pattern(
                "DAILY",
                1,
                List.of(),
                d("2027-01-05"),
                null,
                count,
                List.of(),
                "Africa/Addis_Ababa",
                opens,
                null,
                closes,
                minutes,
                null);
    }

    @Test
    void timedEntryMakesASlotForEveryHalfHourOfEveryDay() {
        List<EventPattern.Slot> slots = EventPattern.expand(
                EventPattern.check(Kind.TIMED_ENTRY, timed(LocalTime.of(10, 0), LocalTime.of(12, 0), 30, 3), TODAY));
        assertThat(slots).hasSize(12);
        assertThat(slots.subList(0, 4))
                .extracting(EventPattern.Slot::label)
                .containsExactly("10:00–10:30", "10:30–11:00", "11:00–11:30", "11:30–12:00");
        assertThat(slots.get(4).startsAt()).isEqualTo(Instant.parse("2027-01-06T07:00:00Z"));
        // A slot that would run past closing time is not made.
        assertThat(EventPattern.expand(EventPattern.check(
                        Kind.TIMED_ENTRY, timed(LocalTime.of(10, 0), LocalTime.of(11, 20), 30, 1), TODAY)))
                .extracting(EventPattern.Slot::label)
                .containsExactly("10:00–10:30", "10:30–11:00");
    }

    @Test
    void theLimitsAreEnforced() {
        // Both or neither end.
        assertThatThrownBy(() -> EventPattern.check(Kind.RECURRING, weekly(List.of("TU"), 1, null, null), TODAY))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(
                        () -> EventPattern.check(Kind.RECURRING, weekly(List.of("TU"), 1, 3, d("2027-06-01")), TODAY))
                .isInstanceOf(ApiException.class);
        // The first date is in the future.
        assertThatThrownBy(() ->
                        EventPattern.check(Kind.RECURRING, with(weekly(List.of(), 1, 3, null), "DAILY", TODAY), TODAY))
                .isInstanceOf(ApiException.class);
        // More than 200 dates, or more than two years.
        assertThatThrownBy(() -> EventPattern.check(
                        Kind.RECURRING, with(weekly(List.of(), 1, 250, null), "DAILY", d("2027-01-05")), TODAY))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("too many");
        assertThatThrownBy(() ->
                        EventPattern.check(Kind.RECURRING, weekly(List.of("TU"), 1, null, d("2029-06-01")), TODAY))
                .isInstanceOf(ApiException.class);
        // Weekdays only with a weekly pattern; unknown weekday.
        assertThatThrownBy(() -> EventPattern.check(
                        Kind.RECURRING,
                        new Pattern(
                                "DAILY",
                                1,
                                List.of("TU"),
                                d("2027-01-05"),
                                null,
                                3,
                                null,
                                "Africa/Addis_Ababa",
                                LocalTime.of(9, 0),
                                60,
                                null,
                                null,
                                null),
                        TODAY))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> EventPattern.check(Kind.RECURRING, weekly(List.of("XX"), 1, 3, null), TODAY))
                .isInstanceOf(ApiException.class);
        // Slots belong to timed entry only, and a single event has no pattern.
        assertThatThrownBy(() -> EventPattern.check(Kind.SINGLE, weekly(List.of("TU"), 1, 3, null), TODAY))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> EventPattern.check(
                        Kind.TIMED_ENTRY, timed(LocalTime.of(12, 0), LocalTime.of(10, 0), 30, 1), TODAY))
                .isInstanceOf(ApiException.class);
        // 2,000 slots at most: 30 days of 8 hours in 5-minute slots is far more.
        assertThatThrownBy(() -> EventPattern.expand(EventPattern.check(
                        Kind.TIMED_ENTRY, timed(LocalTime.of(8, 0), LocalTime.of(16, 0), 5, 30), TODAY)))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("2000");
        // Everything skipped leaves nothing.
        Pattern one = weekly(List.of("TU"), 1, 1, null);
        assertThatThrownBy(() -> EventPattern.check(
                        Kind.RECURRING,
                        new Pattern(
                                one.frequency(),
                                1,
                                one.weekdays(),
                                one.startsOn(),
                                null,
                                1,
                                List.of(d("2027-01-05")),
                                one.timezone(),
                                one.startTime(),
                                one.durationMinutes(),
                                null,
                                null,
                                null),
                        TODAY))
                .isInstanceOf(ApiException.class);
    }
}
