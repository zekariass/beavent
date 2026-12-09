package com.beavent.backend.identity.web;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.identity.internal.EmailChange;
import com.beavent.backend.identity.internal.Profiles;
import com.beavent.backend.identity.web.AuthDtos.*;
import com.beavent.backend.platform.IdentityDb;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** A person adds or changes the email address that signs them in ({@link EmailChange}). */
@RestController
class EmailChangeController {

    private final EmailChange emailChange;
    private final Profiles profiles;
    private final TransactionTemplate transactions;

    EmailChangeController(EmailChange emailChange, Profiles profiles, @IdentityDb TransactionTemplate transactions) {
        this.emailChange = emailChange;
        this.profiles = profiles;
        this.transactions = transactions;
    }

    /** Needs a step-up token (a fresh code on the phone or verified email the person signs in with now). */
    @PostMapping("/v1/me/email-change")
    ResponseEntity<OtpChallengeBody> request(
            @Valid @RequestBody EmailChangeRequestBody body,
            @AuthenticationPrincipal Jwt jwt,
            HttpServletRequest request) {
        Assurance.requireStepUp();
        var challenge = emailChange.request(
                UUID.fromString(jwt.getSubject()),
                UUID.fromString(jwt.getClaimAsString(Assurance.SESSION_CLAIM)),
                body.email(),
                body.language(),
                request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .cacheControl(CacheControl.noStore())
                .body(new OtpChallengeBody(
                        challenge.id(),
                        challenge.expiresAt(),
                        challenge.resendAfter(),
                        challenge.channel(),
                        challenge.codeLength()));
    }

    /** The code sent to the new address, from the session that asked for it. */
    @PostMapping("/v1/me/email-change/confirm")
    ResponseEntity<EmailChangeResultBody> confirm(
            @Valid @RequestBody EmailChangeConfirmBody body,
            @AuthenticationPrincipal Jwt jwt,
            HttpServletRequest request) {
        UUID userId = UUID.fromString(jwt.getSubject());
        EmailChange.Result result = emailChange.confirm(
                userId,
                UUID.fromString(jwt.getClaimAsString(Assurance.SESSION_CLAIM)),
                body.challengeId(),
                body.code(),
                request.getRemoteAddr());
        MeBody me = transactions.execute(s -> MeController.toBody(profiles.me(userId)));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new EmailChangeResultBody(me, result.otherSessionsEnded(), result.heldUntil()));
    }
}
