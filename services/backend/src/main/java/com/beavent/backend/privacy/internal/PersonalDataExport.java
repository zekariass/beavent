package com.beavent.backend.privacy.internal;

import com.beavent.backend.platform.SystemDb;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.jooq.DSLContext;
import org.jooq.JSON;
import org.jooq.JSONB;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person's copy of their data: one ZIP with {@code beavent-data.json} (machine-readable, every section below) and
 * {@code beavent-data.html} (the same, readable, in the person's language).
 *
 * <p>Only the person's own data: what they gave, what they did and what was done for them. Never another person's
 * contact details (a transfer shows who it went to only as "sent"; a gift card bought for someone else does not show
 * them), never a business's internal notes, never a secret: no sign-in code or token hashes, no refresh tokens, no push
 * tokens, no payment-provider tokens, raw provider answers or payment links, no ticket credentials. Every section is an
 * explicit list of columns, so a new column is not exported until someone adds it here.
 */
@Component
class PersonalDataExport {

    static final String FORMAT = "beavent.personal-data.v1";

    /** One part of the export: a name (the JSON key) and the query (every {@code ?} is the person's account id). */
    record Section(String key, boolean single, String sql) {}

    private static final String MY_CARDS = "(SELECT c.id FROM crm.customers c WHERE c.user_id = ?)";
    private static final String MY_ORDERS = "(SELECT o.id FROM commerce.orders o WHERE o.buyer_user_id = ?)";
    private static final String EVENT_TITLE = "(SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id"
            + " ORDER BY (x.language_code = e.source_language) DESC, x.language_code LIMIT 1)";

    static final List<Section> SECTIONS = List.of(
            new Section("profile", true, """
                    SELECT u.id::text AS "accountId", u.phone_e164 AS "phone", u.email::text AS "email",
                           u.phone_verified_at AS "phoneVerifiedAt", u.email_verified_at AS "emailVerifiedAt",
                           p.first_name AS "givenName", p.last_name AS "fathersName", p.display_name AS "displayName",
                           p.date_of_birth::text AS "dateOfBirth", p.gender AS "gender", u.country_code AS "country",
                           u.preferred_language AS "language", u.timezone AS "timeZone", u.display_calendar AS "calendar",
                           u.status AS "status", u.paused_at AS "pausedAt", u.created_at AS "createdAt",
                           u.last_login_at AS "lastSignInAt"
                      FROM iam.users u LEFT JOIN iam.user_profiles p ON p.user_id = u.id
                     WHERE u.id = ?
                    """),
            new Section("addresses", false, """
                    SELECT a.label AS "label", a.country_code AS "country", a.address_line AS "address",
                           a.landmark AS "landmark", a.instructions AS "instructions", a.is_default AS "default",
                           a.created_at AS "createdAt"
                      FROM iam.user_addresses a WHERE a.user_id = ? ORDER BY a.created_at
                    """),
            new Section("signInMethods", false, """
                    SELECT i.provider AS "provider", i.provider_email::text AS "email", i.linked_at AS "linkedAt"
                      FROM iam.user_identities i WHERE i.user_id = ? ORDER BY i.linked_at
                    """),
            new Section("contactChanges", false, """
                    SELECT c.kind AS "kind", c.old_value AS "from", c.new_value AS "to", c.changed_at AS "changedAt"
                      FROM iam.identifier_changes c WHERE c.user_id = ? ORDER BY c.changed_at
                    """),
            new Section("legalAcceptances", false, """
                    SELECT d.code AS "document", v.version AS "version", v.language_code AS "language",
                           c.accepted_at AS "acceptedAt", c.client_app AS "app", host(c.ip_address) AS "ipAddress"
                      FROM iam.user_consents c
                      JOIN ref.legal_document_versions v ON v.id = c.document_version_id
                      JOIN ref.legal_documents d ON d.id = v.document_id
                     WHERE c.user_id = ? ORDER BY c.accepted_at
                    """),
            new Section("notificationSettings", true, """
                    SELECT s.reminders_sms AS "remindersSms", s.reminders_email AS "remindersEmail",
                           s.quiet_hours_enabled AS "quietHours", s.quiet_from::text AS "quietFrom",
                           s.quiet_to::text AS "quietTo", s.updated_at AS "updatedAt"
                      FROM comms.notification_settings s WHERE s.user_id = ?
                    """),
            new Section("messagePreferences", false, """
                    SELECT o.display_name AS "business", p.category AS "category", p.channel AS "channel",
                           p.enabled AS "enabled", p.updated_at AS "updatedAt"
                      FROM comms.preferences p LEFT JOIN tenant.organizations o ON o.id = p.org_id
                     WHERE p.user_id = ? ORDER BY p.updated_at
                    """),
            new Section("sessions", false, """
                    SELECT s.client_app AS "app", host(s.ip_address) AS "ipAddress", s.user_agent AS "userAgent",
                           s.created_at AS "signedInAt", s.last_used_at AS "lastUsedAt", s.revoked_at AS "endedAt",
                           s.revoke_reason AS "endedBecause"
                      FROM iam.sessions s
                     WHERE s.user_id = ? AND s.rotated_at IS NULL
                     ORDER BY s.created_at
                    """),
            new Section("devices", false, """
                    SELECT d.platform AS "platform", d.app_version AS "appVersion", d.locale AS "locale",
                           d.created_at AS "firstSeenAt", d.last_seen_at AS "lastSeenAt",
                           d.disabled_at AS "notificationsOffAt"
                      FROM iam.devices d WHERE d.user_id = ? ORDER BY d.created_at
                    """),
            new Section("bookings", false, """
                    SELECT a.reference AS "reference", o.display_name AS "business", l.name AS "place",
                           (SELECT string_agg(i.service_name, ', ' ORDER BY i.seq) FROM scheduling.appointment_items i
                             WHERE i.appointment_id = a.id AND i.org_id = a.org_id) AS "services",
                           a.starts_at AS "startsAt", a.ends_at AS "endsAt", a.timezone AS "timeZone",
                           a.status AS "status", a.customer_note AS "yourNote", a.created_at AS "bookedAt",
                           a.cancelled_at AS "cancelledAt", a.cancelled_by AS "cancelledBy"
                      FROM scheduling.appointments a
                      JOIN tenant.organizations o ON o.id = a.org_id
                      LEFT JOIN tenant.locations l ON l.id = a.location_id
                     WHERE a.booked_by_user_id = ? OR a.customer_id IN %s
                     ORDER BY a.starts_at
                    """.formatted(MY_CARDS)),
            new Section("orders", false, """
                    SELECT o.number AS "number", org.display_name AS "seller", o.channel AS "channel",
                           o.status AS "status", o.payment_status AS "paymentStatus", o.currency_code AS "currency",
                           o.subtotal_minor AS "subtotalMinor", o.discount_minor AS "discountMinor",
                           o.tax_minor AS "taxMinor", o.total_minor AS "totalMinor", o.paid_minor AS "paidMinor",
                           o.refunded_minor AS "refundedMinor", o.placed_at AS "placedAt",
                           o.buyer_name AS "buyerName", o.buyer_phone_e164 AS "buyerPhone",
                           o.buyer_email::text AS "buyerEmail", o.buyer_note AS "yourNote",
                           (SELECT json_agg(json_build_object('description', l.description, 'quantity', l.quantity,
                                                              'totalMinor', l.total_minor, 'status', l.status)
                                            ORDER BY l.seq)
                              FROM commerce.order_lines l WHERE l.order_id = o.id AND l.org_id = o.org_id) AS "lines"
                      FROM commerce.orders o JOIN tenant.organizations org ON org.id = o.org_id
                     WHERE o.buyer_user_id = ?
                     ORDER BY o.created_at
                    """),
            new Section("tickets", false, """
                    SELECT t.serial AS "serial", %s AS "event", oc.starts_at AS "startsAt", oc.timezone AS "timeZone",
                           tt.name_i18n AS "ticketType", t.status AS "status", t.holder_name AS "holderName",
                           t.issued_at AS "issuedAt"
                      FROM events.tickets t
                      JOIN events.events e ON e.id = t.event_id AND e.org_id = t.org_id
                      LEFT JOIN events.occurrences oc ON oc.id = t.occurrence_id AND oc.org_id = t.org_id
                      LEFT JOIN events.ticket_types tt ON tt.id = t.ticket_type_id AND tt.org_id = t.org_id
                     WHERE t.holder_user_id = ?
                     ORDER BY t.issued_at
                    """.formatted(EVENT_TITLE)),
            new Section("ticketTransfers", false, """
                    SELECT CASE WHEN x.from_user_id = ? THEN 'SENT' ELSE 'RECEIVED' END AS "direction",
                           x.status AS "status", x.created_at AS "createdAt", x.completed_at AS "completedAt"
                      FROM events.ticket_transfers x
                     WHERE x.from_user_id = ? OR x.to_user_id = ?
                     ORDER BY x.created_at
                    """),
            new Section("payments", false, """
                    SELECT o.number AS "order", pa.method_code AS "method", pa.amount_minor AS "amountMinor",
                           pa.currency_code AS "currency", pa.status AS "status",
                           pa.provider_reference AS "providerReference", pa.manual_reference AS "yourReference",
                           pa.payer_account_masked AS "account", pa.initiated_at AS "startedAt",
                           pa.completed_at AS "completedAt"
                      FROM payments.payment_attempts pa
                      JOIN payments.payment_intents pi ON pi.id = pa.intent_id AND pi.org_id = pa.org_id
                      LEFT JOIN commerce.orders o ON o.id = pi.order_id AND o.org_id = pi.org_id
                     WHERE pi.payer_user_id = ? OR pi.order_id IN %s
                     ORDER BY pa.initiated_at
                    """.formatted(MY_ORDERS)),
            new Section("refunds", false, """
                    SELECT o.number AS "order", r.amount_minor AS "amountMinor", r.currency_code AS "currency",
                           r.reason AS "reason", r.method AS "method", r.status AS "status",
                           r.provider_reference AS "providerReference", r.created_at AS "requestedAt",
                           r.succeeded_at AS "paidAt"
                      FROM payments.refunds r
                      LEFT JOIN commerce.orders o ON o.id = r.order_id AND o.org_id = r.org_id
                     WHERE r.requester_user_id = ? OR r.order_id IN %s
                     ORDER BY r.created_at
                    """.formatted(MY_ORDERS)),
            new Section("refundRequests", false, """
                    SELECT o.number AS "order", q.reason AS "reason", q.message AS "yourMessage",
                           q.requested_minor AS "requestedMinor", q.approved_minor AS "approvedMinor",
                           q.currency_code AS "currency", q.status AS "status", q.created_at AS "requestedAt",
                           q.decided_at AS "decidedAt"
                      FROM commerce.refund_requests q
                      LEFT JOIN commerce.orders o ON o.id = q.order_id AND o.org_id = q.org_id
                     WHERE q.requested_by_user_id = ?
                     ORDER BY q.created_at
                    """),
            new Section("giftCards", false, """
                    SELECT org.display_name AS "business", g.code_last4 AS "codeEndsWith", g.currency_code AS "currency",
                           g.initial_minor AS "initialMinor", g.balance_minor AS "balanceMinor", g.status AS "status",
                           g.expires_at AS "expiresAt",
                           CASE WHEN g.recipient_customer_id IN %s THEN 'RECEIVED' ELSE 'BOUGHT' END AS "yours"
                      FROM retention.gift_cards g JOIN tenant.organizations org ON org.id = g.org_id
                     WHERE g.recipient_customer_id IN %s OR g.purchaser_customer_id IN %s
                     ORDER BY g.created_at
                    """.formatted(MY_CARDS, MY_CARDS, MY_CARDS)),
            new Section("accountCredit", false, """
                    SELECT org.display_name AS "business", b.currency_code AS "currency",
                           b.balance_minor AS "balanceMinor", b.updated_at AS "updatedAt"
                      FROM retention.customer_balances b JOIN tenant.organizations org ON org.id = b.org_id
                     WHERE b.customer_id IN %s
                    """.formatted(MY_CARDS)),
            new Section("reviews", false, """
                    SELECT org.display_name AS "business", r.rating AS "rating", r.body AS "text",
                           r.language_code AS "language", r.status AS "status", r.created_at AS "writtenAt",
                           r.response_body AS "businessReply", r.responded_at AS "repliedAt"
                      FROM discovery.reviews r JOIN tenant.organizations org ON org.id = r.org_id
                     WHERE r.author_user_id = ?
                     ORDER BY r.created_at
                    """),
            new Section("following", false, """
                    SELECT org.display_name AS "business", f.notify AS "news", f.created_at AS "since"
                      FROM discovery.follows f JOIN tenant.organizations org ON org.id = f.org_id
                     WHERE f.user_id = ? ORDER BY f.created_at
                    """),
            new Section("saved", false, """
                    SELECT l.title AS "title", l.kind AS "kind", s.created_at AS "savedAt"
                      FROM discovery.saved_items s LEFT JOIN discovery.listings l ON l.id = s.listing_id
                     WHERE s.user_id = ? ORDER BY s.created_at
                    """),
            new Section("inbox", false, """
                    SELECT n.template_code AS "message", n.category AS "category", n.send_after AS "sentAt",
                           n.read_at AS "readAt"
                      FROM comms.notifications n
                     WHERE n.recipient_user_id = ? AND n.show_in_app
                     ORDER BY n.send_after
                    """),
            new Section("waitlist", false, """
                    SELECT org.display_name AS "business", w.quantity AS "quantity", w.status AS "status",
                           w.contact_phone_e164 AS "phone", w.contact_email::text AS "email", w.created_at AS "joinedAt"
                      FROM commerce.waitlist_entries w JOIN tenant.organizations org ON org.id = w.org_id
                     WHERE w.user_id = ? ORDER BY w.created_at
                    """),
            new Section("saleReminders", false, """
                    SELECT org.display_name AS "organizer", r.created_at AS "askedAt", r.sent_at AS "sentAt",
                           r.cancelled_at AS "cancelledAt"
                      FROM events.sale_reminders r JOIN tenant.organizations org ON org.id = r.org_id
                     WHERE r.user_id = ? ORDER BY r.created_at
                    """),
            new Section("vendorQuoteRequests", false, """
                    SELECT q.event_type AS "eventType", q.event_on::text AS "eventOn", q.guests AS "guests",
                           q.place AS "place", q.budget_minor AS "budgetMinor", q.currency_code AS "currency",
                           q.notes AS "yourNotes", q.status AS "status", q.created_at AS "askedAt"
                      FROM vendors.quote_requests q WHERE q.user_id = ? ORDER BY q.created_at
                    """),
            new Section("vendorQuotes", false, """
                    SELECT org.display_name AS "vendor", q.description AS "description", q.total_minor AS "totalMinor",
                           q.deposit_minor AS "depositMinor", q.balance_minor AS "balanceMinor",
                           q.currency_code AS "currency", q.status AS "status", q.created_at AS "sentAt",
                           q.valid_until AS "validUntil"
                      FROM vendors.quotes q JOIN tenant.organizations org ON org.id = q.org_id
                     WHERE q.customer_user_id = ? ORDER BY q.created_at
                    """),
            new Section("vendorBookings", false, """
                    SELECT org.display_name AS "vendor", b.event_on::text AS "eventOn", b.status AS "status",
                           b.confirmed_at AS "confirmedAt", b.completed_at AS "completedAt",
                           b.cancelled_at AS "cancelledAt", b.balance_settled AS "balanceSettled"
                      FROM vendors.bookings b JOIN tenant.organizations org ON org.id = b.org_id
                     WHERE b.customer_user_id = ? ORDER BY b.created_at
                    """),
            new Section("memberships", false, """
                    SELECT org.display_name AS "business", r.name AS "role", m.is_owner AS "owner",
                           m.status AS "status", m.joined_at AS "joinedAt", m.removed_at AS "leftAt"
                      FROM tenant.members m
                      JOIN tenant.organizations org ON org.id = m.org_id
                      LEFT JOIN tenant.roles r ON r.id = m.role_id
                     WHERE m.user_id = ? ORDER BY m.joined_at
                    """),
            new Section("businessClientCards", false, """
                    SELECT org.display_name AS "business", c.first_seen_at AS "since"
                      FROM crm.customers c JOIN tenant.organizations org ON org.id = c.org_id
                     WHERE c.user_id = ? ORDER BY c.created_at
                    """),
            new Section("supportCases", false, """
                    SELECT s.subject AS "subject", s.category AS "category", s.status AS "status",
                           s.created_at AS "openedAt", s.resolved_at AS "resolvedAt",
                           (SELECT json_agg(json_build_object('text', m.body, 'sentAt', m.created_at) ORDER BY m.created_at)
                              FROM platform.support_messages m
                             WHERE m.case_id = s.id AND m.author_user_id = s.requester_user_id AND NOT m.is_internal)
                             AS "yourMessages"
                      FROM platform.support_cases s WHERE s.requester_user_id = ? ORDER BY s.created_at
                    """),
            new Section("privacyRequests", false, """
                    SELECT r.kind AS "kind", r.status AS "status", r.created_at AS "askedAt",
                           r.scheduled_for AS "scheduledFor", r.completed_at AS "completedAt"
                      FROM platform.data_subject_requests r WHERE r.user_id = ? ORDER BY r.created_at
                    """));

    private final DSLContext system;
    private final JsonMapper json;

    PersonalDataExport(@SystemDb DSLContext system, JsonMapper json) {
        this.system = system;
        this.json = json;
    }

    /** The data, section by section, as JSON-ready maps (no file yet). */
    Map<String, Object> collect(UUID userId, String language, Instant generatedAt) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("format", FORMAT);
        out.put("generatedAt", generatedAt.toString());
        out.put("language", language);
        for (Section section : SECTIONS) {
            int binds = (int) section.sql().chars().filter(c -> c == '?').count();
            Object[] values = new Object[binds];
            java.util.Arrays.fill(values, userId);
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Map<String, Object> row :
                    system.resultQuery(section.sql(), values).fetchMaps()) {
                Map<String, Object> clean = new LinkedHashMap<>();
                row.forEach((k, v) -> clean.put(k, plain(v)));
                rows.add(clean);
            }
            out.put(section.key(), section.single() ? (rows.isEmpty() ? null : rows.getFirst()) : rows);
        }
        return out;
    }

    /** The ZIP: machine-readable JSON and the readable summary. */
    byte[] build(UUID userId, String language, Instant generatedAt) {
        Map<String, Object> data = collect(userId, language, generatedAt);
        byte[] jsonBytes = json.writerWithDefaultPrettyPrinter().writeValueAsBytes(data);
        byte[] html = ExportSummary.render(data, language).getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes, StandardCharsets.UTF_8)) {
            zip.putNextEntry(new ZipEntry("beavent-data.json"));
            zip.write(jsonBytes);
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("beavent-data.html"));
            zip.write(html);
            zip.closeEntry();
        } catch (IOException e) {
            throw new IllegalStateException("Could not build the download", e);
        }
        return bytes.toByteArray();
    }

    /** Database values as JSON can carry them: times as ISO text, JSON columns parsed. */
    private Object plain(Object value) {
        if (value instanceof JSONB j) return json.readTree(j.data());
        if (value instanceof JSON j) return json.readTree(j.data());
        if (value instanceof java.time.OffsetDateTime t) return t.toInstant().toString();
        if (value instanceof java.time.temporal.TemporalAccessor t) return t.toString();
        if (value instanceof UUID u) return u.toString();
        if (value instanceof java.math.BigDecimal d) return d.toPlainString();
        return value;
    }
}
