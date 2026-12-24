package com.beavent.backend.events.internal;

import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.events.TicketTransfers;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Transfers of a ticket (plan 6.5; contract: docs/09-ticket-credential-contract.md §6 and §10).
 *
 * <p>The offer is a row of {@code events.ticket_transfers}; the ticket is locked while an offer is made or answered, so
 * two answers at once cannot both win. Accepting replaces the QR text in the same transaction that changes the holder:
 * the old hash is gone from {@code events.tickets} the moment the offer is accepted (the door's online check and its
 * manifest both read that row; the database trigger of V7_03 gives the ticket a new manifest number because its hash
 * changed), the sealed copy is the new one, and the announcement {@code ticket.transferred} carries no secret and no hash.
 */
@Component
class TicketTransferService implements TicketTransfers {

    private static final Logger log = LoggerFactory.getLogger(TicketTransferService.class);
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private static final String TRANSFER_COLUMNS = """
            SELECT x.id, x.ticket_id, x.org_id, x.status, x.from_user_id, x.to_user_id, x.to_phone_e164,
                   x.to_email::text AS to_email, x.from_name, x.to_name, x.expires_at, x.created_at, x.completed_at,
                   x.code_hash, t.order_id, t.ticket_type_id, tt.name_i18n::text AS type_name,
                   e.id AS event_id, org.slug::text AS org_slug, e.slug::text AS event_slug,
                   occ.id AS occ_id, occ.starts_at, occ.timezone, occ.slot_label,
                   (SELECT x2.title FROM events.event_translations x2 WHERE x2.event_id = e.id
                     ORDER BY (x2.language_code = e.source_language) DESC LIMIT 1) AS title
              FROM events.ticket_transfers x
              JOIN events.tickets t ON t.id = x.ticket_id
              JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
              JOIN events.occurrences occ ON occ.id = t.occurrence_id
              JOIN events.events e ON e.id = t.event_id
              JOIN tenant.organizations org ON org.id = t.org_id
            """;

    /** A ticket with what the rules look at, locked for the rest of the transaction. */
    private static final String LOCKED_TICKET = """
            SELECT t.id, t.org_id, t.order_id, t.event_id, t.occurrence_id, t.ticket_type_id, t.serial, t.status,
                   t.holder_user_id, t.credential_version, occ.starts_at, e.transfers_enabled, tt.is_transferable,
                   EXISTS (SELECT 1 FROM events.admissions a WHERE a.ticket_id = t.id) AS used,
                   (SELECT count(*) FROM events.ticket_transfers x WHERE x.ticket_id = t.id AND x.status = 'ACCEPTED')
                     AS accepted_moves
              FROM events.tickets t
              JOIN events.occurrences occ ON occ.id = t.occurrence_id
              JOIN events.events e ON e.id = t.event_id
              JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
             WHERE t.id = ?
               FOR UPDATE OF t
            """;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final SecretBox secrets;
    private final Outbox outbox;
    private final Audit audit;
    private final RateLimiter limiter;
    private final TicketCredentials tickets;
    private final Checkout checkout;
    private final TransferPolicy policy;
    private final JsonMapper json;

    private final Limits limits;

