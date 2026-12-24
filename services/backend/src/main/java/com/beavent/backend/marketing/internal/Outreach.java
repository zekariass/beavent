package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.Marketing.Audience;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * What campaigns and automations share: who can be reached on a channel, the limits, and queueing one message (a
 * recipient row with its own counted link, and the notification the dispatcher sends). Everything runs on the system
 * connection; callers have checked the business's permission.
 */
@Component
class Outreach {

    static final String DEFAULT_TIMEZONE = "Africa/Addis_Ababa";
    private static final String ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
    private static final SecureRandom RANDOM = new SecureRandom();
    static final int DEFAULT_PAST_DAYS = 365;
    static final int DEFAULT_LAPSED_DAYS = 90;

    /** One person a message can reach on one channel. {@code destination} is the phone, the lower-case email, or {@code user:<id>} for push. */
    record Person(
            UUID userId,
            UUID customerId,
            String destination,
            String firstName,
            String language,
            Instant lastVisit,
            boolean suppressed) {}

    private final DSLContext system;
    private final JsonMapper json;
    private final String webUrl;
    private final int perCampaignCap;
    private final int dailyCap;
    private final String costCurrency;
    private final long smsMinor;
    private final long emailMinor;
    private final long pushMinor;

    Outreach(
            @SystemDb DSLContext system,
            JsonMapper json,
            @Value("${beavent.web.public-url}") String webUrl,
            @Value("${beavent.marketing.max-messages-per-campaign:1000}") int perCampaignCap,
            @Value("${beavent.marketing.max-messages-per-day:2000}") int dailyCap,
            @Value("${beavent.marketing.cost.currency:ETB}") String costCurrency,
            @Value("${beavent.marketing.cost.sms-minor:50}") long smsMinor,
            @Value("${beavent.marketing.cost.email-minor:5}") long emailMinor,
            @Value("${beavent.marketing.cost.push-minor:0}") long pushMinor) {
        this.system = system;
        this.json = json;
        this.webUrl = webUrl.replaceAll("/+$", "");
        this.perCampaignCap = perCampaignCap;
        this.dailyCap = dailyCap;
        this.costCurrency = costCurrency;
        this.smsMinor = smsMinor;
        this.emailMinor = emailMinor;
        this.pushMinor = pushMinor;
    }

    String webUrl() {
        return webUrl;
    }

    int perCampaignCap() {
        return perCampaignCap;
    }

    int dailyCap() {
        return dailyCap;
    }

    String costCurrency() {
        return costCurrency;
    }

    static String token(int length) {
        StringBuilder out = new StringBuilder(length);
        for (int i = 0; i < length; i++) {
            out.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        }
        return out.toString();
    }

