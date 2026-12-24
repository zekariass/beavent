package com.beavent.backend.tenancy.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.tenant.Tables.INVITATIONS;
import static com.beavent.db.tenant.Tables.LOCATIONS;
import static com.beavent.db.tenant.Tables.MEMBERS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;
import static com.beavent.db.tenant.Tables.ROLES;
import static com.beavent.db.tenant.Tables.ROLE_PERMISSIONS;

import com.beavent.backend.comms.DirectTexts;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.EmailGateway;
import com.beavent.backend.platform.EmailLayout;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.RequestContext;
import com.beavent.backend.platform.SmsGateway;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.tenancy.OrgAccess;
import com.beavent.db.tenant.tables.records.InvitationsRecord;
import com.beavent.db.tenant.tables.records.MembersRecord;
import com.beavent.db.tenant.tables.records.RolesRecord;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Invitations by phone (SMS) or email. The link carries a random token stored only as a hash; it can be accepted (or
 * declined) only by the person who verified the invited phone number or email, so a forwarded link is useless. The
 * message is in the invited person's language and opens the web platform's invitation page in that language
 * ({@code /{lang}/invitations/accept?token=…}).
 */
@Component
public class Invitations {

    private final DSLContext dsl;
    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Roles roles;
    private final Members members;
    private final People people;
    private final SmsGateway sms;
    private final EmailGateway email;
    private final RateLimiter rateLimiter;
    private final Outbox outbox;
    private final Audit audit;
    private final TenancyProperties properties;
    private final DirectTexts texts;
    private final String webUrl;

    /** A role with only these permissions works the door: the Beavent Business app, nothing in the web console. */
    static final Set<String> DOOR_PERMISSIONS = Set.of("events.checkin", "pos.sell", "pos.cash_drawer");

    Invitations(
            DSLContext dsl,
            @SystemDb DSLContext system,
            TransactionTemplate transactions,
            Roles roles,
            Members members,
            People people,
            SmsGateway sms,
            EmailGateway email,
            RateLimiter rateLimiter,
            Outbox outbox,
            Audit audit,
            TenancyProperties properties,
            DirectTexts texts,
            @Value("${beavent.web.public-url}") String webUrl) {
        this.dsl = dsl;
        this.system = system;
        this.transactions = transactions;
        this.roles = roles;
        this.members = members;
        this.people = people;
        this.sms = sms;
        this.email = email;
        this.rateLimiter = rateLimiter;
        this.outbox = outbox;
        this.audit = audit;
        this.properties = properties;
        this.texts = texts;
        this.webUrl = webUrl;
    }

