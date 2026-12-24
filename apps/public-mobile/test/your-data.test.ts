import assert from "node:assert/strict";
import { test } from "node:test";

import { noticeLanguage, outcomeOf } from "../src/lib/your-data.ts";

test("a fresh code is asked for before downloading or deleting", () => {
  assert.deepEqual(outcomeOf(403, { code: "STEP_UP_REQUIRED" }), { kind: "stepUp" });
  // Any other refusal is not a code question.
  assert.deepEqual(outcomeOf(403, { code: "FORBIDDEN", reason: "STEP_UP_HOLD" }), {
    kind: "failed",
  });
});

test("a refused deletion lists what is still open", () => {
  const outcome = outcomeOf(409, {
    code: "CONFLICT",
    reason: "OPEN_OBLIGATIONS",
    blockers: [{ kind: "UPCOMING_BOOKING", count: 2 }],
  });
  assert.deepEqual(outcome, {
    kind: "blocked",
    blockers: [{ kind: "UPCOMING_BOOKING", count: 2 }],
  });
});

test("other answers: done, too many, gone, signed out, failed", () => {
  assert.deepEqual(outcomeOf(202), { kind: "done" });
  assert.deepEqual(outcomeOf(200), { kind: "done" });
  assert.deepEqual(outcomeOf(429, { code: "RATE_LIMITED" }), { kind: "limit" });
  assert.deepEqual(outcomeOf(404, { code: "NOT_FOUND" }), { kind: "stale" });
  assert.deepEqual(outcomeOf(409, { code: "CONFLICT" }), { kind: "stale" });
  assert.deepEqual(outcomeOf(401, { code: "UNAUTHENTICATED" }), { kind: "signedOut" });
  assert.deepEqual(outcomeOf(500), { kind: "failed" });
});

test("notices go out in Amharic or English", () => {
  assert.deepEqual(noticeLanguage("am"), { language: "am" });
  assert.deepEqual(noticeLanguage("en"), { language: "en" });
  assert.deepEqual(noticeLanguage("om"), { language: "en" });
});
