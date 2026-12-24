package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.discovery.Listings;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Reviews of events (plan 8.3 for events): only a person who was admitted at the door can review, after the date they
 * came to has ended and in time, once per event; the organizer answers once and reports; staff hide and restore through
 * the place-review queue; the rating follows in the listing, in search and on the event page; the ticket says whether to
 * offer the review; and the organizer hears about a new one.
 */
class EventReviewsTests extends DoorTestSupport {

    @Autowired
    Listings listings;

    String marker() {
        return "zq" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
    }

    Live event(String title) throws Exception {
        return live(title, false, List.of(type("General", "FREE", 0, 100)));
    }

    /** A buyer's free tickets for the date, with the QR text each holds. */
    List<Ticket> buy(Live live, Person buyer, int units) throws Exception {
        Call placed = place(live, typeId(live, "General"), units, buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        List<Ticket> tickets = new ArrayList<>();
        for (JsonNode t : call(get("/v1/me/tickets?orderId=" + placed.text("id")), null, buyer.token())
                .body()
                .get("items")) {
            JsonNode one = call(get("/v1/me/tickets/" + t.get("id").asString()), null, buyer.token())
                    .body();
            String qr = one.get("qrSecret").asString();
            tickets.add(new Ticket(one.get("id").asString(), one.get("serial").asString(), qr, sha256(qr)));
        }
        return tickets;
    }

    /** The date ends an hour ago, started four hours ago. */
    void end(Live live) {
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '4 hours',"
                        + " ends_at = now() - interval '1 hour' WHERE id = ?",
                live.occurrenceId());
    }

