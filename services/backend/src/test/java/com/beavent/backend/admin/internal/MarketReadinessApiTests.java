package com.beavent.backend.admin.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.SystemDb;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.jooq.Record;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * The market-readiness view (plan 9.5): each gate on a scratch market of its own (never the seeded ET market), manual
 * confirmations, permission scoping and the guard on going LIVE.
 */
class MarketReadinessApiTests extends ApiTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    @Autowired
    Audit audit;

    /** A scratch country and market with a unique code; everything attached to it is removed again. */
    record Scratch(UUID id, String code, String country) {}

    Scratch scratch(String status) {
        String country;
        do {
            ThreadLocalRandom random = ThreadLocalRandom.current();
            country = "" + (char) ('Q' + random.nextInt(2)) + (char) ('A' + random.nextInt(26));
        } while (system.fetchOne("select count(*) from ref.countries where code = ?", country)
                        .get(0, Long.class)
                > 0);
        system.execute(
                "insert into ref.countries (code, iso3, name, region, calling_code, default_currency, default_language,"
                        + " default_timezone) values (?, ?, 'Scratch', 'EAST_AFRICA', '+000', 'ETB', 'am', 'Africa/Addis_Ababa')",
                country,
                country + "X");
        UUID id = system.fetchOne(
                        "insert into ref.markets (code, country_code, name, status, default_currency, default_language,"
                                + " default_timezone) values (?, ?, 'Scratch market', ?, 'ETB', 'am', 'Africa/Addis_Ababa')"
                                + " returning id",
                        "S" + country,
                        country,
                        status)
                .get(0, UUID.class);
        system.execute(
                "insert into ref.market_languages (market_id, language_code, is_default, status)"
                        + " values (?, 'am', true, 'ENABLED'), (?, 'en', false, 'ENABLED')",
                id,
                id);
        return new Scratch(id, "S" + country, country);
    }

    void remove(Scratch s) {
        system.execute(
                "delete from payments.statement_lines where statement_id in (select id from payments.provider_statements"
                        + " where provider_account_id in (select id from payments.provider_accounts where market_id = ?))",
                s.id());
        system.execute(
                "delete from payments.provider_statements where provider_account_id in"
                        + " (select id from payments.provider_accounts where market_id = ?)",
                s.id());
        system.execute("delete from payments.provider_accounts where market_id = ?", s.id());
        system.execute("delete from comms.provider_accounts where market_id = ?", s.id());
        system.execute("delete from comms.templates where code = ?", "TEST_READINESS_" + s.country());
        system.execute("delete from billing.plan_prices where market_id = ?", s.id());
        system.execute("delete from billing.fee_rules where market_id = ?", s.id());
        system.execute("delete from payments.provider_capabilities where country_code = ?", s.country());
        system.execute("delete from ref.public_holidays where country_code = ?", s.country());
        system.execute("delete from ref.tax_rates where country_code = ?", s.country());
        system.execute(
                "delete from ref.legal_document_versions where document_id in"
                        + " (select id from ref.legal_documents where market_id = ?)",
                s.id());
        system.execute("delete from ref.legal_documents where market_id = ?", s.id());
        system.execute("delete from ref.market_gate_checks where market_id = ?", s.id());
        system.execute("delete from iam.user_staff_roles where market_id = ?", s.id());
        system.execute("delete from ref.market_languages where market_id = ?", s.id());
        system.execute("delete from ref.markets where id = ?", s.id());
        system.execute("delete from ref.countries where code = ?", s.country());
    }

    /** What a real deployment would have configured: a non-log SMS provider and ArifPay. */
    MarketReadiness readiness() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("beavent.sms.provider", "africastalking")
                .withProperty("beavent.payments.provider", "ARIFPAY");
        return new MarketReadiness(system, transactions, audit, env, Clock.systemUTC());
    }

    MarketLifecycle lifecycle(boolean guard) {
        return new MarketLifecycle(system, transactions, audit, readiness(), guard);
    }

    Map<String, JsonNode> gates(JsonNode view) {
        Map<String, JsonNode> out = new java.util.LinkedHashMap<>();
        view.get("gates").forEach(g -> out.put(g.get("code").asString(), g));
        return out;
    }

    Map<String, String> statuses(AdminBodies.MarketReadiness view) {
        Map<String, String> out = new java.util.LinkedHashMap<>();
        view.gates().forEach(g -> out.put(g.code(), g.status()));
        return out;
    }

    StaffAccess access(UUID userId) {
        return new StaffAccess(userId, Map.of(MarketReadiness.PERMISSION, Set.of(StaffAccess.ALL_MARKETS)));
    }

    UUID staffUser(Person person, String role, UUID marketId) {
        UUID userId = system.fetchOne("select id from iam.users where phone_e164 = ?", person.phone())
                .get(0, UUID.class);
        system.execute(
                "insert into iam.user_staff_roles (user_id, role_code, market_id) values (?, ?, ?)",
                userId,
                role,
                marketId);
        return userId;
    }

    Person signedInStaff(String role, UUID marketId) throws Exception {
        Person person = newPerson();
        staffUser(person, role, marketId);
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    // --- the automatic gates
    // ------------------------------------------------------------------------------------------

    @Test
    void everyAutomaticGateReadsItsOwnData() throws Exception {
        Scratch s = scratch("PILOT");
        try {
            MarketReadiness r = readiness();
            Map<String, String> empty = statuses(r.evaluate(s.id()));
            assertThat(empty)
                    .containsEntry(MarketReadiness.LEGAL_DOCUMENTS, "NOT_MET")
                    .containsEntry(MarketReadiness.TAX_RATES_VERIFIED, "NOT_MET")
                    .containsEntry(MarketReadiness.PAYMENT_CAPABILITIES_LIVE, "NOT_MET")
                    .containsEntry(MarketReadiness.SMS_SENDER, "NOT_MET")
                    .containsEntry(MarketReadiness.SUPPORT_CONTACTS, "NOT_MET")
                    .containsEntry(MarketReadiness.HOLIDAYS_SEEDED, "NOT_MET")
                    .containsEntry(MarketReadiness.FEE_RULES_AND_PLAN_PRICES, "NOT_MET")
                    .containsEntry(MarketReadiness.RECONCILIATION_DRY_RUN, "NOT_MET")
                    .containsEntry(MarketReadiness.RISK_DEFAULTS, "MANUAL")
                    .containsEntry(MarketReadiness.TRANSLATIONS_REVIEWED, "MANUAL")
                    .containsEntry(MarketReadiness.BACKUP_RESTORE_DRILL, "MANUAL")
                    .containsEntry(MarketReadiness.EDGE_CLIENT_ADDRESS, "MANUAL")
                    .containsEntry(MarketReadiness.STORE_ACCOUNTS, "MANUAL");
            assertThat(r.evaluate(s.id()).overall()).isEqualTo("NOT_READY");

            // Terms: one document short of the five, in one language short.
            for (String code : MarketReadiness.REQUIRED_DOCUMENTS) {
                UUID doc = system.fetchOne(
                                "insert into ref.legal_documents (market_id, code, audience) values (?, ?, 'ALL') returning id",
                                s.id(),
                                code)
                        .get(0, UUID.class);
                for (String language : new String[] {"am", "en"}) {
                    if (code.equals("REFUND_POLICY") && language.equals("en")) continue;
                    system.execute(
                            "insert into ref.legal_document_versions (document_id, version, language_code, published_at,"
                                    + " effective_at) values (?, '1', ?, now() - interval '1 day', now() - interval '1 day')",
                            doc,
                            language);
                }
            }
            AdminBodies.ReadinessGate legal = gate(r.evaluate(s.id()), MarketReadiness.LEGAL_DOCUMENTS);
            assertThat(legal.status()).isEqualTo("NOT_MET");
            assertThat(legal.detail()).contains("9 of 10").contains("REFUND_POLICY in en");
            system.execute(
                    "insert into ref.legal_document_versions (document_id, version, language_code, published_at, effective_at)"
                            + " select id, '1', 'en', now() - interval '1 day', now() - interval '1 day'"
                            + " from ref.legal_documents where market_id = ? and code = 'REFUND_POLICY'",
                    s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.LEGAL_DOCUMENTS).status())
                    .isEqualTo("MET");

            // Tax: one unverified rate fails the gate; verifying it meets it.
            system.execute(
                    "insert into ref.tax_rates (country_code, tax_code, tax_category_code, seller_regime, rate, valid_during,"
                            + " source_reference, is_verified) values (?, 'VAT', 'SERVICE', 'ANY', 0.15,"
                            + " daterange(date '2020-01-01', null), 'Test proclamation', false)",
                    s.country());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.TAX_RATES_VERIFIED)
                            .detail())
                    .contains("1 of 1 tax rates are not verified");
            system.execute("update ref.tax_rates set is_verified = true where country_code = ?", s.country());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.TAX_RATES_VERIFIED)
                            .status())
                    .isEqualTo("MET");

            // Payments: a sandbox way of paying blocks, all live meets; the provider is the deployment's (ArifPay
            // here).
            system.execute(
                    "insert into payments.provider_capabilities (provider_code, country_code, currency_code, method_code,"
                            + " interaction, confirmation, status) values ('ARIFPAY', ?, 'ETB', 'TELEBIRR', 'REDIRECT',"
                            + " 'WEBHOOK_AND_POLL', 'SANDBOX')",
                    s.country());
            AdminBodies.ReadinessGate sandbox = gate(r.evaluate(s.id()), MarketReadiness.PAYMENT_CAPABILITIES_LIVE);
            assertThat(sandbox.status()).isEqualTo("NOT_MET");
            assertThat(sandbox.detail()).contains("ARIFPAY").contains("Nothing is live yet");
            system.execute(
                    "update payments.provider_capabilities set status = 'LIVE', verified_at = now() where country_code = ?",
                    s.country());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.PAYMENT_CAPABILITIES_LIVE)
                            .status())
                    .isEqualTo("MET");
            system.execute(
                    "insert into payments.provider_capabilities (provider_code, country_code, currency_code, method_code,"
                            + " interaction, confirmation, status) values ('ARIFPAY', ?, 'ETB', 'CBE_BIRR', 'REDIRECT',"
                            + " 'WEBHOOK_AND_POLL', 'SUSPENDED')",
                    s.country());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.PAYMENT_CAPABILITIES_LIVE)
                            .status())
                    .as("a suspended way of paying")
                    .isEqualTo("NOT_MET");
            system.execute(
                    "delete from payments.provider_capabilities where country_code = ? and method_code = 'CBE_BIRR'",
                    s.country());

            // SMS: the log provider never passes; a real one needs a sender account and templates in the launch
            // languages.
            MarketReadiness withLog = new MarketReadiness(
                    system,
                    transactions,
                    audit,
                    new MockEnvironment().withProperty("beavent.sms.provider", "log"),
                    Clock.systemUTC());
            assertThat(gate(withLog.evaluate(s.id()), MarketReadiness.SMS_SENDER)
                            .detail())
                    .contains("'log'");
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SMS_SENDER).detail())
                    .contains("0 active sender");
            system.execute(
                    "insert into comms.provider_accounts (channel, provider_code, market_id, sender_id, credentials_secret_ref)"
                            + " values ('SMS', 'TEST_SMS', ?, 'BEAVENT', 'env:TEST')",
                    s.id());
            system.execute(
                    "insert into comms.templates (code, channel, language_code, body)"
                            + " values (?, 'SMS', 'am', 'x'), (?, 'SMS', 'en', 'x')",
                    "TEST_READINESS_" + s.country(),
                    "TEST_READINESS_" + s.country());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SMS_SENDER).status())
                    .isEqualTo("MET");
            assertThat(gate(withLog.evaluate(s.id()), MarketReadiness.SMS_SENDER)
                            .status())
                    .isEqualTo("NOT_MET");

            // Support: the four fields and a staff member whose role is scoped to the market.
            system.execute(
                    "update ref.markets set support_contacts = ?::jsonb where id = ?",
                    "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"hours\":\"8-18\"}",
                    s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SUPPORT_CONTACTS)
                            .detail())
                    .contains("Missing support contact fields: escalation")
                    .contains("0 staff");
            system.execute(
                    "update ref.markets set support_contacts = ?::jsonb where id = ?",
                    "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"hours\":\"8-18\",\"escalation\":\"Ops\"}",
                    s.id());
            // Hours are optional on the market: the platform default (beavent.support.hours.normal) applies. Phone,
            // email
            // and escalation stay required.
            system.execute(
                    "update ref.markets set support_contacts = ?::jsonb where id = ?",
                    "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"escalation\":\"Ops\"}",
                    s.id());
            staffUser(newPerson(), "SUPPORT_AGENT", s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SUPPORT_CONTACTS)
                            .detail())
                    .doesNotContain("Missing")
                    .contains("08:00-18:00");
            MarketReadiness tuned = new MarketReadiness(
                    system,
                    transactions,
                    audit,
                    new MockEnvironment().withProperty("beavent.support.hours.normal", "07:00-19:00"),
                    Clock.systemUTC());
            assertThat(gate(tuned.evaluate(s.id()), MarketReadiness.SUPPORT_CONTACTS)
                            .detail())
                    .contains("07:00-19:00");
            system.execute(
                    "update ref.markets set support_contacts = ?::jsonb where id = ?",
                    "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"hours\":\"8-18\"}",
                    s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SUPPORT_CONTACTS)
                            .detail())
                    .contains("Missing support contact fields: escalation");
            system.execute(
                    "update ref.markets set support_contacts = ?::jsonb where id = ?",
                    "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"hours\":\"8-18\",\"escalation\":\"Ops\"}",
                    s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.SUPPORT_CONTACTS)
                            .status())
                    .isEqualTo("MET");

            // Holidays: this year and next.
            int year = LocalDate.now(ZoneId.of("Africa/Addis_Ababa")).getYear();
            system.execute(
                    "insert into ref.public_holidays (country_code, holiday_date, name_i18n) values (?, make_date(?, 1, 7), '{\"en\":\"Test\"}')",
                    s.country(),
                    year);
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.HOLIDAYS_SEEDED).detail())
                    .contains("1 holidays in " + year)
                    .contains("0 in " + (year + 1));
            system.execute(
                    "insert into ref.public_holidays (country_code, holiday_date, name_i18n) values (?, make_date(?, 1, 7), '{\"en\":\"Test\"}')",
                    s.country(),
                    year + 1);
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.HOLIDAYS_SEEDED).status())
                    .isEqualTo("MET");

            // Fees and prices: three of four rules and no plan prices, then everything.
            for (String fee : MarketReadiness.REQUIRED_FEES.subList(0, 3)) {
                insertFee(s, fee);
            }
            AdminBodies.ReadinessGate fees = gate(r.evaluate(s.id()), MarketReadiness.FEE_RULES_AND_PLAN_PRICES);
            assertThat(fees.status()).isEqualTo("NOT_MET");
            assertThat(fees.detail())
                    .contains("3 of 4 fee rules")
                    .contains("missing PAYOUT_FEE")
                    .contains("SOLO");
            insertFee(s, "PAYOUT_FEE");
            system.execute(
                    "insert into billing.plan_prices (plan_id, market_id, currency_code, interval_unit, unit_amount_minor,"
                            + " valid_during) select id, ?, 'ETB', 'MONTH', 100000, tstzrange(now() - interval '1 day', null)"
                            + " from billing.plans where status = 'ACTIVE' and is_public and pricing_unit <> 'FREE'",
                    s.id());
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.FEE_RULES_AND_PLAN_PRICES)
                            .status())
                    .isEqualTo("MET");

            // Reconciliation: a live account without a reconciled statement, then with one, then with a line left over.
            UUID account = system.fetchOne(
                            "insert into payments.provider_accounts (provider_code, owner, market_id, environment, display_name,"
                                    + " credentials_secret_ref, settlement_currency, status) values ('ARIFPAY', 'PLATFORM', ?,"
                                    + " 'LIVE', 'Scratch live', 'env:TEST', 'ETB', 'ACTIVE') returning id",
                            s.id())
                    .get(0, UUID.class);
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.RECONCILIATION_DRY_RUN)
                            .detail())
                    .contains("no reconciled statement for Scratch live");
            UUID statement = system.fetchOne(
                            "insert into payments.provider_statements (provider_account_id, period, currency_code, source, status)"
                                    + " values (?, daterange(date '2026-11-01', date '2026-11-08'), 'ETB', 'UPLOAD', 'RECONCILED')"
                                    + " returning id",
                            account)
                    .get(0, UUID.class);
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.RECONCILIATION_DRY_RUN)
                            .status())
                    .isEqualTo("MET");
            system.execute(
                    "insert into payments.statement_lines (statement_id, line_type, amount_minor, occurred_at, match_status)"
                            + " values (?, 'COLLECTION', 100, now(), 'UNMATCHED')",
                    statement);
            AdminBodies.ReadinessGate open = gate(r.evaluate(s.id()), MarketReadiness.RECONCILIATION_DRY_RUN);
            assertThat(open.status()).isEqualTo("NOT_MET");
            assertThat(open.detail()).contains("Scratch live (1 lines)");
            system.execute(
                    "update payments.statement_lines set match_status = 'IGNORED' where statement_id = ?", statement);
            assertThat(gate(r.evaluate(s.id()), MarketReadiness.RECONCILIATION_DRY_RUN)
                            .status())
                    .isEqualTo("MET");

            // Only the manual gates are left, and they are what keeps the market from READY.
            AdminBodies.MarketReadiness before = r.evaluate(s.id());
            assertThat(before.overall()).isEqualTo("NOT_READY");
            assertThat(before.counts().met()).isEqualTo(8);
            assertThat(before.counts().manual()).isEqualTo(5);
            UUID confirmer = system.fetchOne("select id from iam.users limit 1").get(0, UUID.class);
            for (String code : new String[] {
                MarketReadiness.RISK_DEFAULTS,
                MarketReadiness.TRANSLATIONS_REVIEWED,
                MarketReadiness.BACKUP_RESTORE_DRILL,
                MarketReadiness.EDGE_CLIENT_ADDRESS,
                MarketReadiness.STORE_ACCOUNTS
            }) {
                AdminBodies.ReadinessGate confirmed =
                        r.confirmGate(access(confirmer), s.id(), code, "Checked in the test");
                assertThat(confirmed.status()).isEqualTo("MET");
                assertThat(confirmed.confirmation().checkedBy()).isEqualTo(confirmer);
            }
            AdminBodies.MarketReadiness ready = r.evaluate(s.id());
            assertThat(ready.overall()).isEqualTo("READY");
            assertThat(ready.counts().met()).isEqualTo(13);

            // Taking data away again turns the same view back.
            system.execute("update ref.tax_rates set is_verified = false where country_code = ?", s.country());
            assertThat(r.evaluate(s.id()).overall()).isEqualTo("NOT_READY");
        } finally {
            remove(s);
        }
    }

    void insertFee(Scratch s, String code) {
        system.execute(
                "insert into billing.fee_rules (market_id, fee_code, payer, percent_bps, currency_code, valid_during)"
                        + " values (?, ?, 'SELLER', 100, 'ETB', tstzrange(now() - interval '1 day', null))",
                s.id(),
                code);
    }

    AdminBodies.ReadinessGate gate(AdminBodies.MarketReadiness view, String code) {
        return view.gates().stream()
                .filter(g -> g.code().equals(code))
                .findFirst()
                .orElseThrow();
    }

    // --- the API: scope, step-up, audit
    // -------------------------------------------------------------------------------

    @Test
    void staffSeeAndConfirmOnlyTheirOwnMarketsWithAFreshCodeAndEveryChangeIsAudited() throws Exception {
        // The audit log is append-only and a scratch market's code is one of only 52 (a later test can draw the code of
        // an earlier one), so count the entries made since this test began, not every entry that ever named the target.
        java.time.OffsetDateTime began =
                system.fetchOne("select clock_timestamp()").get(0, java.time.OffsetDateTime.class);
        Scratch s = scratch("PILOT");
        Scratch other = scratch("PILOT");
        try {
            Person manager = signedInStaff("MARKET_MANAGER", s.id());
            String view = "/v1/admin/markets/" + s.id() + "/readiness";
            String translations = view + "/" + MarketReadiness.TRANSLATIONS_REVIEWED + "/confirmation";

            JsonNode body = call(get(view), null, manager.token()).body();
            assertThat(body.get("marketCode").asString()).isEqualTo(s.code());
            assertThat(body.get("overall").asString()).isEqualTo("NOT_READY");
            Map<String, JsonNode> gates = gates(body);
            assertThat(gates).hasSize(13);
            assertThat(gates.get("TRANSLATIONS_REVIEWED").get("status").asString())
                    .isEqualTo("MANUAL");
            assertThat(gates.get("TRANSLATIONS_REVIEWED").get("confirmable").asBoolean())
                    .isTrue();
            assertThat(gates.get("SMS_SENDER").get("confirmable").asBoolean()).isFalse();
            assertThat(gates.get("LEGAL_DOCUMENTS").get("evidence").asString()).contains("ref.legal_documents");

            assertThat(allItems("/v1/admin/markets", manager.token()).toString())
                    .contains(s.code())
                    .doesNotContain(other.code());
            assertThat(call(get("/v1/admin/markets/" + other.id() + "/readiness"), null, manager.token())
                            .status())
                    .as("a market outside the staff member's scope does not exist for them")
                    .isEqualTo(404);
            assertThat(call(get("/v1/admin/markets/" + UUID.randomUUID() + "/readiness"), null, manager.token())
                            .status())
                    .isEqualTo(404);
            assertThat(call(get(view), null, null).status()).isEqualTo(401);
            Person ops = signedInStaff("OPS_ADMIN", null);
            assertThat(call(get(view), null, ops.token()).status())
                    .as("no market management")
                    .isEqualTo(403);
            assertThat(call(get("/v1/admin/markets"), null, ops.token()).status())
                    .isEqualTo(403);

            // Confirming needs a fresh code and the right gate.
            Map<String, Object> note = Map.of("note", "Reviewer signed the list on 8 Dec");
            assertThat(call(put(translations), note, manager.token()).text("code"))
                    .isEqualTo("STEP_UP_REQUIRED");
            String step = stepUp(manager);
            assertThat(callInvalid(put(translations), Map.of("note", "x"), step).status())
                    .isEqualTo(400);
            assertThat(call(put(view + "/SMS_SENDER/confirmation"), note, step).status())
                    .as("an automatic gate cannot be ticked")
                    .isEqualTo(422);
            assertThat(call(put(view + "/NO_SUCH_GATE/confirmation"), note, step)
                            .status())
                    .isEqualTo(404);
            Person elsewhere = signedInStaff("MARKET_MANAGER", other.id());
            assertThat(call(put(translations), note, stepUp(elsewhere)).status())
                    .as("another market's manager")
                    .isEqualTo(404);

            Call confirmed = call(put(translations), note, step);
            assertThat(confirmed.status()).isEqualTo(200);
            assertThat(confirmed.body().get("status").asString()).isEqualTo("MET");
            assertThat(confirmed.body().get("confirmation").get("note").asString())
                    .isEqualTo("Reviewer signed the list on 8 Dec");
            assertThat(gates(call(get(view), null, manager.token()).body())
                            .get("TRANSLATIONS_REVIEWED")
                            .get("status")
                            .asString())
                    .isEqualTo("MET");

            // A language that is only in BETA fails the automatic part: nothing to confirm, and a confirmation stops
            // counting.
            system.execute(
                    "update ref.market_languages set status = 'BETA' where market_id = ? and language_code = 'am'",
                    s.id());
            assertThat(gates(call(get(view), null, manager.token()).body())
                            .get("TRANSLATIONS_REVIEWED")
                            .get("status")
                            .asString())
                    .isEqualTo("NOT_MET");
            assertThat(call(put(translations), note, stepUp(manager)).status()).isEqualTo(422);
            system.execute(
                    "update ref.market_languages set status = 'ENABLED' where market_id = ? and language_code = 'am'",
                    s.id());

            // Withdrawing it needs a fresh code and a reason, and is idempotent.
            assertThat(call(delete(translations + "?reason=Redo the review"), null, manager.token())
                            .text("code"))
                    .isEqualTo("STEP_UP_REQUIRED");
            String stepAgain = stepUp(manager);
            assertThat(callInvalid(delete(translations), null, stepAgain).status())
                    .isEqualTo(400);
            assertThat(call(delete(translations + "?reason=Redo the review"), null, stepAgain)
                            .status())
                    .isEqualTo(204);
            assertThat(call(delete(translations + "?reason=Redo the review"), null, stepAgain)
                            .status())
                    .isEqualTo(204);
            assertThat(gates(call(get(view), null, manager.token()).body())
                            .get("TRANSLATIONS_REVIEWED")
                            .get("status")
                            .asString())
                    .isEqualTo("MANUAL");

            long confirmedEntries = system.fetchOne(
                            "select count(*) from platform.audit_log where action = 'market_gate.confirmed' and target_id = ?"
                                    + " and occurred_at >= ?::timestamptz",
                            s.code() + ":TRANSLATIONS_REVIEWED",
                            began)
                    .get(0, Long.class);
            long clearedEntries = system.fetchOne(
                            "select count(*) from platform.audit_log where action = 'market_gate.cleared' and target_id = ?"
                                    + " and occurred_at >= ?::timestamptz",
                            s.code() + ":TRANSLATIONS_REVIEWED",
                            began)
                    .get(0, Long.class);
            assertThat(confirmedEntries).isEqualTo(1);
            assertThat(clearedEntries)
                    .as("the second withdrawal found nothing to clear")
                    .isEqualTo(1);
        } finally {
            remove(s);
            remove(other);
        }
    }

    // --- the guard on going LIVE
    // --------------------------------------------------------------------------------------

    @Test
    void aMarketGoesLiveOnlyWhenEveryGateIsMetUnlessTheGuardIsSwitchedOff() throws Exception {
        Scratch s = scratch("PILOT");
        Scratch planned = scratch("PLANNED");
        try {
            Person manager = signedInStaff("MARKET_MANAGER", s.id());
            String status = "/v1/admin/markets/" + s.id() + "/status";
            Map<String, Object> live = Map.of("status", "LIVE", "reason", "Pilot exit approved");

            assertThat(call(put(status), live, manager.token()).text("code")).isEqualTo("STEP_UP_REQUIRED");
            String step = stepUp(manager);
            assertThat(callInvalid(put(status), Map.of("status", "RETIRED", "reason", "Wrong"), step)
                            .status())
                    .isEqualTo(400);
            Call refused = call(put(status), live, step);
            assertThat(refused.status()).isEqualTo(422);
            assertThat(refused.body().get("detail").asString())
                    .contains("not ready to go live")
                    .contains("LEGAL_DOCUMENTS")
                    .contains("TRANSLATIONS_REVIEWED");
            assertThat(marketStatus(s)).isEqualTo("PILOT");
            assertThat(system.fetchOne("select launched_at from ref.markets where id = ?", s.id())
                            .get(0))
                    .isNull();

            // Pausing and opening a pilot are not behind the guard; a planned market opens as a pilot first.
            Call paused = call(put(status), Map.of("status", "PAUSED", "reason", "Provider outage"), stepUp(manager));
            assertThat(paused.status()).isEqualTo(200);
            assertThat(paused.body().get("status").asString()).isEqualTo("PAUSED");
            assertThat(call(put(status), Map.of("status", "PILOT", "reason", "Outage over"), stepUp(manager))
                            .body()
                            .get("status")
                            .asString())
                    .isEqualTo("PILOT");
            Person plannedManager = signedInStaff("MARKET_MANAGER", planned.id());
            assertThat(call(put("/v1/admin/markets/" + planned.id() + "/status"), live, stepUp(plannedManager))
                            .status())
                    .isEqualTo(422);
            assertThat(call(
                                    put("/v1/admin/markets/" + planned.id() + "/status"),
                                    Map.of("status", "PILOT", "reason", "Gates 1 to 10 passed"),
                                    stepUp(plannedManager))
                            .body()
                            .get("status")
                            .asString())
                    .isEqualTo("PILOT");
            assertThat(call(put(status), live, stepUp(plannedManager)).status())
                    .as("another market's manager")
                    .isEqualTo(404);

            // With every gate met (data seeded the same way as above, manual ones confirmed) LIVE goes through and
            // stamps launched_at.
            makeReady(s);
            MarketLifecycle guarded = lifecycle(true);
            UUID user = system.fetchOne("select id from iam.users limit 1").get(0, UUID.class);
            AdminBodies.MarketSummary done = guarded.apply(access(user), s.id(), "LIVE", "Pilot exit approved");
            assertThat(done.status()).isEqualTo("LIVE");
            assertThat(done.launchedAt()).isNotNull();
            assertThat(system.fetchOne(
                                    "select count(*) from platform.audit_log where action = 'market.status_changed'"
                                            + " and target_id = ?",
                                    s.code())
                            .get(0, Long.class))
                    .isGreaterThanOrEqualTo(3);

            // Not ready again, and the switch: guard on refuses, guard off lets the override through (and says so in
            // the audit).
            system.execute("update ref.markets set status = 'PAUSED' where id = ?", s.id());
            system.execute("update ref.tax_rates set is_verified = false where country_code = ?", s.country());
            assertThatThrownBy(() -> guarded.apply(access(user), s.id(), "LIVE", "Resume"))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("TAX_RATES_VERIFIED");
            assertThat(marketStatus(s)).isEqualTo("PAUSED");
            assertThat(lifecycle(false)
                            .apply(access(user), s.id(), "LIVE", "Override by decision")
                            .status())
                    .isEqualTo("LIVE");
            Record audited = system.fetchOne(
                    "select after_state->>'readinessGuard' as guard from platform.audit_log where action = 'market.status_changed'"
                            + " and target_id = ? order by occurred_at desc limit 1",
                    s.code());
            assertThat(audited.get("guard", String.class)).isEqualTo("false");
        } finally {
            remove(s);
            remove(planned);
        }
    }

    String marketStatus(Scratch s) {
        return system.fetchOne("select status from ref.markets where id = ?", s.id())
                .get(0, String.class);
    }

    /** Seeds what every automatic gate reads and confirms the manual ones (the same data the first test builds up). */
    void makeReady(Scratch s) {
        for (String code : MarketReadiness.REQUIRED_DOCUMENTS) {
            UUID doc = system.fetchOne(
                            "insert into ref.legal_documents (market_id, code, audience) values (?, ?, 'ALL') returning id",
                            s.id(),
                            code)
                    .get(0, UUID.class);
            system.execute(
                    "insert into ref.legal_document_versions (document_id, version, language_code, published_at, effective_at)"
                            + " select ?, '1', l, now() - interval '1 day', now() - interval '1 day' from unnest(array['am','en']) l",
                    doc);
        }
        system.execute(
                "insert into ref.tax_rates (country_code, tax_code, tax_category_code, seller_regime, rate, valid_during,"
                        + " source_reference, is_verified) values (?, 'VAT', 'SERVICE', 'ANY', 0.15,"
                        + " daterange(date '2020-01-01', null), 'Test proclamation', true)",
                s.country());
        system.execute(
                "insert into payments.provider_capabilities (provider_code, country_code, currency_code, method_code,"
                        + " interaction, confirmation, status, verified_at) values ('ARIFPAY', ?, 'ETB', 'TELEBIRR',"
                        + " 'REDIRECT', 'WEBHOOK_AND_POLL', 'LIVE', now())",
                s.country());
        system.execute(
                "insert into comms.provider_accounts (channel, provider_code, market_id, sender_id, credentials_secret_ref)"
                        + " values ('SMS', 'TEST_SMS', ?, 'BEAVENT', 'env:TEST')",
                s.id());
        system.execute(
                "insert into comms.templates (code, channel, language_code, body)"
                        + " values (?, 'SMS', 'am', 'x'), (?, 'SMS', 'en', 'x')",
                "TEST_READINESS_" + s.country(),
                "TEST_READINESS_" + s.country());
        system.execute(
                "update ref.markets set support_contacts = ?::jsonb where id = ?",
                "{\"phone\":\"+251111\",\"email\":\"help@example.test\",\"hours\":\"8-18\",\"escalation\":\"Ops\"}",
                s.id());
        staffUser(newPersonUnchecked(), "SUPPORT_AGENT", s.id());
        int year = LocalDate.now(ZoneId.of("Africa/Addis_Ababa")).getYear();
        for (int y : new int[] {year, year + 1}) {
            system.execute(
                    "insert into ref.public_holidays (country_code, holiday_date, name_i18n) values (?, make_date(?, 1, 7), '{\"en\":\"Test\"}')",
                    s.country(),
                    y);
        }
        for (String fee : MarketReadiness.REQUIRED_FEES) {
            insertFee(s, fee);
        }
        system.execute(
                "insert into billing.plan_prices (plan_id, market_id, currency_code, interval_unit, unit_amount_minor,"
                        + " valid_during) select id, ?, 'ETB', 'MONTH', 100000, tstzrange(now() - interval '1 day', null)"
                        + " from billing.plans where status = 'ACTIVE' and is_public and pricing_unit <> 'FREE'",
                s.id());
        UUID account = system.fetchOne(
                        "insert into payments.provider_accounts (provider_code, owner, market_id, environment, display_name,"
                                + " credentials_secret_ref, settlement_currency, status) values ('ARIFPAY', 'PLATFORM', ?,"
                                + " 'LIVE', 'Scratch live', 'env:TEST', 'ETB', 'ACTIVE') returning id",
                        s.id())
                .get(0, UUID.class);
        system.execute(
                "insert into payments.provider_statements (provider_account_id, period, currency_code, source, status)"
                        + " values (?, daterange(date '2026-11-01', date '2026-11-08'), 'ETB', 'UPLOAD', 'RECONCILED')",
                account);
        UUID user = system.fetchOne("select id from iam.users limit 1").get(0, UUID.class);
        MarketReadiness r = readiness();
        for (String code : new String[] {
            MarketReadiness.RISK_DEFAULTS,
            MarketReadiness.TRANSLATIONS_REVIEWED,
            MarketReadiness.BACKUP_RESTORE_DRILL,
            MarketReadiness.EDGE_CLIENT_ADDRESS,
            MarketReadiness.STORE_ACCOUNTS
        }) {
            r.confirmGate(access(user), s.id(), code, "Checked in the test");
        }
        assertThat(r.evaluate(s.id()).overall()).isEqualTo("READY");
    }

    Person newPersonUnchecked() {
        try {
            return newPerson();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
