import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  entriesOfDay,
  placesOf,
  stateOf,
  takesPlaces,
  type ClassView,
  type TimedView,
} from "../src/logic/classes.ts";

// Addis Ababa is UTC+3 and has no daylight time: a local date is the UTC date after adding three hours.
const localDateOf = (instant: string) =>
  new Date(Date.parse(instant) + 3 * 3_600_000).toISOString().slice(0, 10);
const ZONE = "Africa/Addis_Ababa";

const visit = (id: string, start: string): TimedView => ({ id, start });
const cls = (id: string, start: string, over: Partial<ClassView> = {}): ClassView => ({
  occurrenceId: id,
  start,
  end: start,
  eventStatus: "PUBLISHED",
  ...over,
});

describe("the day's visits and class dates", () => {
  test("they interleave by start time", () => {
    const list = entriesOfDay(
      [visit("v2", "2026-12-04T09:00:00Z"), visit("v1", "2026-12-04T05:00:00Z")],
      [cls("c1", "2026-12-04T07:00:00Z")],
      "2026-12-04",
      ZONE,
      localDateOf,
    );
    assert.deepEqual(
      list.map((e) => e.id),
      ["v1", "c1", "v2"],
    );
    assert.deepEqual(
      list.map((e) => e.kind),
      ["visit", "class", "visit"],
    );
  });

  test("at the same minute a visit comes before a class, then by id", () => {
    const list = entriesOfDay(
      [visit("v", "2026-12-04T07:00:00Z")],
      [cls("b", "2026-12-04T07:00:00Z"), cls("a", "2026-12-04T07:00:00Z")],
      "2026-12-04",
      ZONE,
      localDateOf,
    );
    assert.deepEqual(
      list.map((e) => e.id),
      ["v", "a", "b"],
    );
  });

  test("only the local day counts: 22:00 UTC is already the next day in Addis Ababa", () => {
    const list = entriesOfDay(
      [],
      [cls("late", "2026-12-04T22:00:00Z"), cls("early", "2026-12-03T21:30:00Z")],
      "2026-12-04",
      ZONE,
      localDateOf,
    );
    // 21:30 UTC on the 3rd is 00:30 on the 4th; 22:00 UTC on the 4th is 01:00 on the 5th.
    assert.deepEqual(
      list.map((e) => e.id),
      ["early"],
    );
  });

  test("an answer without classes (an older server) is just the visits", () => {
    const list = entriesOfDay(
      [visit("v", "2026-12-04T07:00:00Z")],
      undefined,
      "2026-12-04",
      ZONE,
      localDateOf,
    );
    assert.deepEqual(
      list.map((e) => e.kind),
      ["visit"],
    );
  });

  test("a day with nothing is empty", () => {
    assert.deepEqual(entriesOfDay([], [], "2026-12-04", ZONE, localDateOf), []);
  });
});

describe("places", () => {
  test("places left of the places of the date", () => {
    assert.deepEqual(placesOf({ capacity: 12, placesLeft: 5 }), { left: 5, capacity: 12 });
  });
  test("a date with no inventory yet has no count", () => {
    assert.equal(placesOf({ capacity: null, placesLeft: null }), null);
    assert.equal(placesOf({}), null);
  });
  test("a full date shows zero left, never a negative number", () => {
    assert.deepEqual(placesOf({ capacity: 10, placesLeft: -2 }), { left: 0, capacity: 10 });
  });
  test("a missing placesLeft is not guessed beyond the capacity", () => {
    assert.deepEqual(placesOf({ capacity: 10, placesLeft: 99 }), { left: 10, capacity: 10 });
  });
});

describe("state", () => {
  test("a published or finished class has no state to name", () => {
    assert.equal(stateOf({ eventStatus: "PUBLISHED" }), null);
    assert.equal(stateOf({ eventStatus: "COMPLETED" }), null);
  });
  test("cancelled, postponed, paused and draft are named", () => {
    for (const s of ["CANCELLED", "POSTPONED", "SALES_PAUSED", "DRAFT"])
      assert.equal(stateOf({ eventStatus: s }), s);
  });
  test("an unknown state (an open text) is ignored, not shown raw", () => {
    assert.equal(stateOf({ eventStatus: "SOMETHING_NEW" }), null);
  });
  test("the date's own state wins over the event's status; without it the status is used", () => {
    assert.equal(stateOf({ eventStatus: "PUBLISHED", state: "CANCELLED" }), "CANCELLED");
    assert.equal(stateOf({ eventStatus: "PUBLISHED", state: "POSTPONED" }), "POSTPONED");
    assert.equal(stateOf({ eventStatus: "PUBLISHED", state: "SCHEDULED" }), null);
    assert.equal(stateOf({ eventStatus: "SALES_PAUSED", state: "SCHEDULED" }), "SALES_PAUSED");
    assert.equal(stateOf({ eventStatus: "PUBLISHED", state: "SOMETHING_NEW" }), null);
    assert.equal(stateOf({ eventStatus: "CANCELLED" }), "CANCELLED");
  });
  test("a cancelled date of a published series takes no places", () => {
    assert.equal(takesPlaces({ eventStatus: "PUBLISHED", state: "CANCELLED" }), false);
    assert.equal(takesPlaces({ eventStatus: "PUBLISHED", state: "SCHEDULED" }), true);
  });
  test("a cancelled or postponed date takes no places", () => {
    assert.equal(takesPlaces({ eventStatus: "CANCELLED" }), false);
    assert.equal(takesPlaces({ eventStatus: "POSTPONED" }), false);
    assert.equal(takesPlaces({ eventStatus: "PUBLISHED" }), true);
  });
});
