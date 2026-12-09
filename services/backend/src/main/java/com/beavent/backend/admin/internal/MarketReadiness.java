package com.beavent.backend.admin.internal;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The market-readiness view (plan 9.5, doc 06 section 4): every activation gate of a market, computed from the data and
 * the configuration where software can tell, and confirmed by a named staff member where only a person can (translation
 * review, backup drill, edge rule SEC-07, store accounts, the risk figures).
 *
 * <p>A gate is {@code MET}, {@code NOT_MET}, {@code MANUAL} (a person has to confirm it; not yet) or {@code UNKNOWN} (the
 * check could not run). A manual gate becomes {@code MET} when confirmed, but only while its automatic part is not
 * failing. The market is {@code READY} only when every gate is {@code MET}. Seeing and confirming need
 * {@code admin.markets.manage} in the market; recording and clearing a confirmation also need a fresh code and are
 * audited.
 */
@Component
public class MarketReadiness {

    static final String PERMISSION = "admin.markets.manage";

    // Gate codes: stable, shown to clients (extensible). New gates can be added; clients show an unknown one as a plain
    // row.
    static final String LEGAL_DOCUMENTS = "LEGAL_DOCUMENTS";
    static final String TAX_RATES_VERIFIED = "TAX_RATES_VERIFIED";
    static final String PAYMENT_CAPABILITIES_LIVE = "PAYMENT_CAPABILITIES_LIVE";
    static final String SMS_SENDER = "SMS_SENDER";
    static final String SUPPORT_CONTACTS = "SUPPORT_CONTACTS";
    static final String HOLIDAYS_SEEDED = "HOLIDAYS_SEEDED";
    static final String FEE_RULES_AND_PLAN_PRICES = "FEE_RULES_AND_PLAN_PRICES";
    static final String RISK_DEFAULTS = "RISK_DEFAULTS";
    static final String RECONCILIATION_DRY_RUN = "RECONCILIATION_DRY_RUN";
    static final String TRANSLATIONS_REVIEWED = "TRANSLATIONS_REVIEWED";
    static final String BACKUP_RESTORE_DRILL = "BACKUP_RESTORE_DRILL";
    static final String EDGE_CLIENT_ADDRESS = "EDGE_CLIENT_ADDRESS";
    static final String STORE_ACCOUNTS = "STORE_ACCOUNTS";

    static final List<String> REQUIRED_DOCUMENTS =
            List.of("CONSUMER_TERMS", "PARTNER_TERMS", "PRIVACY_NOTICE", "REFUND_POLICY", "MERCHANT_AGREEMENT");
    static final List<String> REQUIRED_FEES =
            List.of("MARKETPLACE_NEW_CLIENT", "TICKET_SERVICE_FEE", "PAYMENT_PROCESSING", "PAYOUT_FEE");
    static final List<String> SUPPORT_KEYS = List.of("phone", "email", "hours", "escalation");

    private static final String CHECKLIST = "docs/pilot/activation-gates.md";

    private record Def(String code, boolean manual, String owner, String reference, Function<Market, Result> check) {}

    private record Result(String status, String detail, String evidence) {}

    /** The market row the checks work from. */
    private record Market(
            UUID id,
            String code,
            String countryCode,
            String status,
            String currency,
            String language,
            ZoneId zone,
            Set<String> launchLanguages) {}

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final Environment env;
    private final Clock clock;
    private final SupportProperties support;
    private final List<Def> defs;

    @Autowired
    MarketReadiness(
            @SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Audit audit, Environment env) {
        this(system, transactions, audit, env, Clock.systemUTC());
    }

