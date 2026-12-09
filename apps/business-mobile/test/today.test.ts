import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  groupDay,
  minutesUntil,
  mondayOf,
  stripDays,
  summarise,
  type VisitView,
} from "../src/logic/today.ts";

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const visit = (
  id: string,
  start: string,
  end: string,
  status: VisitView["status"] = "CONFIRMED",
): VisitView => ({ id, status, start: `2026-12-04T${start}:00Z`, end: `2026-12-04T${end}:00Z` });
// 10:00 Addis Ababa on 4 December 2026 is 07:00 UTC.
const NOW = Date.parse("2026-12-04T07:00:00Z");

describe("the day's visits", () => {
  const visits = [
    visit("c", "09:00", "10:00"),
    visit("a", "05:00", "06:00", "COMPLETED"),
    visit("b", "07:30", "09:00"),
    visit("n", "04:00", "05:00", "NO_SHOW"),
    visit("p", "08:00", "09:00", "PENDING_PAYMENT"),
  ];

  test("the next visit is the earliest open one that has not ended; the rest follow", () => {
    const g = groupDay(visits, NOW);
    assert.equal(g.next?.id, "b");
    assert.deepEqual(
      g.later.map((v) => v.id),
      ["c"],
    );
    assert.deepEqual(
      g.earlier.map((v) => v.id),
      ["n", "a", "p"],
    );
  });

  test("a visit under way stays the next one after its slot began", () => {
    const g = groupDay(
      [visit("x", "06:00", "08:00", "IN_PROGRESS"), visit("y", "07:30", "09:00")],
      NOW,
    );
    assert.equal(g.next?.id, "x");
    assert.deepEqual(
      g.later.map((v) => v.id),
      ["y"],
    );
  });

  test("nothing open means no next visit", () => {
    const g = groupDay([visit("a", "05:00", "06:00", "COMPLETED")], NOW);
    assert.equal(g.next, null);
    assert.equal(g.earlier.length, 1);
  });

  test("the counts skip visits still waiting for a deposit", () => {
    assert.deepEqual(summarise([...visits, visit("r", "10:00", "11:00", "REQUESTED")], NOW), {
      visits: 5,
      stillToCome: 3,
      waiting: 1,
    });
  });
});

describe("minutes and days", () => {
  test("minutes until a start, never negative", () => {
    assert.equal(minutesUntil("2026-12-04T07:25:00Z", NOW), 25);
    assert.equal(minutesUntil("2026-12-04T06:00:00Z", NOW), 0);
  });

  test("the strip is seven days around the date", () => {
    assert.deepEqual(stripDays("2026-12-04", addDays), [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
    ]);
  });

  test("weeks start on Monday", () => {
    assert.equal(mondayOf("2026-12-04", addDays), "2026-11-30"); // a Friday
    assert.equal(mondayOf("2026-11-30", addDays), "2026-11-30");
    assert.equal(mondayOf("2026-12-06", addDays), "2026-11-30"); // a Sunday
  });
});
