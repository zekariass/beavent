import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { defaultDisplayPreferences } from "@beavent/calendar";
import { createTranslator } from "@beavent/i18n";

import {
  authProblemText,
  classifyAuthProblem,
} from "../../../packages/native/src/auth-problems.ts";
import { checkEmail, isPhone, normalizePhone } from "../../../packages/native/src/contact.ts";

const problem = (status: number, code: string, detail?: string) => ({
  type: "urn:beavent:problem:x",
  title: "x",
  status,
  code,
  detail,
});
const en = createTranslator("en");
const display = defaultDisplayPreferences("en");

describe("phone numbers and email addresses typed by a person", () => {
  test("Ethiopian local numbers become +251, spaces are ignored", () => {
    assert.equal(normalizePhone("0911 23 45 67"), "+251911234567");
    assert.equal(normalizePhone("+251 91 123 4567"), "+251911234567");
    assert.ok(isPhone("+251911234567"));
    assert.ok(!isPhone("+0911"));
    assert.ok(!isPhone("+25191"));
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
  test("a number or email that belongs to another account is worded for what was typed", () => {
    const conflict = problem(409, "CONFLICT");
    assert.match(authProblemText(conflict, en, display, { subject: "phone" }), /number/);
    assert.match(authProblemText(conflict, en, display, { subject: "email" }), /email/);
  });
});
