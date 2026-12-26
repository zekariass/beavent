package com.beavent.backend.admin;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.platform.Tables.FEATURE_FLAGS;
import static com.beavent.db.platform.Tables.FILES;
import static com.beavent.db.ref.Tables.CATEGORIES;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** Admin console API (plan step 0.10): staff-only, multi-factor, market-scoped, every change audited. */
class AdminApiTests extends ApiTestSupport {

    // --- helpers ---------------------------------------------------------------------------------------------

    void grant(Person person, String roleCode, String marketCode) {
        UUID userId = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        UUID market = marketCode == null
                ? null
                : system.select(MARKETS.ID)
                        .from(MARKETS)
                        .where(MARKETS.CODE.eq(marketCode))
                        .fetchSingle(MARKETS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId)
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(USER_STAFF_ROLES.MARKET_ID, market)
                .execute();
    }

    /** A staff member signed in to the admin console with a phone code. */
    Person staff(String roleCode, String marketCode) throws Exception {
        Person person = newPerson();
        grant(person, roleCode, marketCode);
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    String staffToken(String roleCode, String marketCode) throws Exception {
        return staff(roleCode, marketCode).token();
    }

    record Org(UUID id, Person owner, UUID caseId, UUID documentId) {}

    /** An organization that submitted business verification with one (processed) document. */
    Org orgAwaitingVerification(String name) throws Exception {
        Person owner = newPerson();
        UUID category = system.select(CATEGORIES.ID)
                .from(CATEGORIES)
                .where(CATEGORIES.KIND.eq("BUSINESS"), CATEGORIES.CODE.eq("BARBERSHOP"))
                .fetchSingle(CATEGORIES.ID);
        UUID orgId = UUID.fromString(call(
                        post("/v1/orgs"),
                        Map.of(
                                "displayName",
                                name,
                                "kind",
                                "BUSINESS",
                                "primaryCategoryId",
                                category,
                                "defaultLanguage",
                                "am"),
                        owner.token())
                .text("id"));
        String entity = call(
                        post("/v1/orgs/" + orgId + "/legal-entities"),
                        Map.of(
                                "countryCode",
                                "ET",
                                "entityType",
                                "SOLE_PROPRIETOR",
                                "registeredName",
                                name,
                                "taxRegime",
                                "TOT"),
                        owner.token())
                .text("id");
        UUID fileId = UUID.randomUUID();
        system.insertInto(FILES)
                .set(FILES.ID, fileId)
                .set(FILES.ORG_ID, orgId)
                .set(FILES.PURPOSE, "KYC")
                .set(FILES.VISIBILITY, "SENSITIVE")
                .set(FILES.BUCKET, "beavent-private")
                .set(FILES.STORAGE_KEY, "test/" + fileId)
                .set(FILES.CONTENT_TYPE, "application/pdf")
                .set(FILES.SIZE_BYTES, 1000L)
                .set(FILES.UPLOADED_AT, OffsetDateTime.now())
                .set(FILES.SCAN_STATUS, "CLEAN")
                .execute();
        Call submitted = call(
                post("/v1/orgs/" + orgId + "/verification-cases"),
                Map.of(
                        "subject",
                        "ORGANIZATION_KYB",
                        "legalEntityId",
                        entity,
                        "documents",
                        List.of(Map.of("docType", "TRADE_LICENSE", "fileId", fileId))),
                owner.token());
        assertThat(submitted.status()).isEqualTo(201);
        return new Org(
                orgId,
                owner,
                UUID.fromString(submitted.text("id")),
                UUID.fromString(
                        submitted.body().get("documents").get(0).get("id").asString()));
    }

    // --- tests -----------------------------------------------------------------------------------------------

    @Test
    void onlyStaffGetInAndTheirSessionsAreShort() throws Exception {
        Person outsider = newPerson();
        assertThat(signInWithOtp(outsider.phone(), "ADMIN_CONSOLE").status()).isEqualTo(403);
        assertThat(call(get("/v1/admin/me"), null, outsider.token()).status())
                .as("consumer token")
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/me"), null, null).status()).isEqualTo(401);

        Person staff = newPerson();
        grant(staff, "SUPPORT_AGENT", null);
        Call signedIn = signInWithOtp(staff.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).isEqualTo(200);
        assertThat(java.time.Duration.between(
                        java.time.Instant.now(), java.time.Instant.parse(signedIn.text("refreshTokenExpiresAt"))))
                .as("admin sessions last 12 hours")
                .isLessThanOrEqualTo(java.time.Duration.ofHours(12));
        String token = signedIn.text("accessToken");
        Call me = call(get("/v1/admin/me"), null, token);
        assertThat(me.status()).isEqualTo(200);
        assertThat(me.body().get("roles").get(0).get("roleCode").asString()).isEqualTo("SUPPORT_AGENT");
        assertThat(me.body().get("permissions").toString())
                .contains("admin.support")
                .doesNotContain("admin.kyb.decide");
        assertThat(call(get("/v1/admin/verification-cases"), null, token).status())
                .isEqualTo(403);
    }

    @Test
    void operatorApprovesABusinessVerificationAndItAppearsInTheAuditLog() throws Exception {
        Org org = orgAwaitingVerification("Kappa Barbers");
        Person analystPerson = staff("RISK_ANALYST", "ET");
        String analyst = analystPerson.token();

        assertThat(allItems("/v1/admin/verification-cases?limit=100", analyst).toString())
                .contains(org.caseId().toString());
        Call detail = call(get("/v1/admin/verification-cases/" + org.caseId()), null, analyst);
        assertThat(detail.body().get("verificationCase").get("orgName").asString())
                .isEqualTo("Kappa Barbers");
        assertThat(detail.body().get("documents").size()).isEqualTo(1);
        String documentPath =
                "/v1/admin/verification-cases/" + org.caseId() + "/documents/" + org.documentId() + "/access-url";
        Call withoutCode = call(post(documentPath), null, analyst);
        assertThat(withoutCode.text("code")).as("documents need a fresh code").isEqualTo("STEP_UP_REQUIRED");
        String confirmed = stepUp(analystPerson);
        Call document = call(post(documentPath), null, confirmed);
        assertThat(document.status()).isEqualTo(200);
        assertThat(document.text("url")).contains("X-Amz-Signature");

        assertThat(callInvalid(
                                post("/v1/admin/verification-cases/" + org.caseId() + "/decision"),
                                Map.of("decision", "APPROVE"),
                                confirmed)
                        .status())
                .as("a reason is required")
                .isEqualTo(400);
        assertThat(call(
                                post("/v1/admin/verification-cases/" + org.caseId() + "/decision"),
                                Map.of("decision", "APPROVE", "reason", "Trade licence matches the registry"),
                                analyst)
                        .text("code"))
                .as("decisions need a fresh code")
                .isEqualTo("STEP_UP_REQUIRED");
        Call approved = call(
                post("/v1/admin/verification-cases/" + org.caseId() + "/decision"),
                Map.of("decision", "APPROVE", "reason", "Trade licence matches the registry"),
                confirmed);
        assertThat(approved.status()).isEqualTo(200);
        assertThat(approved.body().get("verificationCase").get("status").asString())
                .isEqualTo("APPROVED");
        assertThat(approved.body().get("legalEntity").get("verificationStatus").asString())
                .isEqualTo("VERIFIED");
        assertThat(call(get("/v1/orgs/" + org.id()), null, org.owner().token()).text("verificationStatus"))
                .isEqualTo("VERIFIED");
        assertThat(call(
                                post("/v1/admin/verification-cases/" + org.caseId() + "/decision"),
                                Map.of("decision", "REJECT", "reason", "Changed my mind"),
                                confirmed)
                        .status())
                .isEqualTo(409);

        JsonNode audit = call(get("/v1/admin/audit-log?orgId=" + org.id()), null, analyst)
                .body()
                .get("items");
        JsonNode decision = null;
        for (JsonNode entry : audit) {
            if (entry.get("action").asString().equals("verification_case.approve")) {
                decision = entry;
            }
        }
        assertThat(decision).as("decision in the audit log").isNotNull();
        assertThat(decision.get("actorKind").asString()).isEqualTo("PLATFORM_STAFF");
        assertThat(decision.get("reason").asString()).isEqualTo("Trade licence matches the registry");
        assertThat(decision.get("after").get("status").asString()).isEqualTo("APPROVED");
        assertThat(audit.toString()).contains("file.accessed");
    }

    @Test
    void staffSeeOnlyTheirMarketsAndCannotDecideForTheirOwnOrganization() throws Exception {
        Org org = orgAwaitingVerification("Lambda Nails");
        String kenya = staffToken("RISK_ANALYST", "KE");
        assertThat(allItems("/v1/admin/verification-cases?limit=100", kenya).toString())
                .doesNotContain(org.caseId().toString());
        assertThat(call(get("/v1/admin/verification-cases/" + org.caseId()), null, kenya)
                        .status())
                .isEqualTo(404);
        assertThat(call(get("/v1/admin/audit-log"), null, kenya).status())
                .as("market-limited staff must name an organization")
                .isEqualTo(400);

        // The owner also works for the platform: someone else must decide.
        grant(org.owner(), "RISK_ANALYST", null);
        Call ownerSignIn = signInWithOtp(org.owner().phone(), "ADMIN_CONSOLE");
        String ownerAsStaff = stepUp(new Person(org.owner().phone(), ownerSignIn.text("accessToken")));
        assertThat(call(
                                post("/v1/admin/verification-cases/" + org.caseId() + "/decision"),
                                Map.of("decision", "APPROVE", "reason", "Looks fine to me"),
                                ownerAsStaff)
                        .status())
                .isEqualTo(403);
    }

    @Test
    void operationsSearchOrganizationsAndPeopleAndFlagsNeedGlobalMarketManagement() throws Exception {
        Org org = orgAwaitingVerification("Mu Wellness Studio");
        String ops = staffToken("OPS_ADMIN", null);

        JsonNode found =
                call(get("/v1/admin/orgs?q=wellness studio"), null, ops).body().get("items");
        assertThat(found.toString()).contains(org.id().toString());
        Call view = call(get("/v1/admin/orgs/" + org.id()), null, ops);
        assertThat(view.body().get("owner").get("phone").asString())
                .isEqualTo(org.owner().phone());
        assertThat(view.body().get("memberCount").asInt()).isEqualTo(1);
        assertThat(view.body().get("verificationCases").size()).isEqualTo(1);
        assertThat(view.body().get("recentAudit").toString()).contains("organization.created");

        String localNumber = "0" + org.owner().phone().substring(4);
        JsonNode people =
                call(get("/v1/admin/users?q=" + localNumber), null, ops).body().get("items");
        assertThat(people.toString())
                .contains(org.owner().phone().substring(0, 4) + "•••••"
                        + org.owner().phone().substring(org.owner().phone().length() - 4))
                .doesNotContain(org.owner().phone());

        String code =
                "TEST_FLAG_" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        system.insertInto(FEATURE_FLAGS)
                .set(FEATURE_FLAGS.CODE, code)
                .set(FEATURE_FLAGS.DESCRIPTION, "Test flag")
                .execute();
        assertThat(call(get("/v1/admin/feature-flags"), null, ops).body().toString())
                .contains(code);
        Map<String, Object> enable = Map.of("defaultEnabled", true, "reason", "Pilot launch");
        assertThat(call(put("/v1/admin/feature-flags/" + code), enable, ops).status())
                .isEqualTo(403);
        Person superAdmin = staff("SUPER_ADMIN", null);
        assertThat(call(put("/v1/admin/feature-flags/" + code), enable, superAdmin.token())
                        .text("code"))
                .isEqualTo("STEP_UP_REQUIRED");
        Call enabled = call(put("/v1/admin/feature-flags/" + code), enable, stepUp(superAdmin));
        assertThat(enabled.status()).isEqualTo(200);
        assertThat(enabled.body().get("defaultEnabled").asBoolean()).isTrue();
    }

    @Test
    void supportSettingsAreReadableByStaffWhoSupportOrManageMarketsOnly() throws Exception {
        Call asSupport = call(get("/v1/admin/support-settings"), null, staffToken("SUPPORT_AGENT", null));
        assertThat(asSupport.status()).isEqualTo(200);
        assertThat(asSupport.body().get("hours").get("normal").asString()).isEqualTo("08:00-18:00");
        assertThat(asSupport.body().get("hours").get("eventDay").asString()).isEqualTo("08:00-20:00");
        assertThat(asSupport.body().get("firstResponse").get("sev1").asString()).isEqualTo("PT5M");
        assertThat(asSupport.body().get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
        assertThat(asSupport.body().get("pilotPace").get("businessesPerWeek").asInt())
                .isEqualTo(2);
        assertThat(call(get("/v1/admin/support-settings"), null, staffToken("MODERATOR", null))
                        .status())
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/support-settings"), null, null).status()).isIn(401, 403);
    }

    @Test
    void staffChangeWhatAnOrganizationDoesWithAFreshCodeAndAReason() throws Exception {
        Org org = orgAwaitingVerification("Nu Events Studio");
        String path = "/v1/admin/orgs/" + org.id() + "/capabilities";
        Map<String, Object> body =
                Map.of("capabilities", List.of("EVENTS", "VENDOR"), "reason", "Owner asked by phone");

        assertThat(call(put(path), body, staffToken("SUPPORT_AGENT", null)).status())
                .as("support agents look, they do not change")
                .isEqualTo(403);
        Person ops = staff("OPS_ADMIN", null);
        assertThat(call(put(path), body, ops.token()).text("code")).isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(ops);
        assertThat(callInvalid(put(path), Map.of("capabilities", List.of("EVENTS"), "reason", "no"), fresh)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(put(path), Map.of("capabilities", List.of(), "reason", "Nothing at all"), fresh)
                        .status())
                .isEqualTo(400);
        assertThat(call(put("/v1/admin/orgs/" + UUID.randomUUID() + "/capabilities"), body, fresh)
                        .status())
                .isEqualTo(404);
        assertThat(call(put(path), body, org.owner().token()).status())
                .as("not the owner")
                .isIn(401, 403);

        Call changed = call(put(path), body, fresh);
        assertThat(changed.status()).as(changed.raw()).isEqualTo(200);
        assertThat(changed.body().get("capabilities").toString()).isEqualTo("[\"EVENTS\",\"VENDOR\"]");
        assertThat(call(get("/v1/orgs/" + org.id()), null, org.owner().token())
                        .body()
                        .get("capabilities")
                        .toString())
                .contains("EVENTS", "VENDOR")
                .doesNotContain("APPOINTMENTS");
        assertThat(call(get("/v1/admin/orgs/" + org.id()), null, fresh).body().toString())
                .contains("organization.capabilities_changed");
        assertThat(system.fetchCount(
                        AUDIT_LOG,
                        AUDIT_LOG
                                .ACTION
                                .eq("organization.capabilities_changed")
                                .and(AUDIT_LOG.ORG_ID.eq(org.id()))
                                .and(AUDIT_LOG.ACTOR_KIND.eq("PLATFORM_STAFF"))
                                .and(AUDIT_LOG.REASON.eq("Owner asked by phone"))))
                .isEqualTo(1);
    }

    @Test
    void platformAuditRowsCanBeListedAndAreMarketScoped() throws Exception {
        Org org = orgAwaitingVerification("Platform Rows Spa");
        String action = "test.platform_" + UUID.randomUUID().toString().replace("-", "");
        UUID marketId = system.select(MARKETS.ID)
                .from(MARKETS)
                .where(MARKETS.CODE.eq("KE"))
                .fetchSingle(MARKETS.ID);
        auditRow(action, null, "ref.market", "KE");
        auditRow(action, null, "ref.market", marketId.toString());
        auditRow(action, null, "ref.market_gate_check", "KE:legal");
        auditRow(action, null, "billing.fee_refund_policies", "ET:ORGANIZER");
        auditRow(action, null, "tenant.places", UUID.randomUUID().toString());
        UUID venue = system.fetchOne("INSERT INTO tenant.places (name, kind, is_public_venue, country_code, "
                        + "landmark, timezone) VALUES ('Audit Hall', 'VENUE', true, 'KE', 'By the gate', "
                        + "'Africa/Nairobi') RETURNING id")
                .get(0, UUID.class);
        auditRow(action, null, "tenant.places", venue.toString());
        system.execute(
                "INSERT INTO platform.audit_log (actor_kind, action, target_type, target_id, after_state) "
                        + "VALUES ('SYSTEM', ?, 'iam.user', ?, '{\"marketCode\":\"KE\"}'::jsonb)",
                "staff_role.granted",
                action);
        auditRow(action, org.id(), "ref.market", "KE");
        String path = "/v1/admin/audit-log?platform=true&action=" + action;

        Call everywhere = call(get(path), null, staffToken("RISK_ANALYST", null));
        assertThat(everywhere.status()).isEqualTo(200);
        assertThat(everywhere.body().get("items")).hasSize(6);
        assertThat(everywhere.body().get("items").toString())
                .doesNotContain(org.id().toString());

        String kenya = staffToken("RISK_ANALYST", "KE");
        JsonNode mine = call(get(path), null, kenya).body().get("items");
        assertThat(mine).hasSize(4);
        assertThat(mine.toString()).contains(venue.toString()).doesNotContain("ET:ORGANIZER");

        String roles = "/v1/admin/audit-log?platform=true&action=staff_role.granted&targetId=" + action;
        assertThat(call(get(roles), null, kenya).body().get("items")).hasSize(1);
        assertThat(call(get(roles), null, staffToken("RISK_ANALYST", "ET"))
                        .body()
                        .get("items"))
                .isEmpty();

        assertThat(call(get(path + "&orgId=" + org.id()), null, kenya).status()).isEqualTo(400);
        assertThat(call(get(path), null, staffToken("MODERATOR", null)).status())
                .isEqualTo(403);
    }

    private void auditRow(String action, UUID orgId, String targetType, String targetId) {
        system.insertInto(AUDIT_LOG)
                .set(AUDIT_LOG.ACTOR_KIND, "SYSTEM")
                .set(AUDIT_LOG.ORG_ID, orgId)
                .set(AUDIT_LOG.ACTION, action)
                .set(AUDIT_LOG.TARGET_TYPE, targetType)
                .set(AUDIT_LOG.TARGET_ID, targetId)
                .execute();
    }
}