    static String hash(String destination) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(destination.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (byte b : digest) {
                out.append(String.format("%02x", b));
            }
            return out.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    // --- who can be reached ----------------------------------------------------------------------------------

    /** What identifies the person on the channel in SQL ({@code u}: users, {@code c}: clients). */
    private static String destination(String channel, String alias) {
        return switch (channel) {
            case "EMAIL" -> "lower(" + alias + ".email::text)";
            case "PUSH" -> "'user:' || " + alias + ".id::text";
            default -> alias + ".phone_e164";
        };
    }

    /** A person with a user account who has a phone set up for push notifications and has not turned them off. */
    private static String pushReady(String userId) {
        return " AND EXISTS (SELECT 1 FROM iam.devices d WHERE d.user_id = " + userId
                + " AND d.app = 'CONSUMER' AND d.push_token IS NOT NULL AND d.disabled_at IS NULL)"
                + " AND coalesce((SELECT ns.reminders_push FROM comms.notification_settings ns WHERE ns.user_id = "
                + userId + "), true)";
    }

    private static String suppressed(String channel, String destinationSql) {
        return "EXISTS (SELECT 1 FROM comms.suppressions s WHERE s.channel = '" + channel
                + "' AND (s.org_id = ? OR s.org_id IS NULL)"
                + " AND s.destination_hash = encode(sha256(convert_to(" + destinationSql + ", 'UTF8')), 'hex'))";
    }

    /** The most clients one audience query reads; a business with more is cut here, never left unbounded. */
    static final int MAX_CLIENT_ROWS = 20_000;

    List<Person> people(UUID orgId, Audience audience, Integer days, Instant now, String channel, UUID onlyCustomer) {
        return people(orgId, audience, days, now, channel, onlyCustomer, null);
    }

    /**
     * The people an audience reaches on a channel: followers who keep news and offers on, or clients with a recorded
     * agreement on that channel; phone numbers, addresses and phones must exist and be confirmed (people) or recorded
     * (clients). {@code onlyCustomer} narrows to one client (automations). {@code segment} narrows clients further to
     * those matching a saved segment's rules: it is added to a query that already requires the agreement, so it can
     * only remove people.
     */
    List<Person> people(
            UUID orgId,
            Audience audience,
            Integer days,
            Instant now,
            String channel,
            UUID onlyCustomer,
            SegmentSql.Fragment segment) {
        List<Record> rows;
        if (audience == Audience.FOLLOWERS) {
            String user = switch (channel) {
                case "EMAIL" -> " AND u.email_verified_at IS NOT NULL AND u.email IS NOT NULL";
                case "PUSH" -> pushReady("u.id");
                default -> " AND u.phone_verified_at IS NOT NULL AND u.phone_e164 IS NOT NULL";
            };
            rows = system.resultQuery(
                            """
                            SELECT f.user_id, NULL::uuid AS customer_id, %s AS destination, p.first_name,
                                   u.preferred_language AS language, NULL::timestamptz AS last_visit,
                                   %s AS suppressed
                              FROM discovery.follows f
                              JOIN iam.users u ON u.id = f.user_id AND u.status = 'ACTIVE' %s
                              LEFT JOIN iam.user_profiles p ON p.user_id = u.id
                             WHERE f.org_id = ? AND f.notify
                            """.formatted(
                                    destination(channel, "u"), suppressed(channel, destination(channel, "u")), user),
                            orgId,
                            orgId)
                    .fetch();
        } else {
            String client = switch (channel) {
                case "EMAIL" -> " AND c.email IS NOT NULL";
                case "PUSH" -> " AND c.user_id IS NOT NULL" + pushReady("c.user_id");
                default -> " AND c.phone_e164 IS NOT NULL";
            };
            // Push is addressed to the person's account: the identity in the destination is the user.
            String dest = "PUSH".equals(channel) ? "'user:' || c.user_id::text" : destination(channel, "c");
            List<Object> binds = new ArrayList<>();
            binds.add(orgId);
            binds.add(orgId);
            binds.add(onlyCustomer);
            binds.add(onlyCustomer);
            binds.add("MARKETING_" + channel);
            String narrow = "";
            if (segment != null) {
                narrow = " AND (" + segment.sql() + ")";
                binds.addAll(segment.params());
            }
            binds.add(MAX_CLIENT_ROWS);
            rows = system.resultQuery("""
                            SELECT c.user_id, c.id AS customer_id, %s AS destination,
                                   -- A client the desk typed in by one name has no given name: the first word of it, unless it is a number.
                                   CASE WHEN c.first_name IS NOT NULL THEN c.first_name
                                        WHEN c.display_name ~ '^[^0-9+]' THEN split_part(c.display_name, ' ', 1) END AS first_name,
                                   c.preferred_language AS language,
                                   (SELECT max(a.ends_at) FROM scheduling.appointments a
                                     WHERE a.org_id = c.org_id AND a.customer_id = c.id AND a.status = 'COMPLETED') AS last_visit,
                                   %s AS suppressed
                              FROM crm.customers c
                             WHERE c.org_id = ? AND c.status = 'ACTIVE' AND NOT c.is_blocked %s
                               AND (?::uuid IS NULL OR c.id = ?::uuid)
                               AND coalesce((SELECT k.granted FROM crm.customer_consents k
                                              WHERE k.org_id = c.org_id AND k.customer_id = c.id AND k.purpose = ?
                                              ORDER BY k.captured_at DESC, k.id DESC LIMIT 1), false)
                               %s
                             ORDER BY c.id LIMIT ?
                            """.formatted(dest, suppressed(channel, dest), client, narrow), binds.toArray())
                    .fetch();
        }
        int window =
                days != null ? days : audience == Audience.LAPSED_CLIENTS ? DEFAULT_LAPSED_DAYS : DEFAULT_PAST_DAYS;
        Instant since = now.minus(Duration.ofDays(window));
        Set<String> seen = new HashSet<>();
        List<Person> out = new ArrayList<>();
        for (Record r : rows) {
            Instant last = instant(r, "last_visit");
            if (audience == Audience.PAST_CLIENTS && (last == null || last.isBefore(since))) continue;
            if (audience == Audience.LAPSED_CLIENTS && (last == null || !last.isBefore(since))) continue;
            String destination = r.get("destination", String.class);
            if (!seen.add(destination)) continue;
            out.add(new Person(
                    r.get("user_id", UUID.class),
                    r.get("customer_id", UUID.class),
                    destination,
                    r.get("first_name", String.class),
                    r.get("language", String.class),
                    last,
                    r.get("suppressed", Boolean.class)));
        }
        return out;
    }

    // --- limits -----------------------------------------------------------------------------------------------

    /** Messages queued for the business in the last 24 hours, by campaigns and automations alike. */
    int usedToday(UUID orgId, Instant now) {
        return system.resultQuery(
                        "SELECT count(*) FROM marketing.campaign_recipients WHERE org_id = ? AND queued_at > ?::timestamptz",
                        orgId,
                        now.minus(Duration.ofDays(1)).toString())
                .fetchOne(0, Integer.class);
    }

    /** How many more messages the business may queue now. */
    int remainingToday(UUID orgId, Instant now) {
        return Math.max(0, dailyCap - usedToday(orgId, now));
    }

    // --- places and prices -----------------------------------------------------------------------------------

    /** The place the link opens: the given one, else the business's first active one. */
    Record place(UUID orgId, UUID locationId) {
        return system.resultQuery("""
                        SELECT o.slug::text AS business, o.display_name, l.slug::text AS location, l.timezone
                          FROM tenant.organizations o
                          LEFT JOIN tenant.locations l ON l.org_id = o.id AND l.status = 'ACTIVE'
                               AND (?::uuid IS NULL OR l.id = ?::uuid)
                         WHERE o.id = ?
                         ORDER BY l.created_at LIMIT 1
                        """, locationId, locationId, orgId).fetchOne();
    }

    String venueUrl(Record place) {
        String location = place.get("location", String.class);
        return webUrl + "/en/b/" + place.get("business", String.class) + (location == null ? "" : "/" + location);
    }

    /** Estimated cost of one message: per part for text messages, per message otherwise. */
    long unitCost(String channel, int segments) {
        return switch (channel) {
            case "EMAIL" -> emailMinor;
            case "PUSH" -> pushMinor;
            default -> smsMinor * Math.max(1, segments);
        };
    }

    // --- queueing one message --------------------------------------------------------------------------------

    /** What a message is for: a campaign or an automation (with its period). */
    record Source(UUID campaignId, UUID automationId, String periodKey, String utmName) {}

    /**
     * Queues one message to one person on one channel: the recipient row (with the person's counted link and stop
     * link) and the notification the dispatcher sends within the sending hours. Returns false when the person was
     * already queued for this campaign (or for this period of this automation).
     */
    boolean queue(
            UUID orgId,
            Source source,
            Person person,
            String channel,
            Map<String, String> texts,
            Map<String, String> subjects,
            Record place,
            String orgLanguage,
            Instant now) {
        String token = token(16);
        UUID recipient = Ids.newId();
        String language = person.language() != null ? person.language() : orgLanguage;
        String lang = "am".equals(language) ? "am" : "en";
        String business = place.get("display_name", String.class);
        String body = Messages.pick(texts, language);
        String link = webUrl + "/l/" + token;
        String stop = webUrl + "/u/" + token;
        String text = switch (channel) {
            case "EMAIL" -> Messages.composeEmail(body, person.firstName(), lang, business, link, stop);
            case "PUSH" -> Messages.composePush(body, person.firstName());
            default -> Messages.compose(body, person.firstName(), lang, link, stop);
        };
        int segments = "SMS".equals(channel) ? Messages.segments(text) : 0;
        int inserted = system.execute(
                """
                INSERT INTO marketing.campaign_recipients
                  (id, org_id, campaign_id, automation_id, period_key, customer_id, user_id, destination_hash, token,
                   channel, queued_at, cost_minor, cost_currency, segments)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?,
                        (SELECT m.default_currency FROM tenant.organizations o
                           JOIN ref.markets m ON m.id = o.home_market_id WHERE o.id = ?), ?)
                ON CONFLICT DO NOTHING
                """,
                recipient,
                orgId,
                source.campaignId(),
                source.automationId(),
                source.periodKey(),
                person.customerId(),
                person.userId(),
                hash(person.destination()),
                token,
                channel,
                now.toString(),
                unitCost(channel, segments),
                orgId,
                "SMS".equals(channel) ? segments : null);
        if (inserted == 0) {
            return false;
        }
        UUID notification = Ids.newId();
        Map<String, Object> data = new LinkedHashMap<>();
        if (source.campaignId() != null)
            data.put("campaignId", source.campaignId().toString());
        if (source.automationId() != null)
            data.put("automationId", source.automationId().toString());
        data.put("token", token);
        data.put("channel", channel);
        data.put("text", text);
        data.put("subject", Messages.subject(subjects, lang, business));
        data.put("business", business);
        data.put("costMinor", unitCost(channel, segments));
        data.put("costCurrency", costCurrency);
        String zone = place.get("timezone", String.class);
        data.put("timezone", zone == null ? DEFAULT_TIMEZONE : zone);
        String dedupe = source.campaignId() != null
                ? "campaign:" + source.campaignId() + ":" + recipient
                : "automation:" + source.automationId() + ":" + recipient;
        system.execute(
                """
                INSERT INTO comms.notifications
                  (id, org_id, recipient_user_id, recipient_customer_id, category, template_code, data, show_in_app,
                   dedupe_key, send_after)
                VALUES (?, ?, ?, ?, 'MARKETING', 'MARKETING_CAMPAIGN', ?::jsonb, false, ?, ?::timestamptz)
                """,
                notification,
                orgId,
                person.customerId() == null ? person.userId() : null,
                person.customerId(),
                json.writeValueAsString(data),
                dedupe,
                now.toString());
        system.execute(
                "UPDATE marketing.campaign_recipients SET notification_id = ? WHERE id = ?", notification, recipient);
        return true;
    }
}
