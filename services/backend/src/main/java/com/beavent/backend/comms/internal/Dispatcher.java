package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.DELIVERIES;
import static com.beavent.db.comms.Tables.NOTIFICATIONS;
import static com.beavent.db.crm.Tables.CUSTOMERS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.scheduling.Tables.APPOINTMENTS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.comms.Inbox;
import com.beavent.backend.comms.NotificationSettings;
import com.beavent.backend.platform.ChatGateway;
import com.beavent.backend.platform.EmailGateway;
import com.beavent.backend.platform.EmailLayout;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.PushGateway;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SmsGateway;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Delivers due notifications. Step 1 decides the channels (SMS to a verified phone, email to an address) or
 * suppresses a message that no longer applies (a reminder for a visit that moved or was cancelled). Step 2 claims
 * queued deliveries with a short lease, sends them outside any transaction (never call a provider while holding row
 * locks), then records the result; failures retry with back-off, five attempts in all.
 */
@Component
class Dispatcher {

    static final int MAX_ATTEMPTS = 5;
    private static final Duration LEASE = Duration.ofMinutes(2);
    private static final int BATCH = 50;
    /** Messages the person can switch off or move out of quiet hours. */
    static final java.util.Set<String> OPTIONAL =
            java.util.Set.of(Notifier.REMINDER_24H, Notifier.REMINDER_2H, Notifier.REVIEW_REQUEST);
    /** A reminder is not worth sending later than this before the visit. */
    private static final Duration LATEST_REMINDER = Duration.ofMinutes(30);

    private static final Logger log = LoggerFactory.getLogger(Dispatcher.class);
    private static final TypeReference<Map<String, Object>> DATA = new TypeReference<>() {};

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final SmsGateway sms;
    private final EmailGateway email;
    private final JsonMapper json;
    private final NotificationSettings settings;
    private final PushGateway push;
    private final SecretBox secrets;
    private final Inbox inbox;
    /** Expo asks for about 15 minutes before a push receipt is asked for. */
    private final Duration receiptDelay;
    /** WhatsApp and Telegram: none until a provider is set up (plan 8.4, D4). */
    private final org.springframework.beans.factory.ObjectProvider<ChatGateway> chat;
    /** Marketing is not sent between these times (the place's time), whatever the person chose: 20:00 to 08:00. */
    private final NotificationSettings.Settings marketingHours;

    Dispatcher(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            SmsGateway sms,
            EmailGateway email,
            JsonMapper json,
            NotificationSettings settings,
            PushGateway push,
            SecretBox secrets,
            Inbox inbox,
            @org.springframework.beans.factory.annotation.Value("${beavent.push.receipt-delay:15m}")
                    Duration receiptDelay,
            org.springframework.beans.factory.ObjectProvider<ChatGateway> chat,
            @org.springframework.beans.factory.annotation.Value("${beavent.marketing.quiet-from:20:00}")
                    String quietFrom,
            @org.springframework.beans.factory.annotation.Value("${beavent.marketing.quiet-to:08:00}") String quietTo) {
        this.system = system;
        this.transactions = transactions;
        this.sms = sms;
        this.email = email;
        this.json = json;
        this.settings = settings;
        this.push = push;
        this.secrets = secrets;
        this.inbox = inbox;
        this.receiptDelay = receiptDelay;
        this.chat = chat;
        this.marketingHours = new NotificationSettings.Settings(false, false, false, true, quietFrom, quietTo);
    }

