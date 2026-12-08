package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.discovery.Follows;
import com.beavent.backend.discovery.Listings;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Saved events and followed organizers (plan 8.2 for events): the Saved list carries events next to places, only a
 * listed event can be saved, an event that is over drops out, and the organizer's follow serves "from organizers you
 * follow" and the later "new event" message.
 */
class EventSavedAndFollowedTests extends EventSalesTestSupport {

    @Autowired
    Listings listings;

    @Autowired
    Follows follows;

    Live listed(String title) throws Exception {
        Live live = live(title, false, List.of(type("General", "FREE", 0, 100)));
        listings.refreshEvent(UUID.fromString(live.eventId()), Instant.now());
        return live;
    }

    JsonNode saved(Person person) throws Exception {
        Call c = call(get("/v1/me/saved"), null, person.token());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    @Test
    void aPersonSavesAndUnsavesEventsAndSeesOnlyTheirOwn() throws Exception {
        Live live = listed("Saved Night");
        UUID eventId = UUID.fromString(live.eventId());
        Person ana = newPerson();
        Person ben = newPerson();

        assertThat(call(put("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .isEqualTo(204);
        assertThat(call(put("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .as("saving again changes nothing")
                .isEqualTo(204);

        JsonNode body = saved(ana);
        assertThat(body.get("items")).as("places only").isEmpty();
        JsonNode events = body.get("events");
        assertThat(events).hasSize(1);
        JsonNode event = events.get(0).get("event");
        assertThat(events.get(0).has("savedAt")).isTrue();
        assertThat(event.get("kind").asString()).isEqualTo("EVENT");
        assertThat(event.get("eventId").asString()).isEqualTo(eventId.toString());
        assertThat(event.get("eventSlug").asString()).isEqualTo(live.slug());
        assertThat(event.get("businessSlug").asString()).isEqualTo(live.orgSlug());
        assertThat(saved(ben).get("events"))
                .as("one person never sees another's")
                .isEmpty();

        assertThat(call(delete("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .isEqualTo(204);
        assertThat(saved(ana).get("events")).isEmpty();
        assertThat(call(delete("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .as("nothing to take off")
                .isEqualTo(204);
    }

    @Test
    void onlyAListedEventCanBeSavedAndOneThatIsOverDropsOut() throws Exception {
        Person ana = newPerson();
        assertThat(call(put("/v1/me/saved/events/" + UUID.randomUUID()), null, ana.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(put("/v1/me/saved/events/" + UUID.randomUUID()), null, null)
                        .status())
                .isEqualTo(401);
        assertThat(call(get("/v1/me/saved"), null, null).status()).isEqualTo(401);

        Live live = listed("Saved Then Over");
        UUID eventId = UUID.fromString(live.eventId());
        assertThat(call(put("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .isEqualTo(204);
        assertThat(saved(ana).get("events")).hasSize(1);

        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '5 hours',"
                        + " ends_at = now() - interval '2 hours' WHERE id = ?",
                live.occurrenceId());
        listings.refreshEvent(eventId, Instant.now());
        assertThat(saved(ana).get("events")).as("the event is over").isEmpty();
        assertThat(call(put("/v1/me/saved/events/" + eventId), null, ana.token())
                        .status())
                .as("an event that is over cannot be saved")
                .isEqualTo(404);
    }

    @Test
    void followingAnOrganizerListsItsEventsAndKeepsTheNotifyChoice() throws Exception {
        Live live = listed("Followed Night");
        UUID orgId = live.salon().id();
        UUID eventId = UUID.fromString(live.eventId());
        Person ana = newPerson();
        Person ben = newPerson();
        assertThat(call(get("/v1/me/followed-events"), null, null).status()).isEqualTo(401);
        assertThat(call(get("/v1/me/followed-events"), null, ana.token()).body().get("items"))
                .isEmpty();

        Call followed = call(put("/v1/me/follows/" + live.orgSlug()), Map.of(), ana.token());
        assertThat(followed.status()).as(followed.raw()).isEqualTo(200);
        assertThat(followed.text("source")).isEqualTo("MANUAL");
        JsonNode upcoming =
                call(get("/v1/me/followed-events"), null, ana.token()).body().get("items");
        assertThat(upcoming).hasSize(1);
        assertThat(upcoming.get(0).get("eventId").asString()).isEqualTo(eventId.toString());
        assertThat(upcoming.get(0).get("kind").asString()).isEqualTo("EVENT");
        assertThat(call(get("/v1/me/followed-events"), null, ben.token()).body().get("items"))
                .as("only the organizers a person follows")
                .isEmpty();

        call(put("/v1/me/follows/" + live.orgSlug()), Map.of(), ben.token());
        call(put("/v1/me/follows/" + live.orgSlug()), Map.of("notifications", false), ben.token());
        List<UUID> toTell = follows.followersToNotify(orgId);
        UUID anaId = user(ana);
        assertThat(toTell).contains(anaId).doesNotContain(user(ben));

        // The organizer's public page counts its followers, and unfollowing leaves the list and the audience.
        assertThat(call(get("/v1/public/businesses/" + live.orgSlug()), null, null)
                        .body()
                        .get("followers")
                        .asInt())
                .isEqualTo(2);
        assertThat(call(delete("/v1/me/follows/" + live.orgSlug()), null, ana.token())
                        .status())
                .isEqualTo(204);
        assertThat(follows.followersToNotify(orgId)).doesNotContain(anaId);
        assertThat(call(get("/v1/me/followed-events"), null, ana.token()).body().get("items"))
                .isEmpty();
    }

    UUID user(Person person) {
        return system.resultQuery("SELECT id FROM iam.users WHERE phone_e164 = ?", person.phone())
                .fetchOne(0, UUID.class);
    }
}
