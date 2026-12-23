package com.beavent.backend.admin;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.junit.jupiter.api.Test;

/**
 * A market's support contacts (admin console A-21) and what the Help screens read from them (M-AC-12): staff set them
 * with a fresh code and a reason; the public view has no internal fields and falls back to the platform's hours.
 */
class SupportContactsApiTests extends ApiTestSupport {

    record Scratch(UUID id, String code, String country) {}

    /** A scratch country and market, so the shared markets' contacts stay as they are. */
    Scratch scratch() {
        String country;
        do {
            ThreadLocalRandom random = ThreadLocalRandom.current();
            country = "" + (char) ('Q' + random.nextInt(2)) + (char) ('A' + random.nextInt(26));
        } while (system.fetchOne("select count(*) from ref.countries where code = ?", country)
                        .get(0, Long.class)
                > 0);
        system.execute(
                "insert into ref.countries (code, iso3, name, region, calling_code, default_currency, default_language,"
                        + " default_timezone) values (?, ?, 'Scratch', 'EAST_AFRICA', '+000', 'ETB', 'am', 'Africa/Nairobi')",
                country,
                country + "X");
        UUID id = system.fetchOne(
                        "insert into ref.markets (code, country_code, name, status, default_currency, default_language,"
                                + " default_timezone) values (?, ?, 'Scratch market', 'PILOT', 'ETB', 'am', 'Africa/Nairobi')"
                                + " returning id",
                        "S" + country,
                        country)
                .get(0, UUID.class);
        return new Scratch(id, "S" + country, country);
    }

    void remove(Scratch s) {
        system.execute("delete from iam.user_staff_roles where market_id = ?", s.id());
        system.execute("delete from ref.markets where id = ?", s.id());
        system.execute("delete from ref.countries where code = ?", s.country());
    }

    Person staff(String roleCode, UUID marketId) throws Exception {
        Person person = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(
                        USER_STAFF_ROLES.USER_ID,
                        system.select(USERS.ID)
                                .from(USERS)
                                .where(USERS.PHONE_E164.eq(person.phone()))
                                .fetchSingle(USERS.ID))
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(USER_STAFF_ROLES.MARKET_ID, marketId)
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    @Test
    void staffSetTheContactsAndTheHelpScreenReadsThemWithoutInternalFields() throws Exception {
        Scratch s = scratch();
        try {
            String path = "/v1/admin/markets/" + s.id() + "/support-contacts";
            // Nothing set: the platform's hours, days and zone apply; no phone or email yet.
            Call empty = call(get("/v1/public/support?market=" + s.code()), null, null);
            assertThat(empty.status()).as(empty.raw()).isEqualTo(200);
            assertThat(empty.text("hours")).isEqualTo("08:00-18:00");
            assertThat(empty.text("days")).isEqualTo("MON-SAT");
            assertThat(empty.text("eventDayHours")).isEqualTo("08:00-20:00");
            assertThat(empty.text("timezone")).isEqualTo("Africa/Addis_Ababa");
            assertThat(empty.body().has("phone")).isFalse();
            String cache = mvc.perform(get("/v1/public/support?market=" + s.code()))
                    .andReturn()
                    .getResponse()
                    .getHeader("Cache-Control");
            assertThat(cache).contains("public").contains("max-age=300");

            Person manager = staff("MARKET_MANAGER", s.id());
            Person agent = staff("SUPPORT_AGENT", s.id());
            Person elsewhere = staff("MARKET_MANAGER", null);
            Person moderator = staff("MODERATOR", s.id());
            assertThat(call(get(path), null, agent.token()).status()).isEqualTo(200);
            assertThat(call(get(path), null, moderator.token()).status()).isEqualTo(403);

            Map<String, Object> body = new HashMap<>();
            body.put("phone", "+251116670000");
            body.put("email", "help@example.test");
            body.put("hours", "08:30-18:00");
            body.put("days", "MON-SAT");
            body.put("escalation", "Duty manager +251911000000");
            body.put("outOfHoursMessage", Map.of("en", "We answer from 8:30.", "am", "ከ2:30 ጀምሮ እንመልሳለን።"));
            body.put("reason", "Pilot support line opens");

            Call noCode = call(put(path), body, manager.token());
            assertThat(noCode.status()).isEqualTo(403);
            assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
            assertThat(call(put(path), body, stepUp(agent)).status())
                    .as("support agents read, market managers change")
                    .isEqualTo(403);
            Map<String, Object> badHours = new HashMap<>(body);
            badHours.put("hours", "8-18");
            String fresh = stepUp(manager);
            assertThat(callInvalid(put(path), badHours, fresh).status()).isEqualTo(400);
            Map<String, Object> badLanguage = new HashMap<>(body);
            badLanguage.put("outOfHoursMessage", Map.of("xx", "?"));
            assertThat(call(put(path), badLanguage, fresh).status()).isEqualTo(400);

            Call saved = call(put(path), body, fresh);
            assertThat(saved.status()).as(saved.raw()).isEqualTo(200);
            assertThat(saved.text("escalation")).isEqualTo("Duty manager +251911000000");
            assertThat(saved.body().get("defaults").get("hours").asString()).isEqualTo("08:00-18:00");
            assertThat(system.fetchCount(
                            AUDIT_LOG,
                            AUDIT_LOG.ACTION.eq("market.support_contacts_changed"),
                            AUDIT_LOG.TARGET_ID.eq(s.id().toString()),
                            AUDIT_LOG.REASON.eq("Pilot support line opens")))
                    .isEqualTo(1);
            // A market manager for all markets reads every market.
            assertThat(call(get(path), null, elsewhere.token()).status()).isEqualTo(200);

            Call help = call(get("/v1/public/support?market=" + s.code()), null, null);
            assertThat(help.status()).isEqualTo(200);
            assertThat(help.text("phone")).isEqualTo("+251116670000");
            assertThat(help.text("email")).isEqualTo("help@example.test");
            assertThat(help.text("hours")).isEqualTo("08:30-18:00");
            assertThat(help.text("timezone"))
                    .as("the market's own hours are in its zone")
                    .isEqualTo("Africa/Nairobi");
            assertThat(help.body().get("outOfHoursMessage").get("am").asString())
                    .isEqualTo("ከ2:30 ጀምሮ እንመልሳለን።");
            assertThat(help.raw()).doesNotContain("Duty manager").doesNotContain("escalation");

            // Clearing a field removes it; the hours fall back again.
            Map<String, Object> cleared = new HashMap<>(body);
            cleared.put("hours", "");
            cleared.remove("outOfHoursMessage");
            assertThat(call(put(path), cleared, fresh).status()).isEqualTo(200);
            Call after = call(get("/v1/public/support?market=" + s.code()), null, null);
            assertThat(after.text("hours")).isEqualTo("08:00-18:00");
            assertThat(after.text("timezone")).isEqualTo("Africa/Addis_Ababa");
            assertThat(after.body().has("outOfHoursMessage")).isFalse();
            assertThat(after.text("phone")).isEqualTo("+251116670000");

            assertThat(call(get("/v1/public/support?market=ZZZ"), null, null).status())
                    .isEqualTo(404);
        } finally {
            remove(s);
        }
    }
}
