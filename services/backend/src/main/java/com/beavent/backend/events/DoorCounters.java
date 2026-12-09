package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Live door counters (plan 7.4): who is in, who is still expected, per date, per ticket type and per gate. The numbers
 * are read from the tickets and the authoritative admission state, so they agree with what scanning decided whatever
 * order the devices synced in. A screen asks for a {@link Snapshot} when it opens, again whenever the stream says
 * something changed, and on a timer when the stream is not available.
 *
 * <p>The caller has checked the permission ({@code events.checkin} or {@code events.manage}); {@code onlyOccurrences}
 * narrows the answer to the dates a person is assigned to.
 */
public interface DoorCounters {

    /**
     * What is happening at the door, for a date, a ticket type or the whole event.
     *
     * @param sold tickets that are good now (issued and not taken back)
     * @param admitted people who came in at least once (a ticket taken back after its holder came in still counts)
     * @param inside people in the venue now (came in and did not leave)
     * @param remaining good tickets that have not come in yet ({@code sold} less the good tickets that did)
     */
    record Counts(int sold, int admitted, int inside, int remaining) {}

    record TypeCounts(UUID ticketTypeId, Map<String, String> name, Counts counts) {}

    /**
     * One gate of a date: the entries and exits scanned there.
     *
     * @param gate the gate's name; {@code null} for scans made before gates had names
     * @param admitted first entries of a ticket made at this gate
     * @param readmitted entries again, after leaving (dates that allow re-entry)
     * @param exited exits scanned at this gate
     */
    record GateCounts(String gate, int admitted, int readmitted, int exited, Instant lastScanAt) {}

    record DateCounts(
            UUID occurrenceId,
            Instant startsAt,
            Instant endsAt,
            String timezone,
            String status,
            String slotLabel,
            Counts totals,
            List<TypeCounts> types,
            List<GateCounts> gates) {}

    /**
     * @param timezone the IANA zone of the first date shown (each date also carries its own); {@code null} when no date
     *     is shown
     * @param totals the sum of the dates shown
     */
    record Snapshot(UUID eventId, Instant generatedAt, String timezone, Counts totals, List<DateCounts> dates) {}

    /**
     * @param occurrenceId one date, or {@code null} for every date of the event
     * @param onlyOccurrences {@code null} = every date; else only these
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} for an event or date that is not the
     *     organization's
     */
    Snapshot snapshot(UUID orgId, UUID eventId, UUID occurrenceId, Set<UUID> onlyOccurrences);
}
