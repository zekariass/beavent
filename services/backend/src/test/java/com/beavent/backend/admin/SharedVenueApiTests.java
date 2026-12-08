package com.beavent.backend.admin;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.events.Events;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** Shared public venues in the admin console (plan 6.1): market-scoped, audited, and the picker follows them. */
class SharedVenueApiTests extends ApiTestSupport {

    @Autowired
    Events events;

    String staffToken(String roleCode, String marketCode) throws Exception {
        Person person = newPerson();
        UUID userId = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId)
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(
                        USER_STAFF_ROLES.MARKET_ID,
                        system.select(MARKETS.ID)
                                .from(MARKETS)
                                .where(MARKETS.CODE.eq(marketCode))
                                .fetchSingle(MARKETS.ID))
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return signedIn.text("accessToken");
    }

    Map<String, Object> input(String marker) {
        Map<String, Object> in = new HashMap<>();
        in.put("marketCode", "ET");
        in.put("name", Map.of("en", "Hall " + marker, "am", "አዳራሽ " + marker));
        in.put("landmark", Map.of("en", "Behind the stadium " + marker));
        in.put("city", "Addis Ababa");
        in.put("latitude", 9.0107);
        in.put("longitude", 38.7613);
        in.put("capacity", 800);
        in.put("accessibility", Map.of("en", "Step-free entrance"));
        return in;
    }

    long auditCount(String action, String target) {
        return system.fetchCount(AUDIT_LOG, AUDIT_LOG.ACTION.eq(action).and(AUDIT_LOG.TARGET_ID.eq(target)));
    }

    @Test
    void staffAddChangeAndArchiveSharedVenues() throws Exception {
        String marker = UUID.randomUUID().toString().substring(0, 8);
        String manager = staffToken("MARKET_MANAGER", "ET");
        String id = null;
        try {
            // Add: name per language, landmark, point, capacity; the picker (organizers) finds it by its landmark.
            Call created = call(post("/v1/admin/venues"), input(marker), manager);
            assertThat(created.status()).as(String.valueOf(created.body())).isEqualTo(201);
            id = created.text("id");
            assertThat(created.body().get("name").get("am").asString()).isEqualTo("አዳራሽ " + marker);
            assertThat(created.body().get("status").asString()).isEqualTo("ACTIVE");
            assertThat(created.body().get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
            assertThat(created.body().get("liveEvents").asInt()).isZero();
            assertThat(created.body().get("latitude").asDouble()).isEqualTo(9.0107);
            assertThat(auditCount("venue.created", id)).isEqualTo(1);
            assertThat(events.sharedVenues("stadium " + marker, 10))
                    .extracting(Events.SharedVenue::name)
                    .containsExactly("Hall " + marker);

            // Search the list.
            Call found = call(get("/v1/admin/venues?q=" + marker), null, manager);
            assertThat(found.status()).isEqualTo(200);
            assertThat(found.body().get("items")).hasSize(1);
            assertThat(call(get("/v1/admin/venues?q=" + marker + "&status=ARCHIVED"), null, manager)
                            .body()
                            .get("items"))
                    .isEmpty();

            // Change: needs somewhere to find it, and both coordinates or none.
            Map<String, Object> changed = input(marker);
            changed.put("city", "Bole");
            changed.put("capacity", 1200);
            Call updated = call(put("/v1/admin/venues/" + id), changed, manager);
            assertThat(updated.status()).as(String.valueOf(updated.body())).isEqualTo(200);
            assertThat(updated.body().get("capacity").asInt()).isEqualTo(1200);
            assertThat(auditCount("venue.updated", id)).isEqualTo(1);
            Map<String, Object> lonely = input(marker);
            lonely.remove("longitude");
            assertThat(call(put("/v1/admin/venues/" + id), lonely, manager).status())
                    .isEqualTo(400);
            Map<String, Object> nowhere = new HashMap<>();
            nowhere.put("name", Map.of("en", "Nowhere"));
            assertThat(call(put("/v1/admin/venues/" + id), nowhere, manager).status())
                    .isEqualTo(400);

            // Archive: off the picker and off the default list, kept for events already held there; repeating is quiet.
            Call noReason = callInvalid(post("/v1/admin/venues/" + id + "/archive"), Map.of("reason", "x"), manager);
            assertThat(noReason.status()).isEqualTo(400);
            Call archived =
                    call(post("/v1/admin/venues/" + id + "/archive"), Map.of("reason", "Closed for good"), manager);
            assertThat(archived.status()).isEqualTo(200);
            assertThat(archived.body().get("status").asString()).isEqualTo("ARCHIVED");
            assertThat(events.sharedVenues("stadium " + marker, 10)).isEmpty();
            assertThat(call(get("/v1/admin/venues?q=" + marker), null, manager)
                            .body()
                            .get("items"))
                    .isEmpty();
            JsonNode inArchive = call(get("/v1/admin/venues?q=" + marker + "&status=ARCHIVED"), null, manager)
                    .body()
                    .get("items");
            assertThat(inArchive).hasSize(1);
            assertThat(call(post("/v1/admin/venues/" + id + "/archive"), Map.of("reason", "Again please"), manager)
                            .status())
                    .isEqualTo(200);
            assertThat(auditCount("venue.archived", id)).isEqualTo(1);
            assertThat(call(put("/v1/admin/venues/" + id), changed, manager).status())
                    .as("restore before changing")
                    .isEqualTo(409);

            Call restored =
                    call(post("/v1/admin/venues/" + id + "/restore"), Map.of("reason", "Reopened in June"), manager);
            assertThat(restored.body().get("status").asString()).isEqualTo("ACTIVE");
            assertThat(events.sharedVenues("stadium " + marker, 10)).hasSize(1);
            assertThat(auditCount("venue.restored", id)).isEqualTo(1);
        } finally {
            if (id != null) {
                system.execute("DELETE FROM tenant.places WHERE id = ?::uuid", id);
            }
        }
    }

    @Test
    void onlyStaffWithTheRightAndInTheMarketManageVenues() throws Exception {
        String moderator = staffToken("MODERATOR", "ET");
        assertThat(call(get("/v1/admin/venues"), null, moderator).status()).isEqualTo(403);
        assertThat(call(post("/v1/admin/venues"), input("x"), moderator).status())
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/venues"), null, newPerson().token()).status())
                .as("a consumer token")
                .isEqualTo(403);
        assertThat(call(get("/v1/admin/venues"), null, null).status()).isEqualTo(401);

        String kenya = staffToken("MARKET_MANAGER", "KE");
        assertThat(call(post("/v1/admin/venues"), input("kenya"), kenya).status())
                .as("a market the staff member does not manage")
                .isEqualTo(404);
        String marker = UUID.randomUUID().toString().substring(0, 8);
        String id = null;
        try {
            Call created = call(post("/v1/admin/venues"), input(marker), staffToken("MARKET_MANAGER", "ET"));
            assertThat(created.status()).isEqualTo(201);
            id = created.text("id");
            assertThat(call(get("/v1/admin/venues/" + id), null, kenya).status())
                    .as("another market's venue does not exist for them")
                    .isEqualTo(404);
            assertThat(call(get("/v1/admin/venues?q=" + marker), null, kenya)
                            .body()
                            .get("items"))
                    .isEmpty();
        } finally {
            if (id != null) {
                system.execute("DELETE FROM tenant.places WHERE id = ?::uuid", id);
            }
        }
    }
}
