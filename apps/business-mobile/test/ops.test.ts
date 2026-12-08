import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  cancelNumbers,
  datesToCome,
  parsePostpone,
  type PostponeFields,
} from "../src/logic/ops.ts";

const NOW = Date.parse("2026-12-08T09:00:00Z");
const fields = (extra: Partial<PostponeFields> = {}): PostponeFields => ({
  startDate: "2026-12-24",
  startTime: "18:30",
  endDate: "",
  endTime: "21:30",
  doorsTime: "",
  refundWindowDays: "",
  reason: "",
  ...extra,
});
const ZONE = "Africa/Addis_Ababa";

describe("moving a date", () => {
  test("times typed in the event's zone become instants (Addis Ababa is UTC+3)", () => {
    const parsed = parsePostpone(
      fields({ doorsTime: "17:30", refundWindowDays: "7", reason: " Rain " }),
      ZONE,
      NOW,
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.body.startsAt, "2026-12-24T15:30:00.000Z");
    assert.equal(parsed.body.endsAt, "2026-12-24T18:30:00.000Z");
    assert.equal(parsed.body.doorsOpenAt, "2026-12-24T14:30:00.000Z");
    assert.equal(parsed.body.refundWindowDays, 7);
    assert.equal(parsed.body.reason, "Rain");
  });

  test("an empty refund window is left to the server's default; zero is sent as zero", () => {
    const empty = parsePostpone(fields(), ZONE, NOW);
    assert.equal(empty.ok && "refundWindowDays" in empty.body, false);
    const zero = parsePostpone(fields({ refundWindowDays: "0" }), ZONE, NOW);
    assert.equal(zero.ok && zero.body.refundWindowDays, 0);
  });

  test("each wrong field is named", () => {
    const problem = (extra: Partial<PostponeFields>) => {
      const r = parsePostpone(fields(extra), ZONE, NOW);
      return r.ok ? "ok" : r.problem;
    };
    assert.equal(problem({ startDate: "24/12/2026" }), "start");
    assert.equal(problem({ startTime: "6:30 PM" }), "start");
    assert.equal(problem({ endTime: "" }), "end");
    assert.equal(problem({ endTime: "17:00" }), "end");
    assert.equal(problem({ doorsTime: "19:00" }), "doors");
    assert.equal(problem({ doorsTime: "7pm" }), "doors");
    assert.equal(problem({ refundWindowDays: "61" }), "window");
    assert.equal(problem({ refundWindowDays: "1.5" }), "window");
    assert.equal(problem({ refundWindowDays: "-1" }), "window");
    assert.equal(problem({ startDate: "2026-12-01", endDate: "" }), "past");
  });

  test("a multi-day end date is its own day", () => {
    const r = parsePostpone(fields({ endDate: "2026-12-25", endTime: "02:00" }), ZONE, NOW);
    assert.equal(r.ok && r.body.endsAt, "2026-12-24T23:00:00.000Z");
  });
});

describe("which dates can still change", () => {
  test("dates that are over or cancelled are left out", () => {
    const day = 86_400_000;
    const dates = [
      { id: "over", endsAt: new Date(NOW - day).toISOString(), status: "COMPLETED" },
      { id: "next", endsAt: new Date(NOW + day).toISOString(), status: "ON_SALE" },
      { id: "gone", endsAt: new Date(NOW + 2 * day).toISOString(), status: "CANCELLED" },
      { id: "no status", endsAt: new Date(NOW + 3 * day).toISOString() },
    ];
    assert.deepEqual(
      datesToCome(dates, NOW).map((d) => d.id),
      ["next", "no status"],
    );
  });
});

describe("the cancel question", () => {
  test("what would go back is what buyers paid less what was given back, never below zero", () => {
    assert.deepEqual(cancelNumbers({ grossMinor: 500_000, refundedMinor: 150_000 }, 12), {
      tickets: 12,
      refundMinor: 350_000,
    });
    assert.equal(cancelNumbers({ grossMinor: 0, refundedMinor: 10 }, 0).refundMinor, 0);
  });
});
