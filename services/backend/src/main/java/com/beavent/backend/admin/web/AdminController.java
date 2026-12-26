package com.beavent.backend.admin.web;

import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.admin.internal.AdminBodies;
import com.beavent.backend.admin.internal.AuditTrail;
import com.beavent.backend.admin.internal.CapabilityDesk;
import com.beavent.backend.admin.internal.Directory;
import com.beavent.backend.admin.internal.EventReview;
import com.beavent.backend.admin.internal.FeePolicyDesk;
import com.beavent.backend.admin.internal.Flags;
import com.beavent.backend.admin.internal.Kyb;
import com.beavent.backend.admin.internal.MarketLifecycle;
import com.beavent.backend.admin.internal.MarketReadiness;
import com.beavent.backend.admin.internal.MarketplaceReview;
import com.beavent.backend.admin.internal.PayoutDesk;
import com.beavent.backend.admin.internal.PayoutReview;
import com.beavent.backend.admin.internal.PrivacyRequestDesk;
import com.beavent.backend.admin.internal.ReceivablesDesk;
import com.beavent.backend.admin.internal.ReconciliationDesk;
import com.beavent.backend.admin.internal.RefundDesk;
import com.beavent.backend.admin.internal.ReviewModeration;
import com.beavent.backend.admin.internal.StaffAccess;
import com.beavent.backend.admin.internal.StaffDesk;
import com.beavent.backend.admin.internal.SupportContacts;
import com.beavent.backend.admin.internal.SupportSettings;
import com.beavent.backend.admin.internal.UserDesk;
import com.beavent.backend.admin.internal.VenueDesk;
import com.beavent.backend.admin.internal.VenueMerge;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import jakarta.validation.Valid;
import java.util.List;
import java.util.TreeSet;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Admin console API (services/backend/src/main/openapi/admin). Staff access is checked by the admin interceptor. */
@RestController
class AdminController {

    private final Directory directory;
    private final UserDesk userDesk;
    private final Kyb kyb;
    private final PayoutReview payouts;
    private final MarketplaceReview marketplaceReview;
    private final ReviewModeration reviewModeration;
    private final EventReview eventReview;
    private final PayoutDesk desk;
    private final RefundDesk refundDesk;
    private final ReceivablesDesk receivablesDesk;
    private final FeePolicyDesk feePolicyDesk;
    private final VenueDesk venueDesk;
    private final VenueMerge venueMerge;
    private final ReconciliationDesk reconciliationDesk;
    private final AuditTrail auditTrail;
    private final Flags flags;
    private final MarketReadiness marketReadiness;
    private final SupportSettings supportSettings;
    private final MarketLifecycle marketLifecycle;
    private final StaffDesk staffDesk;
    private final SupportContacts supportContacts;
    private final CapabilityDesk capabilityDesk;
    private final PrivacyRequestDesk privacyRequests;
    private final DSLContext system;

    AdminController(
            Directory directory,
            UserDesk userDesk,
            Kyb kyb,
            PayoutReview payouts,
            MarketplaceReview marketplaceReview,
            ReviewModeration reviewModeration,
            EventReview eventReview,
            PayoutDesk desk,
            RefundDesk refundDesk,
            ReceivablesDesk receivablesDesk,
            FeePolicyDesk feePolicyDesk,
            VenueDesk venueDesk,
            VenueMerge venueMerge,
            ReconciliationDesk reconciliationDesk,
            AuditTrail auditTrail,
            Flags flags,
            MarketReadiness marketReadiness,
            SupportSettings supportSettings,
            MarketLifecycle marketLifecycle,
            StaffDesk staffDesk,
            SupportContacts supportContacts,
            CapabilityDesk capabilityDesk,
            PrivacyRequestDesk privacyRequests,
            @SystemDb DSLContext system) {
        this.directory = directory;
        this.userDesk = userDesk;
        this.kyb = kyb;
        this.payouts = payouts;
        this.marketplaceReview = marketplaceReview;
        this.reviewModeration = reviewModeration;
        this.eventReview = eventReview;
        this.desk = desk;
        this.refundDesk = refundDesk;
        this.receivablesDesk = receivablesDesk;
        this.feePolicyDesk = feePolicyDesk;
        this.venueDesk = venueDesk;
        this.venueMerge = venueMerge;
        this.reconciliationDesk = reconciliationDesk;
        this.auditTrail = auditTrail;
        this.flags = flags;
        this.marketReadiness = marketReadiness;
        this.supportSettings = supportSettings;
        this.marketLifecycle = marketLifecycle;
        this.staffDesk = staffDesk;
        this.supportContacts = supportContacts;
        this.capabilityDesk = capabilityDesk;
        this.privacyRequests = privacyRequests;
        this.system = system;
    }

