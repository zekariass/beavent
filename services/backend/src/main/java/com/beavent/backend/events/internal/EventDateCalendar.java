package com.beavent.backend.events.internal;

import com.beavent.backend.platform.ICalendar;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * One date of an event as an iCalendar event, for the signed "add to calendar" link of a ticket (the caller checks the
 * link). The title is in the reader's language when the organizer wrote one, else in the event's own; a cancelled
 * date comes back as cancelled and a postponed one as tentative.
 */
@Component
public class EventDateCalendar {

    private final DSLContext system;
    private final String webUrl;

    EventDateCalendar(@SystemDb DSLContext system, @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.webUrl = webUrl;
    }

    /** The file in {@code am} or {@code en} (anything else reads English), or empty for an unknown date. */
    public Optional<String> file(UUID occurrenceId, String language, Instant now) {
        String lang = "am".equals(language) ? "am" : "en";
        Record r = system.resultQuery("""
                        SELECT occ.starts_at, occ.ends_at, occ.status, e.format, e.slug::text AS event_slug,
                               org.slug::text AS org_slug, org.display_name, pl.name AS place_name,
                               pl.landmark AS place_landmark, pl.address_line AS place_address, pl.city AS place_city,
                               (SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id
                                 ORDER BY (x.language_code = ?) DESC, (x.language_code = e.source_language) DESC
                                 LIMIT 1) AS title
                          FROM events.occurrences occ
                          JOIN events.events e ON e.id = occ.event_id
                          JOIN tenant.organizations org ON org.id = e.org_id
                          LEFT JOIN tenant.places pl ON pl.id = occ.place_id
                         WHERE occ.id = ?
                        """, lang, occurrenceId).fetchOne();
        if (r == null) {
            return Optional.empty();
        }
        String place = "ONLINE".equals(r.get("format", String.class))
                ? null
                : join(
                        r.get("place_name", String.class),
                        r.get("place_landmark", String.class),
                        r.get("place_address", String.class),
                        r.get("place_city", String.class));
        String title = r.get("title", String.class);
        String organizer = r.get("display_name", String.class);
        return Optional.of(ICalendar.of(
                new ICalendar.Event(
                        occurrenceId + "@events.beavent",
                        r.get("starts_at", OffsetDateTime.class).toInstant(),
                        r.get("ends_at", OffsetDateTime.class).toInstant(),
                        title == null ? organizer : title,
                        place,
                        organizer,
                        webUrl + "/" + lang + "/e/" + r.get("org_slug", String.class) + "/"
                                + r.get("event_slug", String.class),
                        switch (r.get("status", String.class)) {
                            case "CANCELLED" -> "CANCELLED";
                            case "POSTPONED" -> "TENTATIVE";
                            default -> "CONFIRMED";
                        }),
                now));
    }

    /** The parts of an address that are there, landmark first. */
    private static String join(String... parts) {
        StringBuilder out = new StringBuilder();
        for (String part : parts) {
            if (part == null || part.isBlank()) continue;
            if (!out.isEmpty()) out.append(", ");
            out.append(part.strip());
        }
        return out.isEmpty() ? null : out.toString();
    }
}