    public Bodies.Invitation create(OrgAccess access, Bodies.InvitationCreate input) {
        if (input.phone() == null && input.email() == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give a phone number or an email address.");
        }
        String address = input.email() == null ? null : input.email().strip().toLowerCase(Locale.ROOT);
        return transactions.execute(status -> {
            RolesRecord role = roles.visibleRole(input.roleId());
            if (role.getIsSystem() && "OWNER".equals(role.getCode())) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "Invite people with another role; ownership is transferred separately.");
            }
            roles.guardGrant(access, Set.copyOf(roles.permissionsOf(role.getId())));
            Set<UUID> locationIds = new LinkedHashSet<>(input.locationIds() == null ? List.of() : input.locationIds());
            if (!locationIds.isEmpty()
                    && dsl.fetchCount(LOCATIONS, LOCATIONS.ID.in(locationIds)) != locationIds.size()) {
                throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "Unknown location.");
            }
            rateLimiter.hit("invitations:" + access.orgId(), properties.invitationsPerOrgPerDay(), Duration.ofDays(1));
            Condition samePerson = DSL.falseCondition();
            if (input.phone() != null) {
                samePerson = samePerson.or(INVITATIONS.PHONE_E164.eq(input.phone()));
            }
            if (address != null) {
                samePerson = samePerson.or(INVITATIONS.EMAIL.eq(address));
            }
            boolean pending = dsl.fetchExists(
                    INVITATIONS,
                    samePerson
                            .and(INVITATIONS.STATUS.eq("PENDING"))
                            .and(INVITATIONS.EXPIRES_AT.gt(OffsetDateTime.now())));
            if (pending) {
                throw new ApiException(ProblemCode.CONFLICT, "This person already has a pending invitation.");
            }
            if (input.phone() != null) {
                UUID existing = people.userIdByVerifiedPhone(input.phone());
                if (existing != null
                        && dsl.fetchExists(
                                MEMBERS,
                                MEMBERS.ORG_ID
                                        .eq(access.orgId())
                                        .and(MEMBERS.USER_ID.eq(existing))
                                        .and(MEMBERS.STATUS.ne("REMOVED")))) {
                    throw new ApiException(ProblemCode.CONFLICT, "This person is already a member.");
                }
            }
            String token = Support.randomToken();
            InvitationsRecord invitation = dsl.newRecord(INVITATIONS);
            invitation.setOrgId(access.orgId());
            invitation.setPhoneE164(input.phone());
            invitation.setEmail(address);
            invitation.setRoleId(role.getId());
            invitation.setLocationIds(locationIds.toArray(UUID[]::new));
            invitation.setTokenHash(Support.sha256(token));
            invitation.setInvitedBy(access.userId());
            invitation.setExpiresAt(OffsetDateTime.now().plus(properties.invitationTtl()));
            invitation.store();
            invitation.refresh(); // database defaults: status, created_at
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    access.userId(),
                    access.orgId(),
                    "invitation.created",
                    "tenant.invitation",
                    invitation.getId().toString(),
                    null,
                    Map.of("roleCode", role.getCode(), "channel", input.phone() != null ? "SMS" : "EMAIL"),
                    null));
            Record org = dsl.select(ORGANIZATIONS.DISPLAY_NAME, ORGANIZATIONS.DEFAULT_LANGUAGE)
                    .from(ORGANIZATIONS)
                    .where(ORGANIZATIONS.ID.eq(access.orgId()))
                    .fetchSingle();
            String language = DirectTexts.language(language(input, address, org.get(ORGANIZATIONS.DEFAULT_LANGUAGE)));
            // The token travels only in this message; it is never stored, logged or queued.
            String link = webUrl + "/" + language + "/invitations/accept?token=" + token;
            DirectTexts.Message message = texts.invitation(
                    language,
                    new DirectTexts.Invitation(
                            org.get(ORGANIZATIONS.DISPLAY_NAME),
                            role.getCode(),
                            role.getName(),
                            role.getIsSystem(),
                            Math.max(1, properties.invitationTtl().toDays()),
                            link));
            // Sent last, so a failure rolls the invitation back instead of leaving one nobody received.
            if (input.phone() != null) {
                sms.send(input.phone(), SmsGateway.Channel.SMS, message.text());
            } else {
                try {
                    email.send(EmailGateway.Email.transactional(
                            address,
                            message.subject(),
                            message.text(),
                            EmailLayout.html(
                                    language,
                                    message.subject(),
                                    message.text(),
                                    null,
                                    new EmailLayout.Button(message.buttonLabel(), link)),
                            invitation.getId().toString()));
                } catch (EmailGateway.UndeliverableException e) {
                    throw new ApiException(
                            ProblemCode.CONSTRAINT_VIOLATION,
                            "We could not send an email to this address. Check it or use another one.");
                }
            }
            return view(invitation);
        });
    }

    /**
     * The language of the message: the one the inviter chose; else the invited person's own, when their phone number
     * or email is already on an account; else the business's default language.
     */
    private String language(Bodies.InvitationCreate input, String address, String orgDefault) {
        if (input.language() != null) {
            return input.language();
        }
        Condition account = input.phone() != null
                ? USERS.PHONE_E164.eq(input.phone()).and(USERS.PHONE_VERIFIED_AT.isNotNull())
                : USERS.EMAIL.eq(address).and(USERS.EMAIL_VERIFIED_AT.isNotNull());
        String own = system.select(USERS.PREFERRED_LANGUAGE)
                .from(USERS)
                .where(account)
                .limit(1)
                .fetchOne(USERS.PREFERRED_LANGUAGE);
        return own != null ? own : orgDefault;
    }

    public List<Bodies.Invitation> list() {
        return transactions.execute(status -> dsl.selectFrom(INVITATIONS)
                .orderBy(INVITATIONS.CREATED_AT.desc())
                .limit(200)
                .fetch(Invitations::view));
    }

    public void revoke(OrgAccess access, UUID invitationId) {
        transactions.executeWithoutResult(status -> {
            int revoked = dsl.update(INVITATIONS)
                    .set(INVITATIONS.STATUS, "REVOKED")
                    .where(INVITATIONS.ID.eq(invitationId), INVITATIONS.STATUS.eq("PENDING"))
                    .execute();
            if (revoked == 0) {
                throw new ApiException(ProblemCode.NOT_FOUND);
            }
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    access.userId(),
                    access.orgId(),
                    "invitation.revoked",
                    "tenant.invitation",
                    invitationId.toString(),
                    null,
                    null,
                    null));
        });
    }

    /** The invitation a link's token belongs to (system role: the organization is not known yet), or none. */
    private InvitationsRecord byToken(String token) {
        if (token == null || token.isBlank() || token.length() > 200) {
            return null;
        }
        return system.selectFrom(INVITATIONS)
                .where(INVITATIONS.TOKEN_HASH.eq(Support.sha256(token)))
                .fetchOne();
    }

    private String orgStatus(UUID orgId) {
        return system.select(ORGANIZATIONS.STATUS)
                .from(ORGANIZATIONS)
                .where(ORGANIZATIONS.ID.eq(orgId))
                .fetchOne(ORGANIZATIONS.STATUS);
    }

    /** {@code PENDING}, {@code EXPIRED}, {@code ACCEPTED}, {@code DECLINED} or {@code REVOKED} (a closed business). */
    private String state(InvitationsRecord invitation) {
        if ("CLOSED".equals(orgStatus(invitation.getOrgId()))) {
            return "REVOKED";
        }
        return "PENDING".equals(invitation.getStatus())
                        && !invitation.getExpiresAt().isAfter(OffsetDateTime.now())
                ? "EXPIRED"
                : invitation.getStatus();
    }

    private boolean isFor(InvitationsRecord invitation, UUID userId) {
        People.Person person = userId == null ? null : people.byId(userId);
        if (person == null) {
            return false;
        }
        boolean phoneMatches =
                invitation.getPhoneE164() != null && invitation.getPhoneE164().equals(person.verifiedPhone());
        boolean emailMatches = invitation.getEmail() != null
                && person.verifiedEmail() != null
                && invitation.getEmail().equalsIgnoreCase(person.verifiedEmail());
        return phoneMatches || emailMatches;
    }

    /**
     * What the link opens, before anyone answers it: the business, the role, who sent it, where it was sent (masked)
     * and whether it can still be answered. Anyone holding the link may read this (the token is long and random, and
     * reads from one address are limited); it never shows the full phone number or email.
     *
     * @param userId the signed-in person, or {@code null}: then {@code forYou} is left out
     * @throws ApiException {@code NOT_FOUND} for a token that is not an invitation's
     */
    public Bodies.InvitationPreview preview(String token, UUID userId, String clientAddress) {
        rateLimiter.hit(
                "invitation-lookup:ip:" + clientAddress,
                properties.invitationLookupsPerIpPerHour(),
                Duration.ofHours(1));
        InvitationsRecord invitation = byToken(token);
        if (invitation == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such invitation.");
        }
        RolesRecord role = system.selectFrom(ROLES)
                .where(ROLES.ID.eq(invitation.getRoleId()))
                .fetchSingle();
        Set<String> permissions = Set.copyOf(system.select(ROLE_PERMISSIONS.PERMISSION_CODE)
                .from(ROLE_PERMISSIONS)
                .where(ROLE_PERMISSIONS.ROLE_ID.eq(role.getId()))
                .fetch(ROLE_PERMISSIONS.PERMISSION_CODE));
        String organizationName = system.select(ORGANIZATIONS.DISPLAY_NAME)
                .from(ORGANIZATIONS)
                .where(ORGANIZATIONS.ID.eq(invitation.getOrgId()))
                .fetchSingle(ORGANIZATIONS.DISPLAY_NAME);
        People.Person inviter = people.byId(invitation.getInvitedBy());
        boolean byPhone = invitation.getPhoneE164() != null;
        return new Bodies.InvitationPreview(
                state(invitation),
                invitation.getOrgId(),
                organizationName,
                role.getId(),
                role.getCode(),
                role.getName(),
                role.getIsSystem(),
                DOOR_PERMISSIONS.containsAll(permissions),
                inviter == null ? null : inviter.displayName(),
                byPhone ? "SMS" : "EMAIL",
                byPhone ? Masks.phone(invitation.getPhoneE164()) : Masks.email(invitation.getEmail()),
                Support.instant(invitation.getExpiresAt()),
                userId == null ? null : isFor(invitation, userId));
    }

    /**
     * The invitation the signed-in person may answer: one that is still open and was sent to their verified phone
     * number or email. Someone else holding the link is refused, and the refusal is audited.
     */
    private InvitationsRecord answerable(UUID userId, String token) {
        rateLimiter.hit(
                "invitation-answer:user:" + userId, properties.invitationAnswersPerUserPerHour(), Duration.ofHours(1));
        InvitationsRecord invitation = byToken(token);
        if (invitation == null || !"PENDING".equals(state(invitation))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "This invitation is no longer valid.");
        }
        if (!isFor(invitation, userId)) {
            RequestContext.forOrganization(userId, invitation.getOrgId())
                    .call(() -> transactions.execute(status -> {
                        audit.record(new Audit.Entry(
                                Audit.Actor.USER,
                                userId,
                                invitation.getOrgId(),
                                "invitation.answer_refused",
                                "tenant.invitation",
                                invitation.getId().toString(),
                                null,
                                null,
                                "NOT_THE_INVITED_PERSON"));
                        return null;
                    }));
            throw new ApiException(
                    ProblemCode.FORBIDDEN,
                    "This invitation was sent to a different phone number or email. Sign in with that one.");
        }
        return invitation;
    }

    /** Declines as the signed-in person: the link stops working and the business sees the answer. */
    public void decline(UUID userId, String token) {
        InvitationsRecord invitation = answerable(userId, token);
        UUID orgId = invitation.getOrgId();
        RequestContext.forOrganization(userId, orgId)
                .call(() -> transactions.execute(status -> {
                    int declined = dsl.update(INVITATIONS)
                            .set(INVITATIONS.STATUS, "DECLINED")
                            .set(INVITATIONS.DECLINED_AT, OffsetDateTime.now())
                            .where(INVITATIONS.ID.eq(invitation.getId()), INVITATIONS.STATUS.eq("PENDING"))
                            .execute();
                    if (declined == 0) {
                        throw new ApiException(ProblemCode.CONFLICT, "This invitation was just used or revoked.");
                    }
                    audit.record(new Audit.Entry(
                            Audit.Actor.USER,
                            userId,
                            orgId,
                            "invitation.declined",
                            "tenant.invitation",
                            invitation.getId().toString(),
                            null,
                            null,
                            null));
                    return null;
                }));
    }

    /** Accepts as the signed-in person; the organization is found from the token (system role), then entered. */
    public Bodies.Member accept(UUID userId, String token) {
        InvitationsRecord invitation = answerable(userId, token);
        UUID orgId = invitation.getOrgId();
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> transactions.execute(status -> {
                    MembersRecord member = dsl.selectFrom(MEMBERS)
                            .where(MEMBERS.ORG_ID.eq(orgId), MEMBERS.USER_ID.eq(userId))
                            .forUpdate()
                            .fetchOne();
                    if (member != null && !"REMOVED".equals(member.getStatus())) {
                        throw new ApiException(ProblemCode.CONFLICT, "You are already a member of this organization.");
                    }
                    if (member == null) {
                        member = dsl.newRecord(MEMBERS);
                        member.setOrgId(orgId);
                        member.setUserId(userId);
                    }
                    member.setRoleId(invitation.getRoleId());
                    member.setStatus("ACTIVE");
                    member.setIsOwner(false);
                    member.setRemovedAt(null);
                    member.setJoinedAt(OffsetDateTime.now());
                    member.setAllLocations(invitation.getLocationIds().length == 0);
                    member.store();
                    // Locations deleted since the invitation was sent are skipped.
                    List<UUID> stillThere = dsl.select(LOCATIONS.ID)
                            .from(LOCATIONS)
                            .where(LOCATIONS.ID.in(Arrays.asList(invitation.getLocationIds())))
                            .fetch(LOCATIONS.ID);
                    members.setLocations(orgId, member, member.getAllLocations(), stillThere);
                    member.store();
                    int accepted = dsl.update(INVITATIONS)
                            .set(INVITATIONS.STATUS, "ACCEPTED")
                            .set(INVITATIONS.ACCEPTED_BY, userId)
                            .set(INVITATIONS.ACCEPTED_AT, OffsetDateTime.now())
                            .where(INVITATIONS.ID.eq(invitation.getId()), INVITATIONS.STATUS.eq("PENDING"))
                            .execute();
                    if (accepted == 0) {
                        throw new ApiException(ProblemCode.CONFLICT, "This invitation was just used or revoked.");
                    }
                    outbox.publish(new DomainEvent(
                            "member", member.getId(), "member.joined", 1, orgId, Map.of("userId", userId)));
                    audit.record(new Audit.Entry(
                            Audit.Actor.USER,
                            userId,
                            orgId,
                            "invitation.accepted",
                            "tenant.invitation",
                            invitation.getId().toString(),
                            null,
                            Map.of("memberId", member.getId()),
                            null));
                    return members.view(orgId, member.getId());
                }));
    }

    private static Bodies.Invitation view(InvitationsRecord invitation) {
        String state = "PENDING".equals(invitation.getStatus())
                        && !invitation.getExpiresAt().isAfter(OffsetDateTime.now())
                ? "EXPIRED"
                : invitation.getStatus();
        // `status` keeps its original closed set for existing clients; a declined invitation is no longer open there.
        String status = "DECLINED".equals(state) ? "REVOKED" : state;
        return new Bodies.Invitation(
                invitation.getId(),
                invitation.getPhoneE164(),
                invitation.getEmail(),
                invitation.getRoleId(),
                Arrays.asList(invitation.getLocationIds()),
                status,
                state,
                Support.instant(invitation.getExpiresAt()),
                Support.instant(invitation.getCreatedAt()));
    }
}
