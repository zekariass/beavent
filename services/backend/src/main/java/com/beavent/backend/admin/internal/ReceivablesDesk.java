package com.beavent.backend.admin.internal;

import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;

/**
 * What sellers owe the platform for refunds it funded and fees it could not take (plan 5.3): who owes what, how they pay
 * back and the limit on what the platform funds for them, the transfers finance records, and the refund float. Seeing
 * needs {@code admin.payments.view}; changing terms and recording a transfer need {@code admin.payments.refund} and a
 * fresh code, and are audited.
 */
@Component
public class ReceivablesDesk {

    static final String VIEW = "admin.payments.view";
    static final String ACT = "admin.payments.refund";

    private final DSLContext system;
    private final Recoveries recoveries;

    ReceivablesDesk(@SystemDb DSLContext system, Recoveries recoveries) {
        this.system = system;
        this.recoveries = recoveries;
    }

    public List<AdminBodies.Receivable> owing(StaffAccess staff) {
        staff.require(VIEW);
        List<Recoveries.Standing> all = recoveries.owing(200);
        if (all.isEmpty()) return List.of();
        Set<UUID> visible = Set.copyOf(system.select(ORGANIZATIONS.ID)
                .from(ORGANIZATIONS)
                .where(ORGANIZATIONS.ID.in(
                        all.stream().map(Recoveries.Standing::orgId).toList()))
                .and(staff.marketFilter(VIEW, ORGANIZATIONS.HOME_MARKET_ID))
                .fetch(ORGANIZATIONS.ID));
        return all.stream()
                .filter(s -> visible.contains(s.orgId()))
                .map(ReceivablesDesk::body)
                .toList();
    }

    public List<AdminBodies.RefundFloat> refundFloat(StaffAccess staff) {
        staff.require(VIEW);
        return recoveries.refundFloat().stream()
                .map(f -> new AdminBodies.RefundFloat(
                        f.provider(),
                        f.currency(),
                        f.holdsMinor(),
                        f.promisedMinor(),
                        f.availableMinor(),
                        f.minimumMinor(),
                        f.low(),
                        f.lowSince()))
                .toList();
    }

    public AdminBodies.Receivable terms(StaffAccess staff, UUID orgId, String currency, AdminBodies.RecoveryTerms in) {
        Assurance.requireStepUp();
        visible(staff, orgId);
        Recoveries.Mode mode;
        try {
            mode = Recoveries.Mode.valueOf(in.mode());
        } catch (IllegalArgumentException e) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown way of paying back.");
        }
        recoveries.configure(
                orgId,
                mode,
                in.capBps(),
                in.exposureCapMinor(),
                staff.userId(),
                in.reason().strip());
        return body(recoveries.standing(orgId, currency));
    }

    public AdminBodies.Receivable transfer(StaffAccess staff, UUID orgId, AdminBodies.RecoveryTransfer in) {
        Assurance.requireStepUp();
        visible(staff, orgId);
        recoveries.record(
                orgId, in.currency(), in.amountMinor(), in.reference().strip(), staff.userId(), Instant.now());
        return body(recoveries.standing(orgId, in.currency()));
    }

    /** Money a business paid in advance for the refunds of an event it cancelled (plan 6.6); step-up, audited. */
    public AdminBodies.Receivable prefund(StaffAccess staff, UUID orgId, AdminBodies.RecoveryTransfer in) {
        Assurance.requireStepUp();
        visible(staff, orgId);
        recoveries.prefund(
                orgId, in.currency(), in.amountMinor(), in.reference().strip(), staff.userId(), Instant.now());
        return body(recoveries.standing(orgId, in.currency()));
    }

    private void visible(StaffAccess staff, UUID orgId) {
        staff.require(ACT);
        boolean ok = system.fetchExists(
                ORGANIZATIONS, ORGANIZATIONS.ID.eq(orgId).and(staff.marketFilter(ACT, ORGANIZATIONS.HOME_MARKET_ID)));
        if (!ok) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such business.");
    }

    private static AdminBodies.Receivable body(Recoveries.Standing s) {
        return new AdminBodies.Receivable(
                s.orgId(),
                s.organization(),
                s.currency(),
                s.refundsOwedMinor(),
                s.feesOwedMinor(),
                s.recoveredMinor(),
                s.mode().name(),
                s.capBps(),
                s.exposureCapMinor(),
                s.exposureCapSet());
    }
}
