package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Tells a member of a business's team that someone changed their role ({@code member.role_changed}): by push in the
 * business app when they have it, else by text, and by email, in their own language. One notification per change (the
 * event's id is the dedupe key), so a redelivered event adds nothing.
 */
@Component
class TeamNotifier {

    static final String QUEUE = "beavent.comms.team";
    private static final String CONSUMER = "comms.team";
    private static final String ROLE_CHANGED = "member.role_changed";

    @Configuration(proxyBeanMethods = false)
    static class Queues {

        @Bean
        Queue commsTeamQueue() {
            return QueueBuilder.durable(QUEUE)
                    .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                    .build();
        }

        @Bean
        Binding commsTeamRoleChanged(Queue commsTeamQueue) {
            return BindingBuilder.bind(commsTeamQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with(ROLE_CHANGED);
        }
    }

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;

    TeamNotifier(@SystemDb DSLContext system, ProcessedMessages processedMessages, JsonMapper json) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.json = json;
    }

    @RabbitListener(queues = QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        UUID orgId = UUID.fromString(message.getMessageProperties().<String>getHeader("org_id"));
        JsonNode body = json.readTree(message.getBody());
        processedMessages.runOnce(CONSUMER, messageId, () -> handle(type, messageId, orgId, body, Instant.now()));
    }

    void handle(String type, UUID messageId, UUID orgId, JsonNode body, Instant now) {
        if (!ROLE_CHANGED.equals(type)) {
            return;
        }
        UUID user = UUID.fromString(body.get("userId").asString());
        String business = system.select(ORGANIZATIONS.DISPLAY_NAME)
                .from(ORGANIZATIONS)
                .where(ORGANIZATIONS.ID.eq(orgId))
                .fetchOne(ORGANIZATIONS.DISPLAY_NAME);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("orgId", orgId.toString());
        data.put("business", business == null ? "" : business);
        data.put("roleId", body.get("roleId").asString());
        data.put("roleCode", body.hasNonNull("roleCode") ? body.get("roleCode").asString() : null);
        data.put("roleName", body.hasNonNull("roleName") ? body.get("roleName").asString() : null);
        data.put(
                "systemRole",
                body.hasNonNull("systemRole") && body.get("systemRole").asBoolean());
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, orgId)
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, user)
                .set(NOTIFICATIONS.CATEGORY, "OPERATIONAL")
                .set(NOTIFICATIONS.TEMPLATE_CODE, TeamTexts.ROLE_CHANGED)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, TeamTexts.ROLE_CHANGED + ":" + messageId)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
    }
}
