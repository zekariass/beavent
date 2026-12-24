import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { monthTitle } from "../src/lib/month.ts";
import { itemChoices, prosFor, showsStaffChoice } from "../src/lib/staff-choice.ts";

describe("the month above the day strip", () => {
  test("the title names both calendars, the reader's first", () => {
    assert.deepEqual(monthTitle("2026-12-24", "en", false), {
      primary: "December 2026",
      secondary: "Tahsas 2019",
    });
    const am = monthTitle("2026-12-24", "am", true);
    assert.equal(am.primary, "ታኅሣሥ 2019");
    assert.match(am.secondary, /2026/);
  });
});

describe("who does the booking", () => {
  const team = [
    { id: "selam", serviceIds: ["braids", "colour"] },
    { id: "meron", serviceIds: ["braids"] },
    { id: "dawit", serviceIds: ["colour"] },
  ];
  const braids = { serviceId: "braids", variantId: "v1", addonIds: [] };
  const colour = { serviceId: "colour", variantId: "v2", addonIds: ["a1"] };

  test("only professionals who do every picked service are offered", () => {
    assert.deepEqual(
      prosFor(team, [braids]).map((p) => p.id),
      ["selam", "meron"],
    );
    assert.deepEqual(
      prosFor(team, [braids, colour]).map((p) => p.id),
      ["selam"],
    );
  });

  test("the choice row shows only when there is a real choice", () => {
    assert.equal(showsStaffChoice(prosFor(team, [braids])), true);
    assert.equal(showsStaffChoice(prosFor(team, [braids, colour])), false);
  });

  test("anyone leaves the staff id out; a chosen professional goes on every item", () => {
    const pros = prosFor(team, [braids, colour]);
    assert.deepEqual(itemChoices([braids, colour], null, pros), [
      { variantId: "v1", addonIds: [] },
      { variantId: "v2", addonIds: ["a1"] },
    ]);
    assert.deepEqual(itemChoices([braids, colour], "selam", pros), [
      { variantId: "v1", addonIds: [], staffId: "selam" },
      { variantId: "v2", addonIds: ["a1"], staffId: "selam" },
    ]);
  });

  test("a choice left over from other services is dropped", () => {
    const pros = prosFor(team, [braids, colour]);
    assert.deepEqual(itemChoices([braids, colour], "meron", pros), [
      { variantId: "v1", addonIds: [] },
      { variantId: "v2", addonIds: ["a1"] },
    ]);
  });
});
