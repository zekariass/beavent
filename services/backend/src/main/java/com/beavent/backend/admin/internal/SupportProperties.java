package com.beavent.backend.admin.internal;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.ZoneId;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Support hours, first-response targets and the pilot's pace ({@code beavent.support.*}). The defaults are the
 * recommended values of {@code docs/pilot/support-playbook.md}; change them in {@code application.properties} or with an
 * environment variable ({@code BEAVENT_SUPPORT_FIRST_RESPONSE_SEV1=PT10M}). Hours are local times in {@link #timezone}.
 */
@ConfigurationProperties("beavent.support")
public record SupportProperties(
        /* The contact named in security notices to people (a phone number or an address). Empty = none named. */
        @DefaultValue("") String contact,
        @DefaultValue Hours hours,
        @DefaultValue Days days,
        @DefaultValue("Africa/Addis_Ababa") ZoneId timezone,
        @DefaultValue FirstResponse firstResponse,
        /* The day the weekly support review is held. */
        @DefaultValue("MONDAY") DayOfWeek weeklyReviewDay,
        @DefaultValue PilotPace pilotPace) {

    /** {@code HH:mm-HH:mm}. */
    public record Hours(
            /* While an event is on sale or running. */
            @DefaultValue("08:00-20:00") String eventDay,
            @DefaultValue("08:00-18:00") String normal) {}

    /** A range such as {@code MON-SAT}. */
    public record Days(@DefaultValue("MON-SAT") String normal) {}

    /**
     * Time to the first human answer, counted inside support hours. Severity 3 is "by 12:00 the next working day"; it is
     * modelled as a duration from the end of normal hours (18:00 + PT18H = 12:00 the next day).
     */
    public record FirstResponse(
            @DefaultValue("PT5M") Duration sev1,
            @DefaultValue("PT30M") Duration sev2,
            @DefaultValue("PT15M") Duration sev2EventDay,
            @DefaultValue("PT18H") Duration sev3) {}

    /** How fast the pilot grows. */
    public record PilotPace(
            @DefaultValue("2") int businessesPerWeek,
            @DefaultValue("1") int organizersPerWeek,
            @DefaultValue("4") int pilotMinWeeks) {}
}