    @GetMapping("/v1/admin/me")
    AdminBodies.StaffMe me() {
        StaffAccess staff = StaffAccess.current();
        List<AdminBodies.StaffRole> roles = system.select(USER_STAFF_ROLES.ROLE_CODE, MARKETS.CODE)
                .from(USER_STAFF_ROLES)
                .leftJoin(MARKETS)
                .on(MARKETS.ID.eq(USER_STAFF_ROLES.MARKET_ID))
                .where(USER_STAFF_ROLES.USER_ID.eq(staff.userId()), USER_STAFF_ROLES.REVOKED_AT.isNull())
                .orderBy(USER_STAFF_ROLES.ROLE_CODE)
                .fetch(r -> new AdminBodies.StaffRole(r.value1(), r.value2()));
        return new AdminBodies.StaffMe(
                staff.userId(),
                roles,
                List.copyOf(new TreeSet<>(staff.marketsByPermission().keySet())));
    }

    @GetMapping("/v1/admin/orgs")
    AdminBodies.Page<AdminBodies.OrgSummary> searchOrganizations(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return directory.searchOrganizations(StaffAccess.current(), q, status, cursor, limit(limit));
    }

    @GetMapping("/v1/admin/orgs/{orgId}")
    AdminBodies.Org360 organization(@PathVariable UUID orgId) {
        return directory.organization(StaffAccess.current(), orgId);
    }

