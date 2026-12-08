package com.beavent.backend.admin.internal;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Moving a market between {@code PILOT}, {@code LIVE} and {@code PAUSED} (plan 9.5). Needs
 * {@code admin.markets.manage} in the market and a fresh code; audited. Going {@code LIVE} is refused unless the
 * market-readiness view says {@code READY} while {@code beavent.markets.require-readiness-for-live} is {@code true}
 * (the default). {@code PLANNED} markets go to {@code PILOT} first; a {@code RETIRED} market stays retired.
 */
@Component
public class MarketLifecycle {

    static final Set<String> TARGETS = Set.of("PILOT", "LIVE", "PAUSED");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final MarketReadiness readiness;
    private final boolean requireReadinessForLive;

    @Autowired
    MarketLifecycle(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            MarketReadiness readiness,
            @Value("${beavent.markets.require-readiness-for-live:true}") boolean requireReadinessForLive) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.readiness = readiness;
        this.requireReadinessForLive = requireReadinessForLive;
    }

    public AdminBodies.MarketSummary change(StaffAccess staff, UUID marketId, AdminBodies.MarketStatusChange in) {
        staff.require(MarketReadiness.PERMISSION);
        Assurance.requireStepUp();
        staff.requireInMarket(MarketReadiness.PERMISSION, marketId);
        return apply(staff, marketId, in.status(), in.reason());
    }

    AdminBodies.MarketSummary apply(StaffAccess staff, UUID marketId, String target, String reason) {
        if (!TARGETS.contains(target)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "A market can be moved to PILOT, LIVE or PAUSED.");
        }
        return transactions.execute(status -> {
            Record market = system.fetchOne("select code, status from ref.markets where id = ? for update", marketId);
            if (market == null) throw new ApiException(ProblemCode.NOT_FOUND);
            String code = market.get("code", String.class);
            String current = market.get("status", String.class);
            if (!current.equals(target)) {
                if ("RETIRED".equals(current)) {
                    throw new ApiException(ProblemCode.CONFLICT, "A retired market stays retired.");
                }
                if ("PLANNED".equals(current) && !"PILOT".equals(target)) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION, "A planned market opens as a pilot first.");
                }
                if ("LIVE".equals(target) && requireReadinessForLive) {
                    AdminBodies.MarketReadiness view = readiness.evaluate(marketId);
                    if (!"READY".equals(view.overall())) {
                        throw new ApiException(
                                ProblemCode.CONSTRAINT_VIOLATION,
                                "The market is not ready to go live. Gates not met: "
                                        + String.join(", ", MarketReadiness.unmet(view)) + ".");
                    }
                }
                system.execute(
                        "update ref.markets set status = ?, launched_at = case when ? = 'LIVE' then coalesce(launched_at, now())"
                                + " else launched_at end, updated_at = now() where id = ?",
                        target,
                        target,
                        marketId);
                audit.record(new Audit.Entry(
                        Audit.Actor.PLATFORM_STAFF,
                        staff.userId(),
                        null,
                        "market.status_changed",
                        "ref.market",
                        code,
                        Map.of("status", current),
                        Map.of("status", target, "readinessGuard", requireReadinessForLive),
                        reason.strip()));
            }
            Record r = system.fetchOne(
                    "select id, code, name, status, default_currency, launched_at from ref.markets where id = ?",
                    marketId);
            OffsetDateTime launched = r.get("launched_at", OffsetDateTime.class);
            return new AdminBodies.MarketSummary(
                    r.get("id", UUID.class),
                    r.get("code", String.class),
                    r.get("name", String.class),
                    r.get("status", String.class),
                    r.get("default_currency", String.class).strip(),
                    launched == null ? null : launched.toInstant());
        });
    }
}
