package com.beavent.backend.marketing.web;

import com.beavent.backend.marketing.Marketing;
import com.beavent.backend.marketing.MarketingAutomations;
import com.beavent.backend.marketing.MarketingSegments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** A business's campaigns (text message, email, push), counted links and the agreement of its clients to hear from it. */
@RestController
class OrgMarketingController {

    static final String PERMISSION = "marketing.manage";

    record CampaignInput(
            @NotBlank @Size(max = 80) String name,
            @NotNull Marketing.Audience audience,
            Integer days,
            UUID locationId,
            @NotNull Map<@Size(max = 2) String, @Size(max = Marketing.MAX_TEXT * 2) String> texts,
            List<@Size(max = 20) String> channels,
            Map<@Size(max = 2) String, @Size(max = 200) String> subjects,
            UUID segmentId) {}

    record SegmentInput(
            @NotBlank @Size(max = 80) String name, @NotNull MarketingSegments.Rules rules) {}

    record RulesInput(@NotNull MarketingSegments.Rules rules) {}

    record Segments(List<MarketingSegments.Segment> items) {}

    record TestInput(@Size(max = 20) String channel) {}

    record ScheduleInput(Instant at) {}

    record LinkInput(@NotBlank @Size(max = 80) String name, UUID locationId) {}

    record ConsentInput(
            @NotNull Boolean granted,
            @Size(max = 20) String channel,
            @Size(max = 300) String note) {}

    record Consents(List<Marketing.Consent> items) {}

    record AutomationInput(
            @NotNull Boolean enabled,
            Integer days,
            List<@Size(max = 20) String> channels,
            Map<@Size(max = 2) String, @Size(max = Marketing.MAX_TEXT * 2) String> texts,
            Map<@Size(max = 2) String, @Size(max = 200) String> subjects,
            UUID segmentId) {}

    record Automations(List<MarketingAutomations.Automation> items) {}

    record AutomationMessages(List<MarketingAutomations.Message> items) {}

    record Campaigns(List<Marketing.Campaign> items) {}

    record Previews(List<Marketing.Preview> items) {}

    record Links(List<Marketing.TrackingLink> items) {}

    private final Marketing marketing;
    private final MarketingAutomations automations;
    private final MarketingSegments segments;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    OrgMarketingController(
            Marketing marketing,
            MarketingAutomations automations,
            MarketingSegments segments,
            RateLimiter rateLimiter,
            Limits limits) {
        this.limits = limits;
        this.rateLimiter = rateLimiter;
        this.marketing = marketing;
        this.automations = automations;
        this.segments = segments;
    }

    private static OrgAccess access() {
        return OrgAccess.current().require(PERMISSION);
    }

    private static Marketing.Draft draft(CampaignInput in) {
        return new Marketing.Draft(
                in.name(),
                in.audience(),
                in.days(),
                in.locationId(),
                in.texts(),
                in.channels(),
                in.subjects(),
                in.segmentId());
    }

    // --- audiences and campaigns ------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/marketing/audience")
    Marketing.AudienceCount audience(
            @PathVariable UUID orgId,
            @RequestParam Marketing.Audience audience,
            @RequestParam(required = false) Integer days,
            @RequestParam(required = false) String channel,
            @RequestParam(required = false) UUID segmentId) {
        return marketing.audience(access().orgId(), audience, days, channel, segmentId);
    }

