package com.beavent.backend.identity.web;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.identity.internal.PhoneChange;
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

/** A person changes the phone number that signs them in ({@link PhoneChange}). */
@RestController
class PhoneChangeController {

    private final PhoneChange phoneChange;
    private final Profiles profiles;
    private final TransactionTemplate transactions;

    PhoneChangeController(PhoneChange phoneChange, Profiles profiles, @IdentityDb TransactionTemplate transactions) {
        this.phoneChange = phoneChange;
        this.profiles = profiles;
        this.transactions = transactions;
    }

    /** Needs a step-up token (a fresh code on the number or email the person signs in with now). */
    @PostMapping("/v1/me/phone-change")
    ResponseEntity<OtpChallengeBody> request(
            @Valid @RequestBody PhoneChangeRequestBody body,
            @AuthenticationPrincipal Jwt jwt,
            HttpServletRequest request) {
        Assurance.requireStepUp();
        var challenge = phoneChange.request(
                UUID.fromString(jwt.getSubject()),
                UUID.fromString(jwt.getClaimAsString(Assurance.SESSION_CLAIM)),
                body.phone(),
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

    /** The code sent to the new number, from the session that asked for it. */
    @PostMapping("/v1/me/phone-change/confirm")
    ResponseEntity<PhoneChangeResultBody> confirm(
            @Valid @RequestBody PhoneChangeConfirmBody body,
            @AuthenticationPrincipal Jwt jwt,
            HttpServletRequest request) {
        UUID userId = UUID.fromString(jwt.getSubject());
        PhoneChange.Result result = phoneChange.confirm(
                userId,
                UUID.fromString(jwt.getClaimAsString(Assurance.SESSION_CLAIM)),
                body.challengeId(),
                body.code(),
                request.getRemoteAddr());
        MeBody me = transactions.execute(s -> MeController.toBody(profiles.me(userId)));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new PhoneChangeResultBody(me, result.otherSessionsEnded(), result.heldUntil()));
    }
}
