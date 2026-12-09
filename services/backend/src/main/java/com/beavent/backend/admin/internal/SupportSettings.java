package com.beavent.backend.admin.internal;

import org.springframework.stereotype.Component;

/** The effective support settings (read only): hours, response targets and pilot pace, from {@link SupportProperties}. */
@Component
public class SupportSettings {

    private final SupportProperties properties;

    SupportSettings(SupportProperties properties) {
        this.properties = properties;
    }

    /** Support agents and market managers may read them; the values are configuration, not secrets. */
    public AdminBodies.SupportSettings view(StaffAccess staff) {
        if (!staff.can("admin.support")) {
            staff.require(MarketReadiness.PERMISSION);
        }
        return of(properties);
    }

    static AdminBodies.SupportSettings of(SupportProperties p) {
        return new AdminBodies.SupportSettings(
                p.contact(),
                p.timezone().getId(),
                new AdminBodies.SupportHours(
                        p.hours().normal(), p.hours().eventDay(), p.days().normal()),
                new AdminBodies.SupportFirstResponse(
                        p.firstResponse().sev1().toString(),
                        p.firstResponse().sev2().toString(),
                        p.firstResponse().sev2EventDay().toString(),
                        p.firstResponse().sev3().toString()),
                p.weeklyReviewDay().name(),
                new AdminBodies.SupportPilotPace(
                        p.pilotPace().businessesPerWeek(),
                        p.pilotPace().organizersPerWeek(),
                        p.pilotPace().pilotMinWeeks()));
    }
}
