package com.beavent.backend.privacy.internal;

import com.beavent.backend.files.FileAccess;
import com.beavent.backend.platform.SystemDb;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;

/**
 * The personal-data part of an account deletion, after identity has closed the account ({@code
 * AccountControl.closeForErasure}: status, phone, email, Google and Apple links, sessions). Runs on the system role in
 * the caller's transaction; every step can run again without harm, so a failed run is simply retried. Each step names
 * the {@link RetentionPolicy} class it carries out. Financial and tax records are never deleted: their rows stay,
 * pointing at the closed account, with the copies of the person's name and contact details removed.
 */
@Component
class Erasure {

    /** One statement: what it is for, and the SQL (every {@code ?} is the person's account id). */
    record Step(RetentionPolicy policy, String name, String sql) {}

    /** The person's client cards at every business. */
    private static final String MY_CARDS = "(SELECT c.id FROM crm.customers c WHERE c.user_id = ?)";

    static final List<Step> STEPS = List.of(
            // --- identity ---------------------------------------------------------------------------------------
            new Step(
                    RetentionPolicy.IDENTITY,
                    "profile",
                    "UPDATE iam.user_profiles SET first_name = NULL, last_name = NULL, display_name = NULL,"
                            + " date_of_birth = NULL, gender = NULL, avatar_file_id = NULL, updated_at = now()"
                            + " WHERE user_id = ?"),
            new Step(RetentionPolicy.IDENTITY, "addresses", "DELETE FROM iam.user_addresses WHERE user_id = ?"),
            new Step(RetentionPolicy.IDENTITY, "provider_links", "DELETE FROM iam.user_identities WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.IDENTITY,
                    "pause",
                    "UPDATE iam.users SET paused_at = NULL, timezone = NULL WHERE id = ?"),
            // --- sign-in and devices ----------------------------------------------------------------------------
            new Step(
                    RetentionPolicy.SIGN_IN_AND_DEVICES,
                    "earlier_numbers",
                    "DELETE FROM iam.identifier_changes WHERE user_id = ?"),
            new Step(RetentionPolicy.SIGN_IN_AND_DEVICES, "codes", "DELETE FROM iam.auth_challenges WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.SIGN_IN_AND_DEVICES,
                    "sessions",
                    "UPDATE iam.sessions SET ip_address = NULL, user_agent = NULL,"
                            + " revoked_at = coalesce(revoked_at, now()), revoke_reason = coalesce(revoke_reason, 'ACCOUNT_CLOSED')"
                            + " WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.SIGN_IN_AND_DEVICES,
                    "devices",
                    "UPDATE iam.devices SET user_id = NULL, push_token = NULL, disabled_at = coalesce(disabled_at, now()),"
                            + " updated_at = now() WHERE user_id = ?"),
            // --- preferences and consents -----------------------------------------------------------------------
            new Step(
                    RetentionPolicy.PREFERENCES,
                    "notification_settings",
                    "DELETE FROM comms.notification_settings WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.PREFERENCES,
                    "message_preferences",
                    "DELETE FROM comms.preferences WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.PREFERENCES,
                    "feature_trials",
                    "DELETE FROM platform.feature_flag_overrides WHERE user_id = ?"),
            new Step(RetentionPolicy.MARKETING_CONSENTS, "withdraw_marketing", """
                    INSERT INTO crm.customer_consents (org_id, customer_id, purpose, granted, source, evidence)
                    SELECT latest.org_id, latest.customer_id, latest.purpose, false, 'APP_SETTINGS',
                           '{"reason": "beavent_account_deleted"}'::jsonb
                      FROM (SELECT DISTINCT ON (k.customer_id, k.purpose) k.org_id, k.customer_id, k.purpose, k.granted
                              FROM crm.customer_consents k
                             WHERE k.customer_id IN %s AND k.purpose LIKE 'MARKETING\\_%%'
                             ORDER BY k.customer_id, k.purpose, k.captured_at DESC, k.id DESC) latest
                     WHERE latest.granted
                    """.formatted(MY_CARDS)),
            new Step(
                    RetentionPolicy.LEGAL_ACCEPTANCES,
                    "acceptances",
                    "UPDATE iam.user_consents SET ip_address = NULL WHERE user_id = ?"),
            // --- follows, saved, inbox --------------------------------------------------------------------------
            new Step(RetentionPolicy.FOLLOWS_AND_SAVED, "follows", "DELETE FROM discovery.follows WHERE user_id = ?"),
            new Step(RetentionPolicy.FOLLOWS_AND_SAVED, "saved", "DELETE FROM discovery.saved_items WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.FOLLOWS_AND_SAVED,
                    "collection_items",
                    "DELETE FROM discovery.collection_items WHERE collection_id IN"
                            + " (SELECT id FROM discovery.collections WHERE user_id = ?)"),
            new Step(
                    RetentionPolicy.FOLLOWS_AND_SAVED,
                    "collections",
                    "DELETE FROM discovery.collections WHERE user_id = ?"),
            new Step(
                    RetentionPolicy.FOLLOWS_AND_SAVED,
                    "searches",
                    "UPDATE discovery.search_events SET user_id = NULL, query = NULL WHERE user_id = ?"),
            new Step(RetentionPolicy.INBOX, "unsent_messages", """
                    INSERT INTO comms.deliveries (id, org_id, notification_id, channel, destination_masked, status, error)
                    SELECT platform.uuid_v7(), n.org_id, n.id, 'SMS', '-', 'SUPPRESSED', 'account deleted'
                      FROM comms.notifications n
                     WHERE n.recipient_user_id = ?
                       AND NOT EXISTS (SELECT 1 FROM comms.deliveries d WHERE d.notification_id = n.id)
                    """),
            new Step(
                    RetentionPolicy.INBOX,
                    "inbox",
                    "UPDATE comms.notifications SET data = '{}'::jsonb, show_in_app = false,"
                            + " recipient_phone_e164 = NULL, recipient_email = NULL WHERE recipient_user_id = ?"),
            // --- text the person wrote --------------------------------------------------------------------------
            new Step(
                    RetentionPolicy.FREE_TEXT,
                    "booking_notes",
                    "UPDATE scheduling.appointments SET customer_note = NULL"
                            + " WHERE booked_by_user_id = ? AND customer_note IS NOT NULL"),
            new Step(
                    RetentionPolicy.FREE_TEXT,
                    "refund_request_messages",
                    "UPDATE commerce.refund_requests SET message = '' WHERE requested_by_user_id = ? AND message <> ''"),
            new Step(
                    RetentionPolicy.FREE_TEXT,
                    "quote_request_notes",
                    "UPDATE vendors.quote_requests SET notes = NULL WHERE user_id = ? AND notes IS NOT NULL"),
            new Step(
                    RetentionPolicy.FREE_TEXT,
                    "support_messages",
                    "UPDATE platform.support_messages SET body = '', file_id = NULL"
                            + " WHERE author_user_id = ? AND NOT is_internal AND body <> ''"),
            new Step(
                    RetentionPolicy.FREE_TEXT,
                    "report_details",
                    "UPDATE trust.content_reports SET details = NULL WHERE reporter_user_id = ? AND details IS NOT NULL"),
            // --- money and bookings: kept, without the person's name and contacts -------------------------------
            new Step(
                    RetentionPolicy.FINANCIAL_RECORDS,
                    "orders",
                    "UPDATE commerce.orders SET buyer_name = NULL, buyer_phone_e164 = NULL, buyer_email = NULL,"
                            + " buyer_note = NULL WHERE buyer_user_id = ?"
                            + " AND (buyer_name IS NOT NULL OR buyer_phone_e164 IS NOT NULL OR buyer_email IS NOT NULL"
                            + " OR buyer_note IS NOT NULL)"),
            new Step(
                    RetentionPolicy.FINANCIAL_RECORDS,
                    "tickets",
                    "UPDATE events.tickets SET holder_name = NULL, holder_email = NULL, holder_phone_e164 = NULL"
                            + " WHERE holder_user_id = ?"
                            + " AND (holder_name IS NOT NULL OR holder_email IS NOT NULL OR holder_phone_e164 IS NOT NULL)"),
            new Step(
                    RetentionPolicy.FINANCIAL_RECORDS,
                    "transfers_sent",
                    "UPDATE events.ticket_transfers SET from_name = NULL WHERE from_user_id = ? AND from_name IS NOT NULL"),
            new Step(
                    RetentionPolicy.FINANCIAL_RECORDS,
                    "transfers_received",
                    "UPDATE events.ticket_transfers SET to_name = NULL, to_phone_e164 = NULL, to_email = NULL"
                            + " WHERE to_user_id = ?"
                            + " AND (to_name IS NOT NULL OR to_phone_e164 IS NOT NULL OR to_email IS NOT NULL)"),
            // --- a business's client cards: the business's; only the link goes ---------------------------------
            new Step(
                    RetentionPolicy.BUSINESS_CLIENT_RECORDS,
                    "client_cards",
                    "UPDATE crm.customers SET user_id = NULL, updated_at = now() WHERE user_id = ?"),
            // --- memberships, payment methods, waiting lists ----------------------------------------------------
            new Step(
                    RetentionPolicy.MEMBERSHIPS,
                    "memberships",
                    "UPDATE tenant.members SET status = 'REMOVED', removed_at = coalesce(removed_at, now()),"
                            + " updated_at = now() WHERE user_id = ? AND status <> 'REMOVED'"),
            new Step(
                    RetentionPolicy.PAYMENT_METHODS,
                    "payment_methods",
                    "UPDATE payments.instruments SET status = 'REVOKED', display_label = '', is_default = false"
                            + " WHERE user_id = ? AND (status <> 'REVOKED' OR display_label <> '')"),
            new Step(
                    RetentionPolicy.WAITLIST,
                    "waitlist",
                    "UPDATE commerce.waitlist_entries SET contact_phone_e164 = NULL, contact_email = NULL,"
                            + " status = CASE WHEN status = 'WAITING' THEN 'CANCELLED' ELSE status END,"
                            + " closed_reason = CASE WHEN status = 'WAITING' AND occurrence_id IS NOT NULL"
                            + " THEN 'ACCOUNT_CLOSED' ELSE closed_reason END, updated_at = now()"
                            + " WHERE user_id = ?"
                            + " AND (status = 'WAITING' OR contact_phone_e164 IS NOT NULL OR contact_email IS NOT NULL)"),
            new Step(
                    RetentionPolicy.WAITLIST,
                    "sale_reminders",
                    "UPDATE events.sale_reminders SET cancelled_at = now()"
                            + " WHERE user_id = ? AND sent_at IS NULL AND cancelled_at IS NULL"),
            // --- this request's own downloads: their files go below ---------------------------------------------
            new Step(
                    RetentionPolicy.FILES,
                    "downloads",
                    "UPDATE platform.data_subject_requests"
                            + " SET status = CASE WHEN status = 'COMPLETED' THEN 'EXPIRED' ELSE 'REJECTED' END"
                            + " WHERE user_id = ? AND kind = 'ACCESS' AND status IN ('COMPLETED','RECEIVED','IN_PROGRESS')"));

