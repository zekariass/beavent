import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTranslator, problemMessage } from "../src/index.ts";

const en = createTranslator("en");
const am = createTranslator("am");

describe("problemMessage", () => {
  test("a known code is worded in the reader's language, never with the server's English", () => {
    const answer = { code: "SLOT_TAKEN", status: 409, detail: "Slot 09:00 is gone" };
    assert.equal(problemMessage(answer, en, { language: "en" }), en("problem.SLOT_TAKEN"));
    assert.equal(problemMessage(answer, am, { language: "am" }), am("problem.SLOT_TAKEN"));
    assert.notEqual(am("problem.SLOT_TAKEN"), en("problem.SLOT_TAKEN"));
  });
  test("a reason beats the code", () => {
    const answer = { code: "CONFLICT", status: 409, reason: "PRE_EVENT_SALES_CAP", detail: "x" };
    assert.equal(
      problemMessage(answer, am, { language: "am" }),
      am("problem.reason.PRE_EVENT_SALES_CAP"),
    );
  });
  test("a cancelled vendor booking's rest is refused with its own sentence", () => {
    const answer = { code: "CONFLICT", status: 409, reason: "BOOKING_CANCELLED", detail: "x" };
    assert.equal(
      problemMessage(answer, en, { language: "en" }),
      en("problem.reason.BOOKING_CANCELLED"),
    );
    assert.equal(
      problemMessage(answer, am, { language: "am" }),
      am("problem.reason.BOOKING_CANCELLED"),
    );
  });
  test("an offer by hand from the waitlist is refused with the waitlist's own sentences", () => {
    for (const [reason, key] of [
      ["WAITLIST_OFFER_OPEN", "waitlist-by-hand.problem.offerOpen"],
      ["WAITLIST_NOT_WAITING", "waitlist-by-hand.problem.notWaiting"],
    ] as const) {
      const answer = { code: "CONFLICT", status: 409, reason, detail: "x" };
      assert.equal(problemMessage(answer, en, { language: "en" }), en(key));
      assert.equal(problemMessage(answer, am, { language: "am" }), am(key));
    }
  });
  test("detail is for English readers of the codes where it names what clashed, and for unknown codes", () => {
    const clash = {
      code: "CONFLICT",
      status: 409,
      detail: "A service called Braids already exists",
    };
    assert.equal(problemMessage(clash, en, { language: "en" }), clash.detail);
    assert.equal(problemMessage(clash, am, { language: "am" }), am("problem.CONFLICT"));
    const unknown = { code: "NEW_CODE", status: 422, detail: "Something new" };
    assert.equal(problemMessage(unknown, en, { language: "en" }), "Something new");
    assert.equal(problemMessage(unknown, am, { language: "am" }), am("error.generic"));
    assert.equal(
      problemMessage({ code: "NEW_CODE", status: 503 }, am, { language: "am" }),
      am("problem.INTERNAL"),
    );
  });
  test("something that is not a problem uses the fallback", () => {
    assert.equal(problemMessage(undefined, en), en("error.generic"));
    assert.equal(
      problemMessage(new Error("x"), en, { fallback: "It was not saved." }),
      "It was not saved.",
    );
  });
});
