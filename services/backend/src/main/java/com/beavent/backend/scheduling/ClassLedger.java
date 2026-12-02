package com.beavent.backend.scheduling;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * How a class (plan 6.7) holds its instructor and its room in the reservation ledger the appointment engine uses, so
 * a class and an appointment can never take the same person or room at the same time. A date of a class holds the
 * instructor and every unit of the room; availability then sees them as busy like any other reservation. The ledger's
 * exclusion constraints are the last word; these calls look first and answer with what clashes.
 *
 * <p>Runs on the system role inside the caller's transaction (the caller has checked who may do what). Dates are
 * rows of {@code events.occurrences}; nothing here changes them.
 */
public interface ClassLedger {

    /** One date of a class that needs its holders. */
    record Date(UUID occurrenceId, Instant startsAt, Instant endsAt) {}

    /**
     * Something the instructor, the room or the place is already doing at the time of a date.
     *
     * @param subject {@code INSTRUCTOR}, {@code ROOM} or {@code PLACE} (the location is closed)
     * @param kind {@code APPOINTMENT}, {@code BLOCK} (a break, a meeting or maintenance in the calendar), {@code CLASS}
     *     (another class), {@code HOLD} (someone is booking right now), {@code TIME_OFF} or {@code CLOSED}
     * @param occurrenceId the date of the class that is affected
     * @param startsAt when the other thing starts
     * @param endsAt when it ends
     * @param label an appointment's reference, a block's title or reason, a class's title, or the kind of time off
     * @param otherEventId the other class, for {@code CLASS}
     */
    record Clash(
            String subject,
            String kind,
            UUID occurrenceId,
            Instant startsAt,
            Instant endsAt,
            String label,
            UUID otherEventId) {

        /** The answer as the API gives it. */
        public Map<String, Object> asMap() {
            Map<String, Object> out = new java.util.LinkedHashMap<>();
            out.put("subject", subject);
            out.put("kind", kind);
            out.put("occurrenceId", occurrenceId.toString());
            out.put("startsAt", startsAt.toString());
            out.put("endsAt", endsAt.toString());
            if (label != null) out.put("label", label);
            if (otherEventId != null) out.put("otherEventId", otherEventId.toString());
            return out;
        }
    }

    /** The refusal that names what clashes: {@code SLOT_TAKEN} with the clashes as an extension of the problem. */
    static com.beavent.backend.platform.ApiException taken(List<Clash> clashes) {
        Clash first = clashes.getFirst();
        String who = switch (first.subject()) {
            case "INSTRUCTOR" -> "The instructor";
            case "ROOM" -> "The room";
            default -> "The place";
        };
        String what = switch (first.kind()) {
            case "APPOINTMENT" -> "has an appointment";
            case "BLOCK" -> "is blocked in the calendar";
            case "CLASS" -> "has another class";
            case "HOLD" -> "is being booked";
            case "TIME_OFF" -> "has time off";
            default -> "is closed";
        };
        String detail = who + " " + what + " at " + first.startsAt() + " to " + first.endsAt()
                + (clashes.size() > 1 ? " (and " + (clashes.size() - 1) + " more)" : "") + ".";
        return new com.beavent.backend.platform.ApiException(
                com.beavent.backend.platform.ProblemCode.SLOT_TAKEN,
                detail,
                Map.of("clashes", clashes.stream().limit(50).map(Clash::asMap).toList()));
    }

    /** Who holds one date now. {@code released} is true after the date was cancelled. */
    record Holders(
            UUID occurrenceId,
            UUID staffId,
            String staffName,
            UUID resourceId,
            String resourceName,
            Integer roomCapacity,
            boolean instructorSubstitute,
            boolean roomSubstitute,
            boolean released) {}

    /**
     * What would clash if these dates were held by this instructor and room. The dates' own current holders are not
     * counted (a class may keep or change its own). A {@code null} instructor or room is not looked at.
     */
    List<Clash> clashes(UUID orgId, UUID locationId, UUID staffId, UUID resourceId, List<Date> dates, Instant now);

    /**
     * Makes this instructor and room the holders of these dates, replacing whoever held them before (each only when
     * given). {@code substitute} marks the change as one date's own, not the series' default.
     *
     * @throws com.beavent.backend.platform.ApiException {@code SLOT_TAKEN} naming what clashes ({@code clashes})
     */
    void hold(
            UUID orgId,
            UUID locationId,
            UUID staffId,
            UUID resourceId,
            List<Date> dates,
            boolean substitute,
            Instant now);

    /** Lets go of everything these dates hold (the date was cancelled); a date with no holders is ignored. */
    void release(UUID orgId, Collection<UUID> occurrenceIds);

    /**
     * Gives the holders of one date its new time (it was postponed). A date with no holders is ignored.
     *
     * @throws com.beavent.backend.platform.ApiException {@code SLOT_TAKEN} naming what clashes at the new time
     */
    void move(UUID orgId, UUID occurrenceId, Instant startsAt, Instant endsAt, Instant now);

    /** Who holds each of these dates; a date nobody holds is absent. */
    Map<UUID, Holders> holders(Collection<UUID> occurrenceIds);
}