    private static final Step REMOVE_REVIEWS = new Step(
            RetentionPolicy.REVIEWS,
            "reviews_removed",
            "UPDATE discovery.reviews SET status = 'REMOVED', body = NULL, updated_at = now()"
                    + " WHERE author_user_id = ? AND (status <> 'REMOVED' OR body IS NOT NULL)");

    private final DSLContext system;
    private final FileAccess files;
    private final PrivacyProperties properties;

    Erasure(@SystemDb DSLContext system, FileAccess files, PrivacyProperties properties) {
        this.system = system;
        this.files = files;
        this.properties = properties;
    }

    /** The steps for the current settings. */
    List<Step> steps() {
        List<Step> steps = new ArrayList<>(STEPS);
        if (properties.reviewsOnErasure() == PrivacyProperties.ReviewTreatment.REMOVE) {
            steps.add(REMOVE_REVIEWS);
        }
        // ANONYMISE: nothing to change on the review itself. Its author's name was the profile's, erased above; the
        // listings then show it without a name.
        return steps;
    }

    /**
     * Runs every step for the closed account, in the caller's (system-role) transaction.
     *
     * @return rows changed per step (names only: the audit entry carries no personal data)
     */
    Map<String, Integer> run(UUID userId) {
        Map<String, Integer> changed = new LinkedHashMap<>();
        for (Step step : steps()) {
            int binds = (int) step.sql().chars().filter(c -> c == '?').count();
            Object[] values = new Object[binds];
            java.util.Arrays.fill(values, userId);
            int rows = system.execute(step.sql(), values);
            if (rows > 0) changed.put(step.name(), rows);
        }
        int removed = files.deleteOwnedBy(userId);
        if (removed > 0) changed.put("files", removed);
        return changed;
    }
}
