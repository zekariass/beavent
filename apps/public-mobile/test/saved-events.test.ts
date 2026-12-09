import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isPastEvent, splitSavedEvents } from "../src/saved/events.ts";

const NOW = Date.parse("2026-12-10T09:00:00Z");
const entry = (id: string, savedAt: string, nextStartsAt?: string, lastEndsAt?: string) => ({
  id,
  savedAt,
  event: { nextStartsAt, lastEndsAt },
});
const ids = (list: { id: string }[]) => list.map((e) => e.id);

describe("saved events", () => {
  test("upcoming events come soonest first, whatever order they were saved in", () => {
    const { upcoming, past } = splitSavedEvents(
      [
        entry("later", "2026-12-09T10:00:00Z", "2026-12-20T16:00:00Z"),
        entry("sooner", "2026-12-01T10:00:00Z", "2026-12-11T16:00:00Z"),
        entry("middle", "2026-12-05T10:00:00Z", "2026-12-15T16:00:00Z"),
      ],
      NOW,
    );
    assert.deepEqual(ids(upcoming), ["sooner", "middle", "later"]);
    assert.deepEqual(past, []);
  });

  test("an event whose last date has ended goes to Past, most recent first", () => {
    const { upcoming, past } = splitSavedEvents(
      [
        entry("old", "2026-11-01T10:00:00Z", "2026-11-20T16:00:00Z", "2026-11-20T19:00:00Z"),
        entry("next", "2026-12-01T10:00:00Z", "2026-12-12T16:00:00Z", "2026-12-12T19:00:00Z"),
        entry("yesterday", "2026-12-01T10:00:00Z", "2026-12-09T16:00:00Z", "2026-12-09T19:00:00Z"),
      ],
      NOW,
    );
    assert.deepEqual(ids(upcoming), ["next"]);
    assert.deepEqual(ids(past), ["yesterday", "old"]);
  });

  test("a series that started but has dates to come is not past", () => {
    const series = { nextStartsAt: "2026-12-12T16:00:00Z", lastEndsAt: "2027-01-30T19:00:00Z" };
    assert.equal(isPastEvent(series, NOW), false);
    assert.equal(isPastEvent({ nextStartsAt: "2026-12-01T16:00:00Z" }, NOW), true);
  });

  test("an event with no dates is not called past and sits after the dated ones", () => {
    const { upcoming, past } = splitSavedEvents(
      [
        entry("undated-old", "2026-12-01T10:00:00Z"),
        entry("dated", "2026-11-01T10:00:00Z", "2026-12-30T16:00:00Z"),
        entry("undated-new", "2026-12-08T10:00:00Z"),
      ],
      NOW,
    );
    assert.deepEqual(ids(upcoming), ["dated", "undated-new", "undated-old"]);
    assert.equal(past.length, 0);
  });

  test("two events on the same start keep the one saved last first; the input is not changed", () => {
    const input = [
      entry("a", "2026-12-01T10:00:00Z", "2026-12-15T16:00:00Z"),
      entry("b", "2026-12-02T10:00:00Z", "2026-12-15T16:00:00Z"),
    ];
    assert.deepEqual(ids(splitSavedEvents(input, NOW).upcoming), ["b", "a"]);
    assert.deepEqual(ids(input), ["a", "b"]);
  });
});
