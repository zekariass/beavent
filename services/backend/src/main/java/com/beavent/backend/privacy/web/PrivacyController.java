package com.beavent.backend.privacy.web;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.privacy.internal.PrivacyService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * "Your data" in the account area: download, deletion, pause (services/backend/src/main/openapi/identity). Always the
 * signed-in person's own: there is no id of a person in any path. Asking for a download, opening it and asking for the
 * deletion need a step-up token (a fresh code).
 */
@RestController
class PrivacyController {

    /** The language of the notices and of the download's readable summary. */
    record LanguageBody(@Pattern(regexp = "^(am|en)$") String language) {}

    private final PrivacyService privacy;

    PrivacyController(PrivacyService privacy) {
        this.privacy = privacy;
    }

    @GetMapping("/v1/me/privacy")
    ResponseEntity<PrivacyService.Overview> overview(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(privacy.overview(userId(jwt)));
    }

    @PostMapping("/v1/me/data-exports")
    ResponseEntity<PrivacyService.ExportView> requestExport(
            @Valid @RequestBody(required = false) LanguageBody body, @AuthenticationPrincipal Jwt jwt) {
        Assurance.requireStepUp();
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .cacheControl(CacheControl.noStore())
                .body(privacy.requestExport(userId(jwt), body == null ? null : body.language()));
    }

    @PostMapping("/v1/me/data-exports/{exportId}/link")
    ResponseEntity<PrivacyService.DownloadLink> downloadLink(
            @PathVariable UUID exportId, @AuthenticationPrincipal Jwt jwt) {
        Assurance.requireStepUp();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(privacy.downloadLink(userId(jwt), exportId));
    }

    @PostMapping("/v1/me/deletion")
    ResponseEntity<PrivacyService.DeletionView> requestDeletion(
            @Valid @RequestBody(required = false) LanguageBody body, @AuthenticationPrincipal Jwt jwt) {
        Assurance.requireStepUp();
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .cacheControl(CacheControl.noStore())
                .body(privacy.requestDeletion(userId(jwt), body == null ? null : body.language()));
    }

    @PostMapping("/v1/me/deletion/cancel")
    ResponseEntity<PrivacyService.Overview> cancelDeletion(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(privacy.cancelDeletion(userId(jwt)));
    }

    @PutMapping("/v1/me/pause")
    ResponseEntity<PrivacyService.Overview> pause(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(privacy.pause(userId(jwt), true));
    }

    @DeleteMapping("/v1/me/pause")
    ResponseEntity<PrivacyService.Overview> unpause(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(privacy.pause(userId(jwt), false));
    }

    private static UUID userId(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
