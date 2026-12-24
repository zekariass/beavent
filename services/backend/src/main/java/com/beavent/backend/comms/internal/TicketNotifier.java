package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Tells people about tickets (plan 6.5): the buyer gets their tickets when an order of tickets is confirmed (the
 * serials and a link to open them), and a person offered a ticket gets the link to accept it.
 *
 * <p>Both are transactional messages: they reach the person by the channels they have (text message, email, push), and
 * a redelivered announcement adds nothing because each message has a dedupe key (one tickets message for each order, one
 * offer message for each offer). The tickets message of a signed-in buyer links to the wallet. A guest has no account to
 * sign in to, so theirs carries a key to the order: made here, kept only as a hash, and put in the part of the link after
 * {@code #}, which a browser never sends to any server, so it is in no log; the web page trades it for an httpOnly cookie.
 * Anything secret inside a message is sealed until the moment it is sent.
 */
@Component
class TicketNotifier {

    static final String ISSUED = "EVENT_TICKETS_ISSUED";
    static final String TRANSFER_OFFER = "EVENT_TICKET_TRANSFER_OFFER";
    private static final String CONSUMER = "comms.tickets";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final SecretBox secrets;
    private final JsonMapper json;
    private final String webUrl;

    TicketNotifier(
            @SystemDb DSLContext system,
            ProcessedMessages processedMessages,
            SecretBox secrets,
            JsonMapper json,
            @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.secrets = secrets;
        this.json = json;
        this.webUrl = webUrl.replaceAll("/+$", "");
    }

    @RabbitListener(queues = CommsConfiguration.TICKETS_QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        JsonNode body = json.readTree(message.getBody());
        processedMessages.runOnce(CONSUMER, messageId, () -> {
            switch (type) {
                case "ticket.issued" ->
                    delivered(UUID.fromString(body.get("orderId").asString()), Instant.now());
                case "ticket.transfer_offered" ->
                    offered(
                            UUID.fromString(body.get("transferId").asString()),
                            body.get("codeSealed").asString(),
                            Instant.now());
                default -> {}
            }
        });
    }

    private Map<String, Object> about(Record occurrence) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("business", occurrence.get("display_name", String.class));
        data.put("titles", json.readValue(occurrence.get("titles", String.class), TEXTS));
        data.put("sourceLanguage", occurrence.get("source_language", String.class));
        data.put(
                "startsAt",
                occurrence.get("starts_at", OffsetDateTime.class).toInstant().toString());
        data.put("timezone", occurrence.get("timezone", String.class));
        data.put("web", webUrl);
        return data;
    }

    private static final String ABOUT = """
            SELECT org.display_name, e.source_language, occ.starts_at, occ.timezone,
                   (SELECT json_object_agg(t.language_code, t.title)::text
                      FROM events.event_translations t WHERE t.event_id = e.id) AS titles
              FROM events.occurrences occ JOIN events.events e ON e.id = occ.event_id
              JOIN tenant.organizations org ON org.id = e.org_id
             WHERE occ.id = ?
            """;

    // --- the buyer's tickets ----------------------------------------------------------------------------------

    /** Runs in a system transaction; one message for each order however many announcements arrive. */
    void delivered(UUID orderId, Instant now) {
        List<Record> tickets = system.resultQuery(
                        "SELECT t.id, t.serial, t.org_id, t.occurrence_id FROM events.tickets t WHERE t.order_id = ?"
                                + " AND t.status = 'VALID' ORDER BY t.unit_index, t.admission_index, t.order_line_id",
                        orderId)
                .fetch();
        if (tickets.isEmpty()) return;
        UUID orgId = tickets.get(0).get("org_id", UUID.class);
        Record order = system.resultQuery(
                        "SELECT o.number, o.buyer_user_id, o.customer_id, g.order_id IS NOT NULL AS guest"
                                + " FROM commerce.orders o LEFT JOIN events.guest_orders g ON g.order_id = o.id"
                                + " AND g.claimed_at IS NULL WHERE o.id = ?",
                        orderId)
                .fetchOne();
        UUID user = order.get("buyer_user_id", UUID.class);
        UUID customer = order.get("customer_id", UUID.class);
        boolean guest = user == null && order.get("guest", Boolean.class);
        if (user == null && !(guest && customer != null)) return; // nobody to tell (a sale at the door, say)

        Map<String, Object> data =
                about(system.resultQuery(ABOUT, tickets.get(0).get("occurrence_id", UUID.class))
                        .fetchOne());
        data.put("orderNumber", order.get("number", String.class));
        data.put("orderId", orderId.toString());
        // One ticket opens its pass in the app; several open the list. (An id is not a credential: the QR text stays
        // out.)
        if (tickets.size() == 1)
            data.put("ticketId", tickets.get(0).get("id", UUID.class).toString());
        data.put(
                "serials",
                tickets.stream().map(t -> t.get("serial", String.class)).toList());
        String token = null;
        if (guest) {
            token = newToken();
            data.put("linkSealed", secrets.seal(webUrl + "/{lang}/tickets/open#o=" + orderId + "&k=" + token));
        } else {
            data.put("link", webUrl + "/{lang}/account/tickets");
        }
        int inserted = system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, orgId)
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, user)
                .set(NOTIFICATIONS.RECIPIENT_CUSTOMER_ID, user == null ? customer : null)
                .set(NOTIFICATIONS.CATEGORY, "TRANSACTIONAL")
                .set(NOTIFICATIONS.TEMPLATE_CODE, ISSUED)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, ISSUED + ":" + orderId)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
        // The key to the order exists only if the message that carries it does.
        if (inserted == 1 && token != null) {
            system.execute(
                    "UPDATE events.guest_orders SET link_hash = ? WHERE order_id = ? AND claimed_at IS NULL",
                    sha256(token),
                    orderId);
        }
    }

    // --- an offer of a ticket ---------------------------------------------------------------------------------

    /** Runs in a system transaction. */
    void offered(UUID transferId, String codeSealed, Instant now) {
        Record t = system.resultQuery("""
                        SELECT x.org_id, x.status, x.from_name, x.to_user_id, x.to_phone_e164, x.to_email::text AS to_email,
                               x.language, x.expires_at, tk.occurrence_id
                          FROM events.ticket_transfers x JOIN events.tickets tk ON tk.id = x.ticket_id
                         WHERE x.id = ?
                        """, transferId).fetchOne();
        if (t == null || !"PENDING".equals(t.get("status", String.class))) return; // answered before the message left
        Map<String, Object> data = about(
                system.resultQuery(ABOUT, t.get("occurrence_id", UUID.class)).fetchOne());
        data.put("transferId", transferId.toString());
        data.put("fromName", t.get("from_name", String.class));
        data.put(
                "expiresAt",
                t.get("expires_at", OffsetDateTime.class).toInstant().toString());
        String link = webUrl + "/{lang}/tickets/transfer/" + transferId + "#c=" + secrets.open(codeSealed);
        data.put("linkSealed", secrets.seal(link));
        UUID toUser = t.get("to_user_id", UUID.class);
        if (t.get("language", String.class) != null) data.put("language", t.get("language", String.class));
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, t.get("org_id", UUID.class))
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, toUser)
                // An address with no account behind it: the message goes to that address and to nobody's inbox.
                .set(NOTIFICATIONS.RECIPIENT_PHONE_E164, toUser == null ? t.get("to_phone_e164", String.class) : null)
                .set(NOTIFICATIONS.RECIPIENT_EMAIL, toUser == null ? t.get("to_email", String.class) : null)
                .set(NOTIFICATIONS.SHOW_IN_APP, toUser != null)
                .set(NOTIFICATIONS.CATEGORY, "TRANSACTIONAL")
                .set(NOTIFICATIONS.TEMPLATE_CODE, TRANSFER_OFFER)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, TRANSFER_OFFER + ":" + transferId)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
    }

    private static String newToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
