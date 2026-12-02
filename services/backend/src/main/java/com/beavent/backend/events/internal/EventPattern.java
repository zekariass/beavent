package com.beavent.backend.events.internal;

import com.beavent.backend.events.Events.Kind;
import com.beavent.backend.events.Events.Pattern;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * The dates of a recurring or timed-entry event (plan 6.2): checks a {@link Pattern}, writes it as an RFC 5545 RRULE
 * for the record, and expands it to every dated occurrence (for timed entry, every slot of every date). Pure: nothing
 * here reads or writes the database.
 *
 * <p>A series always ends, so everything it makes is made at once and bounded: at most {@value #MAX_RECURRING}
 * occurrences for a recurring event, {@value #MAX_SLOTS} slots for timed entry, within {@value #MAX_DAYS} days.
 */
final class EventPattern {

    static final int MAX_RECURRING = 200;
    static final int MAX_SLOTS = 2000;
    static final int MAX_DAYS = 731;
    static final int MAX_DATES = 366;

    private static final List<String> CODES = List.of("MO", "TU", "WE", "TH", "FR", "SA", "SU");
    private static final DateTimeFormatter HOUR_MINUTE = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter RRULE_DATE = DateTimeFormatter.BASIC_ISO_DATE;

    private EventPattern() {}

    /** One dated occurrence. */
    record Slot(Instant startsAt, Instant endsAt, Instant doorsOpenAt, String label) {}

    /** A pattern that passed {@link #check}, with its zone, weekdays and end made explicit. */
    record Checked(
            Kind kind,
            String frequency,
            int interval,
            Set<DayOfWeek> weekdays,
            LocalDate startsOn,
            LocalDate until,
            Integer count,
            Set<LocalDate> skip,
            ZoneId zone,
            LocalTime startTime,
            int durationMinutes,
            LocalTime closesAt,
            Integer slotMinutes,
            Integer doorsBeforeMinutes) {

        boolean timed() {
            return kind == Kind.TIMED_ENTRY;
        }
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    /** Checks a pattern for an event of this kind; the first date must be after {@code today}. */
    static Checked check(Kind eventKind, Pattern p, LocalDate today) {
        if (eventKind != Kind.RECURRING && eventKind != Kind.TIMED_ENTRY && eventKind != Kind.CLASS_SERIES) {
            throw invalid("Only a recurring, timed-entry or class event has a pattern. Set the date and time instead.");
        }
        // A class series is dated like a recurring event (a fixed time and length on every date).
        Kind kind = eventKind == Kind.CLASS_SERIES ? Kind.RECURRING : eventKind;
        if (p.frequency() == null || !Set.of("DAILY", "WEEKLY", "MONTHLY").contains(p.frequency())) {
            throw invalid("Choose how it repeats: daily, weekly or monthly.");
        }
        int interval = p.interval() == null ? 1 : p.interval();
        if (interval < 1 || interval > 12) {
            throw invalid("Repeat every 1 to 12 days, weeks or months.");
        }
        if (p.startsOn() == null || p.startTime() == null) {
            throw invalid("Give the first date and the time.");
        }
        if (!p.startsOn().isAfter(today)) {
            throw invalid("Choose a first date in the future.");
        }
        if ((p.until() == null) == (p.count() == null)) {
            throw invalid("Say when it ends: on a last date, or after a number of dates.");
        }
        if (p.until() != null) {
            if (p.until().isBefore(p.startsOn())) {
                throw invalid("The last date comes before the first.");
            }
            if (ChronoUnit.DAYS.between(p.startsOn(), p.until()) > MAX_DAYS) {
                throw invalid("A series lasts up to two years.");
            }
        }
        if (p.count() != null && (p.count() < 1 || p.count() > MAX_DATES)) {
            throw invalid("A series has 1 to " + MAX_DATES + " dates.");
        }
        ZoneId zone;
        try {
            zone = ZoneId.of(p.timezone());
        } catch (DateTimeException | NullPointerException e) {
            throw invalid("That is not a time zone.");
        }
        Set<DayOfWeek> weekdays = EnumSet.noneOf(DayOfWeek.class);
        if (p.weekdays() != null) {
            for (String code : p.weekdays()) {
                int index = CODES.indexOf(code);
                if (index < 0) {
                    throw invalid("Weekdays are MO, TU, WE, TH, FR, SA and SU.");
                }
                weekdays.add(DayOfWeek.of(index + 1));
            }
        }
        if (!p.frequency().equals("WEEKLY") && !weekdays.isEmpty()) {
            throw invalid("Weekdays go with a weekly pattern.");
        }
        if (p.frequency().equals("WEEKLY") && weekdays.isEmpty()) {
            weekdays.add(p.startsOn().getDayOfWeek());
        }
        Set<LocalDate> skip = new TreeSet<>(p.skip() == null ? List.of() : p.skip());
        if (skip.size() > 400) {
            throw invalid("Skip up to 400 dates.");
        }

        int duration;
        LocalTime closes = null;
        Integer slot = null;
        Integer doors = null;
        if (kind == Kind.RECURRING) {
            if (p.durationMinutes() == null || p.durationMinutes() < 15 || p.durationMinutes() > 1440) {
                throw invalid("Each date lasts from 15 minutes to 24 hours.");
            }
            if (p.closesAt() != null || p.slotMinutes() != null) {
                throw invalid("Closing time and slots are for timed-entry events.");
            }
            duration = p.durationMinutes();
            if (p.doorsBeforeMinutes() != null) {
                if (p.doorsBeforeMinutes() < 0 || p.doorsBeforeMinutes() > 600) {
                    throw invalid("Doors open up to 10 hours before the start.");
                }
                doors = p.doorsBeforeMinutes();
            }
        } else {
            if (p.closesAt() == null || p.slotMinutes() == null) {
                throw invalid("Give when the day closes and how long a slot is.");
            }
            if (p.slotMinutes() < 5 || p.slotMinutes() > 240) {
                throw invalid("A slot lasts from 5 minutes to 4 hours.");
            }
            if (!p.closesAt().isAfter(p.startTime())) {
                throw invalid("The day closes after it opens (not past midnight).");
            }
            if (p.durationMinutes() != null || p.doorsBeforeMinutes() != null) {
                throw invalid("A timed-entry event has slots, not a duration or doors.");
            }
            slot = p.slotMinutes();
            closes = p.closesAt();
            duration = slot;
            if (ChronoUnit.MINUTES.between(p.startTime(), closes) < slot) {
                throw invalid("The day is shorter than one slot.");
            }
        }
        Checked checked = new Checked(
                kind,
                p.frequency(),
                interval,
                weekdays,
                p.startsOn(),
                p.until(),
                p.count(),
                skip,
                zone,
                p.startTime(),
                duration,
                closes,
                slot,
                doors);
        List<LocalDate> dates = dates(checked);
        if (dates.isEmpty()) {
            throw invalid("No date is left: the pattern gives none, or all of them are skipped.");
        }
        if (dates.size() > (kind == Kind.RECURRING ? MAX_RECURRING : MAX_DATES)) {
            throw invalid("That makes too many dates.");
        }
        return checked;
    }

    /** The pattern as an RFC 5545 RRULE (the time zone, start and skipped dates are stored beside it). */
    static String rrule(Checked c) {
        StringBuilder out = new StringBuilder("FREQ=")
                .append(c.frequency())
                .append(";INTERVAL=")
                .append(c.interval());
        if (c.frequency().equals("WEEKLY")) {
            List<String> days = new ArrayList<>();
            for (DayOfWeek day : c.weekdays()) {
                days.add(CODES.get(day.getValue() - 1));
            }
            out.append(";BYDAY=").append(String.join(",", days));
        }
        if (c.frequency().equals("MONTHLY")) {
            out.append(";BYMONTHDAY=").append(c.startsOn().getDayOfMonth());
        }
        if (c.until() != null) {
            out.append(";UNTIL=").append(RRULE_DATE.format(c.until()));
        } else {
            out.append(";COUNT=").append(c.count());
        }
        return out.toString();
    }

    /** The dates the pattern happens on, skipped ones taken away. */
    static List<LocalDate> dates(Checked c) {
        List<LocalDate> all = new ArrayList<>();
        LocalDate limit = c.until() != null ? c.until() : c.startsOn().plusDays(MAX_DAYS);
        int budget = c.count() != null ? c.count() : Integer.MAX_VALUE;
        LocalDate day = c.startsOn();
        // Weeks count from the Monday of the week of the first date.
        LocalDate firstWeek = c.startsOn().with(DayOfWeek.MONDAY);
        int months = 0;
        while (!day.isAfter(limit) && all.size() < budget && all.size() <= MAX_DATES) {
            boolean hit = switch (c.frequency()) {
                case "DAILY" -> ChronoUnit.DAYS.between(c.startsOn(), day) % c.interval() == 0;
                case "WEEKLY" ->
                    c.weekdays().contains(day.getDayOfWeek())
                            && (ChronoUnit.WEEKS.between(firstWeek, day.with(DayOfWeek.MONDAY)) % c.interval()) == 0;
                default -> {
                    months = (int) ChronoUnit.MONTHS.between(c.startsOn().withDayOfMonth(1), day.withDayOfMonth(1));
                    yield day.getDayOfMonth() == c.startsOn().getDayOfMonth() && months % c.interval() == 0;
                }
            };
            if (hit) {
                all.add(day);
            }
            day = c.frequency().equals("MONTHLY") ? nextMonthlyCandidate(day, c.startsOn()) : day.plusDays(1);
        }
        all.removeIf(c.skip()::contains);
        return all;
    }

    /** The next date that could be a monthly hit: the same day of the month later (months without it are passed by). */
    private static LocalDate nextMonthlyCandidate(LocalDate from, LocalDate start) {
        LocalDate month = from.withDayOfMonth(1).plusMonths(1);
        while (month.lengthOfMonth() < start.getDayOfMonth()) {
            month = month.plusMonths(1);
        }
        return month.withDayOfMonth(start.getDayOfMonth());
    }

    /** Every occurrence: one per date, or one per slot of every date for timed entry. */
    static List<Slot> expand(Checked c) {
        List<Slot> out = new ArrayList<>();
        for (LocalDate date : dates(c)) {
            if (!c.timed()) {
                ZonedDateTime start = ZonedDateTime.of(date, c.startTime(), c.zone());
                Instant doors = c.doorsBeforeMinutes() == null
                        ? null
                        : start.minusMinutes(c.doorsBeforeMinutes()).toInstant();
                out.add(new Slot(
                        start.toInstant(),
                        start.plusMinutes(c.durationMinutes()).toInstant(),
                        doors,
                        null));
                continue;
            }
            LocalTime at = c.startTime();
            while (!at.plusMinutes(c.slotMinutes()).isAfter(c.closesAt())
                    && !at.plusMinutes(c.slotMinutes()).isBefore(at)) {
                LocalTime end = at.plusMinutes(c.slotMinutes());
                out.add(new Slot(
                        ZonedDateTime.of(date, at, c.zone()).toInstant(),
                        ZonedDateTime.of(date, end, c.zone()).toInstant(),
                        null,
                        HOUR_MINUTE.format(at) + "–" + HOUR_MINUTE.format(end)));
                at = end;
            }
        }
        if (out.size() > (c.timed() ? MAX_SLOTS : MAX_RECURRING)) {
            throw invalid(
                    c.timed()
                            ? "That makes more than " + MAX_SLOTS
                                    + " slots. Shorten the period or make the slots longer."
                            : "That makes more than " + MAX_RECURRING + " dates.");
        }
        return out;
    }
}
