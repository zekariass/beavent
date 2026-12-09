import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  asksTickets,
  datesToList,
  mapUrl,
  ordersForEvent,
  paragraphsOf,
  savedEventIds,
  showReviews,
} from "../src/tickets/event-page.ts";

const EVENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const order = (status: string, eventId: string, id = `${status}-${eventId}`) => ({
  id,
  number: id,
  status,
  paymentStatus: "PAID",
  currency: "ETB",
  totalMinor: 50000,
  event: {
    eventId,
    organizerSlug: "o",
    eventSlug: "e",
    title: "T",
    occurrenceId: EVENT,
    startsAt: "2026-12-04T17:00:00Z",
    timezone: "Africa/Addis_Ababa",
  },
});

describe("the event page rules", () => {
  test("only an event that can be on sale asks for ticket types", () => {
    assert.equal(asksTickets("PUBLISHED"), true);
    assert.equal(asksTickets("SALES_PAUSED"), true);
    assert.equal(asksTickets("SCHEDULED"), true);
    for (const s of ["CANCELLED", "POSTPONED", "COMPLETED", "ARCHIVED", "DRAFT"] as const)
      assert.equal(asksTickets(s), false);
  });

  test("a postponed event asks about orders that work, a cancelled one also those cancelled with it", () => {
    const orders = [
      order("CONFIRMED", EVENT),
      order("CANCELLED", EVENT),
      order("PENDING_PAYMENT", EVENT),
      order("EXPIRED", EVENT),
      order("CONFIRMED", OTHER),
    ];
    assert.deepEqual(
      ordersForEvent(orders, EVENT, "valid").map((o) => o.status),
      ["CONFIRMED"],
    );
    assert.deepEqual(
      ordersForEvent(orders, EVENT, "affected").map((o) => o.status),
      ["CONFIRMED", "CANCELLED"],
    );
    assert.deepEqual(ordersForEvent([], EVENT, "valid"), []);
  });

  test("reviews show after the event, or as soon as there is one", () => {
    assert.equal(showReviews("PUBLISHED", undefined), false);
    assert.equal(showReviews("PUBLISHED", 0), false);
    assert.equal(showReviews("PUBLISHED", 3), true);
    assert.equal(showReviews("COMPLETED", undefined), true);
    assert.equal(showReviews("ARCHIVED", 0), true);
  });

  test("saved events come from the saved list's events", () => {
    const item = (eventId?: string) => ({
      savedAt: "2026-12-01T00:00:00Z",
      event: { id: "x", kind: "EVENT", title: "t", eventId } as never,
    });
    assert.deepEqual([...savedEventIds({})], []);
    assert.deepEqual([...savedEventIds({ events: [item(EVENT), item(undefined)] })], [EVENT]);
  });

  test("the map link needs both coordinates", () => {
    assert.equal(mapUrl(undefined), null);
    assert.equal(mapUrl({ latitude: 9.01 }), null);
    assert.match(mapUrl({ latitude: 9.01, longitude: 38.76 }) ?? "", /mlat=9.01&mlon=38.76/);
    assert.ok(mapUrl({ latitude: 0, longitude: 0 }));
  });

  test("descriptions split on blank lines and the date list is capped", () => {
    assert.deepEqual(paragraphsOf("One\n\n\nTwo\nstill two\n\n "), ["One", "Two\nstill two"]);
    assert.deepEqual(paragraphsOf(undefined), []);
    const dates = Array.from({ length: 30 }, (_, i) => i);
    assert.deepEqual(
      { shown: datesToList(dates, 40).shown.length, more: datesToList(dates, 40).more },
      { shown: 12, more: 28 },
    );
    assert.deepEqual(datesToList([1, 2], 2), { shown: [1, 2], more: 0 });
  });
});
