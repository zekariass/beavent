package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.EmailGateway;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Sends transactional email through the ZeptoMail API ({@code beavent.email.provider=zeptomail}): one
 * {@code POST <api-url>} (default {@code https://api.zeptomail.com/v1.1/email}) with
 * {@code Authorization: Zoho-enczapikey <token>}, a JSON body of {@code from}, {@code to[].email_address},
 * {@code reply_to}, {@code subject}, {@code htmlbody}, {@code textbody} and {@code client_reference}, and a
 * {@code 201} answer carrying a {@code request_id}. Open and click tracking stay off (links in sign-in and invitation
 * mail must not be rewritten).
 *
 * <p>Answers: {@code 201} sent; {@code 429}, {@code 5xx}, network errors, and the account problems the owner has to fix
 * (token, unverified sender domain, credits, daily limit) are thrown as {@link IllegalStateException} so the caller
 * tries again later; a recipient address the provider refuses and any other {@code 400} are
 * {@link EmailGateway.UndeliverableException}. The token is only ever in the request header: never in a message, log
 * or exception. Campaign mail is refused: ZeptoMail's terms allow transactional mail only.
 */
public class ZeptoMailEmailGateway implements EmailGateway {

    private static final Logger log = LoggerFactory.getLogger(ZeptoMailEmailGateway.class);

    /** Sub-codes under {@code 400} that mean our account or sender is not ready, not that the message is wrong. */
    private static final List<String> ACCOUNT_CODES =
            List.of("TM_4001", "TM_3501", "TM_5001", "TM_3601", "SM_111", "SM_128", "SERR_157", "SERR_156");

    private final HttpClient http =
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final JsonMapper json;
    private final URI url;
    private final String authorization;
    private final String fromAddress;
    private final String fromName;
    private final String replyTo;
    private final Duration timeout;

    public ZeptoMailEmailGateway(JsonMapper json, EmailProperties props) {
        this.json = json;
        this.url = URI.create(props.zeptomail().apiUrl().strip());
        this.authorization = "Zoho-enczapikey " + props.zeptomail().token().strip();
        this.fromAddress = props.fromAddress().strip();
        this.fromName = props.fromName();
        this.replyTo = props.replyTo().strip();
        this.timeout = props.zeptomail().timeout();
    }

    @Override
    public String send(Email email) {
        if (email.kind() == Kind.MARKETING) {
            // The routing never sends one here; this is the last line of defence against a wiring mistake.
            throw new UndeliverableException("ZeptoMail carries transactional email only", false);
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("from", sender(fromAddress, fromName));
        body.put("to", List.of(Map.of("email_address", Map.of("address", email.to()))));
        if (!replyTo.isEmpty()) {
            body.put("reply_to", List.of(sender(replyTo, fromName)));
        }
        body.put("subject", email.subject());
        body.put("textbody", email.text());
        if (email.html() != null) {
            body.put("htmlbody", email.html());
        }
        if (email.reference() != null) {
            body.put("client_reference", email.reference());
        }
        body.put("track_opens", false);
        body.put("track_clicks", false);

        HttpResponse<String> response;
        try {
            response = http.send(
                    HttpRequest.newBuilder(url)
                            .timeout(timeout)
                            .header("Content-Type", "application/json")
                            .header("Accept", "application/json")
                            .header("Authorization", authorization)
                            .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
        } catch (java.io.IOException e) {
            throw new IllegalStateException(
                    "ZeptoMail unreachable: " + e.getClass().getSimpleName(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while sending an email", e);
        }
        int status = response.statusCode();
        if (status / 100 == 2) {
            return requestId(response.body());
        }
        throw failure(status, response.body());
    }

    private static Map<String, String> sender(String address, String name) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("address", address);
        if (name != null && !name.isBlank()) {
            m.put("name", name);
        }
        return m;
    }

    private String requestId(String body) {
        try {
            String id = json.readTree(body).path("request_id").asString("");
            return id.isEmpty() ? null : id;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Decides whether trying again can help; the exception never holds the token or the provider's free text. */
    private RuntimeException failure(int status, String body) {
        List<String> codes = errorCodes(body);
        String shown = codes.isEmpty() ? "" : " " + String.join(",", codes);
        if (status == 429 || status / 100 == 5) {
            return new IllegalStateException("ZeptoMail answered " + status + shown);
        }
        if (status == 400 && codes.contains("SM_113")) {
            return new UndeliverableException("ZeptoMail refused the recipient address" + shown, true);
        }
        if (status == 401 || status == 403 || codes.stream().anyMatch(ACCOUNT_CODES::contains)) {
            // The owner has to fix the token, the sender domain, the credits or the plan; mail then goes out on retry.
            log.error(
                    "ZeptoMail refused the account or sender (HTTP {}{}): check ZEPTOMAIL_TOKEN, the verified domain"
                            + " and EMAIL_FROM_ADDRESS, and the credits",
                    status,
                    shown);
            return new IllegalStateException("ZeptoMail refused the account or sender: HTTP " + status + shown);
        }
        return new UndeliverableException("ZeptoMail refused the message: HTTP " + status + shown, false);
    }

    /**
     * The error codes in an answer, from either shape ZeptoMail uses: {@code data.error_code} (+ {@code details[].code})
     * and {@code error.code} (+ {@code error.details[].code}). A detail on the recipient is reported as
     * {@code SM_113} only when it targets {@code to}.
     */
    List<String> errorCodes(String body) {
        List<String> codes = new ArrayList<>();
        try {
            JsonNode root = json.readTree(body);
            JsonNode error = root.path("error").isObject() ? root.path("error") : root.path("data");
            for (String field : List.of("code", "error_code")) {
                String code = error.path(field).asString("");
                if (!code.isEmpty() && !codes.contains(code)) codes.add(code);
            }
            for (JsonNode detail : error.path("details")) {
                String code = detail.path("code").asString("");
                if (code.isEmpty() || codes.contains(code)) continue;
                if (code.equals("SM_113")) {
                    String target = detail.path("target").asString("")
                            + detail.path("target_value").asString("");
                    if (!target.toLowerCase(java.util.Locale.ROOT).startsWith("to")) continue;
                }
                codes.add(code);
            }
        } catch (RuntimeException e) {
            // Not JSON: the status alone decides.
        }
        return codes;
    }
}
