import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { giftCardProblem, purchaseBody, tenderProblem } from "../src/lib/gift-cards.ts";

const LOCATION = "11111111-1111-4111-8111-111111111111";

describe("buying a gift card", () => {
  test("the body has only what was filled in", () => {
    assert.deepEqual(
      purchaseBody({
        locationId: LOCATION,
        amountMinor: 100_000,
        name: "  ",
        phoneE164: undefined,
        message: "",
        sendOn: undefined,
      }),
      { locationId: LOCATION, amountMinor: 100_000 },
    );
  });

  test("a send day is that morning at nine in Addis Ababa", () => {
    const body = purchaseBody({
      locationId: LOCATION,
      amountMinor: 50_000,
      name: " Selam ",
      phoneE164: "+251911000201",
      message: " Happy birthday ",
      sendOn: "2026-12-30",
    });
    assert.equal(body.deliverAt, "2026-12-30T06:00:00.000Z");
    assert.equal(body.recipientName, "Selam");
    assert.equal(body.recipientPhone, "+251911000201");
    assert.equal(body.message, "Happy birthday");
  });

  test("a refusal reads as a wrong amount, a business that does not sell cards, or a general error", () => {
    assert.equal(
      giftCardProblem({ code: "VALIDATION_FAILED", status: 400 }),
      "giftcards.buy.invalid",
    );
    assert.equal(giftCardProblem({ code: "CONFLICT", status: 409 }), "giftcards.buy.unavailable");
    assert.equal(giftCardProblem({ code: "X", status: 500 }), "booking.error");
    assert.equal(giftCardProblem(undefined), "booking.error");
  });
});

describe("using a gift card", () => {
  test("a card that does not work is never described; a payment in progress says so", () => {
    assert.equal(tenderProblem({ code: "NOT_FOUND", status: 404 }), "giftcards.use.failed");
    assert.equal(tenderProblem({ code: "CONFLICT", status: 409 }), "giftcards.use.busy");
    assert.equal(tenderProblem(undefined), "giftcards.use.failed");
  });
});
