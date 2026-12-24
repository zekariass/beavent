package com.beavent.backend.comms.internal;

import com.beavent.backend.comms.DirectTexts;
import org.springframework.stereotype.Component;

/** The message texts other modules send themselves (see {@link DirectTexts}). */
@Component
class DirectTextsCatalogue implements DirectTexts {

    @Override
    public Message invitation(String language, Invitation invitation) {
        return TeamTexts.invitation(DirectTexts.language(language), invitation);
    }

    @Override
    public String boxOfficeTickets(String language, BoxOfficeTickets tickets) {
        return TicketTexts.boxOffice(DirectTexts.language(language), tickets);
    }

    @Override
    public String roleName(String language, String roleCode, String roleName, boolean systemRole) {
        return TeamTexts.roleName(DirectTexts.language(language), roleCode, roleName, systemRole);
    }
}
