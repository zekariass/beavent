package com.beavent.backend.platform.messaging;

import org.jooq.DSLContext;

/** Addresses that bounced for good: Beavent-wide rows of {@code comms.suppressions} with the reason HARD_BOUNCE. */
class HardBounces {

    private final DSLContext system;

    HardBounces(DSLContext system) {
        this.system = system;
    }

    boolean contains(String address) {
        return Boolean.TRUE.equals(system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM comms.suppressions WHERE channel = 'EMAIL' AND org_id IS NULL"
                                + " AND reason = 'HARD_BOUNCE'"
                                + " AND destination_hash = encode(sha256(convert_to(?, 'UTF8')), 'hex'))",
                        address.strip().toLowerCase(java.util.Locale.ROOT))
                .fetchOne(0, Boolean.class));
    }
}
