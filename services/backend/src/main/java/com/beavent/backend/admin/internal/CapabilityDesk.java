package com.beavent.backend.admin.internal;

import static com.beavent.db.ref.Tables.MARKET_FEATURES;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;
import static com.beavent.db.tenant.Tables.ORGANIZATION_CAPABILITIES;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * What an organization does on Beavent (appointments, events, event services …), changed by platform staff when the owner
 * asks or a self-service sign-up needs correcting. Same effect as the owner's own change in their settings; needs
 * {@code admin.orgs.manage} in the organization's market, a fresh code and a reason, and leaves an audit entry with the
 * before and after.
 */
@Component
public class CapabilityDesk {

    static final String MANAGE = "admin.orgs.manage";

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;

    CapabilityDesk(@SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
    }

    public AdminBodies.OrgCapabilities set(StaffAccess staff, UUID orgId, AdminBodies.OrgCapabilitiesChange change) {
        staff.require(MANAGE);
        Assurance.requireStepUp();
        Set<String> wanted = new TreeSet<>(change.capabilities());
        String reason = change.reason().strip();
        return transactions.execute(status -> {
            UUID market = system.select(ORGANIZATIONS.HOME_MARKET_ID)
                    .from(ORGANIZATIONS)
                    .where(ORGANIZATIONS.ID.eq(orgId), staff.marketFilter(MANAGE, ORGANIZATIONS.HOME_MARKET_ID))
                    .forUpdate()
                    .fetchOne(ORGANIZATIONS.HOME_MARKET_ID);
            if (market == null) {
                throw new ApiException(ProblemCode.NOT_FOUND);
            }
            Map<String, String> features = system.select(MARKET_FEATURES.FEATURE_CODE, MARKET_FEATURES.STATUS)
                    .from(MARKET_FEATURES)
                    .where(MARKET_FEATURES.MARKET_ID.eq(market))
                    .fetchMap(MARKET_FEATURES.FEATURE_CODE, MARKET_FEATURES.STATUS);
            for (String capability : wanted) {
                if ("DISABLED".equals(features.get(capability))) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION, capability + " is not available in this market yet.");
                }
            }
            List<String> before = enabled(orgId);
            for (String capability : before) {
                if (!wanted.contains(capability)) {
                    system.update(ORGANIZATION_CAPABILITIES)
                            .set(ORGANIZATION_CAPABILITIES.STATUS, "DISABLED")
                            .set(ORGANIZATION_CAPABILITIES.UPDATED_AT, DSL.currentOffsetDateTime())
                            .where(
                                    ORGANIZATION_CAPABILITIES.ORG_ID.eq(orgId),
                                    ORGANIZATION_CAPABILITIES.CAPABILITY.eq(capability))
                            .execute();
                }
            }
            for (String capability : wanted) {
                system.insertInto(ORGANIZATION_CAPABILITIES)
                        .set(ORGANIZATION_CAPABILITIES.ORG_ID, orgId)
                        .set(ORGANIZATION_CAPABILITIES.CAPABILITY, capability)
                        .onConflict(ORGANIZATION_CAPABILITIES.ORG_ID, ORGANIZATION_CAPABILITIES.CAPABILITY)
                        .doUpdate()
                        .set(ORGANIZATION_CAPABILITIES.STATUS, "ENABLED")
                        .set(ORGANIZATION_CAPABILITIES.ENABLED_AT, DSL.currentOffsetDateTime())
                        .set(ORGANIZATION_CAPABILITIES.UPDATED_AT, DSL.currentOffsetDateTime())
                        .where(ORGANIZATION_CAPABILITIES.STATUS.ne("ENABLED"))
                        .execute();
            }
            // Capabilities are part of the organization's representation: move its version on.
            system.update(ORGANIZATIONS)
                    .set(ORGANIZATIONS.UPDATED_AT, DSL.currentOffsetDateTime())
                    .where(ORGANIZATIONS.ID.eq(orgId))
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    orgId,
                    "organization.capabilities_changed",
                    "tenant.organization",
                    orgId.toString(),
                    Map.of("capabilities", before),
                    Map.of("capabilities", List.copyOf(wanted)),
                    reason));
            return new AdminBodies.OrgCapabilities(orgId, List.copyOf(wanted));
        });
    }

    private List<String> enabled(UUID orgId) {
        return system.select(ORGANIZATION_CAPABILITIES.CAPABILITY)
                .from(ORGANIZATION_CAPABILITIES)
                .where(ORGANIZATION_CAPABILITIES.ORG_ID.eq(orgId), ORGANIZATION_CAPABILITIES.STATUS.eq("ENABLED"))
                .orderBy(ORGANIZATION_CAPABILITIES.CAPABILITY)
                .fetch(ORGANIZATION_CAPABILITIES.CAPABILITY);
    }
}
