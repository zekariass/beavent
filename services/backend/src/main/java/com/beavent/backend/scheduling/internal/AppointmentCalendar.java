package com.beavent.backend.scheduling.internal;

import static com.beavent.db.scheduling.Tables.APPOINTMENTS;
import static com.beavent.db.scheduling.Tables.APPOINTMENT_ITEMS;

import com.beavent.backend.platform.ICalendar;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.tenancy.PublicLocations;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * An appointment as an iCalendar event, for a signed "add to calendar" link (the link is checked by the caller). It
 * says what, where and when, and the booking reference, and nothing about the customer; a cancelled appointment comes
 * back as cancelled, so a calendar that has it removes it.
 */
@Component
public class AppointmentCalendar {

    private final DSLContext system;
    private final PublicLocations locations;
    private final String webUrl;

    AppointmentCalendar(
            @SystemDb DSLContext system, PublicLocations locations, @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.locations = locations;
        this.webUrl = webUrl;
    }

    /** The file in {@code am} or {@code en} (anything else reads English), or empty for an unknown appointment. */
    public Optional<String> file(UUID appointmentId, String language, Instant now) {
        String lang = "am".equals(language) ? "am" : "en";
        var a = system.select(
                        APPOINTMENTS.LOCATION_ID,
                        APPOINTMENTS.REFERENCE,
                        APPOINTMENTS.STATUS,
                        APPOINTMENTS.STARTS_AT,
                        APPOINTMENTS.ENDS_AT,
                        APPOINTMENTS.DELIVERY_MODE)
                .from(APPOINTMENTS)
                .where(APPOINTMENTS.ID.eq(appointmentId))
                .fetchOne();
        if (a == null) {
            return Optional.empty();
        }
        List<String> services = system.select(APPOINTMENT_ITEMS.SERVICE_NAME)
                .from(APPOINTMENT_ITEMS)
                .where(APPOINTMENT_ITEMS.APPOINTMENT_ID.eq(appointmentId))
                .orderBy(APPOINTMENT_ITEMS.SEQ)
                .fetch(APPOINTMENT_ITEMS.SERVICE_NAME);
        PublicLocations.Named place = locations.names(List.of(a.value1())).get(a.value1());
        String business = place == null ? "Beavent" : place.businessName();
        String summary = (services.isEmpty() ? "" : String.join(", ", services) + " · ") + business;
        // At the customer's place the address is theirs, not the business's: say nothing rather than the wrong place.
        String location = place == null || !"ON_PREMISES".equals(a.value6())
                ? null
                : place.landmark() == null || place.landmark().isBlank()
                        ? place.businessName() + ", " + place.locationName()
                        : place.businessName() + ", " + place.locationName() + ", " + place.landmark();
        String description = (lang.equals("am") ? "የቀጠሮ ቁጥር፦ " : "Booking reference: ") + a.value2();
        return Optional.of(ICalendar.of(
                new ICalendar.Event(
                        appointmentId + "@appointments.beavent",
                        a.value4().toInstant(),
                        a.value5().toInstant(),
                        summary,
                        location,
                        description,
                        webUrl + "/" + lang + "/account/bookings/" + appointmentId,
                        status(a.value3())),
                now));
    }

    private static String status(String appointment) {
        return switch (appointment) {
            case "REQUESTED", "PENDING_PAYMENT" -> "TENTATIVE";
            case "CANCELLED", "DECLINED", "EXPIRED", "NO_SHOW" -> "CANCELLED";
            default -> "CONFIRMED";
        };
    }
}
