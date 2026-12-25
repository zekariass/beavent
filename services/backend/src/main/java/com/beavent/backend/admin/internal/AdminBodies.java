package com.beavent.backend.admin.internal;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Bodies of the admin API (services/backend/src/main/openapi/admin/schemas.yaml). */
public final class AdminBodies {

    private AdminBodies() {}

    public record PageInfo(
            @JsonInclude(JsonInclude.Include.ALWAYS) String nextCursor) {}

    public record Page<T>(List<T> items, PageInfo page) {}

    public record Items<T>(List<T> items) {}

    public record StaffRole(String roleCode, String marketCode) {}

    public record StaffMe(UUID userId, List<StaffRole> roles, List<String> permissions) {}

    // --- staff and roles -----------------------------------------------------------------------------------------

    /** One staff role held by a person; {@code marketId} absent = all markets. */
    public record StaffGrant(
            UUID id, String roleCode, UUID marketId, String marketCode, Instant grantedAt, Instant expiresAt) {}

    /**
     * A person with at least one staff role. {@code signInWith}: where their sign-in codes can go ({@code PHONE},
     * {@code EMAIL}: the verified ones). {@code lastActiveAt}: the latest admin-console sign-in or refresh.
     */
    public record StaffMember(
            UUID userId,
            String displayName,
            String phone,
            String email,
            String status,
            List<String> signInWith,
            Instant lastActiveAt,
            List<StaffGrant> roles) {}

    public record StaffRoleInfo(String code, String name, String description, List<String> permissions) {}

