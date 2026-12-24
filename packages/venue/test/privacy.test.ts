import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator } from "@beavent/i18n";
import {
  blockerLines,
  canKeepAccount,
  deletionPanel,
  exportPanel,
  privacyDate,
  refusedBlockers,
  type PrivacyOverview,
} from "../src/index.ts";

const base: PrivacyOverview = {
  paused: false,
  exports: [],
  exportsLeft: 2,
  blockers: [],
  gracePeriodDays: 14,
  exportRetentionDays: 7,
};
const file = (status: string) => ({
  id: "e1",
  status,
  requestedAt: "2026-12-20T08:00:00Z",
  expiresAt: "2026-12-27T08:00:00Z",
});

test("the download part follows the latest file", () => {
  assert.deepEqual(exportPanel(base), { kind: "none", canAsk: true, askFrom: undefined });
  assert.equal(exportPanel({ ...base, exports: [file("BUILDING")] }).kind, "queued");
  assert.equal(exportPanel({ ...base, exports: [file("QUEUED")] }).kind, "queued");
  const ready = exportPanel({ ...base, exports: [file("READY"), file("EXPIRED")] });
  assert.equal(ready.kind, "ready");
  assert.equal(ready.kind === "ready" && ready.until, "2026-12-27T08:00:00Z");
  assert.equal(exportPanel({ ...base, exports: [file("FAILED")] }).kind, "failed");
  assert.equal(exportPanel({ ...base, exports: [file("EXPIRED")] }).kind, "expired");
  // A status added later offers nothing the page cannot explain.
  assert.equal(exportPanel({ ...base, exports: [file("ARCHIVED")] }).kind, "none");
});

test("at the limit, the next download is offered from a day", () => {
  const panel = exportPanel({
    ...base,
    exports: [file("EXPIRED")],
    exportsLeft: 0,
    nextExportAt: "2026-12-25T08:00:00Z",
  });
  assert.deepEqual(panel, { kind: "expired", canAsk: false, askFrom: "2026-12-25T08:00:00Z" });
});

test("the delete part: available, blocked, waiting, postponed, under way", () => {
  assert.deepEqual(deletionPanel(base), { kind: "available", graceDays: 14 });
  const open = [{ kind: "UPCOMING_TICKET", count: 2 }];
  assert.deepEqual(deletionPanel({ ...base, blockers: open }), { kind: "blocked", blockers: open });
  const scheduled = deletionPanel({
    ...base,
    deletion: {
      id: "d",
      status: "SCHEDULED",
      requestedAt: "x",
      scheduledFor: "2027-01-07T00:00:00Z",
    },
  });
  assert.deepEqual(scheduled, { kind: "scheduled", on: "2027-01-07T00:00:00Z" });
  assert.ok(canKeepAccount(scheduled));
  const postponed = deletionPanel({
    ...base,
    blockers: open,
    deletion: {
      id: "d",
      status: "POSTPONED",
      requestedAt: "x",
      scheduledFor: "2027-01-08T00:00:00Z",
    },
  });
  assert.equal(postponed.kind, "postponed");
  assert.deepEqual(postponed.kind === "postponed" && postponed.blockers, open);
  assert.ok(canKeepAccount(postponed));
  const started = deletionPanel({
    ...base,
    deletion: { id: "d", status: "IN_PROGRESS", requestedAt: "x" },
  });
  assert.deepEqual(started, { kind: "inProgress" });
  assert.equal(canKeepAccount(started), false);
});

test("each thing that stops a deletion reads as a sentence in both languages", () => {
  const blockers = [
    { kind: "UPCOMING_BOOKING", count: 1 },
    { kind: "GIFT_CARD_BALANCE", count: 3 },
    { kind: "SOLE_OWNER", count: 2, names: ["Lily Salon", "Abebe Events"] },
    { kind: "SOMETHING_NEW", count: 1 },
  ];
  const en = blockerLines(blockers, createTranslator("en"));
  assert.deepEqual(en, [
    "An upcoming booking. Go or cancel first.",
    "3 gift cards with money left. Use them first.",
    "You are the only owner of Lily Salon, Abebe Events. Add another owner or close the business first.",
    "Something is still open on your account.",
  ]);
  const am = blockerLines(blockers, createTranslator("am"));
  assert.equal(am.length, 4);
  for (const line of am) assert.match(line, /[\u1200-\u137F]/);
  assert.ok(am[2]?.includes("Lily Salon, Abebe Events"));
});

test("a refused deletion names what is open; other answers name nothing", () => {
  const problem = {
    code: "CONFLICT",
    reason: "OPEN_OBLIGATIONS",
    blockers: [{ kind: "UNSETTLED_REFUND", count: 1 }, "junk"],
  };
  assert.deepEqual(refusedBlockers(problem), [{ kind: "UNSETTLED_REFUND", count: 1 }]);
  assert.equal(refusedBlockers({ code: "CONFLICT" }), null);
  assert.equal(refusedBlockers({ code: "STEP_UP_REQUIRED" }), null);
  assert.equal(refusedBlockers(null), null);
});

test("dates read in the reader's calendar first", () => {
  const en = privacyDate("2027-01-07T09:00:00Z", "en");
  assert.match(en.primary, /2027/);
  const am = privacyDate("2027-01-07T09:00:00Z", "am");
  assert.match(am.primary, /[\u1200-\u137F]/);
  assert.match(am.secondary, /2027|[\u1200-\u137F]/);
});