    @GetMapping("/v1/admin/users")
    AdminBodies.Page<AdminBodies.UserSummary> searchUsers(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return userDesk.search(StaffAccess.current(), q, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/users/{userId}/sessions/revoke")
    AdminBodies.AccountAction endUserSessions(@PathVariable UUID userId, @Valid @RequestBody AdminBodies.Reason body) {
        return userDesk.endSessions(StaffAccess.current(), userId, body.reason());
    }

    @PostMapping("/v1/admin/users/{userId}/suspension")
    AdminBodies.AccountAction suspendUser(@PathVariable UUID userId, @Valid @RequestBody AdminBodies.Reason body) {
        return userDesk.suspend(StaffAccess.current(), userId, body.reason());
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/v1/admin/users/{userId}/suspension")
    AdminBodies.AccountAction restoreUser(@PathVariable UUID userId, @Valid @RequestBody AdminBodies.Reason body) {
        return userDesk.restore(StaffAccess.current(), userId, body.reason());
    }

    @GetMapping("/v1/admin/privacy-requests")
    AdminBodies.Page<AdminBodies.PrivacyRequestSummary> privacyRequests(
            @RequestParam(required = false) String kind,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return privacyRequests.list(StaffAccess.current(), kind, status, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/privacy-requests/{requestId}/retry")
    org.springframework.http.ResponseEntity<Void> retryPrivacyRequest(
            @PathVariable UUID requestId, @Valid @RequestBody AdminBodies.Reason body) {
        privacyRequests.retry(StaffAccess.current(), requestId, body.reason());
        return org.springframework.http.ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/admin/verification-cases")
    AdminBodies.Page<AdminBodies.CaseSummary> verificationQueue(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return kyb.queue(StaffAccess.current(), status, cursor, limit(limit));
    }

    @GetMapping("/v1/admin/verification-cases/{caseId}")
    AdminBodies.CaseDetail verificationCase(@PathVariable UUID caseId) {
        return kyb.detail(StaffAccess.current(), caseId);
    }

    @PostMapping("/v1/admin/verification-cases/{caseId}/documents/{documentId}/access-url")
    AdminBodies.AccessUrl documentUrl(@PathVariable UUID caseId, @PathVariable UUID documentId) {
        return kyb.documentUrl(StaffAccess.current(), caseId, documentId);
    }

    @PostMapping("/v1/admin/verification-cases/{caseId}/decision")
    AdminBodies.CaseDetail decide(@PathVariable UUID caseId, @Valid @RequestBody AdminBodies.Decision body) {
        return kyb.decide(StaffAccess.current(), caseId, body);
    }

    @GetMapping("/v1/admin/payout-accounts")
    AdminBodies.Page<AdminBodies.PayoutAccountSummary> payoutAccounts(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return payouts.queue(StaffAccess.current(), status, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/payout-accounts/{accountId}/reveal")
    AdminBodies.AccountNumber revealPayoutAccount(
            @PathVariable UUID accountId, @Valid @RequestBody AdminBodies.Reason body) {
        return payouts.reveal(StaffAccess.current(), accountId, body.reason());
    }

    @PostMapping("/v1/admin/payout-accounts/{accountId}/decision")
    AdminBodies.PayoutAccountSummary decidePayoutAccount(
            @PathVariable UUID accountId, @Valid @RequestBody AdminBodies.Decision body) {
        return payouts.decide(StaffAccess.current(), accountId, body);
    }

    @GetMapping("/v1/admin/events")
    AdminBodies.Page<com.beavent.backend.events.Events.Review> eventsForReview(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return eventReview.queue(StaffAccess.current(), status, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/events/{eventId}/decision")
    com.beavent.backend.events.Events.Review decideEvent(
            @PathVariable UUID eventId, @Valid @RequestBody AdminBodies.EventDecision body) {
        return eventReview.decide(
                StaffAccess.current(),
                eventId,
                com.beavent.backend.events.Events.Decision.valueOf(body.decision()),
                body.reason());
    }

    @GetMapping("/v1/admin/reviews")
    AdminBodies.Page<com.beavent.backend.discovery.Reviews.ForStaff> reviews(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String subject,
            @RequestParam(required = false) UUID orgId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return reviewModeration.queue(StaffAccess.current(), status, subject, orgId, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/reviews/{reviewId}/decision")
    com.beavent.backend.discovery.Reviews.ForStaff decideReview(
            @PathVariable UUID reviewId, @Valid @RequestBody AdminBodies.ReviewDecision body) {
        return reviewModeration.decide(
                StaffAccess.current(),
                reviewId,
                com.beavent.backend.discovery.Reviews.Decision.valueOf(body.decision()),
                body.reason());
    }

    @GetMapping("/v1/admin/marketplace-listings")
    AdminBodies.Page<AdminBodies.MarketplaceListing> marketplaceListings(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return marketplaceReview.queue(StaffAccess.current(), status, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/orgs/{orgId}/marketplace-decision")
    AdminBodies.MarketplaceListing decideMarketplace(
            @PathVariable UUID orgId, @Valid @RequestBody AdminBodies.MarketplaceDecision body) {
        return marketplaceReview.decide(StaffAccess.current(), orgId, body);
    }

    @GetMapping("/v1/admin/payouts")
    AdminBodies.Page<AdminBodies.PayoutSummary> payoutQueue(
            @RequestParam(required = false) String queue,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return desk.queue(StaffAccess.current(), queue, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/payouts/{payoutId}/decision")
    AdminBodies.PayoutSummary decidePayout(@PathVariable UUID payoutId, @Valid @RequestBody AdminBodies.Decision body) {
        return desk.decide(StaffAccess.current(), payoutId, body);
    }

    @PostMapping("/v1/admin/payouts/{payoutId}/settlement")
    AdminBodies.PayoutSummary settlePayout(
            @PathVariable UUID payoutId, @Valid @RequestBody AdminBodies.PayoutSettlement body) {
        return desk.settle(StaffAccess.current(), payoutId, body);
    }

    @PostMapping("/v1/admin/payouts/export")
    org.springframework.http.ResponseEntity<String> exportPayouts(
            @RequestBody(required = false) AdminBodies.PayoutExport body) {
        String csv = desk.export(StaffAccess.current(), body == null ? null : body.payoutIds());
        return org.springframework.http.ResponseEntity.ok()
                .contentType(org.springframework.http.MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .header("Content-Disposition", "attachment; filename=\"payouts.csv\"")
                .body(csv);
    }

    @GetMapping("/v1/admin/refunds")
    AdminBodies.Page<AdminBodies.RefundSummary> refundQueue(
            @RequestParam(required = false) String queue,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return refundDesk.queue(StaffAccess.current(), queue, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/refunds/{refundId}/approval")
    AdminBodies.RefundSummary approveRefund(
            @PathVariable UUID refundId, @Valid @RequestBody(required = false) AdminBodies.RefundApproval body) {
        return refundDesk.approve(StaffAccess.current(), refundId, body == null ? null : body.note());
    }

    @PostMapping("/v1/admin/refunds/{refundId}/payment")
    AdminBodies.RefundSummary payRefund(
            @PathVariable UUID refundId, @Valid @RequestBody AdminBodies.RefundPayment body) {
        return refundDesk.pay(StaffAccess.current(), refundId, body);
    }

    @GetMapping("/v1/admin/receivables")
    AdminBodies.Items<AdminBodies.Receivable> receivables() {
        return new AdminBodies.Items<>(receivablesDesk.owing(StaffAccess.current()));
    }

    @GetMapping("/v1/admin/refund-float")
    AdminBodies.Items<AdminBodies.RefundFloat> refundFloat() {
        return new AdminBodies.Items<>(receivablesDesk.refundFloat(StaffAccess.current()));
    }

    @PutMapping("/v1/admin/orgs/{orgId}/recovery-terms")
    AdminBodies.Receivable recoveryTerms(
            @PathVariable UUID orgId,
            @RequestParam(defaultValue = "ETB") String currency,
            @Valid @RequestBody AdminBodies.RecoveryTerms body) {
        return receivablesDesk.terms(StaffAccess.current(), orgId, currency, body);
    }

    @PostMapping("/v1/admin/orgs/{orgId}/recoveries")
    AdminBodies.Receivable recoveryTransfer(
            @PathVariable UUID orgId, @Valid @RequestBody AdminBodies.RecoveryTransfer body) {
        return receivablesDesk.transfer(StaffAccess.current(), orgId, body);
    }

    @PostMapping("/v1/admin/orgs/{orgId}/prefunds")
    AdminBodies.Receivable prefund(@PathVariable UUID orgId, @Valid @RequestBody AdminBodies.RecoveryTransfer body) {
        return receivablesDesk.prefund(StaffAccess.current(), orgId, body);
    }

    @PutMapping("/v1/admin/orgs/{orgId}/capabilities")
    AdminBodies.OrgCapabilities setCapabilities(
            @PathVariable UUID orgId, @Valid @RequestBody AdminBodies.OrgCapabilitiesChange body) {
        return capabilityDesk.set(StaffAccess.current(), orgId, body);
    }

    @GetMapping("/v1/admin/support-settings")
    AdminBodies.SupportSettings supportSettings() {
        return supportSettings.view(StaffAccess.current());
    }

    @GetMapping("/v1/admin/markets/{marketId}/support-contacts")
    AdminBodies.MarketSupportContacts marketSupportContacts(@PathVariable UUID marketId) {
        return supportContacts.view(StaffAccess.current(), marketId);
    }

    @PutMapping("/v1/admin/markets/{marketId}/support-contacts")
    AdminBodies.MarketSupportContacts changeMarketSupportContacts(
            @PathVariable UUID marketId, @Valid @RequestBody AdminBodies.SupportContactsChange body) {
        return supportContacts.change(StaffAccess.current(), marketId, body);
    }

    @GetMapping("/v1/admin/staff")
    AdminBodies.Items<AdminBodies.StaffMember> staff() {
        return new AdminBodies.Items<>(staffDesk.list(StaffAccess.current()));
    }

    @PostMapping("/v1/admin/staff")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    AdminBodies.StaffMember inviteStaff(@Valid @RequestBody AdminBodies.StaffInvite body) {
        return staffDesk.grant(StaffAccess.current(), body);
    }

    @GetMapping("/v1/admin/staff-roles")
    AdminBodies.Items<AdminBodies.StaffRoleInfo> staffRoles() {
        return new AdminBodies.Items<>(staffDesk.roles(StaffAccess.current()));
    }

    @PutMapping("/v1/admin/staff/grants/{grantId}")
    AdminBodies.StaffMember changeStaffGrant(
            @PathVariable UUID grantId, @Valid @RequestBody AdminBodies.StaffGrantChange body) {
        return staffDesk.change(StaffAccess.current(), grantId, body);
    }

    @PostMapping("/v1/admin/staff/grants/{grantId}/revoke")
    AdminBodies.StaffRevocation revokeStaffGrant(
            @PathVariable UUID grantId, @Valid @RequestBody AdminBodies.Reason body) {
        return staffDesk.revoke(StaffAccess.current(), grantId, body.reason());
    }

    @GetMapping("/v1/admin/markets")
    AdminBodies.Items<AdminBodies.MarketSummary> markets() {
        return new AdminBodies.Items<>(marketReadiness.markets(StaffAccess.current()));
    }

    @GetMapping("/v1/admin/markets/{marketId}/readiness")
    AdminBodies.MarketReadiness marketReadiness(@PathVariable UUID marketId) {
        return marketReadiness.readiness(StaffAccess.current(), marketId);
    }

    @PutMapping("/v1/admin/markets/{marketId}/readiness/{gateCode}/confirmation")
    AdminBodies.ReadinessGate confirmGate(
            @PathVariable UUID marketId,
            @PathVariable String gateCode,
            @Valid @RequestBody AdminBodies.GateConfirm body) {
        return marketReadiness.confirm(StaffAccess.current(), marketId, gateCode, body.note());
    }

    @DeleteMapping("/v1/admin/markets/{marketId}/readiness/{gateCode}/confirmation")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void clearGate(@PathVariable UUID marketId, @PathVariable String gateCode, @RequestParam String reason) {
        marketReadiness.clear(StaffAccess.current(), marketId, gateCode, reason);
    }

    @PutMapping("/v1/admin/markets/{marketId}/status")
    AdminBodies.MarketSummary changeMarketStatus(
            @PathVariable UUID marketId, @Valid @RequestBody AdminBodies.MarketStatusChange body) {
        return marketLifecycle.change(StaffAccess.current(), marketId, body);
    }

    @GetMapping("/v1/admin/fee-refund-policies")
    AdminBodies.Items<AdminBodies.FeePolicy> feePolicies() {
        return new AdminBodies.Items<>(feePolicyDesk.list(StaffAccess.current()));
    }

    @PutMapping("/v1/admin/fee-refund-policies/{marketCode}/{cause}")
    AdminBodies.FeePolicy changeFeePolicy(
            @PathVariable String marketCode,
            @PathVariable String cause,
            @Valid @RequestBody AdminBodies.FeePolicyChange body) {
        return feePolicyDesk.change(StaffAccess.current(), marketCode, cause, body);
    }

    @GetMapping("/v1/admin/venues")
    AdminBodies.Page<AdminBodies.Venue> venues(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return venueDesk.list(StaffAccess.current(), q, status, cursor, limit(limit));
    }

    @PostMapping("/v1/admin/venues")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    AdminBodies.Venue createVenue(@Valid @RequestBody AdminBodies.VenueInput body) {
        return venueDesk.create(StaffAccess.current(), body);
    }

    @GetMapping("/v1/admin/venues/{venueId}")
    AdminBodies.Venue venue(@PathVariable UUID venueId) {
        return venueDesk.get(StaffAccess.current(), venueId);
    }

    @PutMapping("/v1/admin/venues/{venueId}")
    AdminBodies.Venue updateVenue(@PathVariable UUID venueId, @Valid @RequestBody AdminBodies.VenueInput body) {
        return venueDesk.update(StaffAccess.current(), venueId, body);
    }

    @PostMapping("/v1/admin/venues/{venueId}/archive")
    AdminBodies.Venue archiveVenue(@PathVariable UUID venueId, @Valid @RequestBody AdminBodies.VenueArchive body) {
        return venueDesk.archive(StaffAccess.current(), venueId, body.reason());
    }

    @PostMapping("/v1/admin/venues/{venueId}/restore")
    AdminBodies.Venue restoreVenue(@PathVariable UUID venueId, @Valid @RequestBody AdminBodies.VenueArchive body) {
        return venueDesk.restore(StaffAccess.current(), venueId, body.reason());
    }

    @GetMapping("/v1/admin/venues/{venueId}/usage")
    AdminBodies.VenueUsage venueUsage(@PathVariable UUID venueId) {
        return venueMerge.usage(StaffAccess.current(), venueId, java.time.Instant.now());
    }

    @PostMapping("/v1/admin/venues/{venueId}/merge")
    AdminBodies.VenueMergeResult mergeVenue(
            @PathVariable UUID venueId, @Valid @RequestBody AdminBodies.VenueMergeRequest body) {
        return venueMerge.merge(
                StaffAccess.current(), venueId, body.intoVenueId(), body.reason(), java.time.Instant.now());
    }

    @GetMapping("/v1/admin/reconciliation/accounts")
    AdminBodies.Items<com.beavent.backend.payments.Reconciliation.AccountRow> reconciliationAccounts() {
        return new AdminBodies.Items<>(reconciliationDesk.accounts(StaffAccess.current()));
    }

    @GetMapping("/v1/admin/reconciliation/statements")
    AdminBodies.Items<com.beavent.backend.payments.Reconciliation.StatementRow> statements() {
        return new AdminBodies.Items<>(reconciliationDesk.statements(StaffAccess.current()));
    }

    @PostMapping("/v1/admin/reconciliation/statements")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    com.beavent.backend.payments.Reconciliation.StatementRow uploadStatement(
            @Valid @RequestBody AdminBodies.StatementUpload body) {
        return reconciliationDesk.upload(StaffAccess.current(), body);
    }

    @GetMapping("/v1/admin/reconciliation/exceptions")
    AdminBodies.Items<com.beavent.backend.payments.Reconciliation.ExceptionRow> reconciliationExceptions() {
        return new AdminBodies.Items<>(reconciliationDesk.exceptions(StaffAccess.current()));
    }

    @PostMapping("/v1/admin/reconciliation/resolutions")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void resolveException(@Valid @RequestBody AdminBodies.ExceptionResolution body) {
        reconciliationDesk.resolve(StaffAccess.current(), body);
    }

    @GetMapping("/v1/admin/payment-provider")
    com.beavent.backend.payments.Reconciliation.Certification paymentProvider() {
        return reconciliationDesk.certification(StaffAccess.current());
    }

    @PostMapping("/v1/admin/payment-provider/go-live")
    com.beavent.backend.payments.Reconciliation.Certification goLive(@Valid @RequestBody AdminBodies.GoLive body) {
        return reconciliationDesk.goLive(StaffAccess.current(), body.evidence());
    }

    @PostMapping("/v1/admin/payment-provider/suspension")
    com.beavent.backend.payments.Reconciliation.Certification suspendProvider(
            @Valid @RequestBody AdminBodies.Suspension body) {
        return reconciliationDesk.suspend(StaffAccess.current(), body.reason());
    }

    @GetMapping("/v1/admin/audit-log")
    AdminBodies.Page<AdminBodies.AuditEntry> auditLog(
            @RequestParam(required = false) UUID orgId,
            @RequestParam(required = false) Boolean platform,
            @RequestParam(required = false) UUID actorUserId,
            @RequestParam(required = false) String action,
            @RequestParam(required = false) String targetId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return auditTrail.search(
                StaffAccess.current(),
                orgId,
                Boolean.TRUE.equals(platform),
                actorUserId,
                action,
                targetId,
                cursor,
                limit(limit));
    }

    @GetMapping("/v1/admin/feature-flags")
    AdminBodies.Items<AdminBodies.Flag> featureFlags() {
        return new AdminBodies.Items<>(flags.list());
    }

    @PutMapping("/v1/admin/feature-flags/{code}")
    AdminBodies.Flag updateFlag(@PathVariable String code, @Valid @RequestBody AdminBodies.FlagUpdate body) {
        return flags.update(StaffAccess.current(), code, body);
    }

    private static int limit(Integer limit) {
        if (limit == null) {
            return 25;
        }
        if (limit < 1 || limit > 100) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "limit must be between 1 and 100.");
        }
        return limit;
    }
}
