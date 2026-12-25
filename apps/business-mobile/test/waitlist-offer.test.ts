import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  dayToShow,
  daysWithTimes,
  earlierWeek,
  timesByPart,
  type FreeTime,
} from "../src/logic/waitlist-offer.ts";

const ZONE = "Africa/Addis_Ababa"; // UTC+3
const at = (iso: string, staffId = "abebe"): FreeTime => ({
  start: iso,
  end: iso,
  staffId,
  staffName: staffId,
});

// 28 Dec 06:00 UTC = 09:00 local (morning); 11:00 UTC = 14:00 (afternoon); 15:00 UTC = 18:00 (evening);
// 29 Dec 22:00 UTC = 30 Dec 01:00 local (the next local day).
const times = [
  at("2026-12-28T06:00:00Z"),
  at("2026-12-28T11:00:00Z", "sara"),
  at("2026-12-28T15:00:00Z"),
  at("2026-12-29T22:00:00Z"),
];

describe("offering a time from the waitlist", () => {
  test("days with times are local dates", () => {
    assert.deepEqual([...daysWithTimes(times, ZONE)].sort(), ["2026-12-28", "2026-12-30"]);
  });

  test("the day shown: the chosen one in the week, else the first with times, else the first day", () => {
    assert.equal(dayToShow("2026-12-30", "2026-12-28", times, ZONE), "2026-12-30");
    assert.equal(dayToShow("2027-01-10", "2026-12-28", times, ZONE), "2026-12-28");
    assert.equal(dayToShow(null, "2026-12-26", times, ZONE), "2026-12-28");
    assert.equal(dayToShow(null, "2026-12-26", [], ZONE), "2026-12-26");
  });

  test("a day's times by part of the day, empty parts left out", () => {
    const parts = timesByPart(times, "2026-12-28", ZONE);
    assert.deepEqual(
      parts.map((p) => [p.part, p.times.map((x) => x.staffId)]),
      [
        ["morning", ["abebe"]],
        ["afternoon", ["sara"]],
        ["evening", ["abebe"]],
      ],
    );
    assert.deepEqual(
      timesByPart(times, "2026-12-30", ZONE).map((p) => p.part),
      ["morning"],
    );
    assert.deepEqual(timesByPart(times, "2026-12-29", ZONE), []);
  });

  test("the week before never starts before today", () => {
    assert.equal(earlierWeek("2027-01-04", "2026-12-25"), "2026-12-28");
    assert.equal(earlierWeek("2026-12-28", "2026-12-25"), "2026-12-25");
  });
});
