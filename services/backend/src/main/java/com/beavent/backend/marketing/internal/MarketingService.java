package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.Marketing;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.EmailGateway;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PushGateway;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SmsGateway;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Component
class MarketingService implements Marketing {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final int LINK_CODE_LENGTH = 8;
    private static final List<String> LANGUAGES = List.of("am", "en");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final SmsGateway sms;
    private final EmailGateway email;
    private final PushGateway push;
    private final RateLimiter rateLimiter;
    private final Outreach outreach;
    private final SegmentService segments;
    private final String webUrl;

    private final Limits limits;

    MarketingService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            SmsGateway sms,
            EmailGateway email,
            PushGateway push,
            RateLimiter rateLimiter,
            Outreach outreach,
            SegmentService segments,
            Limits limits) {
        this.limits = limits;
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.sms = sms;
        this.email = email;
        this.push = push;
        this.rateLimiter = rateLimiter;
        this.outreach = outreach;
        this.segments = segments;
        this.webUrl = outreach.webUrl();
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static String token(int length) {
        return Outreach.token(length);
    }

    private static Instant instant(Record r, String field) {
        return Outreach.instant(r, field);
    }

    private static String channelOf(String channel) {
        String c = channel == null ? "SMS" : channel.strip().toUpperCase(java.util.Locale.ROOT);
        if (!CHANNELS.contains(c)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose text message, email or push.");
        }
        return c;
    }

    // --- audiences --------------------------------------------------------------------------------------------

    @Override
    public AudienceCount audience(UUID orgId, Audience audience, Integer days, String channel) {
        return audience(orgId, audience, days, channel, null);
    }

    @Override
    public AudienceCount audience(UUID orgId, Audience audience, Integer days, String channel, UUID segmentId) {
        String c = channelOf(channel);
        Instant now = Instant.now();
        SegmentSql.Fragment segment = segment(orgId, audience, segmentId, now);
        List<Outreach.Person> all = outreach.people(orgId, audience, days, now, c, null, segment);
        int suppressed = (int) all.stream().filter(Outreach.Person::suppressed).count();
        return new AudienceCount(audience, c, all.size() - suppressed, suppressed);
    }

    /**
     * The condition a segment adds to a clients' audience, or {@code null} for none. A segment is about clients: a
     * campaign to followers cannot carry one; a segment of another business is {@code REFERENCE_NOT_FOUND}.
     */
    private SegmentSql.Fragment segment(UUID orgId, Audience audience, UUID segmentId, Instant now) {
        if (segmentId == null) {
            return null;
        }
        if (audience == Audience.FOLLOWERS) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED,
                    "A segment narrows a list of clients: choose clients, past clients or lapsed clients.");
        }
        return segments.fragment(orgId, segmentId, now);
    }

    // --- campaigns --------------------------------------------------------------------------------------------

    private static final String CAMPAIGN = """
            SELECT id, org_id, name, audience, days, location_id, content, subjects, array_to_string(channels, ',') AS channels,
                   status, scheduled_at, sent_at, created_at, stats, segment_id
              FROM marketing.campaigns
            """;

    /** The business's own currency, in which conversions' revenue is added up. */
    private String currencyOf(UUID orgId) {
        return system.resultQuery(
                        "SELECT m.default_currency FROM tenant.organizations o JOIN ref.markets m ON m.id = o.home_market_id"
                                + " WHERE o.id = ?",
                        orgId)
                .fetchOne(0, String.class);
    }

    private Stats stats(UUID campaignId, Record campaign, String currency) {
        List<ChannelStats> byChannel = new ArrayList<>();
        int recipients = 0, sent = 0, failed = 0, suppressed = 0, clicks = 0;
        long cost = 0;
        Map<String, Conv> conversions = conversionsOf("campaign_id", campaignId, currency);
        int conversionCount = 0, receivedCount = 0;
        long revenue = 0, gross = 0, refunded = 0, receivedRevenue = 0, receivedGross = 0;
        for (Conv conv : conversions.values()) {
            conversionCount += conv.clicked();
            revenue += conv.clickedMinor();
            gross += conv.clickedGrossMinor();
            refunded += conv.clickedRefundedMinor();
            receivedCount += conv.received();
            receivedRevenue += conv.receivedMinor();
            receivedGross += conv.receivedGrossMinor();
        }
        for (Record r : system.resultQuery("""
                        SELECT channel, count(*) AS n,
                               count(*) FILTER (WHERE status IN ('SENT','DELIVERED')) AS sent,
                               count(*) FILTER (WHERE status = 'FAILED') AS failed,
                               count(*) FILTER (WHERE status IN ('SUPPRESSED_NO_CONSENT','SUPPRESSED_OPTED_OUT')) AS suppressed,
                               count(*) FILTER (WHERE clicked_at IS NOT NULL) AS clicks,
                               coalesce(sum(cost_minor) FILTER (WHERE status IN ('SENT','DELIVERED')), 0) AS cost
                          FROM marketing.campaign_recipients WHERE campaign_id = ? GROUP BY channel ORDER BY channel
                        """, campaignId).fetch()) {
            String channel = r.get("channel", String.class);
            Conv conv = conversions.getOrDefault(channel, Conv.NONE);
            ChannelStats c = new ChannelStats(
                    channel,
                    r.get("n", Integer.class),
                    r.get("sent", Integer.class),
                    r.get("failed", Integer.class),
                    r.get("suppressed", Integer.class),
                    r.get("clicks", Integer.class),
                    r.get("cost", Long.class),
                    conv.clicked(),
                    conv.clickedMinor(),
                    conv.clickedGrossMinor(),
                    conv.clickedRefundedMinor());
            byChannel.add(c);
            recipients += c.recipients();
            sent += c.sent();
            failed += c.failed();
            suppressed += c.suppressed();
            clicks += c.clicks();
            cost += c.costMinor();
        }
        int capped = 0;
        JSONB raw = campaign == null ? null : campaign.get("stats", JSONB.class);
        if (raw != null) {
            var node = json.readTree(raw.data());
            capped = node.path("capped").asInt(0);
        }
        return new Stats(
                recipients,
                sent,
                failed,
                suppressed,
                clicks,
                capped,
                cost,
                outreach.costCurrency(),
                byChannel,
                conversionCount,
                revenue,
                currency,
                receivedCount,
                receivedRevenue,
                gross,
                refunded,
                receivedGross);
    }

    /**
     * Bookings and orders credited per channel, on both bases (see {@link com.beavent.backend.marketing.MarketingConversions}).
     * Amounts are gross (what was credited) and refunded (what has been returned of it); the net figures are derived.
     */
    record Conv(
            int clicked,
            long clickedGrossMinor,
            long clickedRefundedMinor,
            int received,
            long receivedGrossMinor,
            long receivedRefundedMinor) {
        static final Conv NONE = new Conv(0, 0, 0, 0, 0, 0);

        /** Revenue by click, net of refunds. */
        long clickedMinor() {
            return clickedGrossMinor - clickedRefundedMinor;
        }

        /** Revenue by receipt, net of refunds. */
        long receivedMinor() {
            return receivedGrossMinor - receivedRefundedMinor;
        }
    }

    /**
     * What a campaign or an automation ({@code column}) brought, by channel; amounts are added up in {@code currency}
     * only. The refunded part is computed now from what the credited order has had refunded (a booking's order is the
     * one it was paid with; a booking without one has nothing refunded), never more than the credited amount, so a
     * cancelled booking whose money was returned nets to 0 and one with no refund stays gross.
     */
    Map<String, Conv> conversionsOf(String column, UUID id, String currency) {
        Map<String, Conv> out = new LinkedHashMap<>();
        String refunded = "LEAST(c.amount_minor, coalesce(o.refunded_minor, 0))";
        for (Record r : system.resultQuery(
                        "SELECT c.channel,"
                                + " count(*) FILTER (WHERE c.basis = 'CLICK') AS clicked,"
                                + " coalesce(sum(c.amount_minor) FILTER (WHERE c.basis = 'CLICK' AND c.currency_code = ?), 0) AS clicked_gross,"
                                + " coalesce(sum(" + refunded
                                + ") FILTER (WHERE c.basis = 'CLICK' AND c.currency_code = ?), 0) AS clicked_refunded,"
                                + " count(*) FILTER (WHERE c.basis = 'RECEIVED') AS received,"
                                + " coalesce(sum(c.amount_minor) FILTER (WHERE c.basis = 'RECEIVED' AND c.currency_code = ?), 0) AS received_gross,"
                                + " coalesce(sum(" + refunded
                                + ") FILTER (WHERE c.basis = 'RECEIVED' AND c.currency_code = ?), 0) AS received_refunded"
                                + " FROM marketing.conversions c"
                                + " LEFT JOIN scheduling.appointments a ON a.org_id = c.org_id AND a.id = c.appointment_id"
                                + " LEFT JOIN commerce.orders o ON o.org_id = c.org_id AND o.id = coalesce(c.order_id, a.order_id)"
                                + " AND o.currency_code = c.currency_code"
                                + " WHERE c." + column + " = ? GROUP BY c.channel",
                        currency,
                        currency,
                        currency,
                        currency,
                        id)
                .fetch()) {
            out.put(
                    r.get("channel", String.class),
                    new Conv(
                            r.get("clicked", Integer.class),
                            r.get("clicked_gross", Long.class),
                            r.get("clicked_refunded", Long.class),
                            r.get("received", Integer.class),
                            r.get("received_gross", Long.class),
                            r.get("received_refunded", Long.class)));
        }
        return out;
    }

    private static List<String> channelsOf(String joined) {
        return joined == null || joined.isBlank() ? List.of("SMS") : List.of(joined.split(","));
    }

    private Campaign campaign(Record r, String currency) {
        UUID id = r.get("id", UUID.class);
        return new Campaign(
                id,
                r.get("name", String.class),
                Audience.valueOf(r.get("audience", String.class)),
                r.get("days", Integer.class),
                r.get("location_id", UUID.class),
                json.readValue(r.get("content", JSONB.class).data(), TEXTS),
                channelsOf(r.get("channels", String.class)),
                json.readValue(r.get("subjects", JSONB.class).data(), TEXTS),
                r.get("status", String.class),
                instant(r, "scheduled_at"),
                instant(r, "sent_at"),
                stats(id, r, currency),
                instant(r, "created_at"),
                r.get("segment_id", UUID.class));
    }

    @Override
    public List<Campaign> campaigns(UUID orgId) {
        List<Campaign> out = new ArrayList<>();
        String currency = currencyOf(orgId);
        for (Record r : system.resultQuery(
                        CAMPAIGN + " WHERE org_id = ? ORDER BY created_at DESC, id DESC LIMIT 100", orgId)
                .fetch()) {
            out.add(campaign(r, currency));
        }
        return out;
    }

    @Override
    public Optional<Campaign> campaign(UUID orgId, UUID campaignId) {
        Record r = system.resultQuery(CAMPAIGN + " WHERE org_id = ? AND id = ?", orgId, campaignId)
                .fetchOne();
        return r == null ? Optional.empty() : Optional.of(campaign(r, currencyOf(orgId)));
    }

    private Campaign require(UUID orgId, UUID campaignId) {
        return campaign(orgId, campaignId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such campaign."));
    }

    /** What a draft holds once it is checked: the texts, the channels (in order) and the subjects. */
    private record Checked(Map<String, String> texts, List<String> channels, Map<String, String> subjects) {}

    private Checked checked(Draft draft) {
        if (draft.name() == null || draft.name().isBlank() || draft.name().length() > 80) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give the campaign a name of up to 80 characters.");
        }
        List<String> channels = new ArrayList<>();
        if (draft.channels() != null) {
            for (String channel : draft.channels()) {
                String c = channelOf(channel);
                if (!channels.contains(c)) channels.add(c);
            }
        }
        if (channels.isEmpty()) channels.add("SMS");
        Map<String, String> texts = new LinkedHashMap<>();
        for (String lang : LANGUAGES) {
            String text = draft.texts() == null ? null : draft.texts().get(lang);
            if (text != null && !text.isBlank()) {
                int length = text.strip().codePointCount(0, text.strip().length());
                if (length > MAX_TEXT) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED, "Keep each text under " + MAX_TEXT + " characters.");
                }
                if (channels.contains("PUSH") && length > MAX_PUSH_TEXT) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED,
                            "A text that goes out as a push notification must be under " + MAX_PUSH_TEXT
                                    + " characters.");
                }
                texts.put(lang, text.strip());
            }
        }
        if (texts.isEmpty()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Write the message in Amharic, English, or both.");
        }
        Map<String, String> subjects = new LinkedHashMap<>();
        for (String lang : LANGUAGES) {
            String subject = draft.subjects() == null ? null : draft.subjects().get(lang);
            if (subject != null && !subject.isBlank()) {
                if (subject.strip().codePointCount(0, subject.strip().length()) > 80) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "Keep the subject under 80 characters.");
                }
                subjects.put(lang, subject.strip());
            }
        }
        if (draft.audience() == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose who to send it to.");
        }
        if (draft.days() != null && (draft.days() < 1 || draft.days() > 1095)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a number of days from 1 to 1095.");
        }
        return new Checked(texts, channels, subjects);
    }

    private void checkPlace(UUID orgId, UUID locationId) {
        if (locationId != null
                && !system.resultQuery(
                                "SELECT EXISTS (SELECT 1 FROM tenant.locations WHERE org_id = ? AND id = ?)",
                                orgId,
                                locationId)
                        .fetchOne(0, Boolean.class)) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That place is not one of the business's.");
        }
    }

    @Override
    public Campaign create(UUID orgId, UUID userId, Draft draft) {
        Checked ok = checked(draft);
        checkPlace(orgId, draft.locationId());
        segment(orgId, draft.audience(), draft.segmentId(), Instant.now());
        UUID id = Ids.newId();
        system.execute(
                """
                INSERT INTO marketing.campaigns (id, org_id, name, channel, channels, subjects, audience, content,
                                                 location_id, days, created_by, segment_id)
                VALUES (?, ?, ?, ?, string_to_array(?, ','), ?::jsonb, ?, ?::jsonb, ?, ?, ?, ?)
                """,
                id,
                orgId,
                draft.name().strip(),
                ok.channels().get(0),
                String.join(",", ok.channels()),
                json.writeValueAsString(ok.subjects()),
                draft.audience().name(),
                json.writeValueAsString(ok.texts()),
                draft.locationId(),
                draft.days(),
                userId,
                draft.segmentId());
        return require(orgId, id);
    }

    @Override
    public Campaign update(UUID orgId, UUID campaignId, Draft draft) {
        Campaign current = require(orgId, campaignId);
        if (!"DRAFT".equals(current.status())) {
            throw new ApiException(ProblemCode.CONFLICT, "A campaign that was started cannot be changed.");
        }
        Checked ok = checked(draft);
        checkPlace(orgId, draft.locationId());
        segment(orgId, draft.audience(), draft.segmentId(), Instant.now());
        system.execute(
                """
                UPDATE marketing.campaigns SET name = ?, audience = ?, content = ?::jsonb, location_id = ?, days = ?,
                       channel = ?, channels = string_to_array(?, ','), subjects = ?::jsonb, segment_id = ?,
                       updated_at = now()
                 WHERE org_id = ? AND id = ?
                """,
                draft.name().strip(),
                draft.audience().name(),
                json.writeValueAsString(ok.texts()),
                draft.locationId(),
                draft.days(),
                ok.channels().get(0),
                String.join(",", ok.channels()),
                json.writeValueAsString(ok.subjects()),
                draft.segmentId(),
                orgId,
                campaignId);
        return require(orgId, campaignId);
    }

    @Override
    public void delete(UUID orgId, UUID campaignId) {
        Campaign current = require(orgId, campaignId);
        boolean unsent = "DRAFT".equals(current.status())
                || ("CANCELLED".equals(current.status()) && current.stats().recipients() == 0);
        if (!unsent) {
            throw new ApiException(ProblemCode.CONFLICT, "Only a draft can be deleted.");
        }
        system.execute("DELETE FROM marketing.campaigns WHERE org_id = ? AND id = ?", orgId, campaignId);
    }

    /** One message as a person reads it on a channel, with the sample name and links. */
    private Preview render(
            String channel,
            String lang,
            Map<String, String> texts,
            Map<String, String> subjects,
            String name,
            String business,
            String link,
            String stop) {
        String text = Messages.pick(Map.of(lang, texts.getOrDefault(lang, "")), lang);
        String subject = Messages.subject(subjects, lang, business);
        String body = switch (channel) {
            case "EMAIL" -> Messages.composeEmail(text, name, lang, business, link, stop);
            case "PUSH" -> Messages.composePush(text, name);
            default -> Messages.compose(text, name, lang, link, stop);
        };
        boolean sms = "SMS".equals(channel);
        return new Preview(
                channel,
                lang,
                sms ? null : subject,
                body,
                body.codePointCount(0, body.length()),
                sms ? Messages.segments(body) : 0);
    }

    @Override
    public List<Preview> preview(UUID orgId, UUID campaignId) {
        Campaign c = require(orgId, campaignId);
        String business = outreach.place(orgId, c.locationId()).get("display_name", String.class);
        List<Preview> out = new ArrayList<>();
        for (String channel : c.channels()) {
            for (String lang : List.of("en", "am")) {
                if (c.texts().get(lang) == null) continue;
                out.add(render(
                        channel,
                        lang,
                        c.texts(),
                        c.subjects(),
                        "Meron",
                        business,
                        webUrl + "/l/" + Messages.SAMPLE_TOKEN,
                        webUrl + "/u/" + Messages.SAMPLE_TOKEN));
            }
        }
        return out;
    }

    @Override
    public Preview testSend(UUID orgId, UUID campaignId, UUID userId, String channelName) {
        Campaign c = require(orgId, campaignId);
        String channel = channelName == null ? c.channels().get(0) : channelOf(channelName);
        if (!c.channels().contains(channel)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "This campaign does not go out on that channel.");
        }
        rateLimiter.hit("marketing:test:" + userId, limits.marketing().testSendsPerUserPerDay(), Duration.ofDays(1));
        Record me = system.resultQuery(
                        "SELECT CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone_e164 END AS phone,"
                                + " CASE WHEN u.email_verified_at IS NOT NULL THEN u.email::text END AS email,"
                                + " u.preferred_language, p.first_name FROM iam.users u"
                                + " LEFT JOIN iam.user_profiles p ON p.user_id = u.id WHERE u.id = ?",
                        userId)
                .fetchOne();
        String lang = me != null && "am".equals(me.get("preferred_language", String.class)) ? "am" : "en";
        String name = me == null ? null : me.get("first_name", String.class);
        String lastLang = c.texts().containsKey(lang)
                ? lang
                : c.texts().keySet().iterator().next();
        Map<String, String> texts = Map.of(lastLang, c.texts().get(lastLang));
        String business = outreach.place(orgId, c.locationId()).get("display_name", String.class);
        String url = outreach.venueUrl(outreach.place(orgId, c.locationId()));
        Preview p = render(channel, lastLang, texts, c.subjects(), name, business, url, webUrl + "/u/test");
        switch (channel) {
            case "EMAIL" -> {
                String to = me == null ? null : me.get("email", String.class);
                if (to == null) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION,
                            "Add and confirm your email address to get a test message.");
                }
                try {
                    email.send(EmailGateway.Email.marketing(to, "[Test] " + p.subject(), p.text(), null, null));
                } catch (EmailGateway.UndeliverableException e) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION,
                            "Marketing email is not set up yet, so a test message cannot be sent.");
                }
            }
            case "PUSH" -> {
                List<String> tokens = system.resultQuery(
                                "SELECT push_token FROM iam.devices WHERE user_id = ? AND app = 'CONSUMER'"
                                        + " AND push_token IS NOT NULL AND disabled_at IS NULL",
                                userId)
                        .fetch(0, String.class);
                if (tokens.isEmpty()) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION,
                            "Turn on notifications in the Beavent app on your phone to get a test message.");
                }
                push.send(
                        tokens,
                        new PushGateway.Message(
                                "[Test] " + p.subject(),
                                p.text(),
                                Map.of(),
                                PushGateway.Priority.NORMAL,
                                3600,
                                null,
                                "marketing",
                                "passive",
                                false));
            }
            default -> {
                String to = me == null ? null : me.get("phone", String.class);
                if (to == null) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION,
                            "Add and confirm your phone number to get a test message.");
                }
                String body = "[Test] " + p.text();
                sms.send(to, SmsGateway.Channel.SMS, body);
                return new Preview(
                        "SMS", lastLang, null, body, body.codePointCount(0, body.length()), Messages.segments(body));
            }
        }
        return p;
    }

    @Override
    public Campaign schedule(UUID orgId, UUID campaignId, UUID userId, Instant at, Instant now) {
        Instant when = at == null ? now : at;
        if (when.isBefore(now.minusSeconds(60)) || when.isAfter(now.plus(Duration.ofDays(90)))) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a time from now to 90 days ahead.");
        }
        transactions.executeWithoutResult(s -> {
            Record row = system.resultQuery(
                            "SELECT status, audience, days, segment_id, array_to_string(channels, ',') AS channels"
                                    + " FROM marketing.campaigns WHERE org_id = ? AND id = ? FOR UPDATE",
                            orgId,
                            campaignId)
                    .fetchOne();
            if (row == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such campaign.");
            }
            if (!"DRAFT".equals(row.get("status", String.class))) {
                throw new ApiException(ProblemCode.CONFLICT, "This campaign was already started.");
            }
            int started = system.resultQuery(
                            "SELECT count(*) FROM marketing.campaigns WHERE org_id = ?"
                                    + " AND status IN ('SCHEDULED','SENDING','SENT') AND scheduled_at > ?::timestamptz",
                            orgId,
                            now.minus(Duration.ofDays(1)).toString())
                    .fetchOne(0, Integer.class);
            if (started >= MAX_CAMPAIGNS_PER_DAY) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "At most " + MAX_CAMPAIGNS_PER_DAY + " campaigns can be started a day.");
            }
            if (outreach.remainingToday(orgId, now) == 0) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "The daily limit of " + outreach.dailyCap() + " marketing messages was reached. Try tomorrow.");
            }
            int reachable = 0;
            for (String channel : channelsOf(row.get("channels", String.class))) {
                reachable += audience(
                                orgId,
                                Audience.valueOf(row.get("audience", String.class)),
                                row.get("days", Integer.class),
                                channel,
                                row.get("segment_id", UUID.class))
                        .reachable();
            }
            if (reachable == 0) {
                throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "There is nobody to send this to yet.");
            }
            system.execute(
                    "UPDATE marketing.campaigns SET status = 'SCHEDULED', scheduled_at = ?::timestamptz, updated_at = now()"
                            + " WHERE org_id = ? AND id = ?",
                    when.toString(),
                    orgId,
                    campaignId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "campaign.scheduled",
                    "marketing.campaign",
                    campaignId.toString(),
                    null,
                    Map.of("at", when.toString(), "reachable", reachable),
                    null));
        });
        return require(orgId, campaignId);
    }

    @Override
    public Campaign cancel(UUID orgId, UUID campaignId, UUID userId) {
        transactions.executeWithoutResult(s -> {
            String status = system.resultQuery(
                            "SELECT status FROM marketing.campaigns WHERE org_id = ? AND id = ? FOR UPDATE",
                            orgId,
                            campaignId)
                    .fetchOne(0, String.class);
            if (status == null) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such campaign.");
            }
            if (!List.of("DRAFT", "SCHEDULED", "SENDING", "SENT").contains(status)) {
                throw new ApiException(ProblemCode.CONFLICT, "This campaign is already cancelled.");
            }
            system.execute(
                    "UPDATE marketing.campaigns SET status = 'CANCELLED', updated_at = now() WHERE org_id = ? AND id = ?",
                    orgId,
                    campaignId);
            // Messages not yet sent are not sent: the dispatcher skips recipients that are no longer queued.
            system.execute(
                    "UPDATE marketing.campaign_recipients SET status = 'SUPPRESSED_OPTED_OUT'"
                            + " WHERE campaign_id = ? AND status = 'QUEUED'",
                    campaignId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "campaign.cancelled",
                    "marketing.campaign",
                    campaignId.toString(),
                    Map.of("status", status),
                    null,
                    null));
        });
        return require(orgId, campaignId);
    }

    @Override
    public int sendDue(Instant now) {
        List<UUID> due = system.resultQuery(
                        "SELECT id FROM marketing.campaigns WHERE status = 'SCHEDULED' AND scheduled_at <= ?::timestamptz"
                                + " ORDER BY scheduled_at LIMIT 10",
                        now.toString())
                .fetch(0, UUID.class);
        int started = 0;
        for (UUID id : due) {
            Boolean ok = transactions.execute(s -> start(id, now));
            if (Boolean.TRUE.equals(ok)) started++;
        }
        return started;
    }

    /** Queues one campaign's messages, channel by channel. Runs in a system transaction. */
    private boolean start(UUID campaignId, Instant now) {
        Record c = system.resultQuery(
                        "SELECT org_id, audience, days, location_id, content, subjects, segment_id,"
                                + " array_to_string(channels, ',') AS channels FROM marketing.campaigns"
                                + " WHERE id = ? AND status = 'SCHEDULED' FOR UPDATE SKIP LOCKED",
                        campaignId)
                .fetchOne();
        if (c == null) {
            return false;
        }
        UUID orgId = c.get("org_id", UUID.class);
        Map<String, String> texts = json.readValue(c.get("content", JSONB.class).data(), TEXTS);
        Map<String, String> subjects =
                json.readValue(c.get("subjects", JSONB.class).data(), TEXTS);
        Record place = outreach.place(orgId, c.get("location_id", UUID.class));
        String orgLanguage = system.resultQuery("SELECT default_language FROM tenant.organizations WHERE id = ?", orgId)
                .fetchOne(0, String.class);
        system.execute(
                "UPDATE marketing.campaigns SET status = 'SENDING', updated_at = now() WHERE id = ?", campaignId);

        // The campaign's own limit and what is left of the business's day (campaigns and automations together).
        int budget = Math.min(outreach.perCampaignCap(), outreach.remainingToday(orgId, now));
        int queued = 0;
        int suppressed = 0;
        int capped = 0;
        Outreach.Source source = new Outreach.Source(campaignId, null, null, null);
        Audience audience = Audience.valueOf(c.get("audience", String.class));
        // The segment's rules are read as they are now, and only ever remove people from the agreed clients.
        SegmentSql.Fragment narrow = segment(orgId, audience, c.get("segment_id", UUID.class), now);
        for (String channel : channelsOf(c.get("channels", String.class))) {
            List<Outreach.Person> all =
                    outreach.people(orgId, audience, c.get("days", Integer.class), now, channel, null, narrow);
            for (Outreach.Person person : all) {
                if (person.suppressed()) {
                    suppressed++;
                    continue;
                }
                if (queued >= budget) {
                    capped++;
                    continue;
                }
                if (outreach.queue(orgId, source, person, channel, texts, subjects, place, orgLanguage, now)) {
                    queued++;
                }
            }
        }
        system.execute(
                "UPDATE marketing.campaigns SET status = 'SENT', sent_at = now(), updated_at = now(), stats = ?::jsonb WHERE id = ?",
                json.writeValueAsString(Map.of("queued", queued, "left_out", suppressed, "capped", capped)),
                campaignId);
        return true;
    }

    // --- tracking links ---------------------------------------------------------------------------------------

    private TrackingLink link(Record r) {
        return new TrackingLink(
                r.get("id", UUID.class),
                r.get("code", String.class),
                webUrl + "/l/" + r.get("code", String.class),
                r.get("name", String.class),
                r.get("location_id", UUID.class),
                r.get("clicks", Integer.class),
                r.get("clicks_week", Integer.class),
                instant(r, "created_at"));
    }

    private static final String LINK = """
            SELECT t.id, t.code::text AS code, t.name, t.location_id, t.created_at,
                   coalesce((SELECT sum(d.clicks) FROM marketing.tracking_link_daily d WHERE d.link_id = t.id), 0)::int AS clicks,
                   coalesce((SELECT sum(d.clicks) FROM marketing.tracking_link_daily d
                              WHERE d.link_id = t.id AND d.day > current_date - 7), 0)::int AS clicks_week
              FROM marketing.tracking_links t
            """;

    @Override
    public List<TrackingLink> links(UUID orgId) {
        List<TrackingLink> out = new ArrayList<>();
        for (Record r : system.resultQuery(
                        LINK + " WHERE t.org_id = ? ORDER BY t.created_at DESC, t.id DESC LIMIT 200", orgId)
                .fetch()) {
            out.add(link(r));
        }
        return out;
    }

    @Override
    public TrackingLink createLink(UUID orgId, UUID userId, String name, UUID locationId) {
        if (name == null || name.isBlank() || name.length() > 80) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give the link a name of up to 80 characters.");
        }
        checkPlace(orgId, locationId);
        UUID id = Ids.newId();
        for (int attempt = 0; ; attempt++) {
            try {
                system.execute(
                        "INSERT INTO marketing.tracking_links (id, org_id, code, name, location_id, created_by)"
                                + " VALUES (?, ?, ?, ?, ?, ?)",
                        id,
                        orgId,
                        "t" + token(7),
                        name.strip(),
                        locationId,
                        userId);
                break;
            } catch (org.springframework.dao.DuplicateKeyException e) {
                if (attempt > 5) throw e;
            }
        }
        return link(system.resultQuery(LINK + " WHERE t.id = ?", id).fetchSingle());
    }

    @Override
    public void deleteLink(UUID orgId, UUID linkId) {
        int deleted = system.execute("DELETE FROM marketing.tracking_links WHERE org_id = ? AND id = ?", orgId, linkId);
        if (deleted == 0) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such link.");
        }
    }

    @Override
    public Optional<Target> click(String code, Instant now) {
        if (code == null || code.length() < 4 || code.length() > 40) {
            return Optional.empty();
        }
        // A shared link's code is 8 characters ("t" and 7 more); a message's own code is 16.
        if (code.length() == LINK_CODE_LENGTH) {
            Record link = system.resultQuery(
                            "SELECT id, org_id, name, location_id FROM marketing.tracking_links WHERE code = ?::citext",
                            code)
                    .fetchOne();
            if (link == null) {
                return Optional.empty();
            }
            system.execute("""
                    INSERT INTO marketing.tracking_link_daily (org_id, link_id, day, clicks) VALUES (?, ?, current_date, 1)
                    ON CONFLICT (link_id, day) DO UPDATE SET clicks = marketing.tracking_link_daily.clicks + 1
                    """, link.get("org_id", UUID.class), link.get("id", UUID.class));
            return Optional.of(target(
                    link.get("org_id", UUID.class),
                    link.get("location_id", UUID.class),
                    "link",
                    "link",
                    link.get("name", String.class)));
        }
        Record r = system.resultQuery("""
                        SELECT r.id, r.org_id, r.channel, r.campaign_id, r.automation_id,
                               coalesce(c.location_id, a.location_id) AS location_id, a.trigger
                          FROM marketing.campaign_recipients r
                          LEFT JOIN marketing.campaigns c ON c.id = r.campaign_id
                          LEFT JOIN marketing.automations a ON a.id = r.automation_id
                         WHERE r.token = ?
                        """, code).fetchOne();
        if (r == null) {
            return Optional.empty();
        }
        // The first click is kept, and the latest: a booking is credited to the message that was clicked last.
        system.execute(
                "UPDATE marketing.campaign_recipients SET clicked_at = coalesce(clicked_at, ?::timestamptz),"
                        + " last_clicked_at = ?::timestamptz WHERE id = ?",
                now.toString(),
                now.toString(),
                r.get("id", UUID.class));
        boolean automation = r.get("automation_id", UUID.class) != null;
        return Optional.of(target(
                r.get("org_id", UUID.class),
                r.get("location_id", UUID.class),
                r.get("channel", String.class).toLowerCase(java.util.Locale.ROOT),
                automation ? "automation" : "campaign",
                automation
                        ? r.get("trigger", String.class).toLowerCase(java.util.Locale.ROOT)
                        : r.get("campaign_id", UUID.class).toString()));
    }

    private Target target(UUID orgId, UUID locationId, String source, String medium, String campaign) {
        Record place = outreach.place(orgId, locationId);
        String location = place.get("location", String.class);
        String path = "/b/" + place.get("business", String.class) + (location == null ? "" : "/" + location);
        Map<String, String> params = new LinkedHashMap<>();
        params.put("utm_source", source);
        params.put("utm_medium", medium);
        params.put("utm_campaign", campaign);
        return new Target(path, params);
    }

    // --- agreement and stopping -------------------------------------------------------------------------------

    @Override
    public Consent consent(UUID orgId, UUID customerId, String channelName) {
        String channel = channelOf(channelName);
        Record r = system.resultQuery(
                        "SELECT granted, captured_at, source FROM crm.customer_consents WHERE org_id = ? AND customer_id = ?"
                                + " AND purpose = ? ORDER BY captured_at DESC, id DESC LIMIT 1",
                        orgId,
                        customerId,
                        Marketing.purpose(channel))
                .fetchOne();
        return r == null
                ? new Consent(channel, false, null, null)
                : new Consent(
                        channel,
                        r.get("granted", Boolean.class),
                        instant(r, "captured_at"),
                        r.get("source", String.class));
    }

    @Override
    public List<Consent> consents(UUID orgId, UUID customerId) {
        List<Consent> out = new ArrayList<>();
        for (String channel : CHANNELS) {
            out.add(consent(orgId, customerId, channel));
        }
        return out;
    }

    @Override
    public Consent recordConsent(
            UUID orgId, UUID customerId, UUID userId, String channelName, boolean granted, String note) {
        String channel = channelOf(channelName);
        boolean exists = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM crm.customers WHERE org_id = ? AND id = ? AND status = 'ACTIVE')",
                        orgId,
                        customerId)
                .fetchOne(0, Boolean.class);
        if (!exists) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such client.");
        }
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("recordedBy", userId.toString());
        if (note != null && !note.isBlank()) evidence.put("note", note.strip());
        transactions.executeWithoutResult(s -> {
            system.execute(
                    "INSERT INTO crm.customer_consents (org_id, customer_id, purpose, granted, source, evidence)"
                            + " VALUES (?, ?, ?, ?, 'FORM', ?::jsonb)",
                    orgId,
                    customerId,
                    Marketing.purpose(channel),
                    granted,
                    json.writeValueAsString(evidence));
            if (!granted) {
                system.execute(
                        "UPDATE marketing.campaign_recipients SET status = 'SUPPRESSED_OPTED_OUT'"
                                + " WHERE org_id = ? AND customer_id = ? AND channel = ? AND status = 'QUEUED'",
                        orgId,
                        customerId,
                        channel);
            }
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    granted ? "consent.marketing_granted" : "consent.marketing_withdrawn",
                    "crm.customer",
                    customerId.toString(),
                    null,
                    Map.of("purpose", Marketing.purpose(channel)),
                    note));
        });
        return consent(orgId, customerId, channel);
    }

    @Override
    public void recordAgreement(
            UUID orgId, UUID customerId, List<String> channels, String source, Map<String, Object> evidence) {
        List<String> chosen = new ArrayList<>();
        if (channels == null) {
            // The channels the customer has given an address for: a phone number, an email address.
            Record c = system.resultQuery(
                            "SELECT coalesce(c.phone_e164, CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone_e164 END) AS phone,"
                                    + " coalesce(c.email::text, CASE WHEN u.email_verified_at IS NOT NULL THEN u.email::text END) AS email"
                                    + " FROM crm.customers c LEFT JOIN iam.users u ON u.id = c.user_id"
                                    + " WHERE c.org_id = ? AND c.id = ? AND c.status = 'ACTIVE'",
                            orgId,
                            customerId)
                    .fetchOne();
            if (c == null) return;
            if (c.get("phone") != null) chosen.add("SMS");
            if (c.get("email") != null) chosen.add("EMAIL");
        } else {
            for (String name : channels) chosen.add(channelOf(name));
        }
        String evidenceJson = this.json.writeValueAsString(evidence == null ? Map.of() : evidence);
        for (String channel : chosen) {
            system.execute(
                    "INSERT INTO crm.customer_consents (org_id, customer_id, purpose, granted, source, evidence)"
                            + " VALUES (?, ?, ?, true, ?, ?::jsonb)",
                    orgId,
                    customerId,
                    Marketing.purpose(channel),
                    source,
                    evidenceJson);
        }
    }

    @Override
    public void recordAgreementOfUser(UUID orgId, UUID userId, String source, Map<String, Object> evidence) {
        UUID customer = system.resultQuery(
                        "SELECT id FROM crm.customers WHERE org_id = ? AND user_id = ? AND status = 'ACTIVE'",
                        orgId,
                        userId)
                .fetchOne(0, UUID.class);
        if (customer != null) {
            recordAgreement(orgId, customer, null, source, evidence);
        }
    }

    @Override
    public Optional<String> stopLink(String token) {
        return Optional.ofNullable(system.resultQuery(
                        "SELECT o.display_name FROM marketing.campaign_recipients r JOIN tenant.organizations o ON o.id = r.org_id"
                                + " WHERE r.token = ?",
                        token)
                .fetchOne(0, String.class));
    }

    private void suppress(UUID orgId, String channel, String hashed) {
        system.execute(
                "INSERT INTO comms.suppressions (channel, destination_hash, org_id, reason)"
                        + " VALUES (?, ?, ?, 'UNSUBSCRIBED') ON CONFLICT DO NOTHING",
                channel,
                hashed,
                orgId);
    }

    @Override
    public boolean stop(String token, Instant now) {
        Record r = system.resultQuery(
                        "SELECT org_id, channel, destination_hash, customer_id, user_id FROM marketing.campaign_recipients"
                                + " WHERE token = ?",
                        token)
                .fetchOne();
        if (r == null) {
            return false;
        }
        UUID orgId = r.get("org_id", UUID.class);
        String channel = r.get("channel", String.class);
        String destination = r.get("destination_hash", String.class);
        UUID customer = r.get("customer_id", UUID.class);
        UUID user = r.get("user_id", UUID.class);
        transactions.executeWithoutResult(s -> {
            // One click stops everything from this business, on every channel the person has with it.
            suppress(orgId, channel, destination);
            Set<UUID> clients = new HashSet<>();
            Set<UUID> users = new HashSet<>();
            if (customer != null) clients.add(customer);
            if (user != null) {
                users.add(user);
                clients.addAll(system.resultQuery(
                                "SELECT id FROM crm.customers WHERE org_id = ? AND user_id = ? AND status = 'ACTIVE'",
                                orgId,
                                user)
                        .fetch(0, UUID.class));
            }
            for (UUID client : clients) {
                Record c = system.resultQuery(
                                "SELECT phone_e164, email::text AS email, user_id FROM crm.customers WHERE org_id = ? AND id = ?",
                                orgId,
                                client)
                        .fetchOne();
                if (c == null) continue;
                if (c.get("phone_e164") != null)
                    suppress(orgId, "SMS", Outreach.hash(c.get("phone_e164", String.class)));
                if (c.get("email") != null) {
                    suppress(
                            orgId,
                            "EMAIL",
                            Outreach.hash(c.get("email", String.class).toLowerCase(java.util.Locale.ROOT)));
                }
                if (c.get("user_id") != null) users.add(c.get("user_id", UUID.class));
            }
            for (UUID u : users) {
                Record row = system.resultQuery(
                                "SELECT phone_e164, email::text AS email FROM iam.users WHERE id = ?", u)
                        .fetchOne();
                if (row != null && row.get("phone_e164") != null) {
                    suppress(orgId, "SMS", Outreach.hash(row.get("phone_e164", String.class)));
                }
                if (row != null && row.get("email") != null) {
                    suppress(
                            orgId,
                            "EMAIL",
                            Outreach.hash(row.get("email", String.class).toLowerCase(java.util.Locale.ROOT)));
                }
                suppress(orgId, "PUSH", Outreach.hash("user:" + u));
                // Followers stop hearing news and offers.
                system.execute(
                        "UPDATE discovery.follows SET notify = false WHERE org_id = ? AND user_id = ?", orgId, u);
                system.execute(
                        "UPDATE marketing.campaign_recipients SET status = 'SUPPRESSED_OPTED_OUT'"
                                + " WHERE org_id = ? AND user_id = ? AND status = 'QUEUED'",
                        orgId,
                        u);
            }
            // The clients' agreement is withdrawn on every channel it was given (evidence: the stop link).
            for (UUID client : clients) {
                for (String ch : CHANNELS) {
                    boolean given = ch.equals(channel)
                            || Boolean.TRUE.equals(system.resultQuery(
                                            "SELECT granted FROM crm.customer_consents WHERE org_id = ? AND customer_id = ?"
                                                    + " AND purpose = ? ORDER BY captured_at DESC, id DESC LIMIT 1",
                                            orgId,
                                            client,
                                            Marketing.purpose(ch))
                                    .fetchOne(0, Boolean.class));
                    if (given) {
                        system.execute(
                                "INSERT INTO crm.customer_consents (org_id, customer_id, purpose, granted, source, evidence)"
                                        + " VALUES (?, ?, ?, false, 'UNSUBSCRIBE_LINK', '{}'::jsonb)",
                                orgId,
                                client,
                                Marketing.purpose(ch));
                    }
                }
                system.execute(
                        "UPDATE marketing.campaign_recipients SET status = 'SUPPRESSED_OPTED_OUT'"
                                + " WHERE org_id = ? AND customer_id = ? AND status = 'QUEUED'",
                        orgId,
                        client);
            }
            system.execute(
                    "UPDATE marketing.campaign_recipients SET status = 'SUPPRESSED_OPTED_OUT'"
                            + " WHERE org_id = ? AND destination_hash = ? AND status = 'QUEUED'",
                    orgId,
                    destination);
        });
        return true;
    }
}