    /** The date ended {@code days} days ago. */
    void endedDaysAgo(Live live, int days) {
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - make_interval(days => ?, hours => 3),"
                        + " ends_at = now() - make_interval(days => ?) WHERE id = ?",
                days,
                days,
                live.occurrenceId());
    }

    /** What the ticket answer says about reviewing, for the ticket of this person. */
    String promptOf(Person person, Ticket ticket) throws Exception {
        JsonNode one =
                call(get("/v1/me/tickets/" + ticket.id()), null, person.token()).body();
        return one.has("review") ? one.get("review").get("state").asString() : null;
    }

    Call write(Person person, Live live, int rating, String body) throws Exception {
        Map<String, Object> input = new java.util.HashMap<>();
        input.put("rating", rating);
        if (body != null) input.put("body", body);
        input.put("language", "en");
        boolean valid = rating >= 1 && rating <= 5 && (body == null || body.length() <= 1000);
        var request = post("/v1/me/events/" + live.eventId() + "/review");
        return valid ? call(request, input, person.token()) : callInvalid(request, input, person.token());
    }

    static boolean absent(JsonNode node, String field) {
        return !node.has(field) || node.get(field).isNull();
    }

    JsonNode publicReviews(Live live) throws Exception {
        Call c = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/reviews"), null, null);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    JsonNode eventPage(Live live) throws Exception {
        Call c = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug()), null, null);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    // --- who may review, and when ---------------------------------------------------------------------------------

    @Test
    void onlyAdmittedPeopleReviewAfterTheirDateEndedOncePerEvent() throws Exception {
        Live live = event(marker() + " Review Night");
        open(live);
        Gate gate = gate(live, "Phone", null, null);
        Person came = newPerson();
        Person stayedHome = newPerson();
        Person ghost = newPerson();
        List<Ticket> cameTickets = buy(live, came, 2);
        List<Ticket> homeTickets = buy(live, stayedHome, 1);
        assertThat(scanQr(gate, cameTickets.get(0), "IN").get("result").asString())
                .isEqualTo("ADMITTED");

        // The date is running: nobody can review yet, and the tickets say "not yet".
        assertThat(promptOf(came, cameTickets.get(0))).isEqualTo("NOT_YET");
        assertThat(promptOf(stayedHome, homeTickets.get(0))).isEqualTo("NOT_YET");
        assertThat(write(came, live, 5, "Great").status())
                .as("date still running")
                .isEqualTo(422);

        end(live);
        assertThat(promptOf(came, cameTickets.get(0))).isEqualTo("ELIGIBLE");
        assertThat(promptOf(came, cameTickets.get(1)))
                .as("the review is of the event: the unscanned second ticket says the same")
                .isEqualTo("ELIGIBLE");
        assertThat(promptOf(stayedHome, homeTickets.get(0)))
                .as("bought but never admitted")
                .isEqualTo("NOT_ELIGIBLE");
        assertThat(write(stayedHome, live, 5, "I did not go").status()).isEqualTo(422);
        assertThat(write(ghost, live, 5, null).status()).as("no ticket at all").isEqualTo(422);
        assertThat(call(post("/v1/me/events/" + UUID.randomUUID() + "/review"), Map.of("rating", 3), came.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(post("/v1/me/events/" + live.eventId() + "/review"), Map.of("rating", 3), null)
                        .status())
                .isEqualTo(401);
        assertThat(write(came, live, 6, null).status()).as("1 to 5 stars").isEqualTo(400);
        assertThat(write(came, live, 3, "x".repeat(1001)).status()).isEqualTo(400);
        Call badLanguage = call(
                post("/v1/me/events/" + live.eventId() + "/review"),
                Map.of("rating", 3, "language", "zz"),
                came.token());
        assertThat(badLanguage.status()).isIn(400, 422);

        JsonNode waiting = call(get("/v1/me/event-reviews"), null, came.token()).body();
        assertThat(waiting.get("pending")).hasSize(1);
        assertThat(waiting.get("pending").get(0).get("eventId").asString()).isEqualTo(live.eventId());
        assertThat(waiting.get("pending").get(0).has("canReviewUntil")).isTrue();

        Call written = write(came, live, 4, "Loved the music");
        assertThat(written.status()).as(written.raw()).isEqualTo(201);
        assertThat(written.text("status")).isEqualTo("PUBLISHED");
        assertThat(written.text("language")).isEqualTo("en");
        assertThat(write(came, live, 5, "Again").status()).as("one per event").isEqualTo(409);
        assertThat(promptOf(came, cameTickets.get(0))).isEqualTo("DONE");
        assertThat(promptOf(came, cameTickets.get(1))).isEqualTo("DONE");
        JsonNode after = call(get("/v1/me/event-reviews"), null, came.token()).body();
        assertThat(after.get("pending")).isEmpty();
        assertThat(after.get("reviews")).hasSize(1);

        // Edit and delete are the author's own; a delete opens the review again.
        String reviewId = written.text("id");
        assertThat(call(
                                put("/v1/me/event-reviews/" + reviewId),
                                Map.of("rating", 5, "body", "Best night"),
                                came.token())
                        .body()
                        .get("rating")
                        .asInt())
                .isEqualTo(5);
        assertThat(call(put("/v1/me/event-reviews/" + reviewId), Map.of("rating", 1), stayedHome.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(delete("/v1/me/event-reviews/" + reviewId), null, came.token())
                        .status())
                .isEqualTo(204);
        assertThat(promptOf(came, cameTickets.get(0))).isEqualTo("ELIGIBLE");
        assertThat(write(came, live, 3, null).status()).isEqualTo(201);
    }

    @Test
    void theWindowClosesAndATakenBackTicketDoesNotCount() throws Exception {
        Live live = event(marker() + " Window Night");
        open(live);
        Gate gate = gate(live, "Phone", null, null);
        Person late = newPerson();
        Person voided = newPerson();
        List<Ticket> lateTickets = buy(live, late, 1);
        List<Ticket> voidedTickets = buy(live, voided, 1);
        scanQr(gate, lateTickets.get(0), "IN");
        scanQr(gate, voidedTickets.get(0), "IN");

        endedDaysAgo(live, 100);
        assertThat(promptOf(late, lateTickets.get(0))).isEqualTo("NOT_ELIGIBLE");
        assertThat(write(late, live, 4, null).status()).as("after the 90 days").isEqualTo(422);
        endedDaysAgo(live, 89);
        assertThat(promptOf(late, lateTickets.get(0))).isEqualTo("ELIGIBLE");

        system.execute(
                "UPDATE events.tickets SET status = 'VOID', voided_at = now(), void_reason = 'test' WHERE id = ?::uuid",
                voidedTickets.get(0).id());
        assertThat(promptOf(voided, voidedTickets.get(0))).isEqualTo("NOT_ELIGIBLE");
        assertThat(write(voided, live, 4, null).status()).isEqualTo(422);
        assertThat(write(late, live, 4, null).status()).isEqualTo(201);
    }

    @Test
    void theHolderWhoIsAdmittedMayReviewNotTheBuyerWhoGaveTheTicketAway() throws Exception {
        Live live = event(marker() + " Gift Night");
        open(live);
        Gate gate = gate(live, "Phone", null, null);
        Person buyer = newPerson();
        Person friend = newPerson();
        List<Ticket> tickets = buy(live, buyer, 2);
        // The second ticket now belongs to the friend (the transfer flow itself is tested with the tickets).
        system.execute(
                "UPDATE events.tickets SET holder_user_id = (SELECT id FROM iam.users WHERE phone_e164 = ?)"
                        + " WHERE id = ?::uuid",
                friend.phone(),
                tickets.get(1).id());
        assertThat(scanQr(gate, tickets.get(1), "IN").get("result").asString()).isEqualTo("ADMITTED");
        end(live);

        assertThat(promptOf(friend, tickets.get(1))).isEqualTo("ELIGIBLE");
        assertThat(write(friend, live, 5, "A gift").status()).isEqualTo(201);
        assertThat(write(buyer, live, 5, "Not me").status())
                .as("the buyer was never admitted")
                .isEqualTo(422);
        assertThat(promptOf(buyer, tickets.get(0))).isEqualTo("NOT_ELIGIBLE");
    }

    // --- answers, reports, moderation, rights ---------------------------------------------------------------------

    @Test
    void theOrganizerAnswersAndReportsAndStaffHideAndRestoreWhileOthersCannotTouchIt() throws Exception {
        Live live = event(marker() + " Moderated Night");
        UUID eventId = UUID.fromString(live.eventId());
        listings.refreshEvent(eventId, Instant.now());
        open(live);
        Gate gate = gate(live, "Phone", null, null);
        Person author = newPerson();
        List<Ticket> tickets = buy(live, author, 1);
        scanQr(gate, tickets.get(0), "IN");
        end(live);
        Call written = write(author, live, 2, "Too loud");
        assertThat(written.status()).as(written.raw()).isEqualTo(201);
        String reviewId = written.text("id");
        String base = live.salon().path("/event-reviews");

        // The organizer sees it, answers once (an answer replaces the one before), and the public sees the answer.
        JsonNode list = call(get(base), null, owner(live)).body();
        assertThat(list.get("items")).hasSize(1);
        assertThat(list.get("items").get(0).get("eventId").asString()).isEqualTo(live.eventId());
        assertThat(list.get("items").get(0).get("eventTitle").asString()).contains("Moderated Night");
        assertThat(call(get(base + "?unanswered=true"), null, owner(live))
                        .body()
                        .get("items"))
                .hasSize(1);
        assertThat(call(put(base + "/" + reviewId + "/response"), Map.of("body", "Sorry about that"), owner(live))
                        .status())
                .isEqualTo(200);
        Call replaced =
                call(put(base + "/" + reviewId + "/response"), Map.of("body", "We turned it down"), owner(live));
        assertThat(replaced.body().get("response").get("body").asString()).isEqualTo("We turned it down");
        assertThat(call(get(base + "?unanswered=true"), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();
        JsonNode publicList = publicReviews(live);
        assertThat(publicList.get("items")).hasSize(1);
        assertThat(publicList.get("items").get(0).get("response").get("body").asString())
                .isEqualTo("We turned it down");
        assertThat(publicList.get("items").get(0).has("attendedOn")).isTrue();

        // Rights: another organization cannot read, answer or report it, and the place routes do not reach it.
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(get(base), null, other.owner().token()).status())
                .as("an organization sees only its own")
                .isIn(403, 404);
        assertThat(call(
                                put(other.path("/event-reviews/" + reviewId + "/response")),
                                Map.of("body", "Mine now"),
                                other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                post(other.path("/event-reviews/" + reviewId + "/report")),
                                Map.of("reason", "OTHER"),
                                other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(put(live.salon().path("/reviews/" + reviewId + "/response")), Map.of("body", "x"), owner(live))
                        .status())
                .as("the place route does not take an event review")
                .isEqualTo(404);
        assertThat(call(put("/v1/me/reviews/" + reviewId), Map.of("rating", 5), author.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                delete(base + "/" + reviewId + "/response"),
                                null,
                                other.owner().token())
                        .status())
                .isIn(403, 404);

        // Report, and staff hide it through the one moderation queue.
        assertThat(callInvalid(post(base + "/" + reviewId + "/report"), Map.of("reason", "BOGUS"), owner(live))
                        .status())
                .isEqualTo(400);
        Call reported = call(
                post(base + "/" + reviewId + "/report"),
                Map.of("reason", "INAPPROPRIATE", "details", "Not an attendee"),
                owner(live));
        assertThat(reported.status()).as(reported.raw()).isEqualTo(200);
        assertThat(reported.body().get("reported").asBoolean()).isTrue();

        String staff = staff();
        JsonNode queued = null;
        for (JsonNode item : allItems("/v1/admin/reviews", staff)) {
            if (item.get("id").asString().equals(reviewId)) queued = item;
        }
        assertThat(queued).as("the report is in the moderation queue").isNotNull();
        assertThat(queued.get("subject").asString()).isEqualTo("EVENT");
        assertThat(queued.get("eventId").asString()).isEqualTo(live.eventId());
        assertThat(queued.get("placeName").asString()).contains("Moderated Night");
        assertThat(queued.get("reports")).hasSize(1);

        assertThat(rating(eventId)).as("counted while published").isEqualTo("2.00/1");
        Call hidden = call(
                post("/v1/admin/reviews/" + reviewId + "/decision"),
                Map.of("decision", "HIDE", "reason", "Not an attendee, confirmed."),
                staff);
        assertThat(hidden.status()).as(hidden.raw()).isEqualTo(200);
        assertThat(hidden.text("status")).isEqualTo("HIDDEN");
        assertThat(publicReviews(live).get("items")).isEmpty();
        assertThat(publicReviews(live).get("summary").get("count").asInt()).isZero();
        assertThat(rating(eventId)).as("a hidden review no longer counts").isEqualTo("null/0");
        assertThat(absent(eventPage(live), "rating")).isTrue();
        assertThat(call(put("/v1/me/event-reviews/" + reviewId), Map.of("rating", 5), author.token())
                        .status())
                .as("the author cannot change a taken-down review")
                .isEqualTo(409);
        assertThat(promptOf(author, tickets.get(0)))
                .as("it still counts as written")
                .isEqualTo("DONE");
        assertThat(call(put(base + "/" + reviewId + "/response"), Map.of("body", "Late"), owner(live))
                        .status())
                .isEqualTo(409);

        // The author and the organizer hear about it (asynchronously).
        waitFor(
                "the author is told the review was taken down",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE org_id = ? AND template_code = 'REVIEW_REMOVED'"
                                        + " AND data->>'place' LIKE '%Moderated Night%'",
                                live.salon().id())
                        > 0);

        Call restored = call(
                post("/v1/admin/reviews/" + reviewId + "/decision"),
                Map.of("decision", "RESTORE", "reason", "Checked: they attended."),
                staff);
        assertThat(restored.status()).as(restored.raw()).isEqualTo(200);
        assertThat(publicReviews(live).get("items")).hasSize(1);
        assertThat(rating(eventId)).isEqualTo("2.00/1");
    }

    @Test
    void aReaderReportsAReviewOnceIntoTheSameQueueAndNeverTheirOwn() throws Exception {
        Live live = event(marker() + " Reported Night");
        open(live);
        Gate gate = gate(live, "Phone", null, null);
        Person author = newPerson();
        Person reader = newPerson();
        List<Ticket> tickets = buy(live, author, 1);
        scanQr(gate, tickets.get(0), "IN");
        end(live);
        String reviewId = write(author, live, 1, "Rude staff").text("id");
        String path = "/v1/events/" + live.orgSlug() + "/" + live.slug() + "/reviews/" + reviewId + "/report";

        assertThat(call(post(path), Map.of("reason", "SPAM"), null).status())
                .as("signed in only")
                .isEqualTo(401);
        assertThat(callInvalid(post(path), Map.of("reason", "BOGUS"), reader.token())
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(post(path), Map.of("reason", "OTHER", "note", "x".repeat(501)), reader.token())
                        .status())
                .isEqualTo(400);
        assertThat(call(post(path), Map.of("reason", "SPAM"), author.token()).status())
                .as("not their own review")
                .isEqualTo(422);
        assertThat(call(
                                post("/v1/events/" + live.orgSlug() + "/" + live.slug() + "/reviews/"
                                        + UUID.randomUUID() + "/report"),
                                Map.of("reason", "SPAM"),
                                reader.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                post("/v1/events/" + live.orgSlug() + "/no-such-event/reviews/" + reviewId + "/report"),
                                Map.of("reason", "SPAM"),
                                reader.token())
                        .status())
                .as("the review must belong to the event in the path")
                .isEqualTo(404);

        Call first =
                call(post(path), Map.of("reason", "NOT_ABOUT_EVENT", "note", "About another night"), reader.token());
        assertThat(first.status()).as(first.raw()).isEqualTo(200);
        assertThat(first.text("status")).isEqualTo("REPORTED");
        Call again = call(post(path), Map.of("reason", "SPAM"), reader.token());
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.text("status")).as("idempotent").isEqualTo("ALREADY_REPORTED");
        assertThat(count("SELECT count(*) FROM trust.content_reports WHERE review_id = ?", UUID.fromString(reviewId)))
                .isEqualTo(1);

        // The organizer sees it flagged and staff see it in the one queue, with the reader's reason.
        JsonNode list = call(get(live.salon().path("/event-reviews")), null, owner(live))
                .body();
        assertThat(list.get("items").get(0).get("reported").asBoolean()).isTrue();
        JsonNode queued = null;
        for (JsonNode item : allItems("/v1/admin/reviews", staff())) {
            if (item.get("id").asString().equals(reviewId)) queued = item;
        }
        assertThat(queued).as("the report is in the moderation queue").isNotNull();
        assertThat(queued.get("reports")).hasSize(1);
        assertThat(queued.get("reports").get(0).get("reason").asString()).isEqualTo("NOT_ABOUT_EVENT");

        // Staff dismiss it: the same person asking again is still told it was reported before.
        assertThat(call(
                                post("/v1/admin/reviews/" + reviewId + "/decision"),
                                Map.of("decision", "DISMISS", "reason", "Checked, it is about the night."),
                                staff())
                        .status())
                .isEqualTo(200);
        assertThat(call(post(path), Map.of("reason", "OFFENSIVE"), reader.token())
                        .text("status"))
                .isEqualTo("ALREADY_REPORTED");
        Person second = newPerson();
        assertThat(call(post(path), Map.of("reason", "OFFENSIVE"), second.token())
                        .text("status"))
                .as("another person may report it")
                .isEqualTo("REPORTED");
    }

    String rating(UUID eventId) {
        var row = system.resultQuery(
                        "SELECT rating_avg, rating_count FROM discovery.listings WHERE event_id = ?", eventId)
                .fetchOne();
        BigDecimal avg = row.get("rating_avg", BigDecimal.class);
        return (avg == null ? "null" : avg.toPlainString()) + "/" + row.get("rating_count", Integer.class);
    }

    // --- the aggregate, and telling the organizer -----------------------------------------------------------------

    @Test
    void theRatingFollowsInTheListingSearchAndEventPageAndTheOrganizerHearsOfANewReview() throws Exception {
        String word = marker();
        Live live = event(word + " Rated Night");
        UUID eventId = UUID.fromString(live.eventId());
        listings.refreshEvent(eventId, Instant.now());
        assertThat(rating(eventId)).isEqualTo("null/0");
        assertThat(absent(eventPage(live), "rating")).isTrue();
        assertThat(absent(publicReviews(live).get("summary"), "average")).isTrue();
        // The organizer has nothing behind them yet: no past event, no rating.
        assertThat(eventPage(live).get("organizer").get("pastEvents").asInt()).isZero();
        assertThat(absent(eventPage(live).get("organizer"), "rating")).isTrue();

        open(live);
        Gate gate = gate(live, "Phone", null, null);
        List<Person> people = List.of(newPerson(), newPerson(), newPerson());
        int[] stars = {5, 4, 4};
        List<Ticket> tickets = new ArrayList<>();
        for (Person p : people) {
            Ticket t = buy(live, p, 1).get(0);
            tickets.add(t);
            scanQr(gate, t, "IN");
        }
        end(live);
        for (int i = 0; i < people.size(); i++) {
            assertThat(write(people.get(i), live, stars[i], i == 0 ? "First!" : null)
                            .status())
                    .isEqualTo(201);
            if (i == 1) {
                // Two reviews are not enough to rate the organizer by.
                assertThat(absent(eventPage(live).get("organizer"), "rating")).isTrue();
                assertThat(absent(eventPage(live).get("organizer"), "ratingCount"))
                        .isTrue();
            }
        }
        assertThat(rating(eventId)).isEqualTo("4.33/3");
        JsonNode organizer = eventPage(live).get("organizer");
        assertThat(organizer.get("pastEvents").asInt()).as("the event is over").isEqualTo(1);
        assertThat(organizer.get("rating").asDouble()).isEqualTo(4.33);
        assertThat(organizer.get("ratingCount").asInt()).isEqualTo(3);

        JsonNode summary = publicReviews(live).get("summary");
        assertThat(summary.get("count").asInt()).isEqualTo(3);
        assertThat(summary.get("average").asDouble()).isEqualTo(4.33);
        assertThat(summary.get("distribution").get(3).asInt()).isEqualTo(2);
        assertThat(summary.get("distribution").get(4).asInt()).isEqualTo(1);
        JsonNode page = eventPage(live);
        assertThat(page.get("rating").asDouble()).isEqualTo(4.33);
        assertThat(page.get("ratingCount").asInt()).isEqualTo(3);

        // Newest first and paged.
        JsonNode first = call(
                        get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/reviews?limit=2"), null, null)
                .body();
        assertThat(first.get("items")).hasSize(2);
        assertThat(first.get("nextCursor").asString()).isNotBlank();
        JsonNode second = call(
                        get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/reviews?limit=2&cursor="
                                + first.get("nextCursor").asString()),
                        null,
                        null)
                .body();
        assertThat(second.get("items")).hasSize(1);
        assertThat(second.get("items").get(0).get("authorName") == null
                        || second.get("items").get(0).get("authorName").isString())
                .isTrue();
        assertThat(call(get("/v1/public/events/" + live.orgSlug() + "/nope-" + word + "/reviews"), null, null)
                        .status())
                .isEqualTo(404);

        // Search: the date is moved to the future again so the listing is live; the rating stays.
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() + interval '1 hour',"
                        + " ends_at = now() + interval '4 hours' WHERE id = ?",
                live.occurrenceId());
        system.execute("UPDATE discovery.listings SET rating_avg = NULL, rating_count = 0 WHERE event_id = ?", eventId);
        listings.refreshEvent(eventId, Instant.now());
        JsonNode found = call(get("/v1/public/search?q=" + word + "&kind=EVENT"), null, null)
                .body()
                .get("items");
        assertThat(found).hasSize(1);
        assertThat(found.get(0).get("ratingAvg").asDouble())
                .as("a listing made after the reviews shows their average")
                .isEqualTo(4.33);
        assertThat(found.get(0).get("ratingCount").asInt()).isEqualTo(3);
        assertThat(call(get("/v1/public/search?q=" + word + "&kind=EVENT&minRating=4.5"), null, null)
                        .body()
                        .get("items"))
                .isEmpty();

        // The organizer hears about each new review, in the notice for events, with the event's title.
        waitFor(
                "the organizer is told",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE org_id = ? AND template_code = 'REVIEW_EVENT_RECEIVED'"
                                        + " AND data->>'place' LIKE ?",
                                live.salon().id(),
                                word + "%")
                        >= 3);
    }
}
