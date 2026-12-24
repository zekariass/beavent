package com.beavent.backend.scheduling.web;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.CalendarLinks;
import com.beavent.backend.platform.ICalendar;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.scheduling.internal.AppointmentCalendar;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** "Add to calendar" for an appointment: the signed link from the appointment's answer opens its iCalendar file. */
@RestController
class AppointmentCalendarController {

    private final CalendarLinks links;
    private final AppointmentCalendar calendar;
    private final RateLimiter rateLimiter;
    private final Limits limits;

    AppointmentCalendarController(
            CalendarLinks links, AppointmentCalendar calendar, RateLimiter rateLimiter, Limits limits) {
        this.links = links;
        this.calendar = calendar;
        this.rateLimiter = rateLimiter;
        this.limits = limits;
    }

    @GetMapping("/v1/public/calendar/appointments/{appointmentId}.ics")
    ResponseEntity<String> file(
            @PathVariable UUID appointmentId,
            @RequestParam long expires,
            @RequestParam String sig,
            @RequestParam(required = false) String lang,
            HttpServletRequest request) {
        rateLimiter.hit(
                "calendar:ip:" + request.getRemoteAddr(),
                limits.pages().calendarPerIpPerMinute(),
                Duration.ofMinutes(1));
        Instant now = Instant.now();
        // A wrong, changed or old link and an unknown appointment answer alike.
        if (!links.valid(CalendarLinks.Kind.APPOINTMENT, appointmentId, expires, sig, now)) {
            throw new ApiException(ProblemCode.NOT_FOUND, "This calendar link is not valid any more.");
        }
        String file = calendar.file(appointmentId, lang, now)
                .orElseThrow(
                        () -> new ApiException(ProblemCode.NOT_FOUND, "This calendar link is not valid any more."));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(ICalendar.MEDIA_TYPE))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"appointment.ics\"")
                .cacheControl(CacheControl.noStore())
                .header("Referrer-Policy", "no-referrer")
                .body(file);
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints appointmentCalendarPublicEndpoints() {
            return () -> List.of("/v1/public/calendar/appointments/*");
        }
    }
}
