package com.beavent.backend.comms.web;

import com.beavent.backend.comms.Inbox;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in person's inbox: what they were sent, newest first. */
@RestController
class InboxController {

    record Unread(int unread) {}

    private final Inbox inbox;

    InboxController(Inbox inbox) {
        this.inbox = inbox;
    }

    @GetMapping("/v1/me/inbox")
    Inbox.Page list(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String language,
            @RequestParam(defaultValue = "false") boolean unreadOnly,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "20") int limit) {
        return inbox.list(user(jwt), language, unreadOnly, cursor, limit);
    }

    @GetMapping("/v1/me/inbox/unread")
    Unread unread(@AuthenticationPrincipal Jwt jwt) {
        return new Unread(inbox.unread(user(jwt)));
    }

    @PostMapping("/v1/me/inbox/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void markRead(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        found(inbox.markRead(user(jwt), id));
    }

    @PostMapping("/v1/me/inbox/read-all")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void markAllRead(@AuthenticationPrincipal Jwt jwt) {
        inbox.markAllRead(user(jwt));
    }

    @DeleteMapping("/v1/me/inbox/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void dismiss(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        found(inbox.dismiss(user(jwt), id));
    }

    private static UUID user(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    private static void found(boolean exists) {
        if (!exists) {
            throw new ApiException(ProblemCode.NOT_FOUND, "This message is not in your inbox.");
        }
    }
}
