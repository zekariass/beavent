package com.beavent.backend.platform;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;

/**
 * One event as an iCalendar file (RFC 5545), for "add to calendar". Times are written in UTC ({@code Z}), which every
 * calendar shows in its own zone, so no time zone definition is needed. Lines end in CRLF, text is escaped and long
 * lines are folded at 75 octets without splitting a character.
 */
public final class ICalendar {

    /** The media type of the file. */
    public static final String MEDIA_TYPE = "text/calendar;charset=UTF-8";

    private static final DateTimeFormatter UTC =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);

    private ICalendar() {}

    /**
     * @param uid stays the same for the same appointment or date, so a calendar replaces the event it already has
     * @param status {@code CONFIRMED}, {@code TENTATIVE} or {@code CANCELLED}
     * @param location where it happens, or {@code null}
     * @param description extra lines, or {@code null}
     * @param url the page of the appointment or the event, or {@code null}
     */
    public record Event(
            String uid,
            Instant start,
            Instant end,
            String summary,
            String location,
            String description,
            String url,
            String status) {}

    public static String of(Event event, Instant now) {
        StringBuilder out = new StringBuilder();
        line(out, "BEGIN:VCALENDAR");
        line(out, "VERSION:2.0");
        line(out, "PRODID:-//Beavent//Beavent//EN");
        line(out, "CALSCALE:GREGORIAN");
        line(out, "METHOD:PUBLISH");
        line(out, "BEGIN:VEVENT");
        line(out, "UID:" + text(event.uid()));
        line(out, "DTSTAMP:" + UTC.format(now.truncatedTo(ChronoUnit.SECONDS)));
        line(out, "DTSTART:" + UTC.format(event.start().truncatedTo(ChronoUnit.SECONDS)));
        line(out, "DTEND:" + UTC.format(event.end().truncatedTo(ChronoUnit.SECONDS)));
        line(out, "SUMMARY:" + text(event.summary()));
        if (event.location() != null && !event.location().isBlank()) {
            line(out, "LOCATION:" + text(event.location()));
        }
        if (event.description() != null && !event.description().isBlank()) {
            line(out, "DESCRIPTION:" + text(event.description()));
        }
        if (event.url() != null) {
            line(out, "URL:" + event.url());
        }
        line(out, "STATUS:" + event.status());
        line(out, "TRANSP:OPAQUE");
        line(out, "END:VEVENT");
        line(out, "END:VCALENDAR");
        return out.toString();
    }

    /** TEXT value escaping (RFC 5545 §3.3.11). */
    static String text(String value) {
        if (value == null) return "";
        return value.replace("\\", "\\\\")
                .replace(";", "\\;")
                .replace(",", "\\,")
                .replace("\r\n", "\\n")
                .replace("\n", "\\n")
                .replace("\r", "\\n");
    }

    /** Appends a content line, folded at 75 octets (RFC 5545 §3.1), never inside a UTF-8 character. */
    private static void line(StringBuilder out, String content) {
        int octets = 0;
        int limit = 75;
        for (int i = 0; i < content.length(); ) {
            int cp = content.codePointAt(i);
            int size = new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8).length;
            if (octets + size > limit) {
                out.append("\r\n ");
                octets = 1;
            }
            out.appendCodePoint(cp);
            octets += size;
            i += Character.charCount(cp);
        }
        out.append("\r\n");
    }
}
