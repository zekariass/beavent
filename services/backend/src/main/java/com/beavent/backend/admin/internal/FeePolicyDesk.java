package com.beavent.backend.admin.internal;

import static com.beavent.db.billing.Tables.FEE_REFUND_POLICIES;
import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * What a market gives back of the platform's fee for each kind of refund (plan 5.4, docs/04 §8). Seeing needs
 * {@code admin.payments.view}; changing needs {@code admin.billing.manage} in that market and a fresh code, and is audited.
 */
@Component
public class FeePolicyDesk {

    static final String VIEW = "admin.payments.view";
    static final String ACT = "admin.billing.manage";
    static final Set<String> CAUSES = Set.of(
            "BUSINESS_CANCELLED",
            "CUSTOMER_CANCELLED",
            "SERVICE_PROBLEM",
            "CUSTOMER_REQUEST",
            "GOODWILL",
            "CORRECTION");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;

    FeePolicyDesk(@SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
    }

    public List<AdminBodies.FeePolicy> list(StaffAccess staff) {
        staff.require(VIEW);
        return system.select(
                        MARKETS.CODE,
                        FEE_REFUND_POLICIES.CAUSE,
                        FEE_REFUND_POLICIES.RETURNED_BPS,
                        FEE_REFUND_POLICIES.UPDATED_AT)
                .from(FEE_REFUND_POLICIES)
                .join(MARKETS)
                .on(MARKETS.ID.eq(FEE_REFUND_POLICIES.MARKET_ID))
                .where(staff.marketFilter(VIEW, MARKETS.ID))
                .orderBy(MARKETS.CODE, FEE_REFUND_POLICIES.CAUSE)
                .fetch(r -> new AdminBodies.FeePolicy(
                        r.value1(), r.value2(), r.value3(), r.value4().toInstant()));
    }

    public AdminBodies.FeePolicy change(
            StaffAccess staff, String marketCode, String cause, AdminBodies.FeePolicyChange in) {
        staff.require(ACT);
        Assurance.requireStepUp();
        if (!CAUSES.contains(cause)) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such kind of refund.");
        var market = system.select(MARKETS.ID)
                .from(MARKETS)
                .where(MARKETS.CODE.eq(marketCode))
                .and(staff.marketFilter(ACT, MARKETS.ID))
                .fetchOne(MARKETS.ID);
        if (market == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such market.");
        return transactions.execute(status -> {
            Integer before = system.select(FEE_REFUND_POLICIES.RETURNED_BPS)
                    .from(FEE_REFUND_POLICIES)
                    .where(FEE_REFUND_POLICIES.MARKET_ID.eq(market), FEE_REFUND_POLICIES.CAUSE.eq(cause))
                    .fetchOne(FEE_REFUND_POLICIES.RETURNED_BPS);
            Instant now = Instant.now();
            system.insertInto(FEE_REFUND_POLICIES)
                    .set(FEE_REFUND_POLICIES.MARKET_ID, market)
                    .set(FEE_REFUND_POLICIES.CAUSE, cause)
                    .set(FEE_REFUND_POLICIES.RETURNED_BPS, in.returnedBps())
                    .set(FEE_REFUND_POLICIES.UPDATED_BY, staff.userId())
                    .onConflict(FEE_REFUND_POLICIES.MARKET_ID, FEE_REFUND_POLICIES.CAUSE)
                    .doUpdate()
                    .set(FEE_REFUND_POLICIES.RETURNED_BPS, in.returnedBps())
                    .set(FEE_REFUND_POLICIES.UPDATED_BY, staff.userId())
                    .set(FEE_REFUND_POLICIES.UPDATED_AT, now.atOffset(ZoneOffset.UTC))
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "fee_policy.changed",
                    "billing.fee_refund_policies",
                    marketCode + ":" + cause,
                    before == null ? Map.of() : Map.of("returnedBps", before),
                    Map.of("returnedBps", in.returnedBps()),
                    in.reason().strip()));
            return new AdminBodies.FeePolicy(marketCode, cause, in.returnedBps(), now);
        });
    }
}