    @Scheduled(fixedDelayString = "${beavent.comms.dispatch-interval-ms:5000}")
    void run() {
        try {
            dispatch(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Notification dispatch failed; it runs again shortly", e);
        }
    }

    /** One round; returns how many deliveries were sent. */
    int dispatch(Instant now) {
        transactions.executeWithoutResult(status -> plan(now));
        int sent = 0;
        for (Claimed c : claim(now)) {
            if (send(c)) {
                sent++;
            }
        }
        return sent;
    }

    // --- step 1: channels for due notifications -----------------------------------------------------------------

    private void plan(Instant now) {
        var due = system.selectFrom(NOTIFICATIONS)
                .where(
                        NOTIFICATIONS.SEND_AFTER.le(now.atOffset(ZoneOffset.UTC)),
                        NOTIFICATIONS
                                .TEMPLATE_CODE
                                .like("APPOINTMENT_%")
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("PAYOUT_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("GIFT_CARD_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("RECEIPT_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("REVIEW_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("MARKETPLACE_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("BOOKING_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("EVENT_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("SECURITY_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("MARKETING_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("VENDOR_%"))
                                .or(NOTIFICATIONS.TEMPLATE_CODE.like("TEAM_%")),
                        DSL.notExists(DSL.selectOne()
                                .from(DELIVERIES)
                                .where(DELIVERIES.NOTIFICATION_ID.eq(NOTIFICATIONS.ID))))
                .orderBy(NOTIFICATIONS.SEND_AFTER)
                .limit(BATCH)
                .forUpdate()
                .skipLocked()
                .fetch();
        for (var n : due) {
            Map<String, Object> data = json.readValue(n.getData().data(), DATA);
            String stale = stale(n.getTemplateCode(), data);
            // A customer's contact details, or (for messages to a person's own account) their verified ones.
            var customer = n.getRecipientCustomerId() != null
                    ? system.select(CUSTOMERS.PHONE_E164, CUSTOMERS.EMAIL, CUSTOMERS.USER_ID)
                            .from(CUSTOMERS)
                            .where(CUSTOMERS.ID.eq(n.getRecipientCustomerId()))
                            .fetchOne()
                    : n.getRecipientUserId() == null
                            // An address with no person behind it (a ticket offered to a number with no account).
                            ? system.newRecord(
                                            DSL.field("p", String.class),
                                            DSL.field("e", String.class),
                                            DSL.field("u", UUID.class))
                                    .values(n.getRecipientPhoneE164(), n.getRecipientEmail(), null)
                            : system.select(
                                            DSL.when(USERS.PHONE_VERIFIED_AT.isNotNull(), USERS.PHONE_E164),
                                            DSL.when(
                                                    USERS.EMAIL_VERIFIED_AT.isNotNull(),
                                                    USERS.EMAIL.cast(String.class)),
                                            USERS.ID)
                                    .from(USERS)
                                    .where(USERS.ID.eq(n.getRecipientUserId()))
                                    .fetchOne();
            // What the person chose about reminders and review requests (transactional messages ignore it).
            NotificationSettings.Settings prefs = null;
            UUID person = customer == null ? null : customer.value3();
            // A paused account (or one waiting to be deleted) gets no marketing and no optional messages such as
            // review requests; reminders and messages about its bookings and tickets still go out.
            if (stale == null
                    && person != null
                    && (Notifier.MARKETING_CAMPAIGN.equals(n.getTemplateCode())
                            || Notifier.REVIEW_REQUEST.equals(n.getTemplateCode()))
                    && system.fetchExists(USERS, USERS.ID.eq(person).and(USERS.PAUSED_AT.isNotNull()))) {
                stale = "paused by the person";
            }
            if (stale == null && person != null && OPTIONAL.contains(n.getTemplateCode())) {
                prefs = settings.get(person);
                Instant resume = prefs.quietHours() ? QuietHours.end(prefs, data, now) : null;
                if (resume != null) {
                    Instant start =
                            data.get("startsAt") == null ? null : Instant.parse(String.valueOf(data.get("startsAt")));
                    boolean reminder = Notifier.REMINDERS.contains(n.getTemplateCode());
                    if (reminder && (start == null || resume.isAfter(start.minus(LATEST_REMINDER)))) {
                        stale = "quiet hours";
                    } else {
                        // Wait until quiet hours end; the notification comes round again then.
                        system.update(NOTIFICATIONS)
                                .set(NOTIFICATIONS.SEND_AFTER, resume.atOffset(ZoneOffset.UTC))
                                .where(NOTIFICATIONS.ID.eq(n.getId()))
                                .execute();
                        continue;
                    }
                }
            }
            // Marketing (plan 8.5): between 08:00 and 20:00 in the place's time, on the channel the campaign chose,
            // never to someone who stopped (checked again here, by the address) and, for push, not inside the
            // person's own quiet hours and only if they kept push on.
            boolean marketing = Notifier.MARKETING_CAMPAIGN.equals(n.getTemplateCode());
            String marketingChannel = marketing ? String.valueOf(data.getOrDefault("channel", "SMS")) : null;
            if (marketing && stale == null && customer != null) {
                Instant resume = QuietHours.end(marketingHours, data, now);
                if (resume == null && "PUSH".equals(marketingChannel) && person != null) {
                    NotificationSettings.Settings own = settings.get(person);
                    if (!own.remindersPush()) {
                        stale = "push turned off by the person";
                    } else if (own.quietHours()) {
                        resume = QuietHours.end(own, data, now);
                    }
                }
                if (resume != null) {
                    system.update(NOTIFICATIONS)
                            .set(NOTIFICATIONS.SEND_AFTER, resume.atOffset(ZoneOffset.UTC))
                            .where(NOTIFICATIONS.ID.eq(n.getId()))
                            .execute();
                    continue;
                }
                String address = "EMAIL".equals(marketingChannel) ? customer.value2() : customer.value1();
                if ("PUSH".equals(marketingChannel)) {
                    if (person == null
                            || devices(person, PushPolicy.app(n.getTemplateCode()))
                                    .isEmpty()) stale = "no phone set up";
                    else if (stopped(n.getOrgId(), "PUSH", "user:" + person)) stale = "unsubscribed";
                } else if (address != null && stopped(n.getOrgId(), marketingChannel, address)) {
                    stale = "unsubscribed";
                }
            }
            List<String[]> channels = new ArrayList<>();
            if (marketing) {
                if (stale == null && customer != null) {
                    switch (marketingChannel) {
                        case "EMAIL" -> {
                            if (customer.value2() != null)
                                channels.add(new String[] {"EMAIL", mask(customer.value2())});
                        }
                        case "PUSH" -> channels.add(new String[] {"PUSH", "this phone"});
                        default -> {
                            if (customer.value1() != null) channels.add(new String[] {"SMS", mask(customer.value1())});
                        }
                    }
                }
            } else if (stale == null && customer != null) {
                // A person with the phone app set up gets a push notification; for reminders and review requests it
                // replaces the (paid) text message, which stays for everything else.
                boolean hasPhone = person != null
                        && !devices(person, PushPolicy.app(n.getTemplateCode())).isEmpty();
                boolean pushed = hasPhone && (prefs == null || prefs.remindersPush());
                if (pushed) channels.add(new String[] {"PUSH", "this phone"});
                boolean replacesSms = pushed
                        && (OPTIONAL.contains(n.getTemplateCode())
                                || n.getTemplateCode().startsWith("BOOKING_")
                                || n.getTemplateCode().startsWith("TEAM_"));
                if (customer.value1() != null && (prefs == null || prefs.remindersSms()) && !replacesSms)
                    channels.add(new String[] {"SMS", mask(customer.value1())});
                if (customer.value2() != null && (prefs == null || prefs.remindersEmail()))
                    channels.add(new String[] {"EMAIL", mask(customer.value2())});
                if (channels.isEmpty()
                        && prefs != null
                        && (hasPhone || customer.value1() != null || customer.value2() != null)) {
                    stale = "turned off by the person";
                }
            }
            if (channels.isEmpty()) {
                // A message that no longer applies is not shown in the inbox either (a person who turned off every
                // channel, or has none, still finds it there).
                if (stale != null && !"turned off by the person".equals(stale)) {
                    system.update(NOTIFICATIONS)
                            .set(NOTIFICATIONS.SHOW_IN_APP, false)
                            .where(NOTIFICATIONS.ID.eq(n.getId()))
                            .execute();
                }
                UUID suppressedId = Ids.newId();
                system.insertInto(DELIVERIES)
                        .set(DELIVERIES.ID, suppressedId)
                        .set(DELIVERIES.ORG_ID, n.getOrgId())
                        .set(DELIVERIES.NOTIFICATION_ID, n.getId())
                        .set(DELIVERIES.CHANNEL, marketing ? marketingChannel : "SMS")
                        .set(DELIVERIES.DESTINATION_MASKED, "-")
                        .set(DELIVERIES.STATUS, "SUPPRESSED")
                        .set(DELIVERIES.ERROR, stale != null ? stale : "no phone or email")
                        .execute();
                if (marketing) recipientStatus(suppressedId, "SUPPRESSED_OPTED_OUT");
                continue;
            }
            for (String[] channel : channels) {
                system.insertInto(DELIVERIES)
                        .set(DELIVERIES.ID, Ids.newId())
                        .set(DELIVERIES.ORG_ID, n.getOrgId())
                        .set(DELIVERIES.NOTIFICATION_ID, n.getId())
                        .set(DELIVERIES.CHANNEL, channel[0])
                        .set(DELIVERIES.DESTINATION_MASKED, channel[1])
                        .execute();
            }
        }
    }

    /** Why a message no longer applies, or {@code null}. */
    private String stale(String code, Map<String, Object> data) {
        if (code.equals(Notifier.MARKETING_CAMPAIGN)) {
            // Still queued: not stopped by the person, not cancelled with its campaign.
            String status = system.resultQuery(
                            "SELECT status FROM marketing.campaign_recipients WHERE token = ?",
                            String.valueOf(data.get("token")))
                    .fetchOne(0, String.class);
            return "QUEUED".equals(status) ? null : "stopped or cancelled";
        }
        if (code.equals(EventWaitlistNotifier.OFFER)) {
            // Tickets held for someone on an event's waitlist: only while the offer is open.
            String status = system.fetchValue(
                                    "select status from commerce.waitlist_offers where id = ?::uuid",
                                    data.get("offerId"))
                            instanceof String s
                    ? s
                    : null;
            return "OPEN".equals(status) ? null : "offer closed";
        }
        if (code.startsWith("PAYOUT_")
                || code.startsWith("GIFT_CARD_")
                || code.startsWith("RECEIPT_")
                || code.startsWith("REVIEW_")
                || code.startsWith("MARKETPLACE_")
                || code.startsWith("EVENT_")
                || code.startsWith("SECURITY_")
                || code.startsWith("BOOKING_")
                || code.startsWith("VENDOR_")
                || code.startsWith("TEAM_")) {
            return null;
        }
        if (code.equals(Notifier.WAITLIST_OFFER)) {
            String status = system.fetchValue(
                                    "select status from commerce.waitlist_offers where id = ?::uuid",
                                    data.get("offerId"))
                            instanceof String s
                    ? s
                    : null;
            return "OPEN".equals(status) ? null : "offer closed";
        }
        var a = system.select(APPOINTMENTS.STATUS, APPOINTMENTS.STARTS_AT)
                .from(APPOINTMENTS)
                .where(APPOINTMENTS.ID.eq(UUID.fromString(String.valueOf(data.get("appointmentId")))))
                .fetchOne();
        if (a == null) return "appointment gone";
        boolean sameTime = a.value2().toInstant().equals(Instant.parse(String.valueOf(data.get("startsAt"))));
        return switch (code) {
            case Notifier.CONFIRMED, Notifier.RESCHEDULED, Notifier.REMINDER_24H, Notifier.REMINDER_2H ->
                "CONFIRMED".equals(a.value1()) && sameTime ? null : "appointment changed";
            case Notifier.REQUESTED -> "REQUESTED".equals(a.value1()) ? null : "request already answered";
            case Notifier.REVIEW_REQUEST ->
                !"COMPLETED".equals(a.value1())
                        ? "visit not completed"
                        : system.fetchExists(
                                        DSL.table("discovery.reviews"),
                                        DSL.field("appointment_id", UUID.class)
                                                .eq(UUID.fromString(String.valueOf(data.get("appointmentId")))))
                                ? "already reviewed"
                                : null;
            case Notifier.PAYMENT_LINK ->
                List.of("CANCELLED", "EXPIRED", "DECLINED", "NO_SHOW").contains(a.value1()) ? "booking closed" : null;
            default -> null;
        };
    }

    /** Whether the person stopped hearing from this business (or from Beavent altogether) on the channel. */
    private boolean stopped(UUID orgId, String channel, String destination) {
        return system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM comms.suppressions WHERE channel = ?"
                                + " AND (org_id = ? OR org_id IS NULL)"
                                + " AND destination_hash = encode(sha256(convert_to(?, 'UTF8')), 'hex'))",
                        channel,
                        orgId,
                        "EMAIL".equals(channel) ? destination.toLowerCase(java.util.Locale.ROOT) : destination)
                .fetchOne(0, Boolean.class);
    }

    /** Records what became of a campaign message on the campaign's recipient row. */
    private void recipientStatus(UUID deliveryId, String status) {
        system.execute(
                "UPDATE marketing.campaign_recipients r SET status = ?, delivery_id = d.id FROM comms.deliveries d"
                        + " WHERE d.id = ? AND r.notification_id = d.notification_id AND r.status = 'QUEUED'",
                status,
                deliveryId);
    }

    /** The estimated cost the campaign put on the message, kept on the delivery. */
    private void recordCost(Claimed c) {
        Object minor = c.data().get("costMinor");
        Object currency = c.data().get("costCurrency");
        if (minor instanceof Number n && currency != null) {
            system.execute(
                    "UPDATE comms.deliveries SET cost_minor = ?, cost_currency = ? WHERE id = ?",
                    n.longValue(),
                    String.valueOf(currency),
                    c.deliveryId());
        }
    }

    /** The push tokens of the person's phones that can receive notifications from this app. */
    private List<String> devices(UUID user, PushPolicy.App app) {
        return system.resultQuery(
                        "SELECT push_token FROM iam.devices WHERE user_id = ? AND app = ? AND push_token IS NOT NULL"
                                + " AND disabled_at IS NULL ORDER BY last_seen_at DESC NULLS LAST",
                        user,
                        app.name())
                .fetch(0, String.class);
    }

    static String mask(String destination) {
        int at = destination.indexOf('@');
        if (at > 0) {
            return destination.charAt(0) + "•••" + destination.substring(at);
        }
        return destination.length() <= 6
                ? "•••"
                : destination.substring(0, 5) + "•••" + destination.substring(destination.length() - 2);
    }

    // --- step 2: send ------------------------------------------------------------------------------------------

    private record Claimed(
            UUID deliveryId,
            String channel,
            int attempts,
            String code,
            Map<String, Object> data,
            String phone,
            String email,
            String language,
            UUID user) {}

    private List<Claimed> claim(Instant now) {
        return transactions.execute(status -> {
            OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
            var rows = system.select(
                            DELIVERIES.ID,
                            DELIVERIES.CHANNEL,
                            DELIVERIES.ATTEMPTS,
                            NOTIFICATIONS.TEMPLATE_CODE,
                            NOTIFICATIONS.DATA,
                            DSL.coalesce(NOTIFICATIONS.RECIPIENT_PHONE_E164, CUSTOMERS.PHONE_E164, USERS.PHONE_E164),
                            DSL.coalesce(
                                    NOTIFICATIONS.RECIPIENT_EMAIL.cast(String.class),
                                    CUSTOMERS.EMAIL.cast(String.class),
                                    USERS.EMAIL.cast(String.class)),
                            // The person's own language; for an address with no account, the one the sender chose.
                            DSL.coalesce(
                                    CUSTOMERS.PREFERRED_LANGUAGE,
                                    USERS.PREFERRED_LANGUAGE,
                                    DSL.field("{0} ->> 'language'", String.class, NOTIFICATIONS.DATA),
                                    ORGANIZATIONS.DEFAULT_LANGUAGE),
                            DSL.coalesce(CUSTOMERS.USER_ID, NOTIFICATIONS.RECIPIENT_USER_ID))
                    .from(DELIVERIES)
                    .join(NOTIFICATIONS)
                    .on(NOTIFICATIONS.ID.eq(DELIVERIES.NOTIFICATION_ID))
                    .leftJoin(CUSTOMERS)
                    .on(CUSTOMERS.ID.eq(NOTIFICATIONS.RECIPIENT_CUSTOMER_ID))
                    .leftJoin(USERS)
                    .on(USERS.ID.eq(NOTIFICATIONS.RECIPIENT_USER_ID))
                    // Security notices belong to no organization.
                    .leftJoin(ORGANIZATIONS)
                    .on(ORGANIZATIONS.ID.eq(NOTIFICATIONS.ORG_ID))
                    .where(
                            DELIVERIES.STATUS.eq("QUEUED"),
                            DELIVERIES.NEXT_ATTEMPT_AT.isNull().or(DELIVERIES.NEXT_ATTEMPT_AT.le(at)))
                    .orderBy(DELIVERIES.CREATED_AT)
                    .limit(BATCH)
                    .forUpdate()
                    .of(DELIVERIES)
                    .skipLocked()
                    .fetch();
            List<Claimed> claimed = new ArrayList<>();
            for (var r : rows) {
                system.update(DELIVERIES)
                        .set(DELIVERIES.NEXT_ATTEMPT_AT, now.plus(LEASE).atOffset(ZoneOffset.UTC))
                        .set(DELIVERIES.ATTEMPTS, (short) (r.value3() + 1))
                        .where(DELIVERIES.ID.eq(r.value1()))
                        .execute();
                claimed.add(new Claimed(
                        r.value1(),
                        r.value2(),
                        r.value3() + 1,
                        r.value4(),
                        json.readValue(r.value5().data(), DATA),
                        r.value6(),
                        r.value7(),
                        r.value8(),
                        r.value9()));
            }
            return claimed;
        });
    }

    /**
     * What a message holds that must not sit in the clear (a link with a code in it) is stored sealed under a key ending
     * in {@code Sealed}; here, at the moment of sending, it is opened into the key without the ending.
     */
    private Map<String, Object> unsealed(Map<String, Object> data) {
        if (data.keySet().stream().noneMatch(k -> k.endsWith("Sealed"))) return data;
        Map<String, Object> open = new java.util.LinkedHashMap<>(data);
        for (var entry : data.entrySet()) {
            if (entry.getKey().endsWith("Sealed")) {
                open.put(
                        entry.getKey().substring(0, entry.getKey().length() - "Sealed".length()),
                        secrets.open(String.valueOf(entry.getValue())));
                open.remove(entry.getKey());
            }
        }
        return open;
    }

    /** Where tapping a push notification leads in the app, or nothing. */
    static Map<String, String> route(String code, Map<String, Object> data) {
        return PushPolicy.route(PushPolicy.app(code), code, data);
    }

    /**
     * Sends to every phone the person has set up in the app the message belongs to; phones that cannot receive any
     * more are forgotten. Each accepted push leaves a ticket whose receipt {@link PushReceipts} checks later.
     */
    private boolean sendPush(Claimed c, Texts.Message message) {
        PushPolicy.Profile profile = PushPolicy.of(c.code(), c.data(), Instant.now());
        List<String> tokens = c.user() == null ? List.of() : devices(c.user(), profile.app());
        if (tokens.isEmpty()) {
            finish(c, "SUPPRESSED", "no phone set up");
            return false;
        }
        if (Notifier.MARKETING_CAMPAIGN.equals(c.code())) {
            // Marketing never goes to a phone after the person stopped, whatever was queued.
            String status = system.resultQuery(
                            "SELECT status FROM marketing.campaign_recipients WHERE token = ?",
                            String.valueOf(c.data().get("token")))
                    .fetchOne(0, String.class);
            if (!"QUEUED".equals(status)) {
                finish(c, "SUPPRESSED", "stopped or cancelled");
                return false;
            }
        }
        // The number on the app icon is the inbox's unread count, which includes this message (consumer app only: the
        // business app has no inbox to clear it, and a campaign is not an inbox item people need to count).
        Integer badge = profile.app() == PushPolicy.App.CONSUMER && !Notifier.MARKETING_CAMPAIGN.equals(c.code())
                ? inbox.unread(c.user())
                : null;
        Map<String, PushGateway.Result> results = push.send(
                tokens,
                new PushGateway.Message(
                        message.subject(),
                        message.text(),
                        PushPolicy.route(profile.app(), c.code(), c.data()),
                        profile.priority(),
                        profile.ttl() == null ? null : (int) profile.ttl().toSeconds(),
                        badge,
                        profile.channel(),
                        profile.interruptionLevel(),
                        profile.sound()));
        boolean any = false;
        String retryable = null;
        String refusal = null;
        Instant checkAfter = Instant.now().plus(receiptDelay);
        for (var result : results.entrySet()) {
            PushGateway.Result r = result.getValue();
            switch (r.outcome()) {
                case SENT -> {
                    any = true;
                    if (r.ticketId() != null) {
                        system.execute(
                                "INSERT INTO comms.push_receipts (ticket_id, push_token, delivery_id, check_after)"
                                        + " VALUES (?, ?, ?, ?::timestamptz) ON CONFLICT DO NOTHING",
                                r.ticketId(),
                                result.getKey(),
                                c.deliveryId(),
                                checkAfter.atOffset(ZoneOffset.UTC).toString());
                    }
                }
                case DEVICE_GONE ->
                    system.execute(
                            "UPDATE iam.devices SET push_token = NULL, updated_at = now() WHERE push_token = ?",
                            result.getKey());
                case REFUSED -> {
                    log.warn("Push to a phone was refused by the provider: {}", r.error());
                    if ("MessageRateExceeded".equals(r.error())) retryable = r.error();
                    else refusal = r.error();
                }
            }
        }
        if (!any) {
            if (retryable != null) {
                // Too many pushes to one phone just now: the delivery is tried again after its back-off.
                throw new IllegalStateException("The push service is limiting messages to this phone: " + retryable);
            }
            if (refusal != null) {
                finish(c, "FAILED", "push refused: " + refusal);
                return false;
            }
            finish(c, "SUPPRESSED", "phone cannot receive notifications");
            return false;
        }
        transactions.executeWithoutResult(status -> {
            system.update(DELIVERIES)
                    .set(DELIVERIES.STATUS, "SENT")
                    .set(DELIVERIES.SENT_AT, OffsetDateTime.now(ZoneOffset.UTC))
                    .setNull(DELIVERIES.NEXT_ATTEMPT_AT)
                    .where(DELIVERIES.ID.eq(c.deliveryId()))
                    .execute();
            if (Notifier.MARKETING_CAMPAIGN.equals(c.code())) {
                recipientStatus(c.deliveryId(), "SENT");
                recordCost(c);
            }
        });
        return true;
    }

    private void finish(Claimed c, String status, String error) {
        transactions.executeWithoutResult(s -> {
            system.update(DELIVERIES)
                    .set(DELIVERIES.STATUS, status)
                    .set(DELIVERIES.ERROR, error)
                    .setNull(DELIVERIES.NEXT_ATTEMPT_AT)
                    .where(DELIVERIES.ID.eq(c.deliveryId()))
                    .execute();
            if (Notifier.MARKETING_CAMPAIGN.equals(c.code()) && "SUPPRESSED".equals(status)) {
                recipientStatus(c.deliveryId(), "SUPPRESSED_OPTED_OUT");
            }
        });
    }

    private boolean send(Claimed c) {
        String providerMessageId = null;
        try {
            Texts.Message message = Texts.render(c.code(), c.language(), unsealed(c.data()));
            if ("PUSH".equals(c.channel())) {
                return sendPush(c, message);
            } else if ("SMS".equals(c.channel())) {
                sms.send(c.phone(), SmsGateway.Channel.SMS, message.text());
            } else if ("WHATSAPP".equals(c.channel()) || "TELEGRAM".equals(c.channel())) {
                ChatGateway.App app = ChatGateway.App.valueOf(c.channel());
                ChatGateway gateway = chat.stream()
                        .filter(g -> g.app() == app)
                        .findFirst()
                        .orElseThrow(() -> new IllegalStateException(c.channel() + " is not set up"));
                gateway.send(c.phone(), message.text(), null);
            } else {
                // The delivery's id goes to the provider as the reference, so its notices can be matched back to it.
                String html = EmailLayout.html(c.language(), message.subject(), message.text(), null, null);
                String reference = c.deliveryId().toString();
                providerMessageId = email.send(
                        Notifier.MARKETING_CAMPAIGN.equals(c.code())
                                ? EmailGateway.Email.marketing(
                                        c.email(), message.subject(), message.text(), html, reference)
                                : EmailGateway.Email.transactional(
                                        c.email(), message.subject(), message.text(), html, reference));
            }
            String sentId = providerMessageId;
            transactions.executeWithoutResult(status -> {
                system.update(DELIVERIES)
                        .set(DELIVERIES.STATUS, "SENT")
                        .set(DELIVERIES.PROVIDER_MESSAGE_ID, sentId)
                        .set(DELIVERIES.SENT_AT, OffsetDateTime.now(ZoneOffset.UTC))
                        .setNull(DELIVERIES.NEXT_ATTEMPT_AT)
                        .where(DELIVERIES.ID.eq(c.deliveryId()))
                        .execute();
                if (Notifier.MARKETING_CAMPAIGN.equals(c.code())) {
                    recipientStatus(c.deliveryId(), "SENT");
                    recordCost(c);
                }
            });
            return true;
        } catch (EmailGateway.UndeliverableException e) {
            // The provider will never take this message: no retries. An address that does not exist is recorded as a
            // bounce; a refused message is a failure.
            log.warn("Delivery {} ({}) cannot be delivered: {}", c.deliveryId(), c.channel(), e.getMessage());
            transactions.executeWithoutResult(status -> {
                system.update(DELIVERIES)
                        .set(DELIVERIES.STATUS, e.addressProblem() ? "BOUNCED" : "FAILED")
                        .set(DELIVERIES.ERROR, String.valueOf(e.getMessage()))
                        .setNull(DELIVERIES.NEXT_ATTEMPT_AT)
                        .where(DELIVERIES.ID.eq(c.deliveryId()))
                        .execute();
                if (Notifier.MARKETING_CAMPAIGN.equals(c.code())) recipientStatus(c.deliveryId(), "FAILED");
            });
            return false;
        } catch (RuntimeException e) {
            boolean last = c.attempts() >= MAX_ATTEMPTS;
            log.warn(
                    "Delivery {} ({}) failed, attempt {}: {}",
                    c.deliveryId(),
                    c.channel(),
                    c.attempts(),
                    e.getMessage());
            transactions.executeWithoutResult(status -> {
                system.update(DELIVERIES)
                        .set(DELIVERIES.STATUS, last ? "FAILED" : "QUEUED")
                        .set(DELIVERIES.ERROR, String.valueOf(e.getMessage()))
                        .set(
                                DELIVERIES.NEXT_ATTEMPT_AT,
                                last
                                        ? null
                                        : OffsetDateTime.now(ZoneOffset.UTC)
                                                .plusMinutes((long) c.attempts() * c.attempts()))
                        .where(DELIVERIES.ID.eq(c.deliveryId()))
                        .execute();
                if (last && Notifier.MARKETING_CAMPAIGN.equals(c.code())) recipientStatus(c.deliveryId(), "FAILED");
            });
            return false;
        }
    }
}
