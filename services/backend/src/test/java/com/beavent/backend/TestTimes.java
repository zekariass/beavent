package com.beavent.backend;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/**
 * Dates for tests. A test that builds a date as "now plus N days" keeps the time of day of the machine it runs on, so
 * what it checks (an event that must stay within one local day, an opening-hours window, a reminder before quiet
 * hours) depends on when CI happens to run. Build dates from a fixed local time instead.
 */
public final class TestTimes {

    public static final ZoneId ADDIS = ZoneId.of("Africa/Addis_Ababa");

    private TestTimes() {}

    /** {@code 10:00} in Addis Ababa, {@code days} calendar days from today there. */
    public static Instant addisMorning(int days) {
        return addis(days, 10);
    }

    /** {@code hour}:00 in Addis Ababa, {@code days} calendar days from today there. */
    public static Instant addis(int days, int hour) {
        return LocalDate.now(ADDIS).plusDays(days).atTime(hour, 0).atZone(ADDIS).toInstant();
    }
}