    TicketTransferService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            SecretBox secrets,
            Outbox outbox,
            Audit audit,
            RateLimiter limiter,
            TicketCredentials tickets,
            Checkout checkout,
            TransferPolicy policy,
            JsonMapper json,
            Limits limits) {
        this.limits = limits;
        this.system = system;
        this.transactions = transactions;
        this.secrets = secrets;
        this.outbox = outbox;
        this.audit = audit;
        this.limiter = limiter;
        this.tickets = tickets;
        this.checkout = checkout;
        this.policy = policy;
        this.json = json;
    }

    // --- small things -----------------------------------------------------------------------------------------

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket transfer.");
    }

    private static ApiException refused(String detail) {
        return new ApiException(ProblemCode.CONSTRAINT_VIOLATION, detail);
    }

    private static ApiException conflict(String detail) {
        return new ApiException(ProblemCode.CONFLICT, detail);
    }

    private static String hash(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String newCode() {
        byte[] bytes = new byte[18];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String stamp(Instant at) {
        return at.atOffset(ZoneOffset.UTC).toString();
    }

    /** "Selam Bekele" gives "Selam". */
    private static String givenName(String full) {
        if (full == null || full.isBlank()) return null;
        String first = full.strip().split("\\s+")[0];
        return first.length() > 60 ? first.substring(0, 60) : first;
    }

    private static String language(String requested) {
        return "am".equals(requested) ? "am" : "en".equals(requested) ? "en" : null;
    }

    /** What the offer's code gives a person: the equal of knowing the link. */
    private static boolean codeMatches(String code, String codeHash) {
        return code != null
                && !code.isBlank()
                && codeHash != null
                && MessageDigest.isEqual(
                        hash(code.strip()).getBytes(StandardCharsets.UTF_8), codeHash.getBytes(StandardCharsets.UTF_8));
    }

    private record Account(UUID id, String phone, String email, String name, String givenName) {}

    /** The person, with the phone and email only if verified: an unverified number proves nothing. */
    private Account account(UUID userId) {
        Record r = system.resultQuery("""
                        SELECT u.id, CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone_e164 END AS phone,
                               CASE WHEN u.email_verified_at IS NOT NULL THEN u.email::text END AS email,
                               coalesce(nullif(p.display_name, ''),
                                        nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''))
                                 AS name,
                               coalesce(nullif(p.first_name, ''), nullif(split_part(coalesce(p.display_name, ''), ' ', 1), ''))
                                 AS given
                          FROM iam.users u LEFT JOIN iam.user_profiles p ON p.user_id = u.id
                         WHERE u.id = ?
                        """, userId).fetchOne();
        if (r == null) throw notFound();
        return new Account(
                userId,
                r.get("phone", String.class),
                r.get("email", String.class),
                r.get("name", String.class),
                givenName(r.get("given", String.class)));
    }

    private Transfer toTransfer(Record x, String role, Instant now) {
        String status = x.get("status", String.class);
        OffsetDateTime expires = x.get("expires_at", OffsetDateTime.class);
        // Past its time and not yet marked by the sweep: it is over for everyone.
        if (status.equals("PENDING") && !expires.toInstant().isAfter(now)) status = "EXPIRED";
        OffsetDateTime completed = x.get("completed_at", OffsetDateTime.class);
        OffsetDateTime starts = x.get("starts_at", OffsetDateTime.class);
        return new Transfer(
                x.get("id", UUID.class),
                x.get("ticket_id", UUID.class),
                status,
                role,
                Destinations.mask(x.get("to_phone_e164", String.class), x.get("to_email", String.class)),
                x.get("from_name", String.class),
                x.get("to_name", String.class),
                expires.toInstant(),
                x.get("created_at", OffsetDateTime.class).toInstant(),
                completed == null ? null : completed.toInstant(),
                new TicketCredentials.Type(
                        x.get("ticket_type_id", UUID.class), json.readValue(x.get("type_name", String.class), TEXTS)),
                new Checkout.EventRef(
                        x.get("event_id", UUID.class),
                        x.get("org_slug", String.class),
                        x.get("event_slug", String.class),
                        x.get("title", String.class),
                        x.get("occ_id", UUID.class),
                        starts.toInstant(),
                        x.get("timezone", String.class),
                        x.get("slot_label", String.class)));
    }

    private Record transferRow(UUID id, boolean lock) {
        return system.resultQuery(TRANSFER_COLUMNS + " WHERE x.id = ?" + (lock ? " FOR UPDATE OF x" : ""), id)
                .fetchOne();
    }

    private Transfer view(UUID id, String role, Instant now) {
        return toTransfer(transferRow(id, false), role, now);
    }

    // --- offering ---------------------------------------------------------------------------------------------

    /** Who is offering: a signed-in holder, or the guest of an order (no account). */
    private record Sender(UUID userId, UUID guestOrderId) {
        String key() {
            return userId != null ? "user:" + userId : "order:" + guestOrderId;
        }
    }

    @Override
    public Sent offer(UUID userId, UUID ticketId, Recipient to, String language) {
        return offer(new Sender(userId, null), ticketId, to, language, Instant.now());
    }

    @Override
    public Sent offerAsGuest(UUID orderId, String accessKey, UUID ticketId, Recipient to, String language) {
        if (checkout.organizationOfGuestOrder(orderId, accessKey).isEmpty()) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return offer(new Sender(null, orderId), ticketId, to, language, Instant.now());
    }

    private Sent offer(Sender sender, UUID ticketId, Recipient to, String language, Instant now) {
        String phone = to == null ? null : Destinations.phone(to.phone());
        String email = to == null ? null : Destinations.email(to.email());
        boolean oneOnly = to != null
                && ((to.phone() != null && !to.phone().isBlank())
                        ^ (to.email() != null && !to.email().isBlank()));
        if (!oneOnly || (phone == null && email == null)) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED,
                    "Give one phone number (with the country code, like +251911234567) or one email address.");
        }
        limiter.hit(
                "ticket-transfer:offer:" + sender.key(),
                limits.transfers().offersPerSenderPerHour(),
                Duration.ofHours(1));
        limiter.hit(
                "ticket-transfer:to:" + (phone != null ? phone : email),
                limits.transfers().offersToOneAddressPerDay(),
                Duration.ofDays(1));
        String lang = language(language);
        String destination = phone != null ? phone : email;
        Made made = transactions.execute(s -> {
            Record t = system.resultQuery(LOCKED_TICKET, ticketId).fetchOne();
            boolean mine = t != null
                    && (sender.userId() != null
                            ? sender.userId().equals(t.get("holder_user_id", UUID.class))
                            : sender.guestOrderId().equals(t.get("order_id", UUID.class))
                                    && t.get("holder_user_id", UUID.class) == null);
            if (!mine) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket.");

            // An offer already waiting: the same person means the same offer; someone else means cancel it first.
            Record waiting = system.resultQuery(
                            "SELECT id, to_phone_e164, to_email::text AS to_email, expires_at FROM"
                                    + " events.ticket_transfers WHERE ticket_id = ? AND status = 'PENDING' FOR UPDATE",
                            ticketId)
                    .fetchOne();
            if (waiting != null) {
                if (!waiting.get("expires_at", OffsetDateTime.class).toInstant().isAfter(now)) {
                    close(waiting.get("id", UUID.class), "EXPIRED", now);
                } else if (destination.equalsIgnoreCase(
                        phone != null
                                ? String.valueOf(waiting.get("to_phone_e164", String.class))
                                : String.valueOf(waiting.get("to_email", String.class)))) {
                    return new Made(waiting.get("id", UUID.class), false);
                } else {
                    throw conflict("This ticket is already offered to someone else. Cancel that transfer first.");
                }
            }
            String why = policy.blocked(
                    t.get("status", String.class),
                    t.get("used", Boolean.class),
                    t.get("starts_at", OffsetDateTime.class).toInstant(),
                    t.get("transfers_enabled", Boolean.class),
                    t.get("is_transferable", Boolean.class),
                    t.get("accepted_moves", Integer.class),
                    now);
            if (why != null) throw refused(TransferPolicy.sentence(why));

            // Who is sending, and who is the recipient (an account when the number or address is a verified one).
            String fromName;
            if (sender.userId() != null) {
                Account me = account(sender.userId());
                fromName = me.givenName();
                if (phone != null && phone.equals(me.phone()) || email != null && email.equalsIgnoreCase(me.email())) {
                    throw refused("You cannot send a ticket to yourself.");
                }
            } else {
                Record g = system.resultQuery(
                                "SELECT phone_e164, buyer_name FROM events.guest_orders WHERE order_id = ?",
                                sender.guestOrderId())
                        .fetchOne();
                fromName = givenName(g.get("buyer_name", String.class));
                if (phone != null && phone.equals(g.get("phone_e164", String.class))) {
                    throw refused("You cannot send a ticket to yourself.");
                }
            }
            UUID toUser = system.resultQuery(
                            "SELECT id FROM iam.users WHERE status = 'ACTIVE' AND ((?::text IS NOT NULL AND phone_e164 = ?::text"
                                    + " AND phone_verified_at IS NOT NULL) OR (?::text IS NOT NULL AND email = ?::citext"
                                    + " AND email_verified_at IS NOT NULL)) LIMIT 1",
                            phone,
                            phone,
                            email,
                            email)
                    .fetchOne(0, UUID.class);
            if (toUser != null && toUser.equals(sender.userId())) {
                throw refused("You cannot send a ticket to yourself.");
            }

            UUID id = Ids.newId();
            String code = newCode();
            Instant ends =
                    policy.expiry(now, t.get("starts_at", OffsetDateTime.class).toInstant());
            system.execute(
                    "INSERT INTO events.ticket_transfers (id, org_id, ticket_id, from_user_id, to_phone_e164, to_email,"
                            + " to_user_id, initiated_by, status, expires_at, code_hash, from_name, language)"
                            + " VALUES (?, ?, ?, ?, ?, ?::citext, ?, 'HOLDER', 'PENDING', ?::timestamptz, ?, ?, ?)",
                    id,
                    t.get("org_id", UUID.class),
                    ticketId,
                    sender.userId(),
                    phone,
                    email,
                    toUser,
                    stamp(ends),
                    hash(code),
                    fromName,
                    lang);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("transferId", id);
            payload.put("ticketId", ticketId);
            payload.put("orderId", t.get("order_id", UUID.class));
            payload.put("eventId", t.get("event_id", UUID.class));
            payload.put("occurrenceId", t.get("occurrence_id", UUID.class));
            payload.put("expiresAt", ends.toString());
            // The recipient's link carries the code; on its way to the message it is sealed, never in the clear.
            payload.put("codeSealed", secrets.seal(code));
            outbox.publish(new DomainEvent(
                    "events.ticket", ticketId, "ticket.transfer_offered", 1, t.get("org_id", UUID.class), payload));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    sender.userId(),
                    t.get("org_id", UUID.class),
                    "ticket.transfer_offered",
                    "events.ticket",
                    ticketId.toString(),
                    null,
                    Map.of("transferId", id.toString(), "to", Destinations.mask(phone, email)),
                    sender.userId() == null ? "guest order key" : null));
            return new Made(id, true);
        });
        return new Sent(view(made.id(), "SENDER", now), made.created());
    }

    /** An offer, and whether this request made it (the same person asked again finds the one made before). */
    private record Made(UUID id, boolean created) {}

    /** Ends an offer (inside the caller's transaction). */
    private void close(UUID id, String status, Instant now) {
        system.execute(
                "UPDATE events.ticket_transfers SET status = ?, completed_at = ?::timestamptz, updated_at = now()"
                        + " WHERE id = ? AND status = 'PENDING'",
                status,
                stamp(now),
                id);
    }

    // --- the sender takes it back -----------------------------------------------------------------------------

    @Override
    public Transfer cancel(UUID userId, UUID transferId) {
        return cancel(new Sender(userId, null), transferId);
    }

    @Override
    public Transfer cancelAsGuest(UUID orderId, String accessKey, UUID transferId) {
        if (checkout.organizationOfGuestOrder(orderId, accessKey).isEmpty()) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return cancel(new Sender(null, orderId), transferId);
    }

    private Transfer cancel(Sender sender, UUID transferId) {
        limiter.hit(
                "ticket-transfer:cancel:" + sender.key(),
                limits.transfers().cancelsPerSenderPerHour(),
                Duration.ofHours(1));
        Instant now = Instant.now();
        transactions.executeWithoutResult(s -> {
            Record x = transferRow(transferId, true);
            boolean mine = x != null
                    && (sender.userId() != null
                            ? sender.userId().equals(x.get("from_user_id", UUID.class))
                            : x.get("from_user_id", UUID.class) == null
                                    && sender.guestOrderId().equals(x.get("order_id", UUID.class)));
            if (!mine) throw notFound();
            switch (x.get("status", String.class)) {
                case "PENDING" -> {
                    close(transferId, "CANCELLED", now);
                    audit.record(new Audit.Entry(
                            Audit.Actor.USER,
                            sender.userId(),
                            x.get("org_id", UUID.class),
                            "ticket.transfer_cancelled",
                            "events.ticket",
                            x.get("ticket_id", UUID.class).toString(),
                            null,
                            Map.of("transferId", transferId.toString()),
                            sender.userId() == null ? "guest order key" : null));
                }
                case "ACCEPTED" ->
                    throw conflict("This ticket was already accepted, so it can no longer be cancelled.");
                default -> {} // cancelled, declined or expired already: nothing to do
            }
        });
        return view(transferId, "SENDER", now);
    }

    // --- the recipient ----------------------------------------------------------------------------------------

    @Override
    public List<Transfer> incoming(UUID userId) {
        Instant now = Instant.now();
        Account me = account(userId);
        return system.resultQuery(
                        TRANSFER_COLUMNS
                                + " WHERE x.status = 'PENDING' AND x.expires_at > ?::timestamptz"
                                + " AND x.from_user_id IS DISTINCT FROM ?"
                                + " AND (x.to_user_id = ? OR (?::text IS NOT NULL AND x.to_phone_e164 = ?)"
                                + " OR (?::text IS NOT NULL AND x.to_email = ?::citext)) ORDER BY x.created_at DESC",
                        stamp(now),
                        userId,
                        userId,
                        me.phone(),
                        me.phone(),
                        me.email(),
                        me.email())
                .fetch(x -> toTransfer(x, "RECIPIENT", now));
    }

    /** May this person answer or look at the offer as its recipient: it names them, or they hold the link. */
    private static boolean isRecipient(Record x, Account me, String code) {
        boolean named = me.id().equals(x.get("to_user_id", UUID.class))
                || (me.phone() != null && me.phone().equals(x.get("to_phone_e164", String.class)))
                || (me.email() != null && me.email().equalsIgnoreCase(x.get("to_email", String.class)));
        return named || codeMatches(code, x.get("code_hash", String.class));
    }

    @Override
    public Transfer view(UUID userId, UUID transferId, String code) {
        limiter.hit(
                "ticket-transfer:view:" + userId,
                limits.transfers().viewsPerUserPer10Minutes(),
                Duration.ofMinutes(10));
        Instant now = Instant.now();
        Record x = transferRow(transferId, false);
        if (x == null) throw notFound();
        if (userId.equals(x.get("from_user_id", UUID.class))) return toTransfer(x, "SENDER", now);
        if (!isRecipient(x, account(userId), code)) throw notFound();
        return toTransfer(x, "RECIPIENT", now);
    }

    /** What a transaction that may have to say "no" after it saved something (an offer found run out) hands back. */
    private record Outcome(ApiException refusal, UUID ticketId) {}

    @Override
    public TicketCredentials.Ticket accept(UUID userId, UUID transferId, String code) {
        limiter.hit(
                "ticket-transfer:answer:" + userId,
                limits.transfers().answersPerUserPer10Minutes(),
                Duration.ofMinutes(10));
        Instant now = Instant.now();
        Outcome done = transactions.execute(s -> acceptNow(userId, transferId, code, now));
        if (done.refusal() != null) throw done.refusal();
        return tickets.mineOne(userId, done.ticketId());
    }

    private Outcome acceptNow(UUID userId, UUID transferId, String code, Instant now) {
        Record x = transferRow(transferId, true);
        if (x == null) throw notFound();
        Account me = account(userId);
        if (!isRecipient(x, me, code)) throw notFound();
        UUID ticketId = x.get("ticket_id", UUID.class);
        String status = x.get("status", String.class);
        if (status.equals("ACCEPTED")) {
            // Accepting twice as the same person is the same acceptance; anyone else is too late.
            return userId.equals(x.get("to_user_id", UUID.class))
                    ? new Outcome(null, ticketId)
                    : new Outcome(conflict("Someone else already accepted this ticket."), null);
        }
        if (!status.equals("PENDING")) {
            return new Outcome(conflict("This transfer is over (" + status.toLowerCase() + ")."), null);
        }
        if (!x.get("expires_at", OffsetDateTime.class).toInstant().isAfter(now)) {
            close(transferId, "EXPIRED", now);
            return new Outcome(conflict("This transfer has run out. Ask the sender to send the ticket again."), null);
        }
        if (userId.equals(x.get("from_user_id", UUID.class))) {
            return new Outcome(refused("This is your own ticket."), null);
        }

        Record t = system.resultQuery(LOCKED_TICKET, ticketId).fetchOne();
        // The sender must still hold it (a guest's order claimed since, or the ticket given on).
        if (!Objects.equals(t.get("holder_user_id", UUID.class), x.get("from_user_id", UUID.class))) {
            close(transferId, "CANCELLED", now);
            return new Outcome(conflict("The sender no longer holds this ticket."), null);
        }
        String why = policy.blocked(
                t.get("status", String.class),
                t.get("used", Boolean.class),
                t.get("starts_at", OffsetDateTime.class).toInstant(),
                t.get("transfers_enabled", Boolean.class),
                t.get("is_transferable", Boolean.class),
                t.get("accepted_moves", Integer.class),
                now);
        if (why != null) return new Outcome(conflict(TransferPolicy.sentence(why)), null);

        // The new credential. The old hash leaves events.tickets in this very statement; the sealed copy is replaced;
        // the
        // manifest trigger numbers the change; nothing here leaves the transaction in the clear.
        String qr = TicketIssuance.newQrText();
        short version = (short) (t.get("credential_version", Short.class) + 1);
        system.execute(
                "UPDATE events.tickets SET credential_hash = ?, credential_secret_ref = ?, credential_version = ?,"
                        + " holder_user_id = ?, holder_name = ?, holder_email = ?::citext, holder_phone_e164 = ?,"
                        + " updated_at = now() WHERE id = ?",
                TicketIssuance.hashOf(qr),
                secrets.seal(qr),
                version,
                userId,
                me.name(),
                me.email(),
                me.phone(),
                ticketId);
        system.execute(
                "UPDATE events.ticket_transfers SET status = 'ACCEPTED', to_user_id = ?, to_name = ?,"
                        + " credential_version = ?, completed_at = ?::timestamptz, updated_at = now() WHERE id = ?",
                userId,
                me.givenName(),
                version,
                stamp(now),
                transferId);
        UUID orgId = t.get("org_id", UUID.class);
        UUID from = x.get("from_user_id", UUID.class);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("ticketId", ticketId);
        payload.put("orderId", t.get("order_id", UUID.class));
        payload.put("eventId", t.get("event_id", UUID.class));
        payload.put("occurrenceId", t.get("occurrence_id", UUID.class));
        payload.put("ticketTypeId", t.get("ticket_type_id", UUID.class));
        payload.put("serial", t.get("serial", String.class));
        payload.put("transferId", transferId);
        if (from != null) payload.put("fromUserId", from);
        payload.put("toUserId", userId);
        payload.put("credentialVersion", (int) version);
        outbox.publish(new DomainEvent("events.ticket", ticketId, "ticket.transferred", 1, orgId, payload));
        Map<String, Object> before = new LinkedHashMap<>();
        before.put("holder", from == null ? "guest order" : from.toString());
        before.put("credentialVersion", (int) version - 1);
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "ticket.transferred",
                "events.ticket",
                ticketId.toString(),
                before,
                Map.of(
                        "holder",
                        userId.toString(),
                        "credentialVersion",
                        (int) version,
                        "transferId",
                        transferId.toString()),
                null));
        return new Outcome(null, ticketId);
    }

    @Override
    public Transfer decline(UUID userId, UUID transferId, String code) {
        limiter.hit(
                "ticket-transfer:answer:" + userId,
                limits.transfers().answersPerUserPer10Minutes(),
                Duration.ofMinutes(10));
        Instant now = Instant.now();
        ApiException refusal = transactions.execute(s -> {
            Record x = transferRow(transferId, true);
            if (x == null) throw notFound();
            if (!isRecipient(x, account(userId), code)) throw notFound();
            switch (x.get("status", String.class)) {
                case "PENDING" -> {
                    if (!x.get("expires_at", OffsetDateTime.class).toInstant().isAfter(now)) {
                        close(transferId, "EXPIRED", now);
                    } else {
                        close(transferId, "DECLINED", now);
                        audit.record(new Audit.Entry(
                                Audit.Actor.USER,
                                userId,
                                x.get("org_id", UUID.class),
                                "ticket.transfer_declined",
                                "events.ticket",
                                x.get("ticket_id", UUID.class).toString(),
                                null,
                                Map.of("transferId", transferId.toString()),
                                null));
                    }
                }
                case "ACCEPTED" -> {
                    return conflict("This ticket was already accepted.");
                }
                default -> {} // declined, cancelled or expired already
            }
            return null;
        });
        if (refusal != null) throw refusal;
        return view(transferId, "RECIPIENT", now);
    }

    // --- running out ------------------------------------------------------------------------------------------

    @Scheduled(fixedDelayString = "${beavent.events.transfer-sweep-interval-ms:60000}")
    void run() {
        try {
            sweep(Instant.now());
        } catch (RuntimeException e) {
            log.warn("The ticket transfer sweep failed; it runs again shortly", e);
        }
    }

    /** Marks the offers that ran out, and cancels those whose ticket was taken back; answers how many changed. */
    int sweep(Instant now) {
        Integer n = transactions.execute(s -> {
            int expired = system.execute(
                    "UPDATE events.ticket_transfers SET status = 'EXPIRED', completed_at = ?::timestamptz,"
                            + " updated_at = now() WHERE status = 'PENDING' AND expires_at <= ?::timestamptz",
                    stamp(now),
                    stamp(now));
            int gone = system.execute(
                    "UPDATE events.ticket_transfers x SET status = 'CANCELLED', completed_at = ?::timestamptz,"
                            + " updated_at = now() WHERE x.status = 'PENDING' AND EXISTS (SELECT 1 FROM events.tickets t"
                            + " WHERE t.id = x.ticket_id AND t.status <> 'VALID')",
                    stamp(now));
            return expired + gone;
        });
        return n == null ? 0 : n;
    }
}
