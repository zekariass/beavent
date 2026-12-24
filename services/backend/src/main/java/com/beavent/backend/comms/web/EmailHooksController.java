package com.beavent.backend.comms.web;

import com.beavent.backend.comms.EmailEvents;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST /v1/hooks/zeptomail}: bounce and spam-complaint notices from the email provider. No sign-in; the
 * request is trusted only when its signature checks (see {@link EmailEvents}). An unsigned or wrongly signed request
 * learns nothing: 401 with no detail; a webhook that is not set up looks like no webhook at all (404).
 */
@RestController
class EmailHooksController {

    private final EmailEvents events;

    EmailHooksController(EmailEvents events) {
        this.events = events;
    }

    @PostMapping("/v1/hooks/zeptomail")
    ResponseEntity<Map<String, Object>> receive(
            @RequestBody(required = false) byte[] body,
            @RequestHeader(name = "producer-signature", required = false) String signature) {
        return switch (events.receive(body == null ? new byte[0] : body, signature)) {
            case RECORDED, IGNORED -> ResponseEntity.ok(Map.of("received", true));
            case REJECTED -> ResponseEntity.status(401).body(Map.of("received", false));
            case MALFORMED -> ResponseEntity.badRequest().body(Map.of("received", false));
            case DISABLED -> ResponseEntity.notFound().build();
        };
    }
}
