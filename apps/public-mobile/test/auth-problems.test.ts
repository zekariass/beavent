import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { defaultDisplayPreferences } from "@beavent/calendar";
import { createTranslator, isE164, toE164 } from "@beavent/i18n";

import {
  authProblemText,
  classifyAuthProblem,
} from "../../../packages/native/src/auth-problems.ts";
import { checkEmail } from "../../../packages/native/src/contact.ts";

const problem = (
  status: number,
  code: string,
  detail?: string,
  extra: Record<string, unknown> = {},
) => ({
  type: "urn:beavent:problem:x",
  title: "x",
  status,
  code,
  detail,
  ...extra,
});
const en = createTranslator("en");
const display = defaultDisplayPreferences("en");

describe("phone numbers and email addresses typed by a person", () => {
  test("Ethiopian local numbers become +251, spaces are ignored", () => {
    assert.equal(toE164("0911 23 45 67"), "+251911234567");
    assert.equal(toE164("+251 91 123 4567"), "+251911234567");
    assert.equal(toE164("=251 91 123 4567"), undefined);
    assert.ok(isE164("+251911234567"));
    assert.ok(!isE164("+0911"));
    assert.ok(!isE164("+25191"));
  });
  test("email addresses are checked the way the API checks them", () => {
    assert.equal(checkEmail("selam@example.com"), "ok");
    assert.equal(checkEmail("selam+tag@example.com"), "plus");
    assert.equal(checkEmail("selam@example"), "invalid");
    assert.equal(checkEmail("sélam@example.com"), "invalid");
    assert.equal(checkEmail("a@@example.com"), "invalid");
    assert.equal(checkEmail(""), "invalid");
  });
});

describe("what a refused identity request means", () => {
  test("a 401 is a wrong code while a code is checked, an ended session otherwise", () => {
    assert.equal(classifyAuthProblem(problem(401, "UNAUTHENTICATED"), true).kind, "wrongCode");
    assert.equal(classifyAuthProblem(problem(401, "UNAUTHENTICATED")).kind, "signedOut");
  });
  test("a code sent a moment ago carries the wait, so the screen counts down instead of failing", () => {
    const tooSoon = classifyAuthProblem(
      problem(429, "RATE_LIMITED", "wait", {
        reason: "TOO_MANY_REQUESTS_DESTINATION",
        retryAfterSeconds: 30,
      }),
    );
    assert.equal(tooSoon.kind, "rateLimited");
    assert.equal(tooSoon.retryAfterSeconds, 30);
    // other limits (per IP, per day) and a missing or odd wait never start a countdown
    for (const extra of [
      { reason: "TOO_MANY_REQUESTS_IP", retryAfterSeconds: 30 },
      { reason: "DAILY_CEILING", retryAfterSeconds: 3600 },
      { reason: "TOO_MANY_REQUESTS_DESTINATION" },
      { reason: "TOO_MANY_REQUESTS_DESTINATION", retryAfterSeconds: 86400 },
    ]) {
      assert.equal(
        classifyAuthProblem(problem(429, "RATE_LIMITED", "wait", extra)).retryAfterSeconds,
        undefined,
      );
    }
  });
  test("the codes the API answers with each get their own sentence", () => {
    assert.equal(classifyAuthProblem(problem(403, "STEP_UP_REQUIRED")).kind, "stepUp");
    assert.equal(classifyAuthProblem(problem(429, "RATE_LIMITED")).kind, "rateLimited");
    assert.equal(classifyAuthProblem(problem(409, "CONFLICT")).kind, "conflict");
    assert.equal(classifyAuthProblem(problem(400, "VALIDATION_FAILED")).kind, "validation");
    assert.equal(classifyAuthProblem(problem(500, "INTERNAL")).kind, "unavailable");
    assert.equal(
      classifyAuthProblem(problem(403, "FORBIDDEN", "Staff accounts")).kind,
      "forbidden",
    );
    assert.equal(classifyAuthProblem("not a problem").kind, "generic");
  });
  test("the 24-hour hold carries its time, which is shown in the person's calendar", () => {
    const held = problem(
      403,
      "FORBIDDEN",
      "For your security, actions are paused. You can do them again after 2026-12-10T08:15:30.123456Z.",
    );
    const parsed = classifyAuthProblem(held);
    assert.equal(parsed.kind, "held");
    assert.equal(parsed.heldUntil?.toISOString(), "2026-12-10T08:15:30.123Z");
    const text = authProblemText(held, en, display);
    assert.match(text, /paused for 24 hours/);
    assert.match(text, /after .+11:15 AM/);
  });
  test("the answer's own hold time is preferred, the sentence's time is the fallback", () => {
    const held = problem(403, "FORBIDDEN", "paused after 2026-12-10T08:15:30Z.", {
      reason: "STEP_UP_HOLD",
      holdUntil: "2026-12-10T09:00:00Z",
    });
    assert.equal(classifyAuthProblem(held).heldUntil?.toISOString(), "2026-12-10T09:00:00.000Z");
    // A hold with only the new member, and a bad member that falls back to the sentence.
    assert.equal(
      classifyAuthProblem(problem(403, "FORBIDDEN", "x", { holdUntil: "2026-12-10T09:00:00Z" }))
        .kind,
      "held",
    );
    assert.equal(
      classifyAuthProblem(
        problem(403, "FORBIDDEN", "after 2026-12-10T08:15:30Z.", { holdUntil: "not a time" }),
      ).heldUntil?.toISOString(),
      "2026-12-10T08:15:30.000Z",
    );
  });
  test("a 429 says whether to wait a moment or that today's limit is used, and falls back without a reason", () => {
    const wait = en("auth.problem.rateLimitedWait");
    const daily = en("auth.problem.rateLimitedDaily");
    const combined = en("auth.problem.rateLimited");
    for (const reason of ["TOO_MANY_REQUESTS_DESTINATION", "TOO_MANY_REQUESTS_IP"])
      assert.equal(
        authProblemText(problem(429, "RATE_LIMITED", "x", { reason }), en, display),
        wait,
      );
    for (const reason of ["DAILY_CEILING", "FOREIGN_PREFIX_CEILING"])
      assert.equal(
        authProblemText(problem(429, "RATE_LIMITED", "x", { reason }), en, display),
        daily,
      );
    // No reason (an older server) or one this app does not know: the combined sentence.
    assert.equal(authProblemText(problem(429, "RATE_LIMITED"), en, display), combined);
    assert.equal(
      authProblemText(problem(429, "RATE_LIMITED", "x", { reason: "SOMETHING_NEW" }), en, display),
      combined,
    );
  });
  test("a code with no tries left is told apart from a wrong code", () => {
    const used = problem(401, "UNAUTHENTICATED", "x", { reason: "WRONG_CODE_LIMIT" });
    assert.equal(classifyAuthProblem(used, true).kind, "wrongCode");
    assert.equal(
      authProblemText(used, en, display, { checkingCode: true }),
      en("auth.problem.tooManyTries"),
    );
    assert.equal(
      authProblemText(problem(401, "UNAUTHENTICATED"), en, display, { checkingCode: true }),
      en("auth.problem.wrongCode"),
    );
  });
  test("a number or email that belongs to another account is worded for what was typed", () => {
    const conflict = problem(409, "CONFLICT");
    assert.match(authProblemText(conflict, en, display, { subject: "phone" }), /number/);
    assert.match(authProblemText(conflict, en, display, { subject: "email" }), /email/);
  });
});