    /** Exactly one of {@code phone}, {@code email} or {@code userId}; {@code marketCode} absent = all markets. */
    public record StaffInvite(
            @Pattern(regexp = "^\\+[1-9][0-9]{6,14}$") String phone,

            @jakarta.validation.constraints.Email @Size(max = 254)
            String email,

            UUID userId,
            @NotBlank @Pattern(regexp = "^[A-Z_]{2,40}$") String roleCode,
            @Pattern(regexp = "^[A-Z]{2,3}$") String marketCode,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record StaffGrantChange(
            @NotBlank @Pattern(regexp = "^[A-Z_]{2,40}$") String roleCode,
            @Pattern(regexp = "^[A-Z]{2,3}$") String marketCode,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record StaffRevocation(UUID userId, UUID grantId, int sessionsEnded) {}

    // --- support contacts -------------------------------------------------------------------------------------

    /** The platform's support hours (configuration) that apply when a market sets none. */
    public record SupportDefaults(String hours, String days, String timezone) {}

    public record MarketSupportContacts(
            UUID marketId,
            String marketCode,
            String phone,
            String email,
            String hours,
            String days,
            String escalation,
            Map<String, String> outOfHoursMessage,
            SupportDefaults defaults,
            String marketTimezone) {}

    /** Blank or absent fields are removed; hours and days then fall back to the platform's. */
    public record SupportContactsChange(
            @Pattern(regexp = "^$|^\\+[1-9][0-9]{6,14}$") String phone,

            @jakarta.validation.constraints.Email @Size(max = 254)
            String email,

            @Pattern(regexp = "^$|^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-4]):[0-5][0-9]$")
            String hours,

            @Pattern(regexp = "^$|^(MON|TUE|WED|THU|FRI|SAT|SUN)([-,](MON|TUE|WED|THU|FRI|SAT|SUN))*$")
            String days,

            @Size(max = 300) String escalation,
            Map<String, String> outOfHoursMessage,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** Public support information for a market (no internal fields). */
    public record PublicSupport(
            String marketCode,
            String phone,
            String email,
            String hours,
            String days,
            String eventDayHours,
            String timezone,
            Map<String, String> outOfHoursMessage) {}

    public record OrgSummary(
            UUID id,
            String slug,
            String displayName,
            String kind,
            String status,
            String verificationStatus,
            String marketCode,
            Instant createdAt) {}

    public record Person(UUID userId, String displayName, String phone) {}

    public record LegalEntitySummary(
            UUID id,
            String countryCode,
            String registeredName,
            String tin,
            String taxRegime,
            String verificationStatus) {}

    public record CaseSummary(
            UUID id,
            String subject,
            String status,
            UUID orgId,
            String orgName,
            String marketCode,
            UUID legalEntityId,
            Instant createdAt,
            Instant decidedAt,
            String decisionReason,
            int documentCount) {}

    public record CaseDocument(UUID id, String docType, UUID fileId, String status, LocalDate expiresOn) {}

    public record CaseDetail(
            CaseSummary verificationCase, LegalEntitySummary legalEntity, List<CaseDocument> documents) {}

    public record AuditEntry(
            UUID id,
            Instant occurredAt,
            String actorKind,
            UUID actorUserId,
            UUID orgId,
            String action,
            String targetType,
            String targetId,
            Map<String, Object> before,
            Map<String, Object> after,
            String reason,
            String requestId) {}

    public record Org360(
            OrgSummary organization,
            List<String> capabilities,
            Person owner,
            int memberCount,
            int locationCount,
            List<LegalEntitySummary> legalEntities,
            List<CaseSummary> verificationCases,
            List<AuditEntry> recentAudit) {}

    public record UserSummary(
            UUID id,
            String phone,
            String email,
            String displayName,
            String status,
            String countryCode,
            Instant createdAt,
            Instant lastLoginAt,
            boolean isStaff,
            int membershipCount,
            int activeSessions,
            List<UserOrg> organizations,
            Instant phoneChangedAt) {}

    /** An organization the person belongs to, so support sees what a suspension would reach. */
    public record UserOrg(UUID orgId, String displayName, boolean isOwner) {}

    /** What an account action did; the person's status afterwards and how many sessions it ended. */
    public record AccountAction(UUID userId, String status, int sessionsEnded) {}

    public record Decision(
            @NotNull @Pattern(regexp = "APPROVE|REJECT|REQUEST_INFO")
            String decision,

            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** A business and where it stands on the marketplace (plan 8.1): what staff review, list or take off. */
    public record MarketplaceListing(
            UUID orgId,
            String slug,
            String organization,
            String marketCode,
            String organizationStatus,
            String status,
            String note,
            Instant changedAt,
            int locations,
            int services) {}

    public record MarketplaceDecision(
            @NotNull @Pattern(regexp = "LIST|REJECT|DELIST") String decision,

            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record EventDecision(
            @NotNull @Pattern(regexp = "APPROVE|REJECT") String decision,

            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record ReviewDecision(
            @NotNull @Pattern(regexp = "HIDE|RESTORE|DISMISS")
            String decision,

            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** A payout account waiting for (or past) review; the number is masked, see {@code reveal}. */
    public record PayoutAccountSummary(
            UUID id,
            UUID orgId,
            String organization,
            String marketCode,
            String organizationStatus,
            String legalEntityName,
            String legalEntityStatus,
            String kind,
            String institutionName,
            String accountName,
            String accountNumberMasked,
            String status,
            Instant createdAt,
            Instant payoutsAllowedAfter,
            String decisionNote) {}

    public record AccountNumber(String accountNumber) {}

    /** A seller payout in the finance queue; the account is masked (the bank batch carries the full number). */
    public record PayoutSummary(
            UUID id,
            UUID orgId,
            String organization,
            String marketCode,
            long amountMinor,
            String currency,
            String status,
            List<String> approvalReasons,
            String institutionName,
            String accountName,
            String accountNumberMasked,
            Instant createdAt,
            Instant exportedAt,
            Instant paidAt,
            String reference,
            String note) {}

    public record PayoutSettlement(
            @NotNull @Pattern(regexp = "PAID|FAILED|RETURNED")
            String outcome,

            @Size(max = 120) String reference,
            @Size(max = 500) String reason) {}

    public record PayoutExport(List<UUID> payoutIds) {}

    /** A refund in the finance queue, with who to pay and how. */
    public record RefundSummary(
            UUID id,
            UUID orgId,
            String organization,
            String marketCode,
            long amountMinor,
            String currency,
            String status,
            String method,
            String reason,
            String requestedBy,
            String customerName,
            String customerPhone,
            String paidWith,
            String bookingReference,
            Instant createdAt,
            Instant paidAt,
            String reference,
            String note) {}

    /** What a seller owes the platform and how it is paid back (plan 5.3). */
    public record Receivable(
            UUID orgId,
            String organization,
            String currency,
            long refundsOwedMinor,
            long feesOwedMinor,
            long recoveredMinor,
            String mode,
            int capBps,
            long exposureCapMinor,
            boolean exposureCapSet) {}

    /** How a seller pays back, and the limit on what the platform funds for them ({@code null}: the platform's own). */
    public record RecoveryTerms(
            @NotBlank String mode,
            @NotNull @Min(0) @Max(10000) Integer capBps,
            @Min(0) Long exposureCapMinor,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record OrgCapabilitiesChange(
            @NotNull @Size(min = 1, max = 30) List<@NotNull @Pattern(regexp = "[A-Z_]{3,40}") String> capabilities,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    public record OrgCapabilities(UUID orgId, List<String> capabilities) {}

    /** A transfer the seller made to the platform against what they owe, recorded by finance. */
    public record RecoveryTransfer(
            @NotBlank @Pattern(regexp = "[A-Z]{3}") String currency,
            @Min(1) long amountMinor,
            @NotBlank @Size(max = 120) String reference) {}

    /** A shared public venue organizers can pick for their events (plan 6.1). */
    public record Venue(
            UUID id,
            String marketCode,
            Map<String, String> name,
            Map<String, String> landmark,
            String addressLine,
            String city,
            UUID areaId,
            String areaName,
            Double latitude,
            Double longitude,
            Integer capacity,
            Map<String, String> accessibility,
            String timezone,
            String status,
            int liveEvents,
            Instant updatedAt,
            UUID mergedIntoId) {}

    public record VenueInput(
            String marketCode,
            @NotNull Map<String, String> name,
            Map<String, String> landmark,
            @Size(max = 200) String addressLine,
            @Size(max = 80) String city,
            UUID areaId,
            @Min(-90) @Max(90) Double latitude,
            @Min(-180) @Max(180) Double longitude,
            @Min(1) @Max(1000000) Integer capacity,
            Map<String, String> accessibility,
            Boolean confirmLiveEvents) {}

    public record VenueArchive(
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** Merge a duplicate venue into the one that is kept (step-up, audited). */
    public record VenueMergeRequest(
            @NotNull UUID intoVenueId,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** What a merge moved: dates and events now held at the kept venue, tickets that keep the duplicate's address. */
    public record VenueMergeMoved(int events, int dates, int seatMaps, int locations, int ticketsKeepingAddress) {}

    /**
     * The merged venue ({@code MERGED}) and the venue that was kept. {@code replayed}: the duplicate had already been
     * merged into this venue, so nothing changed ({@code moved} is all zero).
     */
    public record VenueMergeResult(Venue merged, Venue kept, VenueMergeMoved moved, boolean replayed) {}

    /** One date held at a venue, for the side-by-side comparison before a merge. */
    public record VenueDate(
            UUID eventId, String title, String eventStatus, Instant startsAt, Instant endsAt, String timezone) {}

    /** What is held at a venue: events and dates (all and to come), tickets issued, and the next few dates. */
    public record VenueUsage(int events, int dates, int upcomingDates, int ticketsIssued, List<VenueDate> upcoming) {}

    /** What a market gives back of the platform's fee for one kind of refund (plan 5.4). */
    public record FeePolicy(String marketCode, String cause, int returnedBps, Instant updatedAt) {}

    public record FeePolicyChange(
            @NotNull @Min(0) @Max(10000) Integer returnedBps,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** The platform's refund float at a provider account. */
    public record RefundFloat(
            String provider,
            String currency,
            long holdsMinor,
            long promisedMinor,
            long availableMinor,
            long minimumMinor,
            boolean low,
            Instant lowSince) {}

    public record RefundPayment(
            @NotBlank @Size(max = 120) String reference,
            @Size(max = 500) String note) {}

    public record RefundApproval(@Size(max = 500) String note) {}

    public record Reason(@NotBlank @Size(min = 5, max = 500) String reason) {}

    /** A privacy request (download or deletion) for the staff list: masked contact details only. */
    public record PrivacyRequestSummary(
            UUID id,
            UUID userId,
            String phone,
            String email,
            String accountStatus,
            String countryCode,
            String kind,
            String status,
            Instant requestedAt,
            Instant dueAt,
            Instant scheduledFor,
            Instant completedAt,
            int attempts,
            String lastError,
            List<String> blockers) {}

    public record AccessUrl(String url, Instant expiresAt) {}

    public record FlagOverride(String marketCode, UUID orgId, UUID userId, boolean enabled) {}

    public record Flag(
            String code, String description, boolean defaultEnabled, List<FlagOverride> overrides, Instant updatedAt) {}

    public record FlagUpdate(
            @NotNull Boolean defaultEnabled,
            @NotBlank @Size(min = 5, max = 500) String reason) {}

    /** A statement the finance team uploads (plan 3.9): the provider's lines for some days, as CSV. */
    public record StatementUpload(
            @jakarta.validation.constraints.NotNull UUID providerAccountId,
            @jakarta.validation.constraints.NotNull java.time.LocalDate from,
            @jakarta.validation.constraints.NotNull java.time.LocalDate to,
            Long openingBalanceMinor,
            Long closingBalanceMinor,
            @NotBlank @Size(max = 2_000_000) String csv) {}

    /** Why an exception is fine: the statement line, or the payment the statement lacks, or the balance (neither). */
    public record ExceptionResolution(
            @jakarta.validation.constraints.NotNull UUID statementId,
            UUID lineId,
            UUID attemptId,
            @NotBlank @Size(max = 500) String note) {}

    public record GoLive(
            @NotBlank @Size(min = 10, max = 1000) String evidence) {}

    public record Suspension(@NotBlank @Size(max = 500) String reason) {}

    /** A market in the staff member's scope (plan 9.5). */
    public record MarketSummary(
            UUID id, String code, String name, String status, String defaultCurrency, Instant launchedAt) {}

    /** Who confirmed a manual gate, when, and what they checked. */
    public record GateConfirmation(UUID checkedBy, Instant checkedAt, String note) {}

    /** One activation gate of a market (doc 06 section 4) and what the software found. */
    public record ReadinessGate(
            String code,
            String kind,
            String status,
            String detail,
            String evidence,
            String owner,
            String reference,
            boolean confirmable,
            GateConfirmation confirmation) {}

    public record ReadinessCount(int met, int notMet, int manual, int unknown) {}

    public record MarketReadiness(
            UUID marketId,
            String marketCode,
            String marketStatus,
            String overall,
            Instant evaluatedAt,
            ReadinessCount counts,
            List<ReadinessGate> gates) {}

    /** Support hours are local times ({@code HH:mm-HH:mm}) in {@code timezone}; response targets are ISO-8601 durations. */
    public record SupportHours(String normal, String eventDay, String normalDays) {}

    public record SupportFirstResponse(String sev1, String sev2, String sev2EventDay, String sev3) {}

    public record SupportPilotPace(int businessesPerWeek, int organizersPerWeek, int pilotMinWeeks) {}

    /** The effective values of {@code beavent.support.*} (read only). */
    public record SupportSettings(
            String contact,
            String timezone,
            SupportHours hours,
            SupportFirstResponse firstResponse,
            String weeklyReviewDay,
            SupportPilotPace pilotPace) {}

    public record GateConfirm(
            @NotBlank @Size(min = 3, max = 500) String note) {}

    public record MarketStatusChange(
            @NotBlank @Size(max = 20) String status,
            @NotBlank @Size(min = 5, max = 500) String reason) {}
}