    // --- segments ---------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/marketing/segments")
    Segments segments(@PathVariable UUID orgId) {
        return new Segments(segments.segments(access().orgId()));
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/segments")
    @ResponseStatus(HttpStatus.CREATED)
    MarketingSegments.Segment createSegment(@PathVariable UUID orgId, @Valid @RequestBody SegmentInput body) {
        OrgAccess access = access();
        return segments.create(access.orgId(), access.userId(), body.name(), body.rules());
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/segments/{segmentId}")
    MarketingSegments.Segment segment(@PathVariable UUID orgId, @PathVariable UUID segmentId) {
        return segments.segment(access().orgId(), segmentId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such segment."));
    }

    @PutMapping("/v1/orgs/{orgId}/marketing/segments/{segmentId}")
    MarketingSegments.Segment updateSegment(
            @PathVariable UUID orgId, @PathVariable UUID segmentId, @Valid @RequestBody SegmentInput body) {
        return segments.update(access().orgId(), segmentId, body.name(), body.rules());
    }

    @DeleteMapping("/v1/orgs/{orgId}/marketing/segments/{segmentId}")
    ResponseEntity<Void> deleteSegment(@PathVariable UUID orgId, @PathVariable UUID segmentId) {
        segments.delete(access().orgId(), segmentId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/segments/{segmentId}/preview")
    MarketingSegments.Preview previewSegment(@PathVariable UUID orgId, @PathVariable UUID segmentId) {
        return segments.preview(access().orgId(), segmentId);
    }

    /** The preview of rules that are not saved yet; the builder calls it while the rules are typed, so it is limited. */
    @PostMapping("/v1/orgs/{orgId}/marketing/segments/preview")
    MarketingSegments.Preview previewRules(@PathVariable UUID orgId, @Valid @RequestBody RulesInput body) {
        OrgAccess access = access();
        rateLimiter.hit(
                "marketing:segment-preview:" + access.userId(),
                limits.marketing().segmentPreviewsPerUserPerMinute(),
                Duration.ofMinutes(1));
        return segments.preview(access.orgId(), body.rules());
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/campaigns")
    Campaigns campaigns(@PathVariable UUID orgId) {
        return new Campaigns(marketing.campaigns(access().orgId()));
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/campaigns")
    @ResponseStatus(HttpStatus.CREATED)
    Marketing.Campaign create(@PathVariable UUID orgId, @Valid @RequestBody CampaignInput body) {
        OrgAccess access = access();
        return marketing.create(access.orgId(), access.userId(), draft(body));
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}")
    Marketing.Campaign campaign(@PathVariable UUID orgId, @PathVariable UUID campaignId) {
        return marketing
                .campaign(access().orgId(), campaignId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such campaign."));
    }

    @PutMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}")
    Marketing.Campaign update(
            @PathVariable UUID orgId, @PathVariable UUID campaignId, @Valid @RequestBody CampaignInput body) {
        return marketing.update(access().orgId(), campaignId, draft(body));
    }

    @DeleteMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}")
    ResponseEntity<Void> delete(@PathVariable UUID orgId, @PathVariable UUID campaignId) {
        marketing.delete(access().orgId(), campaignId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}/preview")
    Previews preview(@PathVariable UUID orgId, @PathVariable UUID campaignId) {
        return new Previews(marketing.preview(access().orgId(), campaignId));
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}/test")
    Marketing.Preview test(
            @PathVariable UUID orgId,
            @PathVariable UUID campaignId,
            @Valid @RequestBody(required = false) TestInput body) {
        OrgAccess access = access();
        return marketing.testSend(access.orgId(), campaignId, access.userId(), body == null ? null : body.channel());
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}/schedule")
    Marketing.Campaign schedule(
            @PathVariable UUID orgId,
            @PathVariable UUID campaignId,
            @RequestBody(required = false) ScheduleInput body) {
        OrgAccess access = access();
        return marketing.schedule(
                access.orgId(), campaignId, access.userId(), body == null ? null : body.at(), Instant.now());
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}/cancel")
    Marketing.Campaign cancel(@PathVariable UUID orgId, @PathVariable UUID campaignId) {
        OrgAccess access = access();
        return marketing.cancel(access.orgId(), campaignId, access.userId());
    }

    // --- counted links ----------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/marketing/links")
    Links links(@PathVariable UUID orgId) {
        return new Links(marketing.links(access().orgId()));
    }

    @PostMapping("/v1/orgs/{orgId}/marketing/links")
    @ResponseStatus(HttpStatus.CREATED)
    Marketing.TrackingLink createLink(@PathVariable UUID orgId, @Valid @RequestBody LinkInput body) {
        OrgAccess access = access();
        return marketing.createLink(access.orgId(), access.userId(), body.name(), body.locationId());
    }

    @DeleteMapping("/v1/orgs/{orgId}/marketing/links/{linkId}")
    ResponseEntity<Void> deleteLink(@PathVariable UUID orgId, @PathVariable UUID linkId) {
        marketing.deleteLink(access().orgId(), linkId);
        return ResponseEntity.noContent().build();
    }

    // --- automations ------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/marketing/automations")
    Automations automations(@PathVariable UUID orgId) {
        return new Automations(automations.automations(access().orgId()));
    }

    @PutMapping("/v1/orgs/{orgId}/marketing/automations/{trigger}")
    MarketingAutomations.Automation saveAutomation(
            @PathVariable UUID orgId, @PathVariable String trigger, @Valid @RequestBody AutomationInput body) {
        OrgAccess access = access();
        return automations.save(
                access.orgId(),
                access.userId(),
                trigger,
                new MarketingAutomations.Settings(
                        body.enabled(), body.days(), body.channels(), body.texts(), body.subjects(), body.segmentId()));
    }

    @GetMapping("/v1/orgs/{orgId}/marketing/automations/{trigger}/messages")
    AutomationMessages automationMessages(
            @PathVariable UUID orgId, @PathVariable String trigger, @RequestParam(defaultValue = "50") int limit) {
        return new AutomationMessages(automations.messages(access().orgId(), trigger, limit));
    }

    // --- agreement --------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/customers/{customerId}/marketing-consent")
    Marketing.Consent consent(
            @PathVariable UUID orgId, @PathVariable UUID customerId, @RequestParam(required = false) String channel) {
        return marketing.consent(access().orgId(), customerId, channel);
    }

    @GetMapping("/v1/orgs/{orgId}/customers/{customerId}/marketing-consents")
    Consents consents(@PathVariable UUID orgId, @PathVariable UUID customerId) {
        return new Consents(marketing.consents(access().orgId(), customerId));
    }

    @PutMapping("/v1/orgs/{orgId}/customers/{customerId}/marketing-consent")
    Marketing.Consent recordConsent(
            @PathVariable UUID orgId, @PathVariable UUID customerId, @Valid @RequestBody ConsentInput body) {
        OrgAccess access = access();
        return marketing.recordConsent(
                access.orgId(), customerId, access.userId(), body.channel(), body.granted(), body.note());
    }
}
