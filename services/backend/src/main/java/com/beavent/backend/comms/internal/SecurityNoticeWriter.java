package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.SecurityNotices;
import com.beavent.backend.platform.persistence.CurrentTransactionDsl;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.jooq.JSONB;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Queues a security notice in the transaction of the change it reports (whichever database role that uses). The
 * {@link Dispatcher} delivers it: SMS to the verified phone, email to the verified address, push to the phones the
 * person has set up, and the in-app inbox keeps it.
 */
@Component
class SecurityNoticeWriter implements SecurityNotices {

    private static final Map<Kind, String> CODES = Map.of(
            Kind.SESSIONS_ENDED, SecurityTexts.SESSIONS_ENDED,
            Kind.ACCOUNT_SUSPENDED, SecurityTexts.ACCOUNT_SUSPENDED,
            Kind.ACCOUNT_RESTORED, SecurityTexts.ACCOUNT_RESTORED,
            Kind.PHONE_CHANGED, SecurityTexts.PHONE_CHANGED);

    private final CurrentTransactionDsl transactionDsl;
    private final JsonMapper json;
    private final String supportContact;

    SecurityNoticeWriter(
            CurrentTransactionDsl transactionDsl,
            JsonMapper json,
            @Value("${beavent.support.contact:}") String supportContact) {
        this.transactionDsl = transactionDsl;
        this.json = json;
        this.supportContact = supportContact == null ? "" : supportContact.strip();
    }

    @Override
    public void toPerson(UUID userId, Kind kind, Map<String, Object> data) {
        insert(userId, null, null, null, kind, data);
    }

    @Override
    public void toAddress(String phoneE164, String email, String language, Kind kind, Map<String, Object> data) {
        if (phoneE164 == null && email == null) {
            return;
        }
        insert(null, phoneE164, email, "am".equals(language) ? "am" : "en", kind, data);
    }

    private void insert(UUID userId, String phone, String email, String language, Kind kind, Map<String, Object> data) {
        Map<String, Object> body = new LinkedHashMap<>(data == null ? Map.of() : data);
        body.put("supportContact", supportContact);
        if (language != null) {
            body.put("language", language);
        }
        transactionDsl
                .require("SecurityNotices (" + kind + ")")
                .insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, userId)
                .set(NOTIFICATIONS.RECIPIENT_PHONE_E164, phone)
                .set(NOTIFICATIONS.RECIPIENT_EMAIL, email)
                // An address with no account behind it has no inbox.
                .set(NOTIFICATIONS.SHOW_IN_APP, userId != null)
                .set(NOTIFICATIONS.CATEGORY, "SECURITY")
                .set(NOTIFICATIONS.TEMPLATE_CODE, CODES.get(kind))
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(body)))
                .set(NOTIFICATIONS.SEND_AFTER, OffsetDateTime.now(ZoneOffset.UTC))
                .execute();
    }
}