    MarketReadiness(DSLContext system, TransactionTemplate transactions, Audit audit, Environment env, Clock clock) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.env = env;
        this.clock = clock;
        this.support = org.springframework.boot.context.properties.bind.Binder.get(env)
                .bindOrCreate("beavent.support", SupportProperties.class);
        this.defs = List.of(
                new Def(LEGAL_DOCUMENTS, false, "Counsel", "Doc 06 section 4, gate 2", this::legalDocuments),
                new Def(
                        TAX_RATES_VERIFIED,
                        false,
                        "Finance and tax adviser",
                        "Doc 06 section 4, gate 3",
                        this::taxRates),
                new Def(
                        PAYMENT_CAPABILITIES_LIVE,
                        false,
                        "Payments engineering",
                        "Doc 06 section 4, gate 5",
                        this::paymentCapabilities),
                new Def(SMS_SENDER, false, "Ops", "Doc 06 section 4, gate 7", this::smsSender),
                new Def(SUPPORT_CONTACTS, false, "Ops", "Doc 06 section 4, gate 8", this::supportContacts),
                new Def(HOLIDAYS_SEEDED, false, "Ops data", "Doc 06 section 4, gate 9", this::holidays),
                new Def(
                        FEE_RULES_AND_PLAN_PRICES,
                        false,
                        "Finance and product",
                        "Doc 06 section 4, gate 12",
                        this::feesAndPrices),
                new Def(
                        RISK_DEFAULTS,
                        true,
                        "Finance, product and risk",
                        "Doc 06 section 4, gate 11",
                        this::riskDefaults),
                new Def(
                        RECONCILIATION_DRY_RUN,
                        false,
                        "Finance",
                        "Doc 06 section 4, gate 14; docs/ops/runbooks/reconciliation-exceptions.md",
                        this::reconciliation),
                new Def(TRANSLATIONS_REVIEWED, true, "Product", "Doc 06 section 4, gate 10", this::translations),
                new Def(
                        BACKUP_RESTORE_DRILL,
                        true,
                        "Engineering",
                        "docs/ops/runbooks/backup-restore.md",
                        m -> manual(
                                "Run ops/backup/drill.sh against a production backup with WAL archiving and point-in-time"
                                        + " recovery (targets: 5 minutes of data, 1 hour to restore), then confirm here.",
                                "Not stored in the database")),
                new Def(
                        EDGE_CLIENT_ADDRESS,
                        true,
                        "Engineering with hosting",
                        "Security finding SEC-07 (docs/security/asvs-l2-review.md)",
                        m -> manual(
                                "The proxy must overwrite X-Forwarded-For and the API must trust only that proxy. Send a"
                                        + " request with a made-up X-Forwarded-For and confirm the rate limit still counts"
                                        + " the real address, then confirm here.",
                                "Not stored in the database")),
                new Def(
                        STORE_ACCOUNTS,
                        true,
                        "Ops",
                        "Decision D11 (docs/release.md)",
                        m -> manual(
                                "Apple and Google developer accounts, Expo organisation and token, bundle identifiers,"
                                        + " store names in both languages and the privacy policy URL are in hand."
                                        + " Confirm here when they are.",
                                "Not stored in the database")));
    }

    // --- the view ---------------------------------------------------------------------------------------------------

    /** The markets the staff member may manage, with their ids (the readiness view is addressed by id). */
    public List<AdminBodies.MarketSummary> markets(StaffAccess staff) {
        staff.require(PERMISSION);
        Set<UUID> scope = staff.marketsByPermission().get(PERMISSION);
        boolean all = scope.contains(StaffAccess.ALL_MARKETS);
        List<AdminBodies.MarketSummary> out = new ArrayList<>();
        for (Record r : system.fetch(
                "select id, code, name, status, default_currency, launched_at from ref.markets order by code")) {
            UUID id = r.get("id", UUID.class);
            if (!all && !scope.contains(id)) continue;
            out.add(new AdminBodies.MarketSummary(
                    id,
                    r.get("code", String.class),
                    r.get("name", String.class),
                    r.get("status", String.class),
                    r.get("default_currency", String.class).strip(),
                    r.get("launched_at", java.time.OffsetDateTime.class) == null
                            ? null
                            : r.get("launched_at", java.time.OffsetDateTime.class)
                                    .toInstant()));
        }
        return out;
    }

    public AdminBodies.MarketReadiness readiness(StaffAccess staff, UUID marketId) {
        staff.requireInMarket(PERMISSION, marketId);
        return evaluate(marketId);
    }

    /** The whole view for one market, with no staff check: the guard on going LIVE uses it too. */
    AdminBodies.MarketReadiness evaluate(UUID marketId) {
        Market market = market(marketId);
        Map<String, AdminBodies.GateConfirmation> confirmations = confirmations(marketId);
        List<AdminBodies.ReadinessGate> gates = new ArrayList<>();
        int met = 0;
        int notMet = 0;
        int manual = 0;
        int unknown = 0;
        for (Def def : defs) {
            Result result = run(def, market);
            AdminBodies.GateConfirmation confirmation = confirmations.get(def.code());
            String status = result.status();
            if (def.manual() && "MANUAL".equals(status) && confirmation != null) {
                status = "MET";
            }
            switch (status) {
                case "MET" -> met++;
                case "NOT_MET" -> notMet++;
                case "MANUAL" -> manual++;
                default -> unknown++;
            }
            gates.add(new AdminBodies.ReadinessGate(
                    def.code(),
                    def.manual() ? "MANUAL" : "AUTOMATIC",
                    status,
                    result.detail(),
                    result.evidence(),
                    def.owner(),
                    def.reference() + "; " + CHECKLIST,
                    def.manual(),
                    confirmation));
        }
        return new AdminBodies.MarketReadiness(
                market.id(),
                market.code(),
                market.status(),
                met == defs.size() ? "READY" : "NOT_READY",
                Instant.now(clock),
                new AdminBodies.ReadinessCount(met, notMet, manual, unknown),
                gates);
    }

    /** The codes of the gates that are not met, for a refusal message. */
    static List<String> unmet(AdminBodies.MarketReadiness readiness) {
        return readiness.gates().stream()
                .filter(g -> !"MET".equals(g.status()))
                .map(AdminBodies.ReadinessGate::code)
                .toList();
    }

    private Result run(Def def, Market market) {
        try {
            return def.check().apply(market);
        } catch (RuntimeException e) {
            return new Result(
                    "UNKNOWN", "The check could not run (" + e.getClass().getSimpleName() + ").", "See the server log");
        }
    }

    // --- manual confirmations ---------------------------------------------------------------------------------------

    public AdminBodies.ReadinessGate confirm(StaffAccess staff, UUID marketId, String gateCode, String note) {
        staff.require(PERMISSION);
        Assurance.requireStepUp();
        staff.requireInMarket(PERMISSION, marketId);
        return confirmGate(staff, marketId, gateCode, note);
    }

    AdminBodies.ReadinessGate confirmGate(StaffAccess staff, UUID marketId, String gateCode, String note) {
        Market market = market(marketId);
        Def def = def(gateCode);
        if (!def.manual()) {
            throw new ApiException(
                    ProblemCode.CONSTRAINT_VIOLATION,
                    "This gate is checked by the software; it cannot be confirmed by hand.");
        }
        Result result = run(def, market);
        if (!"MANUAL".equals(result.status())) {
            throw new ApiException(
                    ProblemCode.CONSTRAINT_VIOLATION,
                    "Something in this gate is not in place yet, so it cannot be confirmed: " + result.detail());
        }
        String text = note.strip();
        transactions.executeWithoutResult(status -> {
            Record before = system.fetchOne(
                    "select checked_by, note from ref.market_gate_checks where market_id = ? and gate_code = ?",
                    marketId,
                    gateCode);
            system.execute(
                    "insert into ref.market_gate_checks (market_id, gate_code, checked_by, checked_at, note)"
                            + " values (?, ?, ?, now(), ?)"
                            + " on conflict (market_id, gate_code) do update set checked_by = excluded.checked_by,"
                            + " checked_at = excluded.checked_at, note = excluded.note",
                    marketId,
                    gateCode,
                    staff.userId(),
                    text);
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "market_gate.confirmed",
                    "ref.market_gate_check",
                    market.code() + ":" + gateCode,
                    before == null ? Map.of() : Map.of("note", before.get("note", String.class)),
                    Map.of("note", text),
                    text));
        });
        return gateOf(evaluate(marketId), gateCode);
    }

    public void clear(StaffAccess staff, UUID marketId, String gateCode, String reason) {
        staff.require(PERMISSION);
        Assurance.requireStepUp();
        staff.requireInMarket(PERMISSION, marketId);
        clearGate(staff, marketId, gateCode, reason);
    }

    void clearGate(StaffAccess staff, UUID marketId, String gateCode, String reason) {
        Market market = market(marketId);
        def(gateCode);
        if (reason == null || reason.strip().length() < 3) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say why the confirmation is withdrawn.");
        }
        transactions.executeWithoutResult(status -> {
            Record before = system.fetchOne(
                    "delete from ref.market_gate_checks where market_id = ? and gate_code = ? returning note",
                    marketId,
                    gateCode);
            if (before != null) {
                audit.record(new Audit.Entry(
                        Audit.Actor.PLATFORM_STAFF,
                        staff.userId(),
                        null,
                        "market_gate.cleared",
                        "ref.market_gate_check",
                        market.code() + ":" + gateCode,
                        Map.of("note", before.get("note", String.class)),
                        Map.of(),
                        reason.strip()));
            }
        });
    }

    private Def def(String gateCode) {
        return defs.stream()
                .filter(d -> d.code().equals(gateCode))
                .findFirst()
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such gate."));
    }

    private static AdminBodies.ReadinessGate gateOf(AdminBodies.MarketReadiness readiness, String code) {
        return readiness.gates().stream()
                .filter(g -> g.code().equals(code))
                .findFirst()
                .orElseThrow();
    }

    private Map<String, AdminBodies.GateConfirmation> confirmations(UUID marketId) {
        Map<String, AdminBodies.GateConfirmation> out = new LinkedHashMap<>();
        for (Record r : system.fetch(
                "select gate_code, checked_by, checked_at, note from ref.market_gate_checks where market_id = ?",
                marketId)) {
            out.put(
                    r.get("gate_code", String.class),
                    new AdminBodies.GateConfirmation(
                            r.get("checked_by", UUID.class),
                            r.get("checked_at", java.time.OffsetDateTime.class).toInstant(),
                            r.get("note", String.class)));
        }
        return out;
    }

    private Market market(UUID marketId) {
        Record r = system.fetchOne(
                "select id, code, country_code, status, default_currency, default_language, default_timezone"
                        + " from ref.markets where id = ?",
                marketId);
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND);
        String language = r.get("default_language", String.class);
        Set<String> languages = new LinkedHashSet<>(List.of(language, "en"));
        return new Market(
                r.get("id", UUID.class),
                r.get("code", String.class),
                r.get("country_code", String.class).strip(),
                r.get("status", String.class),
                r.get("default_currency", String.class).strip(),
                language,
                ZoneId.of(r.get("default_timezone", String.class)),
                languages);
    }

    // --- the checks -------------------------------------------------------------------------------------------------

    private static Result met(String detail, String evidence) {
        return new Result("MET", detail, evidence);
    }

    private static Result notMet(String detail, String evidence) {
        return new Result("NOT_MET", detail, evidence);
    }

    private static Result manual(String detail, String evidence) {
        return new Result("MANUAL", detail, evidence);
    }

    private long count(String sql, Object... args) {
        Long n = system.fetchOne(sql, args).get(0, Long.class);
        return n == null ? 0 : n;
    }

    /** Terms and policies published and in force, in the launch languages (the market's default and English). */
    private Result legalDocuments(Market m) {
        String evidence =
                "ref.legal_documents and ref.legal_document_versions (the market's own, else the global ones)";
        Set<String> found = new TreeSet<>();
        for (Record r : system.fetch(
                "select d.code, v.language_code from ref.legal_documents d"
                        + " join ref.legal_document_versions v on v.document_id = d.id"
                        + " where (d.market_id = ? or d.market_id is null)"
                        + " and v.published_at is not null and v.published_at <= now() and v.effective_at <= now()",
                m.id())) {
            found.add(r.get("code", String.class) + "/" + r.get("language_code", String.class));
        }
        List<String> missing = new ArrayList<>();
        for (String code : REQUIRED_DOCUMENTS) {
            for (String language : m.launchLanguages()) {
                if (!found.contains(code + "/" + language)) missing.add(code + " in " + language);
            }
        }
        int needed = REQUIRED_DOCUMENTS.size() * m.launchLanguages().size();
        return missing.isEmpty()
                ? met(needed + " of " + needed + " documents have a published version in force.", evidence)
                : notMet(
                        (needed - missing.size()) + " of " + needed + " documents are published. Missing: "
                                + String.join(", ", missing) + ".",
                        evidence);
    }

    /** Every tax rate that is or will be in force for the country is verified. */
    private Result taxRates(Market m) {
        String evidence = "ref.tax_rates for " + m.countryCode() + " (is_verified, source_reference)";
        LocalDate today = LocalDate.now(clock.withZone(m.zone()));
        Record r = system.fetchOne(
                "select count(*) as total,"
                        + " count(*) filter (where not is_verified) as unverified,"
                        + " count(*) filter (where btrim(source_reference) = '') as no_source,"
                        + " count(*) filter (where valid_during @> ?::date) as in_force"
                        + " from ref.tax_rates where country_code = ? and (upper(valid_during) is null or upper(valid_during) > ?::date)",
                today,
                m.countryCode(),
                today);
        long total = r.get("total", Long.class);
        long unverified = r.get("unverified", Long.class);
        long noSource = r.get("no_source", Long.class);
        long inForce = r.get("in_force", Long.class);
        if (total == 0 || inForce == 0) {
            return notMet("No tax rate is in force for " + m.countryCode() + ".", evidence);
        }
        if (unverified > 0 || noSource > 0) {
            return notMet(
                    unverified + " of " + total + " tax rates are not verified; " + noSource
                            + " have no source reference.",
                    evidence);
        }
        return met(total + " tax rates, all verified with a source reference.", evidence);
    }

    /** The deployment's chosen provider has its ways of paying proven live for this market's country and currency. */
    private Result paymentCapabilities(Market m) {
        String provider =
                env.getProperty("beavent.payments.provider", "ARIFPAY").strip().toUpperCase();
        String environment = env.getProperty("beavent.payments.environment", "SANDBOX");
        String evidence = "payments.provider_capabilities for " + provider + " " + m.countryCode() + " " + m.currency()
                + " (status, verified_at); beavent.payments.provider";
        if (!Set.of("ARIFPAY", "CHAPA").contains(provider)) {
            return new Result("UNKNOWN", "The configured payment provider is " + provider + ".", evidence);
        }
        Map<String, Integer> byStatus = new TreeMap<>();
        int liveCollect = 0;
        int liveRefundApi = 0;
        int livePayout = 0;
        for (Record r : system.fetch(
                "select status, can_collect, can_refund_api, can_payout, verified_at from payments.provider_capabilities"
                        + " where provider_code = ? and country_code = ? and currency_code = ?",
                provider,
                m.countryCode(),
                m.currency())) {
            String status = r.get("status", String.class);
            byStatus.merge(status, 1, Integer::sum);
            boolean live = "LIVE".equals(status) && r.get("verified_at") != null;
            if (live && r.get("can_collect", Boolean.class)) liveCollect++;
            if (live && r.get("can_refund_api", Boolean.class)) liveRefundApi++;
            if (live && r.get("can_payout", Boolean.class)) livePayout++;
        }
        String found = byStatus.isEmpty() ? "no ways of paying" : byStatus.toString();
        String detail = provider + " has " + found + " (deployment environment " + environment + "); "
                + liveCollect + " live ways to collect, refund by the provider's API on " + liveRefundApi
                + " (the others are refunded by hand), payout by the provider on " + livePayout + ".";
        boolean open = byStatus.getOrDefault("SANDBOX", 0) + byStatus.getOrDefault("SUSPENDED", 0) > 0;
        if (liveCollect == 0) return notMet(detail + " Nothing is live yet.", evidence);
        if (open) return notMet(detail + " Some ways of paying are still in the sandbox or suspended.", evidence);
        return met(detail, evidence);
    }

    /** A real SMS provider is configured, and an active sender and templates in the launch languages exist. */
    private Result smsSender(Market m) {
        String provider = env.getProperty("beavent.sms.provider", "").strip();
        String evidence = "beavent.sms.provider; comms.provider_accounts (SMS); comms.templates (SMS)";
        if (provider.isEmpty()) {
            return new Result("UNKNOWN", "No SMS provider is configured (beavent.sms.provider is empty).", evidence);
        }
        if (provider.equalsIgnoreCase("log")) {
            return notMet(
                    "The SMS provider is 'log': messages are written to the log and nobody receives them.", evidence);
        }
        long senders = count(
                "select count(*) from comms.provider_accounts where channel = 'SMS' and status = 'ACTIVE'"
                        + " and (market_id = ? or market_id is null)",
                m.id());
        Set<String> templateLanguages = new TreeSet<>();
        for (Record r : system.fetch(
                "select distinct language_code from comms.templates where channel = 'SMS' and status = 'ACTIVE'"
                        + " and org_id is null")) {
            templateLanguages.add(r.get("language_code", String.class));
        }
        List<String> noTemplates = m.launchLanguages().stream()
                .filter(l -> !templateLanguages.contains(l))
                .toList();
        String detail = "SMS provider '" + provider + "'; " + senders
                + " active sender account(s) for the market; SMS templates in "
                + (templateLanguages.isEmpty() ? "no language" : String.join(", ", templateLanguages)) + ".";
        if (senders == 0) return notMet(detail + " No active SMS sender account is registered.", evidence);
        if (!noTemplates.isEmpty()) {
            return notMet(detail + " No active SMS template in " + String.join(", ", noTemplates) + ".", evidence);
        }
        return met(detail, evidence);
    }

    /** Hours, phone, email and escalation are set on the market, and staff hold roles scoped to it. */
    private Result supportContacts(Market m) {
        String evidence = "ref.markets.support_contacts (" + String.join(", ", SUPPORT_KEYS)
                + "); iam.user_staff_roles with this market_id";
        Record r = system.fetchOne(
                "select support_contacts ->> 'phone' as phone, support_contacts ->> 'email' as email,"
                        + " support_contacts ->> 'hours' as hours, support_contacts ->> 'escalation' as escalation"
                        + " from ref.markets where id = ?",
                m.id());
        List<String> missing = new ArrayList<>();
        boolean hoursFromConfiguration = false;
        for (String key : SUPPORT_KEYS) {
            String value = r.get(key, String.class);
            if ((value == null || value.isBlank()) && key.equals("hours")) {
                // The market's own hours are optional: the platform default (beavent.support.hours.normal) applies.
                hoursFromConfiguration = true;
                continue;
            }
            if (value == null || value.isBlank()) missing.add(key);
        }
        long staff = count(
                "select count(distinct user_id) from iam.user_staff_roles where market_id = ? and revoked_at is null"
                        + " and (expires_at is null or expires_at > now())",
                m.id());
        String detail = (missing.isEmpty()
                        ? "All support contact fields are set"
                                + (hoursFromConfiguration
                                        ? " (hours: the platform default "
                                                + support.hours().normal() + ", beavent.support.hours.normal)."
                                        : ".")
                        : "Missing support contact fields: " + String.join(", ", missing) + ".")
                + " " + staff + " staff member(s) hold a role scoped to this market.";
        return missing.isEmpty() && staff > 0 ? met(detail, evidence) : notMet(detail, evidence);
    }

    /** Public holidays for this year and the next (in the market's time zone). */
    private Result holidays(Market m) {
        String evidence = "ref.public_holidays for " + m.countryCode();
        int year = LocalDate.now(clock.withZone(m.zone())).getYear();
        long thisYear = count(
                "select count(*) from ref.public_holidays where country_code = ?"
                        + " and holiday_date >= make_date(?, 1, 1) and holiday_date < make_date(?, 1, 1)",
                m.countryCode(),
                year,
                year + 1);
        long nextYear = count(
                "select count(*) from ref.public_holidays where country_code = ?"
                        + " and holiday_date >= make_date(?, 1, 1) and holiday_date < make_date(?, 1, 1)",
                m.countryCode(),
                year + 1,
                year + 2);
        String detail = thisYear + " holidays in " + year + ", " + nextYear + " in " + (year + 1) + ".";
        return thisYear > 0 && nextYear > 0 ? met(detail, evidence) : notMet(detail, evidence);
    }

    /** Platform fee rules and plan prices in the market's currency, in force now. */
    private Result feesAndPrices(Market m) {
        String evidence =
                "billing.fee_rules and billing.plan_prices for the market (" + m.currency() + ", in force now)";
        Set<String> fees = new TreeSet<>();
        for (Record r : system.fetch(
                "select distinct fee_code from billing.fee_rules where market_id = ? and org_id is null"
                        + " and status = 'ACTIVE' and currency_code = ? and valid_during @> now()",
                m.id(),
                m.currency())) {
            fees.add(r.get("fee_code", String.class));
        }
        List<String> missingFees =
                REQUIRED_FEES.stream().filter(f -> !fees.contains(f)).toList();
        List<String> unpriced = new ArrayList<>();
        long paidPlans = 0;
        for (Record r : system.fetch(
                "select p.code, exists (select 1 from billing.plan_prices x where x.plan_id = p.id and x.market_id = ?"
                        + " and x.currency_code = ? and x.valid_during @> now()) as priced"
                        + " from billing.plans p where p.status = 'ACTIVE' and p.is_public and p.pricing_unit <> 'FREE'"
                        + " order by p.code",
                m.id(),
                m.currency())) {
            paidPlans++;
            if (!r.get("priced", Boolean.class)) unpriced.add(r.get("code", String.class));
        }
        String detail = (REQUIRED_FEES.size() - missingFees.size()) + " of " + REQUIRED_FEES.size() + " fee rules"
                + (missingFees.isEmpty() ? "" : " (missing " + String.join(", ", missingFees) + ")") + "; "
                + (paidPlans - unpriced.size()) + " of " + paidPlans + " paid plans priced"
                + (unpriced.isEmpty() ? "" : " (missing " + String.join(", ", unpriced) + ")") + ".";
        return missingFees.isEmpty() && unpriced.isEmpty() && paidPlans > 0
                ? met(detail, evidence)
                : notMet(detail, evidence);
    }

    /**
     * The risk figures in force, for Finance and risk to confirm. There is no per-market risk table: the platform
     * defaults are configuration and each business's own profile (trust.risk_profiles) overrides them.
     */
    private Result riskDefaults(Market m) {
        String evidence = "beavent.payouts.default-delay-days, beavent.payouts.approval-above-minor,"
                + " beavent.recovery.default-exposure-cap-minor, beavent.events.pre-event-sales-cap-minor;"
                + " trust.risk_profiles (a business's own values win)";
        long delay = number("beavent.payouts.default-delay-days", 3);
        long approval = number("beavent.payouts.approval-above-minor", 5_000_000);
        long exposure = number("beavent.recovery.default-exposure-cap-minor", 5_000_000);
        long preEvent = number("beavent.events.pre-event-sales-cap-minor", exposure);
        String detail = "In force: payouts wait " + delay + " days; a payout of " + approval + " (minor units) or more"
                + " waits for approval; refund exposure cap " + exposure + "; sales cap before a first event "
                + preEvent
                + ". Finance and risk confirm these figures (and reserves, in each business's profile).";
        if (delay < 0 || approval <= 0 || exposure <= 0 || preEvent <= 0) {
            return notMet("A risk limit is zero or negative. " + detail, evidence);
        }
        return manual(detail, evidence);
    }

    private long number(String key, long fallback) {
        Long value = env.getProperty(key, Long.class);
        return value == null ? fallback : value;
    }

    /** One complete reconciliation (statement imported, nothing left to explain) per live provider account. */
    private Result reconciliation(Market m) {
        String evidence = "payments.provider_accounts (LIVE), payments.provider_statements, payments.statement_lines";
        List<Record> accounts = system.fetch(
                "select id, display_name from payments.provider_accounts where owner = 'PLATFORM' and market_id = ?"
                        + " and environment = 'LIVE' and status = 'ACTIVE'"
                        + " and provider_code not in ('CASH', 'INTERNAL', 'MANUAL_BANK') order by display_name",
                m.id());
        if (accounts.isEmpty()) {
            return notMet("There is no active live provider account for this market.", evidence);
        }
        List<String> without = new ArrayList<>();
        List<String> open = new ArrayList<>();
        for (Record account : accounts) {
            UUID id = account.get("id", UUID.class);
            String name = account.get("display_name", String.class);
            long reconciled = count(
                    "select count(*) from payments.provider_statements where provider_account_id = ? and status = 'RECONCILED'",
                    id);
            long openLines = count(
                    "select count(*) from payments.statement_lines l join payments.provider_statements s on s.id = l.statement_id"
                            + " where s.provider_account_id = ?"
                            + " and l.match_status in ('UNMATCHED', 'AMOUNT_MISMATCH', 'MISSING_INTERNALLY')",
                    id);
            if (reconciled == 0) without.add(name);
            if (openLines > 0) open.add(name + " (" + openLines + " lines)");
        }
        String detail = accounts.size() + " live provider account(s); "
                + (without.isEmpty()
                        ? "each has a reconciled statement"
                        : "no reconciled statement for " + String.join(", ", without))
                + "; "
                + (open.isEmpty()
                        ? "no lines left to explain."
                        : "lines left to explain: " + String.join(", ", open) + ".");
        return without.isEmpty() && open.isEmpty() ? met(detail, evidence) : notMet(detail, evidence);
    }

    /** The launch languages are switched on; that a native speaker reviewed them is for a person to say. */
    private Result translations(Market m) {
        String evidence =
                "ref.market_languages.status (ENABLED only after review); the review itself is not in the database";
        Map<String, String> statuses = new LinkedHashMap<>();
        for (Record r : system.fetch(
                "select language_code, status from ref.market_languages where market_id = ? order by language_code",
                m.id())) {
            statuses.put(r.get("language_code", String.class), r.get("status", String.class));
        }
        List<String> notEnabled = m.launchLanguages().stream()
                .filter(l -> !"ENABLED".equals(statuses.get(l)))
                .toList();
        String detail = "Languages: " + statuses + ".";
        if (!notEnabled.isEmpty()) {
            return notMet(detail + " Not enabled: " + String.join(", ", notEnabled) + ".", evidence);
        }
        return manual(
                detail
                        + " A native speaker reviews every string (app, web, messages, legal) and signs the list; confirm"
                        + " here when done. CI already checks that every English key has an Amharic one.",
                evidence);
    }
}
