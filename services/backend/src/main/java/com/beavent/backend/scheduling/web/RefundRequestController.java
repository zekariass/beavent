package com.beavent.backend.scheduling.web;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RequestContext;
import com.beavent.backend.scheduling.internal.RefundRequests;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** A customer asks for a refund, the business answers (plan 5.2). */
@RestController
class RefundRequestController {

    record AskInput(
            @Min(1) Long amountMinor,

            @NotNull @Pattern(regexp = "SERVICE_PROBLEM|CHANGED_PLANS|OTHER")
            String reason,

            @NotNull @Size(min = 3, max = 500) String message) {}

    record DecisionInput(
            @NotNull @Pattern(regexp = "APPROVE|DECLINE") String decision,
            @Min(1) Long amountMinor,
            @Size(max = 300) String note) {}

    private final RefundRequests requests;

    RefundRequestController(RefundRequests requests) {
        this.requests = requests;
    }

    // --- the customer -------------------------------------------------------------------------------------------

    private UUID orgOf(UUID userId, UUID appointmentId) {
        return RequestContext.forUser(userId)
                .call(() -> requests.orgOf(appointmentId))
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such appointment."));
    }

    @GetMapping("/v1/me/appointments/{appointmentId}/refund-request")
    RefundRequests.Mine mine(@PathVariable UUID appointmentId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOf(userId, appointmentId);
        return RequestContext.forOrganization(userId, orgId).call(() -> requests.mine(userId, appointmentId));
    }

    @PostMapping("/v1/me/appointments/{appointmentId}/refund-request")
    @ResponseStatus(HttpStatus.CREATED)
    RefundRequests.Mine ask(
            @PathVariable UUID appointmentId, @Valid @RequestBody AskInput body, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOf(userId, appointmentId);
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> requests.ask(userId, appointmentId, body.amountMinor(), body.reason(), body.message()));
    }

    @DeleteMapping("/v1/me/appointments/{appointmentId}/refund-request")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void withdraw(@PathVariable UUID appointmentId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOf(userId, appointmentId);
        RequestContext.forOrganization(userId, orgId).run(() -> requests.withdraw(userId, appointmentId));
    }

    // --- the business -------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/refund-requests")
    Map<String, List<RefundRequests.Item>> list(
            @PathVariable UUID orgId, @RequestParam(required = false) @Pattern(regexp = "PENDING|ALL") String status) {
        return Map.of("items", requests.list(OrgAccess.current(), status));
    }

    @GetMapping("/v1/orgs/{orgId}/refund-requests/waiting")
    Map<String, Integer> waiting(@PathVariable UUID orgId) {
        return Map.of("count", requests.waiting(OrgAccess.current()));
    }

    @PostMapping("/v1/orgs/{orgId}/refund-requests/{requestId}/decision")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void decide(@PathVariable UUID orgId, @PathVariable UUID requestId, @Valid @RequestBody DecisionInput body) {
        requests.decide(
                OrgAccess.current(),
                requestId,
                body.decision().equals("APPROVE"),
                body.amountMinor(),
                body.note(),
                Instant.now());
    }
}
