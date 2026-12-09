package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.Marketing;
import com.beavent.backend.marketing.MarketingAutomations;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Component
class AutomationService implements MarketingAutomations {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    /** A client who passed the point an automation fires on this long ago is not messaged any more (turning one on does not reach back over the whole history). */
    private static final int REBOOK_WINDOW_DAYS = 14;

    private static final int LAPSED_WINDOW_DAYS = 30;
    private static final int PER_AUTOMATION = 500;
    private static final DateTimeFormatter MONTH_DAY = DateTimeFormatter.ofPattern("MM-dd");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final Outreach outreach;
    private final SegmentService segments;
    private final MarketingService marketing;

    AutomationService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            Outreach outreach,
            SegmentService segments,
            MarketingService marketing) {
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.outreach = outreach;
        this.segments = segments;
        this.marketing = marketing;
    }

    private static String trigger(String name) {
        String t = name == null ? "" : name.strip().toUpperCase(java.util.Locale.ROOT);
        if (!TRIGGERS.contains(t)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "That is not an automation this business can use.");
        }
        return t;
    }

    private static List<String> channelsOf(String joined) {
        return joined == null || joined.isBlank() ? List.of("SMS") : List.of(joined.split(","));
    }

    // --- reading and changing ---------------------------------------------------------------------------------

    private Report report(UUID orgId, UUID automationId) {
        Record r = system.resultQuery("""
                        SELECT count(*) AS n,
                               count(*) FILTER (WHERE status IN ('SENT','DELIVERED')) AS sent,
                               count(*) FILTER (WHERE status = 'FAILED') AS failed,
                               count(*) FILTER (WHERE status IN ('SUPPRESSED_NO_CONSENT','SUPPRESSED_OPTED_OUT')) AS suppressed,
                               count(*) FILTER (WHERE clicked_at IS NOT NULL) AS clicks,
                               coalesce(sum(cost_minor) FILTER (WHERE status IN ('SENT','DELIVERED')), 0) AS cost
                          FROM marketing.campaign_recipients WHERE automation_id = ?
                        """, automationId).fetchSingle();
        String currency = currencyOf(orgId);
        int conversions = 0, received = 0;
        long revenue = 0, gross = 0, refunded = 0, receivedRevenue = 0, receivedGross = 0;
        for (MarketingService.Conv c :
                marketing.conversionsOf("automation_id", automationId, currency).values()) {
            conversions += c.clicked();
            revenue += c.clickedMinor();
            gross += c.clickedGrossMinor();
            refunded += c.clickedRefundedMinor();
            received += c.received();
            receivedRevenue += c.receivedMinor();
            receivedGross += c.receivedGrossMinor();
        }
        return new Report(
                r.get("n", Integer.class),
                r.get("sent", Integer.class),
                r.get("failed", Integer.class),
                r.get("suppressed", Integer.class),
                r.get("clicks", Integer.class),
                r.get("cost", Long.class),
                outreach.costCurrency(),
                conversions,
                revenue,
                currency,
                received,
                receivedRevenue,
                gross,
                refunded,
                receivedGross);
    }

    private String currencyOf(UUID orgId) {
        return system.resultQuery(
                        "SELECT m.default_currency FROM tenant.organizations o JOIN ref.markets m ON m.id = o.home_market_id"
                                + " WHERE o.id = ?",
                        orgId)
                .fetchOne(0, String.class);
    }

    private Automation automation(UUID orgId, String trigger, Record row) {
        if (row == null) {
            return new Automation(
                    trigger,
                    false,
                    AutomationDefaults.days(trigger),
                    List.of("SMS"),
                    AutomationDefaults.texts(trigger),
                    Map.of(),
                    false,
                    new Report(0, 0, 0, 0, 0, 0, outreach.costCurrency(), 0, 0, currencyOf(orgId), 0, 0, 0, 0, 0),
                    null,
                    null);
        }
        Map<String, String> custom =
                json.readValue(row.get("content", JSONB.class).data(), TEXTS);
        return new Automation(
                trigger,
                "ACTIVE".equals(row.get("status", String.class)),
                row.get("days", Integer.class) != null
                        ? row.get("days", Integer.class)
                        : AutomationDefaults.days(trigger),
                channelsOf(row.get("channels", String.class)),
                custom.isEmpty() ? AutomationDefaults.texts(trigger) : custom,
                json.readValue(row.get("subjects", JSONB.class).data(), TEXTS),
                !custom.isEmpty(),
                report(orgId, row.get("id", UUID.class)),
                Outreach.instant(row, "updated_at"),
                row.get("segment_id", UUID.class));
    }

    private static final String ROW = """
            SELECT id, status, days, array_to_string(channels, ',') AS channels, content, subjects, updated_at, segment_id
              FROM marketing.automations WHERE org_id = ? AND trigger = ?
            """;

    @Override
    public List<Automation> automations(UUID orgId) {
        List<Automation> out = new ArrayList<>();
        for (String trigger : TRIGGERS) {
            out.add(automation(
                    orgId, trigger, system.resultQuery(ROW, orgId, trigger).fetchOne()));
        }
        return out;
    }

    @Override
    public Automation save(UUID orgId, UUID userId, String name, Settings settings) {
        String trigger = trigger(name);
        List<String> channels = new ArrayList<>();
        if (settings.channels() != null) {
            for (String channel : settings.channels()) {
                String c = channel == null ? "" : channel.strip().toUpperCase(java.util.Locale.ROOT);
                if (!Marketing.CHANNELS.contains(c)) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose text message, email or push.");
                }
                if (!channels.contains(c)) channels.add(c);
            }
        }
        if (channels.isEmpty()) channels.add("SMS");
        Integer days = settings.days();
        if (BIRTHDAY.equals(trigger)) {
            days = null;
        } else if (days == null) {
            days = AutomationDefaults.days(trigger);
        } else if (days < 1 || days > 730) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a number of days from 1 to 730.");
        }
        Map<String, String> texts = new LinkedHashMap<>();
        Map<String, String> subjects = new LinkedHashMap<>();
        for (String lang : List.of("am", "en")) {
            String text = settings.texts() == null ? null : settings.texts().get(lang);
            if (text != null && !text.isBlank()) {
                int length = text.strip().codePointCount(0, text.strip().length());
                if (length > Marketing.MAX_TEXT) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED,
                            "Keep each text under " + Marketing.MAX_TEXT + " characters.");
                }
                if (channels.contains("PUSH") && length > Marketing.MAX_PUSH_TEXT) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED,
                            "A text that goes out as a push notification must be under " + Marketing.MAX_PUSH_TEXT
                                    + " characters.");
                }
                texts.put(lang, text.strip());
            }
            String subject =
                    settings.subjects() == null ? null : settings.subjects().get(lang);
            if (subject != null && !subject.isBlank()) {
                if (subject.strip().codePointCount(0, subject.strip().length()) > 80) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "Keep the subject under 80 characters.");
                }
                subjects.put(lang, subject.strip());
            }
        }
        Integer chosenDays = days;
        if (settings.segmentId() != null) {
            segments.fragment(orgId, settings.segmentId(), Instant.now()); // REFERENCE_NOT_FOUND for another business's
        }
        return transactions.execute(s -> {
            Record before = system.resultQuery(ROW, orgId, trigger).fetchOne();
            system.execute(
                    """
                    INSERT INTO marketing.automations (id, org_id, name, trigger, status, channels, content, subjects, days,
                                                       segment_id)
                    VALUES (?, ?, ?, ?, ?, string_to_array(?, ','), ?::jsonb, ?::jsonb, ?, ?)
                    ON CONFLICT (org_id, trigger) DO UPDATE SET status = excluded.status, channels = excluded.channels,
                      content = excluded.content, subjects = excluded.subjects, days = excluded.days,
                      segment_id = excluded.segment_id, updated_at = now()
                    """,
                    Ids.newId(),
                    orgId,
                    trigger,
                    trigger,
                    settings.enabled() ? "ACTIVE" : "PAUSED",
                    String.join(",", channels),
                    json.writeValueAsString(texts),
                    json.writeValueAsString(subjects),
                    chosenDays,
                    settings.segmentId());
            boolean wasOn = before != null && "ACTIVE".equals(before.get("status", String.class));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    settings.enabled() == wasOn
                            ? "automation.updated"
                            : settings.enabled() ? "automation.enabled" : "automation.disabled",
                    "marketing.automation",
                    trigger,
                    null,
                    Map.of("channels", String.join(",", channels)),
                    null));
            return automation(
                    orgId, trigger, system.resultQuery(ROW, orgId, trigger).fetchSingle());
        });
    }

    @Override
    public List<Message> messages(UUID orgId, String name, int limit) {
        String trigger = trigger(name);
        List<Message> out = new ArrayList<>();
        for (Record r : system.resultQuery("""
                        SELECT r.customer_id, c.display_name, r.channel, r.status, r.clicked_at IS NOT NULL AS clicked, r.queued_at
                          FROM marketing.campaign_recipients r
                          JOIN marketing.automations a ON a.id = r.automation_id AND a.org_id = ? AND a.trigger = ?
                          LEFT JOIN crm.customers c ON c.id = r.customer_id
                         ORDER BY r.queued_at DESC, r.id DESC LIMIT ?
                        """, orgId, trigger, Math.max(1, Math.min(limit, 100)))
                .fetch()) {
            out.add(new Message(
                    r.get("customer_id", UUID.class),
                    r.get("display_name", String.class),
                    r.get("channel", String.class),
                    r.get("status", String.class),
                    r.get("clicked", Boolean.class),
                    Outreach.instant(r, "queued_at")));
        }
        return out;
    }

    // --- the sweep --------------------------------------------------------------------------------------------

    @Override
    public int sweep(Instant now) {
        int queued = 0;
        for (Record a : system.resultQuery("""
                        SELECT a.id, a.org_id, a.trigger, a.days, a.location_id, array_to_string(a.channels, ',') AS channels,
                               a.content, a.subjects, a.segment_id
                          FROM marketing.automations a JOIN tenant.organizations o ON o.id = a.org_id
                         WHERE a.status = 'ACTIVE' ORDER BY a.org_id, a.trigger LIMIT 500
                        """).fetch()) {
            Integer n = transactions.execute(s -> runOne(a, now));
            queued += n == null ? 0 : n;
        }
        return queued;
    }

    /** One client an automation is due for, and the period that makes the message once-only. */
    private record Due(UUID customerId, String period) {}

    private int runOne(Record a, Instant now) {
        UUID orgId = a.get("org_id", UUID.class);
        UUID automationId = a.get("id", UUID.class);
        String trigger = a.get("trigger", String.class);
        int budget = Math.min(outreach.perCampaignCap(), outreach.remainingToday(orgId, now));
        if (budget <= 0) {
            return 0;
        }
        Record place = outreach.place(orgId, a.get("location_id", UUID.class));
        String zoneName = place.get("timezone", String.class);
        ZoneId zone = ZoneId.of(zoneName == null ? Outreach.DEFAULT_TIMEZONE : zoneName);
        int days = a.get("days", Integer.class) != null
                ? a.get("days", Integer.class)
                : AutomationDefaults.days(trigger) == null ? 0 : AutomationDefaults.days(trigger);
        List<Due> due = candidates(orgId, trigger, days, now, zone);
        if (due.isEmpty()) {
            return 0;
        }
        // A segment only narrows: the agreed client is still looked up per channel below.
        SegmentSql.Fragment narrow = a.get("segment_id", UUID.class) == null
                ? null
                : segments.fragment(orgId, a.get("segment_id", UUID.class), now);
        Map<String, String> custom =
                json.readValue(a.get("content", JSONB.class).data(), TEXTS);
        Map<String, String> texts = custom.isEmpty() ? AutomationDefaults.texts(trigger) : custom;
        Map<String, String> subjects =
                json.readValue(a.get("subjects", JSONB.class).data(), TEXTS);
        String orgLanguage = system.resultQuery("SELECT default_language FROM tenant.organizations WHERE id = ?", orgId)
                .fetchOne(0, String.class);
        int queued = 0;
        for (Due d : due) {
            if (queued >= budget) break;
            // The first channel (in the business's order) the client agreed to and can be reached on; once per period.
            for (String channel : channelsOf(a.get("channels", String.class))) {
                List<Outreach.Person> reach =
                        outreach.people(orgId, Marketing.Audience.CLIENTS, null, now, channel, d.customerId(), narrow);
                if (reach.isEmpty() || reach.get(0).suppressed()) continue;
                Outreach.Source source = new Outreach.Source(null, automationId, d.period(), trigger);
                if (outreach.queue(orgId, source, reach.get(0), channel, texts, subjects, place, orgLanguage, now)) {
                    queued++;
                }
                break;
            }
        }
        return queued;
    }

    private List<Due> candidates(UUID orgId, String trigger, int days, Instant now, ZoneId zone) {
        List<Due> out = new ArrayList<>();
        if (BIRTHDAY.equals(trigger)) {
            LocalDate today = now.atZone(zone).toLocalDate();
            // Someone born on 29 February is wished well on the 28th in years without one.
            boolean leapDayHolders = today.getMonthValue() == 2 && today.getDayOfMonth() == 28 && !today.isLeapYear();
            for (Record r : system.resultQuery("""
                            SELECT c.id FROM crm.customers c
                             WHERE c.org_id = ? AND c.status = 'ACTIVE' AND NOT c.is_blocked AND c.date_of_birth IS NOT NULL
                               AND (to_char(c.date_of_birth, 'MM-DD') = ? OR (? AND to_char(c.date_of_birth, 'MM-DD') = '02-29'))
                             ORDER BY c.id LIMIT ?
                            """, orgId, today.format(MONTH_DAY), leapDayHolders, PER_AUTOMATION)
                    .fetch()) {
                out.add(new Due(r.get("id", UUID.class), "birthday:" + today.getYear()));
            }
            return out;
        }
        int window = REBOOK_DUE.equals(trigger) ? REBOOK_WINDOW_DAYS : LAPSED_WINDOW_DAYS;
        Instant latest = now.minus(Duration.ofDays(days));
        Instant earliest = now.minus(Duration.ofDays((long) days + window));
        String prefix = REBOOK_DUE.equals(trigger) ? "visit:" : "lapsed:";
        for (Record r : system.resultQuery("""
                        SELECT c.id AS customer_id, l.id AS visit_id
                          FROM crm.customers c
                          JOIN LATERAL (SELECT a.id, a.ends_at FROM scheduling.appointments a
                                         WHERE a.org_id = c.org_id AND a.customer_id = c.id AND a.status = 'COMPLETED'
                                         ORDER BY a.ends_at DESC LIMIT 1) l ON true
                         WHERE c.org_id = ? AND c.status = 'ACTIVE' AND NOT c.is_blocked
                           AND l.ends_at <= ?::timestamptz AND l.ends_at > ?::timestamptz
                           AND NOT EXISTS (SELECT 1 FROM scheduling.appointments f
                                            WHERE f.org_id = c.org_id AND f.customer_id = c.id
                                              AND f.status NOT IN ('CANCELLED','NO_SHOW','EXPIRED','DECLINED')
                                              AND f.ends_at > l.ends_at)
                         ORDER BY l.ends_at LIMIT ?
                        """, orgId, latest.toString(), earliest.toString(), PER_AUTOMATION)
                .fetch()) {
            out.add(new Due(r.get("customer_id", UUID.class), prefix + r.get("visit_id", UUID.class)));
        }
        return out;
    }
}
